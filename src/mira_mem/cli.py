import argparse
import fcntl
import json
import os
from pathlib import Path
from .config import Settings, select_gpu
from .dataset import load_scenario
from .store import Store
from .util import write_json, stable_id


def main():
    parser = argparse.ArgumentParser(description="MIRA-MEM incremental multimodal memory")
    parser.add_argument("command", choices=["replay", "ask", "inspect"])
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--scenario", default="Dog_Behavior_Research_Academic_Life")
    parser.add_argument("--output", type=Path, default=Path("runs/dog_gpu4"))
    parser.add_argument("--gpu", type=int, default=4, choices=[4])
    parser.add_argument("--limit", type=int)
    parser.add_argument("--no-final-flush", action="store_true")
    parser.add_argument("--question")
    parser.add_argument("--date", default=None)
    parser.add_argument("--persist", action="store_true", help="Append the generated answer as an actual interaction")
    parser.add_argument("--settings", type=Path)
    args = parser.parse_args()
    root = args.root.resolve()
    output = args.output if args.output.is_absolute() else root / args.output
    output.mkdir(parents=True, exist_ok=True)
    lock = (output / "writer.lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit("This memory already has an active writer.")
    store = Store(output, args.scenario)
    from .audit import audit_store
    if args.command == "inspect":
        print(json.dumps(audit_store(store), indent=2))
        return
    previous_settings = store.meta("settings")
    values = json.loads(args.settings.read_text()) if args.settings else previous_settings or {}
    settings = Settings(**values)
    if previous_settings and previous_settings != settings.to_dict() and store.all("turn"):
        raise SystemExit("Settings changed for an existing memory; use a separate output directory.")
    store.set_meta("settings", settings.to_dict())
    gpu = select_gpu(args.gpu)
    from .llm import Gateway
    from .embedding import LongCLIP
    from .vision import SAM3, ImageManager
    from .retrieval import Retriever
    from .pipeline import MemorySystem
    import torch
    torch.set_num_threads(4)
    if torch.cuda.device_count() != 1:
        raise SystemExit("GPU isolation failed.")
    store.set_meta("runtime", {**store.meta("runtime", {}), "gpu": gpu, "pid": os.getpid(),
                              "embedding": "Long-CLIP-B (both text and image towers)",
                              "torch_version": torch.__version__, "visible_device_count": torch.cuda.device_count()})
    gateway = Gateway(root / "llm.json", store, settings.enable_thinking)
    emb = LongCLIP(root / "models/LongCLIP-B/longclip-B.pt", store)
    sam = SAM3(root / "models/SAM3/sam3.pt", settings)
    images = ImageManager(store, gateway, emb, sam, settings)
    # Reconcile graph descriptors after any interruption following atomic publish.
    for descriptor in store.all("image"):
        store.put("image_cache", descriptor["id"], descriptor)
    retriever = Retriever(store, gateway, emb, images, settings)
    memory = MemorySystem(store, gateway, emb, images, retriever, settings)
    try:
        if args.command == "replay":
            turns = load_scenario(root / "data/MemGallery", args.scenario)
            memory.replay(turns, args.limit, finish=not args.no_final_flush,
                          progress=lambda event: print(json.dumps(event), flush=True))
        else:
            if not args.question:
                raise SystemExit("--question is required for ask")
            previous = store.all("turn")
            day = args.date or (previous[-1]["date"] if previous else "2026-10-14")
            identifier = stable_id("query", args.question, store.revision, day, len(previous))
            current = {"id": identifier, "key": f"{args.scenario}::{identifier}", "scenario": args.scenario,
                       "session_id": "application", "date": day, "date_precision": "day",
                       "user": args.question, "user_images": [], "source_file": None,
                       "ordinal": max((t["ordinal"] for t in previous), default=-1) + 1}
            answer, trace = memory.answer(current, persist=args.persist)
            result = {"question": args.question, "answer": answer, "trace": trace}
            write_json(output / "queries" / (identifier + ".json"), result)
            print(json.dumps(result, indent=2), flush=True)
    finally:
        runtime = store.meta("runtime", {})
        runtime.update({"peak_allocated_bytes": torch.cuda.max_memory_allocated(0),
                        "peak_reserved_bytes": torch.cuda.max_memory_reserved(0),
                        "embedding_stats_last_process": emb.stats, "sam_stats_last_process": sam.stats,
                        "image_stats_last_process": images.stats})
        store.set_meta("runtime", runtime)
        report = audit_store(store)
        print(json.dumps({"audit": str(output / "audit.json"), "completed_rounds": report["completed_rounds"],
                          "counts": report["counts"], "integrity_errors": report["integrity_errors"],
                          "call_counts": report["call_counts"], "usage": report["usage"]}), flush=True)


if __name__ == "__main__":
    main()

