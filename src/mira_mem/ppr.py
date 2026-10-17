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


def query_guided_ppr(entities, facts, terminals, query_vector, settings, window=None):
    ids = list(entities)
    positions = {eid: i for i, eid in enumerate(ids)}
    usable = {eid: w for eid, w in terminals.items() if eid in positions and w > 0}
    if not usable:
        return {"facts": [], "iterations": 0, "terminals": {}, "mass": 0.0}
    eligible = [f for f in facts.values() if in_window(f, window)]
    seed = np.zeros(len(ids))
    for eid, weight in usable.items():
        seed[positions[eid]] = weight
    seed /= seed.sum()
    if not eligible:
        return {"facts": [], "iterations": 0, "terminals": usable, "mass": 1.0}
    u = np.array([positions[f["subject_id"]] for f in eligible])
    v = np.array([positions[f["object_id"]] for f in eligible])
    src, dst = np.r_[u, v], np.r_[v, u]
    relevance = np.asarray([f["vector"] for f in eligible]) @ query_vector
    degree = np.bincount(src, minlength=len(ids))
    logits = np.r_[relevance, relevance] / settings.ppr_tau - settings.ppr_beta * np.log1p(degree[dst])
    probability = np.zeros(len(src))
    for node in np.unique(src):
        selection = src == node
        weights = np.exp(logits[selection] - logits[selection].max())
        probability[selection] = weights / weights.sum()
    dangling = degree == 0
    rank = seed.copy()
    for iteration in range(1, 101):
        arrived = np.bincount(dst, weights=rank[src] * probability, minlength=len(ids))
        updated = settings.ppr_alpha * seed + (1 - settings.ppr_alpha) * (arrived + rank[dangling].sum() * seed)
        delta = np.abs(updated - rank).sum()
        rank = updated
        if delta < 1e-6:
            break
    m = len(eligible)
    forward, backward = probability[:m].copy(), probability[m:].copy()
    loops = u == v
    forward[loops] = backward[loops] = probability[:m][loops] + probability[m:][loops]
    flow = (1 - settings.ppr_alpha) * (rank[u] * forward + rank[v] * backward)
    keep = rank >= 0.02 * rank.max()
    for eid in usable:
        keep[positions[eid]] = True
    candidates = [i for i in range(m) if keep[u[i]] and keep[v[i]]]
    candidates.sort(key=lambda i: (-flow[i], -relevance[i], eligible[i]["id"]))
    ranked = [{**eligible[i], "flow": float(flow[i]), "relevance": float(relevance[i])}
              for i in candidates[:settings.fact_k]]
    return {"facts": ranked, "iterations": iteration, "terminals": usable, "mass": float(rank.sum())}

