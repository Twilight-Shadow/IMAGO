"""Query-guided multi-seed fact-graph PPR, adapted independently from ViTA-HG."""
import numpy as np
from .temporal import date_bounds


def in_window(fact, window):
    if not window:
        return True
    lo, hi = window["start"], window["end"]
    if window.get("basis") == "observed":
        return any(date_bounds(e["observed_date"])[0] <= hi and date_bounds(e["observed_date"])[1] >= lo
                   for e in fact["evidence"])
    valid = fact.get("valid_time") or {}
    if valid.get("date"):
        start, end = date_bounds(valid["date"])
        return start <= hi and end >= lo
    if valid.get("start") or valid.get("end"):
        start = date_bounds(valid["start"])[0] if valid.get("start") else "0001-01-01"
        end = date_bounds(valid["end"])[1] if valid.get("end") else "9999-12-31"
        return start <= hi and end >= lo
    return False


class FactTable:
    """The fact graph as arrays, in the order of the given dicts: entity positions, each fact's endpoint
    positions and its vector. Build it once per graph revision and pass it to every query.

    Episodes and turns add star-expanded provenance nodes (entity -- provenance node) so a fact can be
    reached through a shared episode or turn even when neither endpoint is a seed."""
    def __init__(self, entities, facts, episodes=None, turns=None, prov_weight=0.5):
        self.entity_ids = list(entities)
        self.positions = {eid: i for i, eid in enumerate(self.entity_ids)}
        self.facts = list(facts.values())
        self.u = np.array([self.positions[f["subject_id"]] for f in self.facts], dtype=np.intp)
        self.v = np.array([self.positions[f["object_id"]] for f in self.facts], dtype=np.intp)
        self.vectors = np.asarray([f["vector"] for f in self.facts]) if self.facts else None
        self.n_fact_edges = len(self.facts)
        self.episode_ids = list(episodes or {})
        self.turn_ids = list(turns or {})
        self.n_nodes = len(self.entity_ids) + len(self.episode_ids) + len(self.turn_ids)
        self.prov_weight = float(prov_weight)
        self._build(episodes or {}, turns or {})

    def _build(self, episodes, turns):
        if self.vectors is None:
            self.prop_u, self.prop_v = self.u, self.v
            self.prop_vectors, self.edge_facts = None, []
            return
        dim = self.vectors.shape[1]
        prop_u = [self.u]
        prop_v = [self.v]
        prop_vec = [self.vectors]
        edge_facts = list(self.facts)
        episode_positions = {eid: len(self.entity_ids) + i for i, eid in enumerate(self.episode_ids)}
        for eid in self.episode_ids:
            episode = episodes[eid]
            vector = episode.get("vector")
            members = sorted({self.positions[b["entity_id"]] for b in episode.get("bindings", [])
                              if b.get("entity_id") in self.positions})
            if vector is None or len(vector) != dim or not members:
                continue
            node = episode_positions[eid]
            vector = np.asarray(vector, dtype=np.float32) * self.prov_weight
            evidence = [{"observed_date": turns[t].get("date")}
                        for t in episode.get("source_turn_ids", [])
                        if t in turns and turns[t].get("date")]
            pseudo = {"id": eid, "evidence": evidence, "valid_time": None}
            for member in members:
                prop_u.append(np.array([member], np.intp))
                prop_v.append(np.array([node], np.intp))
                prop_vec.append(vector[None, :])
                edge_facts.append(pseudo)
        turn_positions = {tid: len(self.entity_ids) + len(self.episode_ids) + i
                          for i, tid in enumerate(self.turn_ids)}
        members_by_turn, vectors_by_turn = {}, {}
        for fact in self.facts:
            for ev in fact.get("evidence", []):
                tid = ev.get("source_turn_id")
                if tid not in turn_positions:
                    continue
                members_by_turn.setdefault(tid, set()).update(
                    (self.positions[fact["subject_id"]], self.positions[fact["object_id"]]))
                vectors_by_turn.setdefault(tid, []).append(np.asarray(fact["vector"], dtype=np.float32))
        for tid, members in members_by_turn.items():
            vector = np.stack(vectors_by_turn[tid]).mean(axis=0)
            vector /= max(float(np.linalg.norm(vector)), 1e-12)
            vector = (vector * self.prov_weight).astype(np.float32)
            node = turn_positions[tid]
            date = turns[tid].get("date")
            pseudo = {"id": tid, "evidence": [{"observed_date": date}] if date else [], "valid_time": None}
            for member in sorted(members):
                prop_u.append(np.array([member], np.intp))
                prop_v.append(np.array([node], np.intp))
                prop_vec.append(vector[None, :])
                edge_facts.append(pseudo)
        self.prop_u = np.concatenate(prop_u)
        self.prop_v = np.concatenate(prop_v)
        self.prop_vectors = np.concatenate(prop_vec)
        self.edge_facts = edge_facts


def query_guided_ppr(entities, facts, terminals, query_vector, settings, window=None, table=None):
    table = table or FactTable(entities, facts)
    n, positions = table.n_nodes, table.positions
    usable = {eid: w for eid, w in terminals.items() if eid in positions and w > 0}
    if not usable:
        return {"facts": [], "iterations": 0, "terminals": {}, "mass": 0.0}
    if table.prop_vectors is None or not len(table.prop_u):
        return {"facts": [], "iterations": 0, "terminals": usable, "mass": 1.0}
    if window:
        eligible = np.fromiter((in_window(f, window) for f in table.edge_facts), bool, len(table.edge_facts))
    else:
        eligible = np.ones(len(table.edge_facts), bool)
    fact_eligible = eligible[:table.n_fact_edges]
    if not fact_eligible.any():
        return {"facts": [], "iterations": 0, "terminals": usable, "mass": 1.0}
    seed = np.zeros(n)
    for eid, weight in usable.items():
        seed[positions[eid]] = weight
    seed /= seed.sum()
    rows = np.flatnonzero(eligible)
    m = len(rows)
    u, v = table.prop_u[rows], table.prop_v[rows]
    src, dst = np.r_[u, v], np.r_[v, u]
    relevance = table.prop_vectors[rows] @ query_vector
    degree = np.bincount(src, minlength=n)
    logits = np.r_[relevance, relevance] / settings.ppr_tau - settings.ppr_beta * np.log1p(degree[dst])
    # Softmax over each node's outgoing edges, all nodes at once.
    peak = np.full(n, -np.inf)
    np.maximum.at(peak, src, logits)
    weights = np.exp(logits - peak[src])
    probability = weights / np.bincount(src, weights=weights, minlength=n)[src]
    dangling = degree == 0
    rank = seed.copy()
    for iteration in range(1, 101):
        arrived = np.bincount(dst, weights=rank[src] * probability, minlength=n)
        updated = settings.ppr_alpha * seed + (1 - settings.ppr_alpha) * (arrived + rank[dangling].sum() * seed)
        delta = np.abs(updated - rank).sum()
        rank = updated
        if delta < 1e-6:
            break
    fact_rows = np.flatnonzero(fact_eligible)
    n_fact = len(fact_rows)
    forward, backward = probability[:m].copy(), probability[m:].copy()
    loops = u == v
    forward[loops] = backward[loops] = probability[:m][loops] + probability[m:][loops]
    flow = (1 - settings.ppr_alpha) * (rank[u[:n_fact]] * forward[:n_fact]
                                       + rank[v[:n_fact]] * backward[:n_fact])
    fact_u, fact_v = table.u[fact_rows], table.v[fact_rows]
    fact_relevance = relevance[:n_fact]
    keep = rank >= 0.02 * rank.max()
    for eid in usable:
        keep[positions[eid]] = True
    candidates = np.flatnonzero(keep[fact_u] & keep[fact_v]).tolist()
    candidates.sort(key=lambda i: (-flow[i], -fact_relevance[i], table.facts[fact_rows[i]]["id"]))
    ranked = [{**table.facts[fact_rows[i]], "flow": float(flow[i]), "relevance": float(fact_relevance[i])}
              for i in candidates[:settings.fact_k]]
    return {"facts": ranked, "iterations": iteration, "terminals": usable, "mass": float(rank.sum())}
