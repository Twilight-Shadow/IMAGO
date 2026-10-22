"""Build Omni-SimpleMem memories of MemGallery scenarios with MIRA-MEM's models (python -m baselines.omni.build).

Each turn becomes one text memory "<user name>: ...\\nAssistant: ..." in its dialogue session, tagged with
its date and turn ID; text and images are added with force=True, so no dialogue turn or photo is dropped as
redundant.
The memory is saved after every turn and progress.json records it, so a stopped build resumes there.
--all runs every scenario in its own memory-capped process, largest first.
"""
import argparse
import fcntl
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import ROOT, MiraModels, open_memory

DATASET = ROOT / "data/MemGallery"


def stamp():
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def dump(path, value):
    tmp = path.with_name(f"{path.name}.{uuid.uuid4().hex}.tmp")
    tmp.write_text(json.dumps(value, indent=1, ensure_ascii=False))
    tmp.replace(path)


def build(scenario, out_dir, device="cpu"):
    from mira_mem.dataset import load_scenario
    out = Path(out_dir) / scenario
    out.mkdir(parents=True, exist_ok=True)
    lock = (out / "build.lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit(f"{scenario} is already being built")
    path = out / "progress.json"
    progress = json.loads(path.read_text()) if path.is_file() else {"turns_done": 0, "images": 0, "started": stamp()}
    turns = load_scenario(DATASET, scenario)
    name = json.loads((DATASET / f"data/dialog/{scenario}.json").read_text())["character_profile"]["name"]
    memory = open_memory(out / "memory", MiraModels.load(out / "mira_vectors.sqlite3", device=device))
    texts, visuals = memory.vector_store._text_store, memory.vector_store._visual_store
    start = time.time()
    for i in range(progress["turns_done"], len(turns)):
        turn = turns[i]
        tags = [f"session_id:{turn['session_id']}", f"timestamp:{turn['date']}", f"dialogue_id:{turn['id']}"]
        images = turn["user_images"] + turn["assistant_images"]
        before = texts.size()
        # The text carries its images' ids, as Omni-SimpleMem's add_multimodal() and Mem-Gallery adapter store a turn.
        memory.add_text(f"{name}: {turn['user']}\nAssistant: {turn['assistant']}", session_id=turn["session_id"],
                        tags=tags + [f"image_id:{image['id']}" for image in images], force=True)
        # Omni-SimpleMem logs and swallows API failures; a memory without its vector would be unretrievable.
        if texts.size() <= before:
            raise RuntimeError(f"{turn['id']}: text memory stored without an embedding")
        for image in images:
            before = visuals.size()
            memory.add_image(image["path"], session_id=turn["session_id"], tags=tags + [f"image_id:{image['id']}"], force=True)
            if visuals.size() <= before:
                raise RuntimeError(f"{image['id']}: image memory stored without an embedding")
            progress["images"] += 1
        memory.save()
        progress.update(turns_done=i + 1, total_turns=len(turns), updated=stamp())
        dump(path, progress)
        print(json.dumps({"turn": turn["id"], "done": i + 1, "total": len(turns),
                          "seconds": round(time.time() - start, 1)}), flush=True)
    memory.close()
    progress.update(status="completed", finished=stamp())
    dump(path, progress)


def tag_turn_images(memory_dir):
    """Give each turn's text unit the ids of the images sent with it, as build() stores a turn. Tags are not
    indexed, so retrieval is not affected."""
    files = sorted((Path(memory_dir) / "index/mau_store").glob("mau_*.jsonl"))
    rows = {f: [json.loads(line) for line in f.read_text().splitlines() if line.strip()] for f in files}
    turn = lambda unit: next((t for t in unit["metadata"]["tags"] if t.startswith("dialogue_id:")), None)
    images = {}
    for unit in (u for f in files for u in rows[f] if u["modality_type"] == "visual" and turn(u)):
        images.setdefault(turn(unit), []).extend(t for t in unit["metadata"]["tags"] if t.startswith("image_id:"))
    tagged = 0
    for f in files:
        changed = False
        for unit in rows[f]:
            if unit["modality_type"] != "text" or not turn(unit):
                continue
            missing = [t for t in images.get(turn(unit), []) if t not in unit["metadata"]["tags"]]
            if missing:
                unit["metadata"]["tags"] += missing
                tagged, changed = tagged + 1, True
        if changed:
            dump_lines = "".join(json.dumps(u, ensure_ascii=False) + "\n" for u in rows[f])
            tmp = f.with_name(f"{f.name}.{uuid.uuid4().hex}.tmp")
            tmp.write_text(dump_lines)
            tmp.replace(f)
    return tagged


def rebuild_graph(scenario, out_dir, device="cpu"):
    """Re-extract a finished memory's knowledge graph from its stored units, as ingestion does, into the
    memory's own directory."""
    out = Path(out_dir) / scenario
    lock = (out / "build.lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit(f"{scenario} is already being built")
    path = out / "progress.json"
    progress = json.loads(path.read_text())
    if progress.get("status") != "completed":
        raise SystemExit(f"{scenario}: build its memory first")
    done = progress.get("graph_done", 0)
    if not done:                                       # a rebuild starts from an empty graph
        shutil.rmtree(out / "memory/index/knowledge_graph", ignore_errors=True)
    memory = open_memory(out / "memory", MiraModels.load(out / "mira_vectors.sqlite3", device=device))
    units_ = sorted(memory.mau_store.iter_all(), key=lambda mau: (mau.timestamp, mau.id))
    start = time.time()
    for i in range(done, len(units_)):
        try:                                           # as ingestion does: a unit's failed extraction is skipped
            entities, relations = memory.entity_extractor.extract(units_[i])
            for entity in entities:
                memory.knowledge_graph.add_extracted_entity(entity)
            for relation in relations:
                memory.knowledge_graph.add_extracted_relation(relation)
        except Exception as error:
            print(json.dumps({"unit": units_[i].id, "error": f"{type(error).__name__}: {error}"}), flush=True)
        if (i + 1) % 50 == 0 or i + 1 == len(units_):
            memory.knowledge_graph.save()
            progress.update(graph_done=i + 1, graph_units=len(units_), updated=stamp())
            dump(path, progress)
            print(json.dumps({"graph_units": i + 1, "total": len(units_), "seconds": round(time.time() - start, 1)}), flush=True)
    progress.update(graph="completed", graph_finished=stamp())
    dump(path, progress)


def units(scenario):
    doc = json.loads((DATASET / f"data/dialog/{scenario}.json").read_text())
    rounds = [t for s in doc["multi_session_dialogues"] for t in s["dialogues"]]
    return len(rounds) + sum(len(t.get("image_id") or []) for t in rounds)


def available_gb():
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable"):
            return int(line.split()[1]) / 1048576
    return 0.0


def builders():
    """Scenarios that have a live build process (also one a previous runner started)."""
    found = set()
    for cmdline in Path("/proc").glob("[0-9]*/cmdline"):
        try:
            args = cmdline.read_bytes().split(b"\0")
        except OSError:
            continue
        if b"baselines.omni.build" in args and b"--scenario" in args:
            found.add(args[args.index(b"--scenario") + 1].decode())
    return found


def build_all(out_dir, workers, mem_cap, min_free_gb, graph=False):
    out = Path(out_dir)
    (out / "logs").mkdir(parents=True, exist_ok=True)
    scenarios = sorted((p.stem for p in (DATASET / "data/dialog").glob("*.json")), key=units, reverse=True)
    status_path = out / ("graph_status.json" if graph else "status.json")
    status = json.loads(status_path.read_text()) if status_path.is_file() else {}
    guard, starting = threading.Lock(), threading.Lock()

    def record(scenario, **values):
        with guard:
            status[scenario] = {**status.get(scenario, {}), **values}
            dump(status_path, status)

    def completed(scenario):
        progress = out / scenario / "progress.json"
        state = json.loads(progress.read_text()) if progress.is_file() else {}
        return state.get("graph" if graph else "status") == "completed"

    def run(scenario):
        try:
            return scenario, launch(scenario)
        except Exception as error:                     # one scenario's failure must not stop the others
            record(scenario, status=f"failed ({type(error).__name__}: {error})", finished=stamp())
            return scenario, status[scenario]["status"]

    def launch(scenario):
        while True:
            while scenario in builders():              # being built by another process (an earlier runner's)
                record(scenario, status="running (other process)")
                time.sleep(30)
            if completed(scenario):
                record(scenario, status="completed")
                return "completed"
            with starting:                             # at most `workers` builds alive, any runner's included
                while len(builders()) >= workers or available_gb() < min_free_gb:
                    time.sleep(15)
                if scenario in builders():
                    continue
                record(scenario, status="running", started=stamp(), units=units(scenario))
                process = start(scenario)
                while scenario not in builders() and process.poll() is None:
                    time.sleep(0.5)
            code = process.wait()
            if code and scenario in builders():          # lost a start race; wait for the other build
                continue
            state = "completed" if code == 0 and completed(scenario) else f"failed (exit {code})"
            record(scenario, status=state, finished=stamp())
            return state

    def start(scenario):
        env = {**os.environ, "CUDA_VISIBLE_DEVICES": "", "OMP_NUM_THREADS": "2", "MKL_NUM_THREADS": "2",
               "OPENBLAS_NUM_THREADS": "2", "PYTHONPATH": str(ROOT / "src"), "PYTHONUNBUFFERED": "1"}
        command = ["systemd-run", "--user", "--scope", "--quiet", "-p", f"MemoryMax={mem_cap}", "-p", "MemorySwapMax=0",
                   sys.executable, "-m", "baselines.omni.build", "--scenario", scenario, "--out", str(out)] + (["--graph"] if graph else [])
        with (out / "logs" / f"{scenario}{'.graph' if graph else ''}.log").open("a") as log:
            return subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, env=env, cwd=ROOT)

    print(f"{len(scenarios)} scenarios, {sum(map(units, scenarios))} turns+images, {workers} at a time", flush=True)
    with ThreadPoolExecutor(len(scenarios)) as pool:      # waiting threads are cheap; builders() caps the work
        for scenario, state in pool.map(run, scenarios):
            print(stamp(), state, scenario, flush=True)


def main():
    parser = argparse.ArgumentParser(prog="python -m baselines.omni.build")
    parser.add_argument("--out", type=Path, required=True)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--scenario")
    target.add_argument("--all", action="store_true")
    parser.add_argument("--workers", type=int, default=10)
    parser.add_argument("--mem-cap", default="6G")
    parser.add_argument("--min-free-gb", type=float, default=40)
    parser.add_argument("--graph", action="store_true", help="rebuild finished memories' knowledge graphs")
    args = parser.parse_args()
    if args.all:
        build_all(args.out, args.workers, args.mem_cap, args.min_free_gb, args.graph)
    elif args.graph:
        rebuild_graph(args.scenario, args.out)
    else:
        build(args.scenario, args.out)


if __name__ == "__main__":
    main()
