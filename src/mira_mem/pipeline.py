"""Incremental replay and online QA share the same visibility and commit protocol."""
import copy
import time
from .context import render_extraction, qa_context, qa_parts
from .dataset import user_view
from .extraction import validate_extraction
from .graph import merge_extraction, repair_coverage
from .prompts import EXTRACTOR, READER
from .util import stable_id, estimate_tokens, round_text
from .answers import parse_answer, ANSWER_PROTOCOL
from .retrieval import RETRIEVAL_VERSION
from .prompts import PLANNER
from .speakers import check_speakers


class MemorySystem:
    def __init__(self, store, gateway, emb, images, retriever, settings):
        self.store, self.gateway, self.emb = store, gateway, emb
        self.images, self.retriever, self.settings = images, retriever, settings

    def flush(self, reason="explicit"):
        turns = self.store.pending()
        if not turns:
            return None
        cache_id = stable_id("cache", self.store.scenario, [t["id"] for t in turns])
        traces = {t["id"]: self.store.get("trace", t["id"]) for t in turns}
        prompt, manifest = render_extraction(turns, traces, self.store, self.settings)
        manifest.update({"id": cache_id, "prompt": prompt, "system_prompt": EXTRACTOR, "flush_reason": reason})
        self.store.put("prompt", cache_id, manifest)
        started = time.perf_counter()
        try:
            raw = self.gateway.complete("extraction", EXTRACTOR, prompt)
            extraction = validate_extraction(raw, turns, manifest["allowed_images"], manifest["quote_sources"])
            self.store.put("extraction", cache_id, {"id": cache_id, "raw": raw, "validated": extraction})
            graph = self.store.graph()
            for turn in turns:
                for attachment in turn["user_images"] + turn["assistant_images"]:
                    iid = attachment["id"]
                    if iid not in graph["image"]:
                        graph["image"][iid] = copy.deepcopy(self.store.get("image_cache", iid))
            mapping, episode_ids, merges = merge_extraction(graph, extraction, self.emb, self.settings, cache_id)
            coverage = repair_coverage(graph, extraction, mapping, episode_ids, turns, cache_id)
            descriptions = [graph["episode"][eid]["description"] for eid in episode_ids]
            for eid, vector in zip(episode_ids, self.emb.text(descriptions)):
                graph["episode"][eid]["vector"] = vector.tolist()
            for mention in extraction["visual_mentions"]:
                self.images.align(graph, mention, mapping[mention["entity_id"]], cache_id)
            result = self.store.commit_graph(graph, cache_id, turns, {
                "reason": reason, "estimated_cache_tokens": sum(estimate_tokens(round_text(t)) for t in turns),
                "prompt_manifest": {k: v for k, v in manifest.items() if k not in ("prompt", "system_prompt")},
                "entity_mapping": mapping, "entity_merges": merges, "coverage": coverage,
                "validation_issues": extraction["issues"], "seconds": round(time.perf_counter() - started, 3)})
            # Graph publish precedes descriptor cache refresh. Reconciled on restart.
            for descriptor in graph["image"].values():
                self.store.put("image_cache", descriptor["id"], descriptor)
            return result
        except Exception as exc:
            self.store.put("failure", cache_id, {"id": cache_id, "stage": "flush",
                                               "error_type": type(exc).__name__, "reason": str(exc)[:500]})
            raise

    def prepare(self, current):
        for attachment in current["user_images"]:
            if current.get("evaluation_query"):
                self.images.ensure_query(attachment)
            else:
                self.images.ensure(attachment)
        prepared_key = stable_id("prepared", current["id"], RETRIEVAL_VERSION, PLANNER, READER,
                                getattr(self.emb, "version", "unknown"), self.settings.to_dict(), current.get("speakers"))
        existing = self.store.get("prepared", prepared_key)
        if existing:
            if existing["query"] != current["user"]:
                raise ValueError("A prepared turn ID cannot change its user message")
            return existing
        pending = self.store.pending()
        trace = self.retriever.retrieve(current, pending)
        trace["qa_context"] = qa_context(current, trace, pending, trace["current_image_views"])
        trace["qa_parts"] = qa_parts(current, trace, pending, trace["current_image_views"])
        self.store.put("prepared", prepared_key, trace, immutable=True)
        return trace

    def append_completed(self, turn, trace):
        if self.store.get("turn", turn["id"]):
            return
        for attachment in turn["assistant_images"]:
            self.images.ensure(attachment)
        turn = copy.deepcopy(turn)
        turn["image_views"] = self.images.visible([a["id"] for a in turn["user_images"] + turn["assistant_images"]])
        pending = self.store.pending()
        reasons = []
        if pending:
            if sum(estimate_tokens(round_text(p)) for p in pending + [turn]) > self.settings.cache_tokens:
                reasons.append("capacity")
            recent = pending[-self.settings.topic_window:]
            vectors = self.emb.text([round_text(turn)] + [round_text(p) for p in recent])
            if float((vectors[1:] @ vectors[0]).max()) < self.settings.topic_threshold:
                reasons.append("topic")
            if turn["session_id"] != pending[-1]["session_id"]:
                reasons.append("session_boundary")
        if reasons:
            self.flush("+".join(reasons))
        self.store.append_turn(turn, trace)
        if sum(estimate_tokens(round_text(p)) for p in self.store.pending()) >= self.settings.cache_tokens:
            self.flush("capacity")

    def replay(self, turns, limit=None, finish=True, progress=None):
        chosen = turns[:limit] if limit is not None else turns
        for turn in chosen:
            previous = self.store.get("turn", turn["id"])
            if previous:
                check_speakers(previous, turn)
        completed = {t["id"] for t in self.store.all("turn")}
        if completed and not completed <= {t["id"] for t in chosen}:
            raise ValueError("Requested replay prefix excludes already processed turns")
        # Complete any interrupted flush before reading a later interaction.
        failures = self.store.all("failure")
        if self.store.pending() and failures and not self.store.get("commit", failures[-1]["id"]):
            self.flush("resume_failed_flush")
        for turn in chosen:
            if self.store.get("turn", turn["id"]):
                continue
            current = user_view(turn)
            trace = self.prepare(current)
            self.append_completed(turn, trace)
            if progress:
                progress({"turn": turn["id"], "revision": self.store.revision,
                          "facts_retrieved": len(trace["facts"]), "visual_hits": len(trace["visual_hits"]),
                          "pending_rounds": len(self.store.pending()), "retrieval_seconds": trace["seconds"]})
        if finish:
            self.flush("replay_end")

    def answer(self, current, persist=False):
        trace = self.prepare(current)
        raw = self.gateway.complete("reader", READER, trace["qa_parts"], json_output=False)
        # Save even malformed output before parsing; never retry with another LLM call.
        record = {"id": current["id"], "raw_output": raw, "protocol": ANSWER_PROTOCOL}
        self.store.put("reader_output", current["id"], record)
        answer = parse_answer(raw)
        trace = {**trace, "reader_output": raw, "parsed_answer": answer, "answer_protocol": ANSWER_PROTOCOL}
        if persist:
            turn = {**current, "assistant": raw, "assistant_images": []}
            self.append_completed(turn, trace)
        return answer, trace

