"""Real replay/QA jobs for console memories; uses the existing memory pipeline."""
import datetime as dt
import os
from pathlib import Path
import sys
import time
import uuid
from .web_memory import Repository, dump, read_json, stamp, without_vectors


def run(root, home, identifier):
    repo = Repository(root, home)
    directory = repo.directory(identifier)
    # start_job releases the writer lock after publishing the child PID.
    for _ in range(100):
        job = read_json(directory / "job.json")
        if job.get("pid") == os.getpid():
            break
        time.sleep(0.05)
    store = encoder = None

    def progress(**values):
        job.update(values, updated_at=stamp())
        dump(directory / "job.json", job)

    try:
        with repo.lock(directory, wait=True):
            progress(status="running", phase="Loading memory models")
            from .config import Settings, select_gpu
            select_gpu(4)
            from .store import Store
            from .llm import Gateway
            from .embedding import LongCLIP
            from .text_embedding import TextEmbedding, SplitEmbedding
            from .migration import check_text_space
            from .vision import SAM3, ImageManager
            from .retrieval import Retriever
            from .pipeline import MemorySystem
            import sqlite3
            import torch
            with sqlite3.connect(directory / "memory.sqlite3") as db:
                import json
                scenario = json.loads(db.execute("SELECT data FROM metadata WHERE key='scenario'").fetchone()[0])
            store = Store(directory, scenario)
            settings = Settings(**store.meta("settings", {}))
            store.set_meta("settings", settings.to_dict())
            torch.set_num_threads(4)
            gateway = Gateway(Path(root) / "llm.json", store, settings.enable_thinking)
            encoder = TextEmbedding(Path(root) / "llm.json", store, settings.text_embedding_model, settings.text_embedding_dim)
            check_text_space(store, encoder)
            clip = LongCLIP(Path(root) / "models/LongCLIP-B/longclip-B.pt", store)
            emb = SplitEmbedding(encoder, clip)
            sam = SAM3(Path(root) / "models/SAM3/sam3.pt", settings)
            images = ImageManager(store, gateway, emb, sam, settings)
            for descriptor in store.all("image"):
                store.put("image_cache", descriptor["id"], descriptor)
            retriever = Retriever(store, gateway, emb, images, settings)
            memory = MemorySystem(store, gateway, emb, images, retriever, settings)
            if job["action"] == "replay":
                turns = read_json(directory / "turns.json")
                progress(phase="Replaying chat history", total=len(turns), completed=len(store.all("turn")))

                def on_turn(event):
                    completed = len(store.all("turn"))
                    progress(completed=completed, revision=event["revision"],
                             phase="Extracting and committing final memories" if completed == len(turns) else "Replaying chat history")

                memory.replay(turns, progress=on_turn)
                progress(completed=len(turns))
            else:
                progress(phase="Retrieving memory and generating a reply")
                previous = store.all("turn")
                tid = "chat_" + uuid.uuid4().hex
                current = {"id": tid, "key": scenario + "::" + tid, "scenario": scenario,
                    "session_id": "console_chat", "date": dt.date.fromisoformat(job["date"]).isoformat(), "date_precision": "day",
                    "ordinal": max((t["ordinal"] for t in previous), default=-1) + 1,
                    "user": job["question"], "user_images": [], "source_file": None,
                    "speakers": previous[-1].get("speakers", {"user": "User", "assistant": "Assistant"}) if previous else {"user": "User", "assistant": "Assistant"}}
                answer, trace = memory.answer(current, persist=True)
                # Preserve the answer even when the subsequent memory commit fails.
                progress(phase="Updating memory", result={"answer": answer,
                    "trace": without_vectors({k: trace[k] for k in ("facts", "episodes", "visual_hits", "seconds") if k in trace})})
                memory.flush("console_chat")
            repo.update_info(identifier, status="ready")
            progress(status="completed", phase="Complete", revision=store.revision, finished_at=stamp())
    except Exception as error:
        # Gateway errors redact credentials; never return prompts or worker logs.
        progress(status="failed", phase="Job failed", error=str(error)[:1000], finished_at=stamp())
        repo.update_info(identifier, status="failed" if job["action"] == "replay" else "ready")
    finally:
        if encoder:
            encoder.client.close()
        if store:
            store.db.close()


if __name__ == "__main__":
    run(*sys.argv[1:4])
