"""Deterministic integrity checks; these are not semantic accuracy scores."""
from collections import Counter, defaultdict
from .util import quote_spans, write_json
from .speakers import dialogue_message, speaker_name
from .context import QA_CONTEXT_VERSION, message_text
from .invariants import fact_support_errors, fact_supported_entity_ids


def audit_store(store):
    errors = []
    turns = {t["id"]: t for t in store.all("turn")}
    traces = store.all("trace")
    graph = store.graph()
    errors.extend(fact_support_errors(graph))
    for trace in traces:
        current = turns[trace["id"]]
        pi = trace["planner_input"]
        if isinstance(pi, list):
            text = [p["text"] for p in pi if p["type"] == "text"]
            marker = f"CURRENT INTERACTION {current['id']} "
            start = next((i for i, t in enumerate(text) if t.startswith(marker)), len(text))
            current_text = text[start:]
            expected = message_text(dialogue_message(current, "user"), current["user_images"])
            forbidden = [f"ASSISTANT ({current['id']}:assistant):"]
            if current.get("speakers"):
                forbidden.append(speaker_name(current, "assistant") + ":")
                if trace.get("speakers") != current["speakers"]:
                    errors.append({"kind": "speaker_identity", "turn": current["id"]})
            if (expected not in current_text or
                any(t.startswith(tuple(forbidden)) for t in current_text)):
                errors.append({"kind": "current_answer_visibility", "turn": current["id"]})
            image_ids = [p.get("image_id") for p in pi if p["type"] == "image"]
            if image_ids != [a["id"] for a in current["user_images"]]:
                errors.append({"kind": "planner_image_scope", "turn": current["id"]})
            previous_rows = [{"id": tid} for tid in trace["pending_turn_ids"]]
        else:
            if pi["current_user"] != current["user"] or "assistant" in pi:
                errors.append({"kind": "current_answer_visibility", "turn": current["id"]})
            previous_rows = pi["pending_interactions"]
        for previous in previous_rows:
            if previous["id"] not in turns or turns[previous["id"]]["ordinal"] >= current["ordinal"]:
                errors.append({"kind": "future_pending", "turn": current["id"]})
        echo = trace.get("echo") or {}
        for snippet in trace["background"] + echo.get("background", []):
            if snippet["turn_id"] not in turns or turns[snippet["turn_id"]]["ordinal"] >= current["ordinal"]:
                errors.append({"kind": "future_background", "turn": current["id"]})
            if snippet["turn_id"] not in turns:
                continue
            for m in snippet["messages"]:
                original = turns[snippet["turn_id"]][m["role"]]
                lo, hi = m["span"]
                if original[lo:hi] != m["text"]:
                    errors.append({"kind": "modified_snippet", "turn": current["id"]})
        context_version = trace.get("qa_context_version")
        if context_version is None:  # Historic traces used unconditional cache injection.
            for pid in trace["pending_turn_ids"]:
                if turns[pid]["user"] not in trace["qa_context"] or turns[pid]["assistant"] not in trace["qa_context"]:
                    errors.append({"kind": "missing_pending_qa", "turn": current["id"], "pending": pid})
        elif context_version != QA_CONTEXT_VERSION:
            errors.append({"kind": "unknown_qa_context_version", "turn": current["id"]})
        # Only an answered turn with echo_enabled may execute ECHO, and only for the route it requested;
        # without seeds ECHO falls back to the fact branch.
        executed = trace["executed_route"]
        if trace["echo_called"] != (executed != "fact") or (
                executed != "fact" and (executed != trace["requested_route"] or echo.get("status") != "ok")):
            errors.append({"kind": "route_execution", "turn": current["id"]})
        if executed == "context" and (trace["facts"] or trace["visual_hits"]):
            errors.append({"kind": "context_route_fact_evidence", "turn": current["id"]})
    evidence_count = 0
    for fact in graph["fact"].values():
        if fact["subject_id"] not in graph["entity"] or fact["object_id"] not in graph["entity"]:
            errors.append({"kind": "dangling_fact", "fact": fact["id"]})
        for ev in fact["evidence"]:
            evidence_count += 1
            turn = turns.get(ev["source_turn_id"])
            if not turn or ev["source_message_id"] != f"{turn['id']}:{ev['speaker']}" or not quote_spans(turn[ev["speaker"]], ev["source_quote"]):
                errors.append({"kind": "invalid_fact_source", "fact": fact["id"]})
            elif ev.get("speaker_name") and ev["speaker_name"] != speaker_name(turn, ev["speaker"]):
                errors.append({"kind": "invalid_fact_speaker", "fact": fact["id"]})
    for link in graph["alignment"].values():
        image = graph["image"].get(link["image_id"], {})
        if link["entity_id"] not in graph["entity"] or link["crop_id"] not in {c["id"] for c in image.get("crops", [])}:
            errors.append({"kind": "dangling_alignment", "alignment": link["id"]})
    for image in graph["image"].values():
        crops = {c["id"]: c for c in image["crops"]}
        for crop in crops.values():
            current, seen = crop, set()
            while current["parent_id"] != image["root_id"]:
                if current["id"] in seen or current["parent_id"] not in crops:
                    errors.append({"kind": "invalid_crop_tree", "crop": crop["id"]})
                    break
                seen.add(current["id"])
                current = crops[current["parent_id"]]
    call_types = Counter()
    usage = defaultdict(int)
    for call in store.call_log():
        call_types[call["kind"]] += 1
        for k in ("prompt_tokens", "completion_tokens", "total_tokens"):
            usage[k] += call.get("usage", {}).get(k, 0)
    commits = store.all("commit")
    validation_issues = Counter(issue["kind"] for commit in commits
                                for issue in commit.get("validation_issues", []))
    coverage = {k: sum(c["coverage"][k] for c in commits)
                for k in ("target_memberships", "llm_covered", "vote_added", "fallback_added")}
    merge_examples = [m for c in commits for m in c["entity_merges"] if m["similarity"] is not None and not m["exact"]]
    decisions = list(graph["decision"].values())
    report = {"scenario": store.scenario, "revision": store.revision, "completed_rounds": len(turns),
              "sessions": sorted({t["session_id"] for t in turns.values()}), "retrieval_traces": len(traces),
              "pending_rounds": len(store.pending()), "counts": {k: len(v) for k, v in graph.items()},
              "crops": sum(len(d["crops"]) for d in graph["image"].values()),
              "fact_evidence_records": evidence_count, "integrity_errors": errors,
              "fact_supported_entities": len(fact_supported_entity_ids(graph)),
              "validation_issues": dict(validation_issues),
              "coverage": coverage, "call_counts": dict(call_types), "usage": dict(usage),
              "alignment_status": dict(Counter(d["status"] for d in decisions)),
              "historical_alignment_decisions": sum(d.get("historical_image", False) for d in decisions),
              "accepted_historical_alignments": sum(d.get("historical_image", False) and d["status"] == "accepted" for d in decisions),
              "reused_crop_decisions": sum(bool(d.get("reused_crop_ids")) for d in decisions),
              "approximate_entity_merges": merge_examples, "runtime": store.meta("runtime", {}),
              "settings": store.meta("settings", {}),
              "note": "Integrity and execution metrics only; no claim of benchmark accuracy."}
    write_json(store.directory / "audit.json", report)
    return report

