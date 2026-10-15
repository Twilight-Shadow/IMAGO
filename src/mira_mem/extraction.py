"""Schema and provenance checks. Invalid claims are recorded and never accepted as facts."""
import copy
from .semantics import semantic_key, supported_assertion
from datetime import date
from .dataset import evidence_message
from .util import quote_spans, normalize
from .temporal import date_bounds
from .speakers import speaker_name


def validate_extraction(raw, turns, allowed, quote_sources=None):
    if not isinstance(raw, dict):
        raise ValueError("Extraction must be a JSON object with four arrays")
    for name in ("entities", "facts", "visual_mentions", "episodes"):
        if not isinstance(raw.get(name), list):
            raise ValueError(f"Missing extraction array: {name}")
    turn_map = {t["id"]: t for t in turns}
    raw = copy.deepcopy(raw)
    inline_entities = set()
    # Inline named endpoints avoid dangling model-generated entity IDs. Only
    # explicit model-provided names/types with a valid current source are added.
    for fact in raw["facts"]:
        if not isinstance(fact, dict) or fact.get("source_text_id") not in (quote_sources or {}):
            continue
        for field in ("subject", "object"):
            endpoint = fact.get(field)
            if not isinstance(endpoint, dict) or not all(isinstance(endpoint.get(k), str) and endpoint[k].strip()
                                                       for k in ("name", "label")):
                continue
            existing = next((e for e in raw["entities"] if isinstance(e, dict)
                             and normalize(e.get("name", "")) == normalize(endpoint["name"])
                             and normalize(e.get("label", "")) == normalize(endpoint["label"])), None)
            if existing is None:
                ids = {e.get("id") for e in raw["entities"] if isinstance(e, dict)}
                index = len(ids)
                while f"inline_{index}" in ids:
                    index += 1
                existing = {**endpoint, "id": f"inline_{index}", "source_text_ids": []}
                raw["entities"].append(existing)
                inline_entities.add(existing["id"])
            existing.setdefault("source_text_ids", []).append(fact["source_text_id"])
            fact[field + "_id"] = existing["id"]
    # A role-qualified message ID has an unambiguous parent turn. This is syntax
    # normalization only; quotes and entity identities are never guessed.
    def turn_id(value):
        if isinstance(value, str) and value not in turn_map and value.rsplit(":", 1)[-1] in ("user", "assistant"):
            parent = value.rsplit(":", 1)[0]
            if parent in turn_map:
                return parent
        return value
    for kind in ("entities", "episodes"):
        for row in raw[kind]:
            if isinstance(row, dict) and "source_text_ids" in row:
                refs = row["source_text_ids"]
                if isinstance(refs, list) and refs and all(q in (quote_sources or {}) for q in refs):
                    row["source_turn_ids"] = sorted({quote_sources[q]["source_turn_id"] for q in refs})
                else:
                    row["source_turn_ids"] = []
            if isinstance(row, dict) and isinstance(row.get("source_turn_ids"), list):
                row["source_turn_ids"] = [turn_id(t) for t in row["source_turn_ids"]]
    for kind in ("facts", "visual_mentions"):
        for row in raw[kind]:
            if isinstance(row, dict):
                row["source_turn_id"] = turn_id(row.get("source_turn_id"))
    result = {name: [] for name in ("entities", "facts", "visual_mentions", "episodes")}
    issues, entities = [], {}
    for row in raw["entities"]:
        try:
            eid = row["id"]
            if not isinstance(eid, str) or eid in entities:
                raise ValueError("Invalid or duplicate entity ID")
            if not all(isinstance(row.get(k), str) and row[k].strip() for k in ("name", "label")):
                raise ValueError("Invalid entity name/label")
            if normalize(row["label"]) in {"null", "none"}:
                raise ValueError("Placeholder entity label is not a semantic type")
            tids = row.get("source_turn_ids")
            if not isinstance(tids, list) or not tids or any(t not in turn_map for t in tids):
                raise ValueError("Entity source outside current cache")
            item = {**row, "source_turn_ids": sorted(set(tids))}
            entities[eid] = item
            result["entities"].append(item)
        except (KeyError, TypeError, ValueError) as exc:
            issues.append({"kind": "entity", "reason": str(exc), "record": row})

    def source(row):
        if row.get("source_text_id"):
            qid = row["source_text_id"]
            if qid not in (quote_sources or {}):
                raise ValueError("Unknown current-dialogue source_text_id")
            row = {**row, **quote_sources[qid]}
        tid = row.get("source_turn_id")
        if tid not in turn_map:
            raise ValueError("Source turn outside current cache")
        role, text = evidence_message(turn_map[tid], row.get("source_message_id"))
        quote = row.get("source_quote")
        spans = quote_spans(text, quote) if isinstance(quote, str) else []
        if not spans:
            raise ValueError("Quote is not an exact substring of the source message")
        return {"source_turn_id": tid, "source_message_id": row["source_message_id"],
                "source_quote": quote, "speaker": role, "speaker_name": speaker_name(turn_map[tid], role), "spans": spans,
                "observed_date": turn_map[tid]["date"], "date_precision": turn_map[tid]["date_precision"]}

    for row in raw["facts"]:
        try:
            # Historical annotations remain readable; new extraction does not
            # require a taxonomy and relation names are merged exactly.
            semantic_key(row)
            if not supported_assertion(row):
                issues.append({"kind": "nonasserted_fact", "record": row})
                continue
            if row.get("subject_id") not in entities or row.get("object_id") not in entities:
                raise ValueError("Unknown fact endpoint")
            if not isinstance(row.get("predicate"), str) or not row["predicate"].strip():
                raise ValueError("Empty fact predicate")
            if row["subject_id"] == row["object_id"] and row["predicate"].strip().lower() in ("has name", "is named", "is a", "has fur"):
                issues.append({"kind": "redundant_identity_fact", "record": row})
                continue
            evidence = source(row)
            time = row.get("valid_time")
            if time is not None:
                if not isinstance(time, dict):
                    raise ValueError("Invalid valid_time")
                for field in ("date", "start", "end"):
                    if time.get(field):
                        date_bounds(time[field])
                if not any(time.get(f) for f in ("date", "start", "end")):
                    time = None
                elif time.get("start") and time.get("end") and date_bounds(time["end"])[1] < date_bounds(time["start"])[0]:
                    raise ValueError("Reversed validity interval")
            result["facts"].append({**row, **evidence, "valid_time": time, "evidence": evidence})
            # Endpoints are necessarily present in the cited current turn.
            for eid in (row["subject_id"], row["object_id"]):
                entities[eid]["source_turn_ids"] = sorted(set(entities[eid]["source_turn_ids"] + [evidence["source_turn_id"]]))
        except (KeyError, TypeError, ValueError) as exc:
            issues.append({"kind": "fact", "reason": str(exc), "record": row})
    # Inline endpoints only exist because a fact proposed them. Rejected facts
    # must not leave placeholder/orphan nodes to be covered by episode fallback.
    used_endpoints = {f[key] for f in result["facts"] for key in ("subject_id", "object_id")}
    for eid in inline_entities - used_endpoints:
        entities.pop(eid, None)
    result["entities"] = [row for row in result["entities"] if row["id"] in entities]
    for row in raw["visual_mentions"]:
        try:
            if row.get("entity_id") not in entities:
                raise ValueError("Unknown mention entity")
            evidence = source(row)
            row = {**row, **evidence}
            if not isinstance(row.get("concept"), str) or not row["concept"].strip():
                raise ValueError("Empty visual concept")
            if row.get("identity_status") not in ("supported", "uncertain"):
                issues.append({"kind": "unconfirmed_image_identity", "record": copy.deepcopy(row)})
                row["identity_status"] = "uncertain"
            ids = row.get("candidate_image_ids")
            if not isinstance(ids, list) or any(not isinstance(x, str) for x in ids):
                raise ValueError("Invalid candidate image IDs")
            valid = allowed.get(row["source_turn_id"], [])
            illegal = [iid for iid in ids if iid not in valid]
            if illegal:
                issues.append({"kind": "illegal_image_candidates", "ids": illegal, "record": row})
            row = {**row, "candidate_image_ids": list(dict.fromkeys(iid for iid in ids if iid in valid)),
                   "evidence": evidence}
            result["visual_mentions"].append(row)
            entity = entities[row["entity_id"]]
            entity["source_turn_ids"] = sorted(set(entity["source_turn_ids"] + [row["source_turn_id"]]))
        except (KeyError, TypeError, ValueError) as exc:
            issues.append({"kind": "visual_mention", "reason": str(exc), "record": row})
    seen_episodes = set()
    for row in raw["episodes"]:
        try:
            if not isinstance(row.get("id"), str) or row["id"] in seen_episodes:
                raise ValueError("Invalid or duplicate episode ID")
            if not all(isinstance(row.get(k), str) and row[k].strip() for k in ("type", "description")):
                raise ValueError("Invalid episode text")
            tids = row.get("source_turn_ids", [])
            if not tids or any(t not in turn_map for t in tids):
                raise ValueError("Episode source outside current cache")
            bindings = row.get("bindings", [])
            if not isinstance(bindings, list):
                raise ValueError("Invalid bindings")
            good = []
            for binding in bindings:
                if not isinstance(binding, dict) or binding.get("entity_id") not in entities:
                    issues.append({"kind": "episode_binding", "record": binding})
                    continue
                good.append({"entity_id": binding["entity_id"],
                             "role": str(binding.get("role") or "participant"), "membership_source": "llm"})
            result["episodes"].append({**row, "bindings": good})
            seen_episodes.add(row["id"])
        except (KeyError, TypeError, ValueError) as exc:
            issues.append({"kind": "episode", "reason": str(exc), "record": row})
    result["issues"] = issues
    declared_entities = [row for row in raw["entities"] if isinstance(row, dict) and row.get("id") not in inline_entities]
    if declared_entities and not result["entities"]:
        raise ValueError("All emitted entities failed validation; refusing an empty graph commit")
    if any(issue["kind"] == "fact" for issue in issues) and not result["facts"]:
        raise ValueError("All emitted facts failed validation; refusing an empty graph commit")
    return result

