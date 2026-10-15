"""Incremental replay and online QA share the same visibility and commit protocol."""
import copy
import time
from .context import render_extraction, qa_context, qa_parts
from .dataset import user_view, check_source_turn, check_replay_prefix
from .extraction import validate_extraction
from .graph import merge_extraction, repair_coverage
from .prompts import EXTRACTOR, READER
from .util import stable_id, estimate_tokens, round_text
from .answers import parse_answer, ANSWER_PROTOCOL
from .retrieval import RETRIEVAL_VERSION
from .prompts import PLANNER


class MemorySystem:
    def __init__(self, store, gateway, emb, images, retriever, settings):
        self.store, self.gateway, self.emb = store, gateway, emb
        self.images, self.retriever, self.settings = images, retriever, settings

    def _extract(self, cache_id, turns, prompt, manifest):
        """Retry invalid output twice against the same original source, never weaken validation."""
        problem = None
        for attempt in range(3):
            system = EXTRACTOR
            if attempt:
                system += (
                    f"\n\nOUTPUT VALIDATION RETRY {attempt}/2\n"
                    f"The previous response failed validation: {problem}\n"
                    "Extract again from the original CURRENT INTERACTIONS below. Return a complete "
                    "JSON object with entities, facts, visual_mentions and episodes arrays. "
                    "Use only the displayed Q sentence IDs for source_text_id/source_text_ids; "
                    "turn IDs and image IDs are not sentence IDs. Every fact needs two meaningful "
                    "named endpoints with nonempty string name and label; null is not an endpoint. "
                    "Move an action, object or attribute value out of an overlong predicate into "
                    "the object when supported by the source. Preserve every qualification, "
                    "negation and time. Do not invent endpoints or invent facts to satisfy a count. "
                    "Empty arrays are valid when the source supports no items. Use actual named "
                    "speakers, not user/assistant as person names. Check JSON structure and citations "
                    "before returning the complete extraction."
                )
            raw = None
            try:
                raw = self.gateway.complete("extraction", system, prompt)
                extraction = validate_extraction(raw, turns, manifest["allowed_images"], manifest["quote_sources"])
            except ValueError as exc:
                problem = str(exc)
                identifier = stable_id("extraction_attempt", cache_id, system, prompt)
                self.store.put("extraction_attempt", identifier, {
                    "id": identifier, "cache_id": cache_id, "attempt": attempt + 1,
                    "status": "invalid", "error": problem, "raw": raw,
                    "system_prompt": system})
                if attempt == 2:
                    raise ValueError("Extraction failed validation after 3 attempts: " + problem) from exc
                continue
            self.store.put("extraction", cache_id, {"id": cache_id, "raw": raw,
                           "validated": extraction, "attempts": attempt + 1,
                           "system_prompt": system})
            return raw, extraction, attempt + 1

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
            raw, extraction, extraction_attempts = self._extract(cache_id, turns, prompt, manifest)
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
                "validation_issues": extraction["issues"], "extraction_attempts": extraction_attempts,
                "seconds": round(time.perf_counter() - started, 3)})
            # Graph publish precedes descriptor cache refresh. Reconciled on restart.
            for descriptor in graph["image"].values():
                self.store.put("image_cache", descriptor["id"], descriptor)
            return result
        except Exception as exc:
            self.store.put("failure", cache_id, {"id": cache_id, "stage": "flush",
                                               "error_type": type(exc).__name__, "reason": str(exc)[:500]})
            raise

    def prepare(self, current):
        if current.get("scenario", self.store.scenario) != self.store.scenario:
            raise ValueError("Current interaction belongs to another scenario")
        if any(t["ordinal"] >= current["ordinal"] for t in self.store.all("turn")):
            raise ValueError("Current interaction must follow the stored history; "
                             "past queries require a historical graph snapshot.")
        for attachment in current["user_images"]:
            if current.get("evaluation_query"):
                self.images.ensure_query(attachment)
            else:
                self.images.ensure(attachment)
        pending = self.store.pending()
        prepared_key = stable_id("prepared_snapshot_v2", user_view(current),
                                current.get("evaluation_query", False), self.store.revision, pending,
                                RETRIEVAL_VERSION, PLANNER, READER,
                                getattr(self.gateway, "model", None), getattr(self.gateway, "url", None),
                                getattr(self.emb, "version", "unknown"),
                                getattr(getattr(self.emb, "clip", None), "version", None),
                                self.settings.to_dict())
        existing = self.store.get("prepared", prepared_key)
        if existing:
            if existing["query"] != current["user"]:
                raise ValueError("A prepared turn ID cannot change its user message")
            return existing
        trace = self.retriever.retrieve(current, pending)
        trace["qa_context"] = qa_context(current, trace, pending, trace["current_image_views"])
        trace["qa_parts"] = qa_parts(current, trace, pending, trace["current_image_views"])
        self.store.put("prepared", prepared_key, trace, immutable=True)
        return trace

    def append_completed(self, turn, trace):
        previous = self.store.get("turn", turn["id"])
        if previous:
            check_source_turn(previous, turn)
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
        check_replay_prefix(self.store.all("turn"), chosen)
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

