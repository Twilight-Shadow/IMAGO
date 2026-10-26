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
    positions and its vector. Build it once per graph revision and pass it to every query."""

    def __init__(self, entities, facts):
        self.entity_ids = list(entities)
        self.positions = {eid: i for i, eid in enumerate(self.entity_ids)}
        self.facts = list(facts.values())
        self.u = np.array([self.positions[f["subject_id"]] for f in self.facts], dtype=np.intp)
        self.v = np.array([self.positions[f["object_id"]] for f in self.facts], dtype=np.intp)
        self.vectors = np.asarray([f["vector"] for f in self.facts]) if self.facts else None


def query_guided_ppr(entities, facts, terminals, query_vector, settings, window=None, table=None):
    table = table or FactTable(entities, facts)
    n, positions = len(table.entity_ids), table.positions
    usable = {eid: w for eid, w in terminals.items() if eid in positions and w > 0}
    if not usable:
        return {"facts": [], "iterations": 0, "terminals": {}, "mass": 0.0}
    eligible = np.fromiter((in_window(f, window) for f in table.facts), bool, len(table.facts)) if window \
        else np.ones(len(table.facts), bool)
    seed = np.zeros(n)
    for eid, weight in usable.items():
        seed[positions[eid]] = weight
    seed /= seed.sum()
    if not eligible.any():
        return {"facts": [], "iterations": 0, "terminals": usable, "mass": 1.0}
    rows = np.flatnonzero(eligible)
    whole = len(rows) == len(table.facts)
    u, v = (table.u, table.v) if whole else (table.u[rows], table.v[rows])
    src, dst = np.r_[u, v], np.r_[v, u]
    relevance = (table.vectors if whole else table.vectors[rows]) @ query_vector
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
    m = len(rows)
    forward, backward = probability[:m].copy(), probability[m:].copy()
    loops = u == v
    forward[loops] = backward[loops] = probability[:m][loops] + probability[m:][loops]
    flow = (1 - settings.ppr_alpha) * (rank[u] * forward + rank[v] * backward)
    keep = rank >= 0.02 * rank.max()
    for eid in usable:
        keep[positions[eid]] = True
    candidates = np.flatnonzero(keep[u] & keep[v]).tolist()
    candidates.sort(key=lambda i: (-flow[i], -relevance[i], table.facts[rows[i]]["id"]))
    ranked = [{**table.facts[rows[i]], "flow": float(flow[i]), "relevance": float(relevance[i])}
              for i in candidates[:settings.fact_k]]
    return {"facts": ranked, "iterations": iteration, "terminals": usable, "mass": float(rank.sum())}
