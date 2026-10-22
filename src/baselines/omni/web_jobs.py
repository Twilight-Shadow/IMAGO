"""Resident Omni-SimpleMem console service: python -m baselines.omni.web_jobs ROOT HOME.

It loads MIRA-MEM's encoders once (text embeddings through the API, Long-CLIP on the CPU), keeps each memory open
between questions and runs the queued jobs (job.json files written by baselines.omni.web_memory.start_job) one at a time:
answering a question, or ingesting an imported chat history. A question is retrieved exactly as Omni-SimpleMem's own
answer() retrieves it, with every query stage recorded for the console's pipeline and evidence; the reply is then
written from Omni-SimpleMem's formatted memories by MIRA-MEM's conversational reader, so both methods answer in one
style in the console (answer() itself, whose prompt returns an answer with its reasoning, is not used). An answered exchange is offered to its
memory in the background, through Omni-SimpleMem's entropy trigger like any new interaction; a question to the same
memory meanwhile waits for it.
"""
import fcntl
import os
import queue
import sys
import threading
import time
import uuid

from mira_mem.prompts import CHAT_READER as MIRA_CHAT_READER

from . import TOP_K, MiraModels, open_memory
from .web_memory import OmniRepository, dump, read_json, stamp

CHAT_READER = MIRA_CHAT_READER.replace("You are Mira,", "You are Omni,", 1)


class Session:
    """One open memory. While a question is retrieved (trace is set), every query stage records its result and time."""

    def __init__(self, repo, identifier, models):
        self.identifier, self.directory = identifier, repo.directory(identifier)
        self.lock = threading.Lock()            # the job and ingestion threads take turns on one orchestrator
        self.memory = open_memory(self.directory / "memory", models)
        self.memory.build_bm25_index()
        self.trace = None
        memory = self.memory
        self._record(memory.query_processor, "process", "analysis", lambda result: {})
        self._record(memory.retriever, "retrieve_preview", "dense", lambda result: {"items": [{"id": i["id"], "score": i.get("score")} for i in result.items]})
        self._record(memory.bm25_store, "search", "bm25", lambda result: {"items": [{"id": i, "score": s} for i, s in result]})
        self._record(memory.entity_extractor, "extract", "query_entities", lambda result: {"entities": [{"name": e.name, "type": e.entity_type} for e in result.entities]})
        self._record(memory.graph_retriever, "retrieve", "graph", lambda result: {
            "matched": [e.entity_id for e in result.entities], "related": [{"id": e.entity_id} for e, _, _ in result.related_entities],
            "relations": [r.relation_id for r in result.relations]})

    def _record(self, owner, name, key, view):
        original = getattr(owner, name)

        def recorded(*args, **kwargs):
            start = time.perf_counter()
            result = original(*args, **kwargs)
            if self.trace is not None and key not in self.trace:
                self.trace[key] = {"seconds": round(time.perf_counter() - start, 4), **view(result)}
            return result
        setattr(owner, name, recorded)


class Sessions:
    def __init__(self, repo, models):
        self.repo, self.models, self.guard, self.open = repo, models, threading.Lock(), {}

    def get(self, identifier):
        with self.guard:
            if identifier not in self.open:
                self.open[identifier] = Session(self.repo, identifier, self.models)
            return self.open[identifier]

    def drop(self, identifier):
        with self.guard:
            self.open.pop(identifier, None)


def evidence(question, trace, items):
    """One question's query path for the console: each stage's time and result, and the reader's context in order."""
    stage = lambda key: trace.get(key)
    return {"question": question, "query_images": trace.get("query_images") or [],
            "analysis": stage("analysis") or {"seconds": 0}, "dense": stage("dense") or {"seconds": 0, "items": []},
            "bm25": stage("bm25"), "query_entities": stage("query_entities"), "graph": stage("graph"),
            "reader": {"seconds": trace["reader"]["seconds"]} if "reader" in trace else None, "items": [{"id": i} for i in items]}


class Ingestor(threading.Thread):
    """Offers answered exchanges to their memories, one at a time, after the answer is shown. ingest.json counts the
    exchanges still on their way and records how the last one ended."""

    def __init__(self, repo):
        super().__init__(daemon=True)
        self.repo, self.queue, self.guard, self.active = repo, queue.Queue(), threading.Lock(), {}

    def record(self, identifier, last=None):
        with self.guard:
            path = self.repo.directory(identifier) / "ingest.json"
            state = read_json(path) if path.is_file() else {}
            state["active"] = self.active.get(identifier, 0)
            if last:
                state["last"] = last
            dump(path, state)

    def submit(self, session, question, answer, day, images=()):
        user = read_json(session.directory / "console.json").get("user") or "User"
        with self.guard:
            self.active[session.identifier] = self.active.get(session.identifier, 0) + 1
        self.record(session.identifier)
        self.queue.put((session, f"{user}: {question}\nAssistant: {answer}", day, list(images)))

    def run(self):
        while True:
            session, text, day, images = self.queue.get()
            last = {"status": "failed", "at": stamp()}
            try:
                with session.lock:
                    memory = session.memory
                    texts, visuals = memory.vector_store._text_store, memory.vector_store._visual_store
                    before = texts.size() + visuals.size()
                    tags = ["session_id:console", f"timestamp:{day}", f"dialogue_id:chat_{uuid.uuid4().hex[:12]}"]
                    result = memory.add_text(text, session_id="console", tags=tags + [f"image_id:{image['id']}" for image in images])
                    for image in images:                # each unit passes Omni-SimpleMem's own entropy trigger
                        memory.add_image(image["path"], session_id="console", tags=tags + [f"image_id:{image['id']}"])
                    stored = texts.size() + visuals.size() > before
                    memory.save()
                    memory.knowledge_graph.save()
                    if stored:
                        memory.build_bm25_index()
                reason = getattr(result.trigger_result, "reason", None) if result.trigger_result else None
                last = {"status": "stored" if stored else "skipped", "reason": reason or result.error, "at": stamp()}
            except Exception as error:
                last = {"status": "failed", "error": str(error)[:500], "at": stamp()}
            finally:
                with self.guard:
                    self.active[session.identifier] -= 1
                self.record(session.identifier, last)


def ask(job, session, ingestor, progress):
    question, memory, images = job["question"].strip(), session.memory, job.get("images") or []
    with session.lock:
        session.trace = trace = {}
        progress(phase="Describing the attached image" if images else "Retrieving memories", stage="retrieval")
        try:
            # Omni-SimpleMem reads a question's image as its own one-sentence caption, in the form its Mem-Gallery
            # adapter gives a question image.
            trace["query_images"] = [{"id": image["id"], "caption": memory.image_processor.generate_summary(image["path"])} for image in images]
            if images:
                progress(phase="Retrieving memories")
            query = "\n".join([question] + [f"image_caption: {image['caption']}" for image in trace["query_images"]]).strip()
            retrieval = memory.query(query, top_k=TOP_K, auto_expand=True)     # as Omni-SimpleMem's answer() does
        finally:
            session.trace = None
        context = memory.retriever.format_for_llm(retrieval, include_instructions=False) if retrieval.items else "(no memories found)"
    items = [item["id"] for item in retrieval.items]
    progress(phase="Generating the answer", stage="answer", result={"evidence": evidence(question, trace, items)})
    user = read_json(session.directory / "console.json").get("user") or "User"
    start = time.perf_counter()
    response = memory._get_llm_client().chat.completions.create(model=memory.config.llm.query_model, temperature=0.0, messages=[
        {"role": "system", "content": CHAT_READER},
        {"role": "user", "content": f"MEMORIES (retrieved for the current message; original records):\n{context}\n\n"
                                    f"CURRENT MESSAGE | {job['date']} | {user}:\n{query}"}])
    answer = (response.choices[0].message.content or "").strip()
    if not answer:
        raise ValueError("The reader returned an empty reply")
    trace["reader"] = {"seconds": round(time.perf_counter() - start, 4)}
    progress(stage="update", result={"answer": answer, "evidence": evidence(question, trace, items)})
    ingestor.submit(session, question, answer, job["date"], images)


def ingest(job, repo, sessions, progress):
    """Builds the memory from its imported chat history: one text unit per turn and one image unit per image, saved
    after every turn so that a stopped ingestion resumes there."""
    identifier = job["memory_id"]
    directory = repo.directory(identifier)
    turns, done = read_json(directory / "turns.json"), read_json(directory / "console.json").get("turns_done", 0)
    session = sessions.get(identifier)
    memory = session.memory
    texts, visuals = memory.vector_store._text_store, memory.vector_store._visual_store
    progress(phase="Ingesting the chat history", completed=done, total=len(turns))
    with session.lock:
        for i in range(done, len(turns)):
            turn = turns[i]
            tags = [f"session_id:{turn['session_id']}", f"timestamp:{turn['date']}", f"dialogue_id:{turn['id']}"]
            images = turn["user_images"] + turn["assistant_images"]
            before = texts.size()
            memory.add_text(f"{turn['speakers']['user']}: {turn['user']}\nAssistant: {turn['assistant']}",
                            session_id=turn["session_id"], tags=tags + [f"image_id:{image['id']}" for image in images], force=True)
            # Omni-SimpleMem logs and swallows API failures; a unit without its vector would be unretrievable.
            if texts.size() <= before:
                raise RuntimeError(f"Turn {turn['id']} was stored without an embedding")
            for image in images:
                before = visuals.size()
                memory.add_image(image["path"], session_id=turn["session_id"], tags=tags + [f"image_id:{image['id']}"], force=True)
                if visuals.size() <= before:
                    raise RuntimeError(f"Image {image['id']} was stored without an embedding")
            memory.save()
            memory.knowledge_graph.save()
            repo.update_info(identifier, turns_done=i + 1)
            progress(completed=i + 1)
        memory.build_bm25_index()
    repo.update_info(identifier, status="ready")


def run(repo, job, sessions, ingestor):
    identifier = job["memory_id"]
    directory = repo.directory(identifier)

    def progress(**values):
        job.update(values, updated_at=stamp())
        dump(directory / "job.json", job)

    try:
        progress(status="running", phase="Opening memory")
        if job["action"] == "ingest":
            ingest(job, repo, sessions, progress)
        else:
            ask(job, sessions.get(identifier), ingestor, progress)
        progress(status="completed", phase="Complete", finished_at=stamp())
    except Exception as error:
        progress(status="failed", phase="Job failed", error=str(error)[:1000], finished_at=stamp())
        if job["action"] == "ingest":
            repo.update_info(identifier, status="history_ready")
        sessions.drop(identifier)              # reopened from disk by the next job


def queued(repo):
    jobs = []
    for path in repo.home.glob("*/job.json"):
        try:
            job = read_json(path)
        except (OSError, ValueError):
            continue
        if job.get("status") == "queued":
            jobs.append(job)
    return sorted(jobs, key=lambda job: job["started_at"])


def serve(root, home):
    repo = OmniRepository(root, home)
    lock = (repo.home / "service.lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return                                  # another service already serves these memories
    state = {"pid": os.getpid(), "status": "loading", "started_at": stamp()}
    dump(repo.home / "service.json", state)
    try:
        import torch
        torch.set_num_threads(4)
        # Questions only need text embeddings; Long-CLIP encodes the images of ingested histories, on the CPU.
        models = MiraModels.load(repo.home / "vectors.sqlite3", device="cpu")
    except Exception as error:
        dump(repo.home / "service.json", {**state, "status": "failed", "error": str(error)[:1000]})
        raise
    sessions, ingestor = Sessions(repo, models), Ingestor(repo)
    ingestor.start()
    dump(repo.home / "service.json", {**state, "status": "ready", "ready_at": stamp()})
    while True:
        for job in queued(repo):
            try:
                run(repo, job, sessions, ingestor)
            except Exception as error:          # a broken job must not stop the service
                print(f"job {job['id']} failed outside its handler: {error}", flush=True)
        time.sleep(0.3)


if __name__ == "__main__":
    serve(*sys.argv[1:3])
