"""Prepared Baking seeds and independent working copies for each demo import."""
import contextlib
from concurrent.futures import ThreadPoolExecutor
import fcntl
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import uuid

SCENARIO = "Baking_Dessert_Daily_Life_Skill"
ARCHIVE_NAME = SCENARIO + ".zip"
STAGES = ["Resolve format", "Replay history", "Train community model", "Preparing for chat"]


def visible(info):
    return info.get("name") == SCENARIO or info.get("scenario") == SCENARIO


def _active(root):
    path = Path(root) / "runs/demo-active.json"
    return json.loads(path.read_text()) if path.is_file() else None


def demo_list(repo):
    """Expose only the current demo, while keeping older copies on disk."""
    active = _active(repo.root) if hasattr(repo, "root") else None
    if active:
        method = getattr(repo, "method", "mira")
        identifier = active["ids"].get(method)
        return [repo.info(identifier)] if identifier else []
    return [info for info in repo.list() if visible(info)]


def _repositories(root):
    from .web_memory import Repository
    from baselines.web_memory import BaselineRepository, METHODS
    return {"mira": Repository(root), **{method: BaselineRepository(root, method) for method in METHODS}}


def _describe(root, ids=None):
    infos = {}
    for method, repo in _repositories(root).items():
        candidates = [repo.info(ids[method])] if ids else demo_list(repo)
        candidates = [info for info in candidates if info.get("status") == "ready"]
        if len(candidates) != 1:
            raise ValueError(f"The prepared Baking memory is unavailable or ambiguous ({method})")
        infos[method] = candidates[0]
    return {"scenario": SCENARIO, "archive_name": ARCHIVE_NAME, "simulated": True,
            "stages": STAGES, "stage_duration_ms": 2500,
            "mira": infos.pop("mira"), "baselines": infos}


def demo_memories(root):
    """Read the currently selected demo without resetting or copying it."""
    return _describe(root)


def _rewrite_files(directory, mapping):
    """Rebase native paths, including MMA's extensionless .mma/config database settings."""
    for path in directory.rglob("*"):
        if not path.is_file() or (path.suffix not in (".json", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".conf", ".cfg") and path.name != "config"):
            continue
        text = path.read_text(encoding="utf-8")
        updated = text
        for old, new in mapping.items():
            updated = updated.replace(old, new)
        if updated != text:
            path.write_text(updated, encoding="utf-8")
    for path in directory.rglob("*"):
        if not path.is_file() or path.suffix not in (".db", ".sqlite3", ".sqlite"):
            continue
        with path.open("rb") as handle:
            if handle.read(16) != b"SQLite format 3\x00":
                continue
        with contextlib.closing(sqlite3.connect(path)) as db:
            # Binary native vector indices are copied verbatim. Only textual paths
            # are changed; no native embeddings or record identifiers are rebuilt.
            tables = [row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
            for table in tables:
                quoted = '"' + table.replace('"', '""') + '"'
                for column in db.execute(f"PRAGMA table_info({quoted})").fetchall():
                    if not any(kind in column[2].upper() for kind in ("TEXT", "CHAR", "JSON")):
                        continue
                    field = '"' + column[1].replace('"', '""') + '"'
                    for old, new in mapping.items():
                        db.execute(f"UPDATE {quoted} SET {field}=replace({field},?,?) WHERE typeof({field})='text' AND instr({field},?)>0", (old, new, old))
            db.commit()


def _memos(root, operation, snapshot, user_id):
    """Use VisualMem's installed Postgres driver, without loading any model."""
    command = [str(Path(root) / ".venvs/visualmem/bin/python"), "-m", "baselines.demo_memos"]
    result = subprocess.run(command, input=json.dumps({"root": str(root), "op": operation,
                            "snapshot": str(snapshot), "user_id": user_id}), text=True,
                            capture_output=True, timeout=60, cwd=root,
                            env={**os.environ, "PYTHONPATH": str(Path(root) / "src")})
    if result.returncode:
        raise RuntimeError("Could not prepare the independent VisualMem text store")


def _copy_template(method, template, destination, identifier, session):
    from .web_memory import dump, stamp
    source = Path(template["path"]).resolve()
    shutil.copytree(source, destination, ignore=shutil.ignore_patterns("*.lock", "*-wal", "*-shm", "*.tmp"))
    for copied in [destination, *destination.rglob("*")]:
        copied.chmod(copied.stat().st_mode | 0o200)
    mapping = {str(source): str(destination)}
    mapping.update({str(old): str(destination) for old in template.get("path_aliases", [])})
    _rewrite_files(destination, mapping)
    manifest = json.loads((destination / "console.json").read_text())
    manifest.update(id=identifier, name=SCENARIO, source="demo-copy", status="ready",
                    created_at=stamp(), updated_at=stamp(), demo_session=session,
                    demo_path_aliases=list(mapping))
    if method == "visualmem":
        manifest["visual_store_user_id"] = template["visual_store_user_id"]
    for name in ("job.json", "ingest.json", "update.json", "insights.json", "prepare.json"):
        (destination / name).unlink(missing_ok=True)
    dump(destination / "console.json", manifest)


def open_demo(root):
    """Create all five working copies, then atomically publish the new import.

    Never copy from the active demo. Failed imports leave the previous selection
    intact; cleanup touches only directories and namespaces created by this call.
    """
    from .web_memory import dump, stamp
    root = Path(root).resolve()
    runs = root / "runs"
    runs.mkdir(exist_ok=True)
    with (runs / "demo-import.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        seed_path = runs / "demo-seed.json"
        if not seed_path.is_file():
            raise ValueError("The original demo seed has not been prepared")
        seed = json.loads(seed_path.read_text())
        repos = _repositories(root)
        if set(seed.get("templates", {})) != set(repos):
            raise ValueError("The demo seed must contain all five methods")
        for method, template in seed["templates"].items():
            if not (Path(template["path"]) / "console.json").is_file():
                raise ValueError(f"Original {method} seed is missing")
        session = uuid.uuid4().hex
        storage = Path(seed["sessions_root"]).resolve()
        storage.mkdir(parents=True, exist_ok=True)
        workspace = storage / session
        workspace.mkdir()
        ids, links, text_user = {}, [], None
        try:
            # Copies and the remote text namespace are independent work. Join
            # every task before publishing, and before cleaning up any failure.
            ids = {method: uuid.uuid4().hex for method in repos}
            candidate_user = "visualmem_" + ids["visualmem"]
            with ThreadPoolExecutor(max_workers=len(repos) + 1) as pool:
                text_copy = pool.submit(_memos, root, "clone", seed["memos_snapshot"], candidate_user)
                copies = [pool.submit(_copy_template, method, seed["templates"][method], workspace / method,
                                      ids[method], session) for method in repos]
                text_copy.result()
                text_user = candidate_user
                for copied in copies:
                    copied.result()
            for method, repo in repos.items():
                link = repo.home / ids[method]
                link.symlink_to(workspace / method, target_is_directory=True)
                links.append(link)
            result = _describe(root, ids)
            dump(runs / "demo-active.json", {"session": session, "ids": ids, "created_at": stamp()})
            return result
        except BaseException:
            if text_user:
                with contextlib.suppress(Exception):
                    _memos(root, "discard", seed["memos_snapshot"], text_user)
            for link in links:
                link.unlink(missing_ok=True)
            shutil.rmtree(workspace)
            raise
