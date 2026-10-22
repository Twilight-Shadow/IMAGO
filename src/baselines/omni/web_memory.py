"""Omni-SimpleMem memories of the desktop console: python -m baselines.omni.web_memory, called by Next.js over stdin/stdout.

A memory is runs/console-memories/omni/<id>/: console.json (name, status, its user's name), memory/ (an Omni-SimpleMem
data directory whose raw pointers are absolute), job.json (its latest job), ingest.json (answered exchanges being added)
and, for an imported chat history, history/ and turns.json. Reading and importing need no models; questions and
ingestion run in the resident service (baselines.omni.web_jobs).
"""
import collections
import contextlib
import datetime as dt
import fcntl
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import uuid
import zipfile

from PIL import Image

from mira_mem.web_memory import Conflict, dump, encode, import_group, normalize_history, read_json, safe_extract, stamp

IMAGE_TYPES = (".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp")
DIMS = {"text": 1024, "visual": 512}          # MIRA-MEM's text embedding and Long-CLIP-B, as omni.MiraModels loads them


def records(path, key):
    """Records of the JSON-lines files at path (a file or a directory of them); a later line replaces an earlier one
    with the same key."""
    path = Path(path)
    files = sorted(path.glob("*.jsonl")) if path.is_dir() else [path] if path.is_file() else []
    rows = {}
    for file in files:
        with file.open(encoding="utf-8") as handle:
            for line in handle:
                if line.strip():
                    row = json.loads(line)
                    rows[row[key]] = row
    return list(rows.values())


def units_of(memory):
    return sorted(records(Path(memory) / "index/mau_store", "id"), key=lambda u: (u.get("timestamp") or 0, u["id"]))


def heads(path, key, also=None):
    """{key value: also value} of the records at path, read from the start of each line: a unit's embedding, which
    makes up most of its line, is never parsed. A line whose start does not match is parsed in full."""
    path = Path(path)
    files = sorted(path.glob("*.jsonl")) if path.is_dir() else [path] if path.is_file() else []
    pattern = re.compile(rf'"{key}": "([^"]+)"' + (rf'.*?"{also}": "([^"]+)"' if also else ""))
    out = {}
    for file in files:
        with file.open(encoding="utf-8") as handle:
            for line in handle:
                if not line.strip():
                    continue
                match = pattern.search(line, 0, 600)
                if match:
                    out[match.group(1)] = match.group(2) if also else None
                else:
                    row = json.loads(line)
                    out[row[key]] = row.get(also) if also else None
    return out


def tags_of(unit):
    names = {"session_id": "session", "timestamp": "date", "dialogue_id": "turn", "image_id": "image"}
    out = {}
    for tag in (unit.get("metadata") or {}).get("tags") or []:
        key, _, value = str(tag).partition(":")
        out[names.get(key, key)] = value
    return out


def localize(memory, rebase):
    """Rewrites every raw pointer of a memory's units through rebase(pointer) (None drops it)."""
    for path in sorted((Path(memory) / "index/mau_store").glob("*.jsonl")):
        lines = []
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                if row.get("raw_pointer"):
                    row["raw_pointer"] = rebase(row["raw_pointer"])
                line = json.dumps(row, ensure_ascii=False)
            lines.append(line)
        temporary = path.with_name(path.name + ".tmp")
        temporary.write_text("\n".join(lines) + "\n", encoding="utf-8")
        temporary.replace(path)


def cold_part(pointer):
    """The part of a raw pointer inside its memory's cold storage, e.g. cold_storage/2026/10/20/visual/D1/x.jpg."""
    pointer = str(pointer).replace("\\", "/")
    at = pointer.find("cold_storage/")
    if at < 0:
        raise ValueError("A unit's raw data is outside its memory's cold storage")
    return pointer[at:]


class OmniRepository:
    def __init__(self, root, home=None):
        self.root = Path(root).resolve()
        self.home = Path(home or self.root / "runs" / "console-memories" / "omni").resolve()
        self.home.mkdir(parents=True, exist_ok=True)

    def directory(self, identifier):
        if not isinstance(identifier, str) or not re.fullmatch(r"[a-f0-9]{32}", identifier):
            raise ValueError("Invalid memory ID")
        result = self.home / identifier
        if not (result / "console.json").is_file():
            raise ValueError("Memory does not exist")
        return result

    @contextlib.contextmanager
    def lock(self, directory):
        with (Path(directory) / "writer.lock").open("a") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Conflict("This memory is being updated; wait for the current job") from None
            yield

    def create(self, name, source, **values):
        identifier = uuid.uuid4().hex
        directory = self.home / identifier
        directory.mkdir()
        dump(directory / "console.json", {"id": identifier, "name": str(name)[:160], "source": source, "method": "omni",
             "created_at": stamp(), "updated_at": stamp(), "status": "importing", **values})
        return identifier, directory

    def update_info(self, identifier, **values):
        path = self.directory(identifier) / "console.json"
        info = read_json(path)
        info.update(values, updated_at=stamp())
        dump(path, info)

    def counts(self, memory):
        memory = Path(memory)
        modality = collections.Counter(heads(memory / "index/mau_store", "id", "modality_type").values())
        graph = memory / "index/knowledge_graph"
        return {"unit": sum(modality.values()), "text": modality.get("text", 0), "visual": modality.get("visual", 0),
                "event": len(heads(memory / "index/events", "event_id")),
                "entity": len(heads(graph / "entities.jsonl", "entity_id")),
                "relation": len(heads(graph / "relations.jsonl", "relation_id"))}

    def info(self, identifier):
        directory = self.directory(identifier)
        result = read_json(directory / "console.json")
        result["counts"] = self.counts(directory / "memory")
        if (directory / "job.json").is_file():
            result["job"] = self.job(identifier)
        if (directory / "ingest.json").is_file():
            state = read_json(directory / "ingest.json")
            # Exchanges the service adds in the background; a dead service cannot finish them.
            result["update"] = {"active": state.get("active", 0) if self.service_alive() else 0, "last": state.get("last")}
        return result

    def list(self):
        results = []
        for manifest in self.home.glob("*/console.json"):
            try:
                info = self.info(manifest.parent.name)
                if info["status"] != "importing":
                    results.append(info)
            except (ValueError, OSError, KeyError):
                continue
        return sorted(results, key=lambda r: r["name"].lower())

    def structure(self, identifier):
        """Everything the console shows of a memory: its units, events, knowledge graph and index sizes."""
        directory = self.directory(identifier)
        memory, info = directory / "memory", self.info(identifier)
        events = sorted(records(memory / "index/events", "event_id"), key=lambda e: (e.get("time_start") or 0, e["event_id"]))
        event_of = {child: e["event_id"] for e in events for child in e.get("children_mau_ids") or []}
        dims = {**DIMS, **info.get("dims", {})}
        units = []
        for n, unit in enumerate(units_of(memory), 1):
            details = unit.get("details") if isinstance(unit.get("details"), dict) else {}
            modality = unit.get("modality_type", "text")
            units.append({"id": unit["id"], "n": n, "modality": modality, "summary": unit.get("summary") or "",
                          "text": details.get("full_text") or details.get("text") or "", "tags": tags_of(unit),
                          "tier": unit.get("storage_tier") or "HOT", "status": unit.get("status") or "ACTIVE",
                          "raw": bool(unit.get("raw_pointer")), "event": event_of.get(unit["id"]),
                          "trigger": ((unit.get("metadata") or {}).get("quality") or {}).get("trigger_score", 0),
                          "dim": dims["visual" if modality == "visual" else "text"]})
        graph = memory / "index/knowledge_graph"
        entities = [{"id": e["entity_id"], "name": e.get("name", ""), "type": e.get("entity_type") or "CONCEPT",
                     "sources": e.get("source_mau_ids") or [], "aliases": e.get("aliases") or []}
                    for e in records(graph / "entities.jsonl", "entity_id")]
        relations = [{"id": r["relation_id"], "subject": r["subject_id"], "predicate": r.get("predicate", ""), "object": r["object_id"],
                      "sources": r.get("source_mau_ids") or []} for r in records(graph / "relations.jsonl", "relation_id")]
        vectors = {}
        for kind in ("text", "visual"):
            mapping = memory / f"index/vectors/{kind}/id_mapping.json"
            vectors[kind] = len(read_json(mapping)) if mapping.is_file() else 0
        modality = collections.Counter(u["modality"] for u in units)
        return {"memory": info,
                "scenario": {"id": identifier, "name": info["name"], "user": info.get("user"), "turns": modality.get("text", 0)},
                "stats": {"units": len(units), "by_modality": dict(modality), "events": len(events),
                          "text_vectors": vectors["text"], "visual_vectors": vectors["visual"],
                          "text_dim": dims["text"], "visual_dim": dims["visual"], "bm25_docs": len(units),
                          "entities": len(entities), "relations": len(relations)},
                "units": units,
                "events": [{"id": e["event_id"], "summary": e.get("event_summary") or "", "start": e.get("time_start"),
                            "end": e.get("time_end"), "level": e.get("level", 1), "children": e.get("children_mau_ids") or []}
                           for e in events],
                "entities": entities, "relations": relations}

    def asset(self, identifier, unit_id):
        directory = self.directory(identifier)
        unit = next((u for u in units_of(directory / "memory") if u["id"] == unit_id), None)
        if not unit or not unit.get("raw_pointer"):
            raise ValueError("This memory unit has no stored image")
        path = Path(unit["raw_pointer"])
        path = (path if path.is_absolute() else self.root / path).resolve()
        if not path.is_relative_to(directory.resolve()) or path.suffix.lower() not in IMAGE_TYPES or not path.is_file():
            raise ValueError("The image of this memory unit is unavailable")
        return {"path": str(path), "type": mimetypes.guess_type(path.name)[0] or "application/octet-stream"}

    def adopt(self, source, name, user=None, origin="file", run=None):
        """A new memory holding a copy of the Omni-SimpleMem data directory source, its raw pointers made absolute."""
        source = Path(source).resolve()
        if not (source / "index/mau_store").is_dir():
            raise ValueError("This is not an Omni-SimpleMem memory: index/mau_store is missing")
        identifier, directory = self.create(name, origin, user=user, **({"run": str(run)} if run else {}))
        try:
            memory = directory / "memory"
            shutil.copytree(source, memory, ignore=shutil.ignore_patterns("*.lock", "*.tmp"))

            def rebase(pointer):
                target = (memory / cold_part(pointer)).resolve()
                if not target.is_relative_to(memory.resolve()) or not target.is_file():
                    raise ValueError("A unit's image is missing from the memory's cold storage")
                return str(target)

            localize(memory, rebase)
            self.counts(memory)                 # every record file parses
            self.update_info(identifier, status="ready", dims=DIMS)
            return self.info(identifier)
        except Exception:
            shutil.rmtree(directory)            # only this newly allocated directory can be removed
            raise

    def import_memory(self, path, name):
        path = Path(path)
        if path.suffix.lower() != ".zip":
            raise ValueError("Choose a ZIP of an Omni-SimpleMem memory folder")
        bundle = self.home / "incoming" / ("bundle-" + uuid.uuid4().hex)
        try:
            safe_extract(path, bundle)
            found = [p.parent.parent for p in bundle.rglob("mau_store") if p.is_dir() and p.parent.name == "index"]
            if len(found) != 1:
                raise ValueError("The ZIP must contain exactly one Omni-SimpleMem memory folder (with index/mau_store)")
            manifest = found[0] / "console-export.json"
            user = read_json(manifest).get("user") if manifest.is_file() else None
            return self.adopt(found[0], name, user, origin="file")
        finally:
            shutil.rmtree(bundle, ignore_errors=True)

    def import_history(self, path, name, default_date=None, group=None):
        identifier, directory = self.create(name, "history", **import_group(group))
        try:
            bundle = directory / "history"
            bundle.mkdir()
            path = Path(path)
            if path.suffix.lower() == ".zip":
                safe_extract(path, bundle)
                candidates = list(bundle.rglob("*.json"))
                named = [p for p in candidates if p.name == "history.json"]
                if len(named) == 1:
                    candidates = named
                if len(candidates) != 1:
                    raise ValueError("History ZIP must contain one JSON file, or a file named history.json")
                history = candidates[0]
            elif path.suffix.lower() == ".json":
                history = bundle / "history.json"
                shutil.copyfile(path, history)
            else:
                raise ValueError("Chat history must be JSON or a ZIP containing JSON and images")
            turns = normalize_history(read_json(history), history.parent, "omni_" + identifier, default_date, bundle)
            dump(directory / "turns.json", turns)
            self.update_info(identifier, status="history_ready", user=turns[0]["speakers"]["user"], dims=DIMS, turns_done=0,
                             total_turns=len(turns), total_images=sum(len(t["user_images"]) + len(t["assistant_images"]) for t in turns))
            return self.info(identifier)
        except Exception:
            shutil.rmtree(directory)
            raise

    def export(self, identifier):
        """A ZIP of the memory folder whose raw pointers are relative to it, importable by any console."""
        directory = self.directory(identifier)
        with self.lock(directory):
            info, memory = read_json(directory / "console.json"), directory / "memory"
            if info["status"] != "ready":
                raise Conflict("Finish ingesting the chat history before exporting this memory")
            target = directory / "exports" / uuid.uuid4().hex / "memory.omni.zip"
            target.parent.mkdir(parents=True)
            with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
                for file in sorted(memory.rglob("*")):
                    if not file.is_file() or file.suffix in (".lock", ".tmp"):
                        continue
                    name = "memory/" + file.relative_to(memory).as_posix()
                    if file.parent.name == "mau_store" and file.suffix == ".jsonl":
                        rows = [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines() if line.strip()]
                        for row in rows:
                            if row.get("raw_pointer"):
                                row["raw_pointer"] = cold_part(row["raw_pointer"])
                        archive.writestr(name, "\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n")
                    else:
                        archive.write(file, name)
                archive.writestr("memory/console-export.json", encode({"format": "omni-simplemem-console-v1", "name": info["name"],
                                                                       "user": info.get("user"), "exported_at": stamp()}))
            return {"path": str(target), "filename": "memory.omni.zip"}

    def job(self, identifier):
        path = self.directory(identifier) / "job.json"
        if not path.is_file():
            return None
        job = read_json(path)
        if job["status"] in ("queued", "running") and job.get("pid"):
            try:
                os.kill(job["pid"], 0)
                proc = Path(f"/proc/{job['pid']}/stat")
                if proc.exists() and proc.read_text().split(")", 1)[1].strip().startswith("Z"):
                    raise ProcessLookupError()
            except ProcessLookupError:
                job.update(status="failed", error="The worker stopped before finishing. You can retry from the saved progress.", finished_at=stamp())
                dump(path, job)
        return job

    def start_job(self, identifier, action, question=None, day=None, images=()):
        if action not in ("ingest", "ask"):
            raise ValueError("Unsupported job")
        directory = self.directory(identifier)
        info = read_json(directory / "console.json")
        if action == "ingest" and not (directory / "turns.json").is_file():
            raise ValueError("This memory has no imported chat history to ingest")
        if action == "ask":
            if not isinstance(question, str) or not (question.strip() or images):
                raise ValueError("Enter a question or attach an image")
            if len(images) > 8:
                raise ValueError("Attach at most 8 images")
            dt.date.fromisoformat(day)
        with self.lock(self.home):
            if action == "ask" and info["status"] != "ready":
                raise Conflict("Finish ingesting the chat history before asking this memory a question")
            for item in self.home.glob("*/job.json"):
                running = self.job(item.parent.name)
                if running and running["status"] in ("queued", "running"):
                    raise Conflict("Another memory job is using the console worker. Wait for it to finish.")
            job = {"id": uuid.uuid4().hex, "memory_id": identifier, "action": action, "status": "queued", "phase": "Starting",
                   "completed": info.get("turns_done", 0) if action == "ingest" else 0,
                   "total": info.get("total_turns", 0) if action == "ingest" else 0,
                   "started_at": stamp(), "question": question, "date": day, "images": []}
            # A question's images are kept with its memory, as in MIRA-MEM's console.
            for upload in images:
                source = Path(upload["path"]).resolve()
                if not source.is_relative_to(self.home / "incoming") or not source.is_file():
                    raise ValueError("Invalid upload location")
                with Image.open(source) as opened:
                    opened.verify()
                target = directory / "chat-images" / (uuid.uuid4().hex + source.suffix.lower())
                target.parent.mkdir(exist_ok=True)
                shutil.move(source, target)
                job["images"].append({"id": "chat_img_" + target.stem[:16], "path": str(target), "name": str(upload.get("name", ""))[:160]})
            try:
                service = self.service()
            except Exception:
                job.update(status="failed", error="Could not start the memory service. Please retry.", finished_at=stamp())
                dump(directory / "job.json", job)
                raise
            job.update(pid=service["pid"], phase="Loading the encoders" if service["status"] == "loading" else "Queued")
            if action == "ingest":
                self.update_info(identifier, status="ingesting")
            dump(directory / "job.json", job)
            return job

    def service_alive(self):
        path = self.home / "service.json"
        state = read_json(path) if path.is_file() else {}
        pid = state.get("pid")
        try:
            return bool(pid and state.get("status") in ("loading", "ready") and b"baselines.omni.web_jobs" in Path(f"/proc/{pid}/cmdline").read_bytes())
        except OSError:
            return False

    def service(self):
        """State of the resident service (baselines.omni.web_jobs), started if it is not running."""
        path = self.home / "service.json"
        if self.service_alive():
            return read_json(path)
        with (self.home / "service.log").open("ab") as log:
            process = subprocess.Popen([sys.executable, "-m", "baselines.omni.web_jobs", str(self.root), str(self.home)],
                stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True, cwd=self.root,
                env={**os.environ, "PYTHONPATH": str(self.root / "src"), "PYTHONUNBUFFERED": "1", "CUDA_VISIBLE_DEVICES": ""})
        for _ in range(100):                    # the service publishes its state before loading the encoders
            time.sleep(0.05)
            state = read_json(path) if path.is_file() else {}
            if state.get("pid") == process.pid:
                return state
        return {"pid": process.pid, "status": "loading"}


def main():
    root = Path(__file__).resolve().parents[3]
    repo = OmniRepository(root)
    try:
        request = json.load(sys.stdin)
        op, identifier = request.get("op"), request.get("memory_id")
        if op == "list":
            result = repo.list()
        elif op in ("import-memory", "import-history"):
            path = Path(request["path"]).resolve()
            if not path.is_relative_to(repo.home / "incoming"):
                raise ValueError("Invalid upload location")
            result = repo.import_memory(path, request["name"]) if op == "import-memory" else repo.import_history(path, request["name"], request.get("date"), request.get("group"))
        elif op == "graph":
            result = repo.structure(identifier)
        elif op == "info":
            result = repo.info(identifier)
        elif op == "asset":
            result = repo.asset(identifier, request["unit_id"])
        elif op == "export":
            result = repo.export(identifier)
        elif op == "job":
            result = repo.job(identifier)
        elif op == "service":
            result = repo.service()
        elif op in ("ingest", "ask"):
            images = request.get("images") or []
            for upload in images:
                if not Path(upload["path"]).resolve().is_relative_to(repo.home / "incoming"):
                    raise ValueError("Invalid upload location")
            result = repo.start_job(identifier, op, request.get("question"), request.get("date"), images)
        else:
            raise ValueError("Unsupported memory operation")
        print(encode({"ok": True, "data": result}))
    except Exception as error:
        status = 409 if isinstance(error, Conflict) else 422 if isinstance(error, (ValueError, KeyError, zipfile.BadZipFile)) else 500
        print(encode({"ok": False, "error": str(error)[:1000], "status": status}))


if __name__ == "__main__":
    main()
