"""Independent ATOM-style similarity merging and one-pass episode coverage repair."""
from collections import defaultdict
from datetime import date
import numpy as np
from .util import normalize, stable_id, canonical_json


def merge_extraction(graph, extraction, emb, settings, cache_id):
    mapping, merge_log = {}, []
    vectors = emb.text([x["name"] for x in extraction["entities"]])
    for row, vector in zip(extraction["entities"], vectors):
        exact = next((e for e in graph["entity"].values()
                      if normalize(e["name"]) == normalize(row["name"])
                      and normalize(e["label"]) == normalize(row["label"])), None)
        candidates = [e for e in graph["entity"].values()
                      if normalize(e["label"]) == normalize(row["label"])]
        score = 1.0 if exact else None
        target = exact
        if target is None and candidates:
            sims = np.asarray([e["vector"] for e in candidates]) @ vector
            pos = int(np.argmax(sims))
            if float(sims[pos]) >= settings.entity_threshold:
                target, score = candidates[pos], float(sims[pos])
        if target is None:
            eid = stable_id("entity", row["label"].casefold(), row["name"].casefold(), cache_id, row["id"])
            target = {"id": eid, "name": row["name"], "label": row["label"], "aliases": [],
                      "vector": vector.tolist(), "source_turn_ids": [], "source_cache_ids": []}
            graph["entity"][eid] = target
        elif row["name"] not in target["aliases"] and row["name"] != target["name"]:
            target["aliases"].append(row["name"])
        target["source_turn_ids"] = sorted(set(target["source_turn_ids"] + row["source_turn_ids"]))
        target["source_cache_ids"] = sorted(set(target["source_cache_ids"] + [cache_id]))
        mapping[row["id"]] = target["id"]
        merge_log.append({"local_id": row["id"], "name": row["name"], "canonical_id": target["id"],
                          "canonical_name": target["name"], "similarity": score, "exact": exact is not None})

    predicates = list(dict.fromkeys(f["predicate"] for f in extraction["facts"]))
    relation_map = {}
    for name, vector in zip(predicates, emb.text(predicates)):
        existing = list(graph["relation"].values())
        match = next((r for r in existing if normalize(r["name"]) == normalize(name)), None)
        if match is None and existing:
            scores = np.asarray([r["vector"] for r in existing]) @ vector
            pos = int(np.argmax(scores))
            if float(scores[pos]) >= settings.relation_threshold:
                match = existing[pos]
        if match is None:
            rid = stable_id("relation", normalize(name))
            match = {"id": rid, "name": name, "vector": vector.tolist()}
            graph["relation"][rid] = match
        relation_map[name] = match
    for fact in extraction["facts"]:
        s, o = mapping[fact["subject_id"]], mapping[fact["object_id"]]
        relation = relation_map[fact["predicate"]]
        fid = stable_id("fact", s, relation["id"], o, fact["valid_time"])
        text = f"{graph['entity'][s]['name']} {relation['name']} {graph['entity'][o]['name']}"
        item = graph["fact"].setdefault(fid, {"id": fid, "subject_id": s, "object_id": o,
            "relation_id": relation["id"], "predicate": relation["name"], "text": text,
            "valid_time": fact["valid_time"], "evidence": [], "vector": relation["vector"]})
        evidence = {**fact["evidence"], "extraction_cache_id": cache_id}
        if canonical_json(evidence) not in {canonical_json(x) for x in item["evidence"]}:
            item["evidence"].append(evidence)
    episode_ids = []
    for row in extraction["episodes"]:
        eid = stable_id("episode", cache_id, row["id"])
        bindings = {}
        for b in row["bindings"]:
            cid = mapping[b["entity_id"]]
            bindings.setdefault(cid, {**b, "entity_id": cid})
        graph["episode"][eid] = {**row, "id": eid, "bindings": list(bindings.values()),
                                "cache_id": cache_id, "fallback": False}
        episode_ids.append(eid)
    return mapping, episode_ids, merge_log


def _active_fact(fact, when):
    valid = fact.get("valid_time") or {}
    if valid.get("date"):
        return valid["date"] == when
    if valid.get("start") and valid["start"] > when:
        return False
    if valid.get("end") and valid["end"] < when:
        return False
    return True


def repair_coverage(graph, extraction, mapping, episode_ids, turns, cache_id):
    # Freeze original membership; newly assigned entities never cast votes.
    frozen = {eid: {b["entity_id"] for b in graph["episode"][eid]["bindings"]} for eid in episode_ids}
    stats = {"target_memberships": 0, "llm_covered": 0, "vote_added": 0, "fallback_added": 0, "decisions": []}
    targets = defaultdict(set)
    for entity in extraction["entities"]:
        for tid in entity["source_turn_ids"]:
            targets[tid].add(mapping[entity["id"]])
    adjacency = defaultdict(lambda: defaultdict(list))
    for fact in graph["fact"].values():
        s, o = fact["subject_id"], fact["object_id"]
        if s != o:
            adjacency[s][o].append(fact)
            adjacency[o][s].append(fact)

    def fallback(turn):
        eid = stable_id("episode_fallback", cache_id, turn["id"])
        if eid not in graph["episode"]:
            graph["episode"][eid] = {"id": eid, "type": "interaction_context",
                "description": turn["user"][:320], "source_turn_ids": [turn["id"]],
                "bindings": [], "cache_id": cache_id, "fallback": True}
            episode_ids.append(eid)
        return graph["episode"][eid]

    had_no_episodes = not episode_ids
    for turn in turns:
        tid = turn["id"]
        candidates = [eid for eid in frozen if tid in graph["episode"][eid]["source_turn_ids"]]
        covered = set().union(*(frozen[e] for e in candidates)) if candidates else set()
        missing = targets[tid] - covered
        stats["target_memberships"] += len(targets[tid])
        stats["llm_covered"] += len(targets[tid] & covered)
        if had_no_episodes and not missing:
            fallback(turn)
        for entity in sorted(missing):
            votes, support = defaultdict(float), {}
            for neighbor, facts in adjacency[entity].items():
                active = [f for f in facts if _active_fact(f, turn["date"])]
                assigned = [eid for eid in candidates if neighbor in frozen[eid]]
                if not active or not assigned:
                    continue
                support[neighbor] = [f["id"] for f in active]
                for eid in assigned:
                    votes[eid] += 1 / len(assigned)
            ranked = sorted(votes, key=lambda eid: (-votes[eid], eid))
            winner = ranked[0] if ranked and (len(ranked) == 1 or votes[ranked[0]] - votes[ranked[1]] > 1e-9) else None
            if winner:
                episode = graph["episode"][winner]
                source = "tkg_neighbor_vote"
                stats["vote_added"] += 1
            else:
                episode = fallback(turn)
                source = "deterministic_fallback"
                stats["fallback_added"] += 1
            if entity not in {b["entity_id"] for b in episode["bindings"]}:
                episode["bindings"].append({"entity_id": entity, "role": "participant", "membership_source": source})
            stats["decisions"].append({"entity_id": entity, "source_turn_id": tid,
                                      "episode_id": episode["id"], "membership_source": source,
                                      "votes": dict(votes), "supporting_neighbors": support})
    for turn in turns:
        covered = {b["entity_id"] for eid in episode_ids
                   if turn["id"] in graph["episode"][eid]["source_turn_ids"]
                   for b in graph["episode"][eid]["bindings"]}
        if targets[turn["id"]] - covered:
            raise AssertionError("Episode coverage is incomplete")
    return stats

