"""Pixel and sending-message retrieval; two-stage rank fusion over original images."""
import numpy as np


def rrf(rankings):
    scores, rows = {}, {}
    for ranking in rankings:
        seen = set()
        for rank, row in enumerate(ranking, 1):
            iid = row["image_id"]
            if iid in seen:
                continue
            seen.add(iid)
            scores[iid] = scores.get(iid, 0.0) + 1.0 / (60 + rank)
            rows.setdefault(iid, row)
    return [{**rows[iid], "score": scores[iid]}
            for iid in sorted(scores, key=lambda i: (-scores[i], i))]


def unique_image_ranking(index, metadata, queries, allowed, count):
    """Overfetch per query until enough distinct, time-eligible originals are found."""
    best = {}
    for query in queries:
        depth = min(len(index.ids), max(1, count))
        found = {}
        while depth:
            for key, score in index.search(np.asarray([query]), depth)[0]:
                row = metadata[key]
                iid = row["image_id"]
                if iid in allowed and score > found.get(iid, {}).get("score", -2):
                    found[iid] = {**row, "score": score}
            if len(found) >= count or depth == len(index.ids):
                break
            depth = min(2 * depth, len(index.ids))
        for iid, row in found.items():
            if row["score"] > best.get(iid, {}).get("score", -2):
                best[iid] = row
    return sorted(best.values(), key=lambda r: (-r["score"], r["image_id"]))[:count]


def retrieve_visual(retriever, plan, current, graph):
    # The planner refines retrieval; it cannot switch off image recall.
    base_queries = list(dict.fromkeys(q for q in (current.get("user"), plan.get("query"))
                                      if isinstance(q, str) and q.strip()))
    items = list(plan["visual_items"])
    attached = [a["id"] for a in current.get("user_images", [])]
    bound = {iid for item in items for iid in item["query_image_ids"]}
    unbound = [iid for iid in attached if iid not in bound]
    if not items or unbound:
        key = "__query__"
        while key in {item["id"] for item in items}:
            key += "_"
        items.append({"id": key, "text_query": plan.get("query") or current.get("user", ""),
                      "visual_queries": [], "query_image_ids": unbound,
                      "source": "automatic_query_recall"})
    turns = {t["id"]: t for t in retriever.store.all("turn") if t["ordinal"] < current["ordinal"]}
    window = plan.get("time_window")
    allowed = set()
    for iid, im in graph["image"].items():
        turn = turns.get(im["turn_id"])
        if turn and (not window or window["basis"] != "observed" or
                     window["start"] <= turn["date"][:10] <= window["end"]):
            allowed.add(iid)
    if not allowed:
        return [], {"items": [], "always_on": True, "base_queries": base_queries,
                    "reason": "no_eligible_historical_images", "caption_index": False}
    visual_text = getattr(retriever.emb, "visual_text", retriever.emb.text)
    image_vectors = {}
    for a in current["user_images"]:
        stored = retriever.store.get("image_cache", a["id"]) or retriever.store.get("query_image", a["id"])
        if stored:
            image_vectors[a["id"]] = stored["vector"]
    # Candidate overfetch is a retrieval setting, not a prompt/content truncation.
    candidates = max(retriever.settings.visual_k * 4, 1)
    ranked_items, details = [], []
    for item in items:
        pixel_queries = list(dict.fromkeys(base_queries + item["visual_queries"]))
        context_queries = list(dict.fromkeys(base_queries + [item["text_query"]]))
        pixel_queries = [q for q in pixel_queries if q.strip()]
        context_queries = [q for q in context_queries if q.strip()]
        pixel_text = unique_image_ranking(retriever.visual_index, retriever.visual_rows,
            visual_text(pixel_queries), allowed, candidates)
        pixel_image = unique_image_ranking(retriever.visual_index, retriever.visual_rows,
            [image_vectors[i] for i in item["query_image_ids"] if i in image_vectors], allowed, candidates)
        pixels = rrf([pixel_text, pixel_image])
        context = unique_image_ranking(retriever.sending_index, retriever.sending_rows,
            retriever.emb.text(context_queries), allowed, candidates)
        ranked = rrf([pixels, context])
        ranked_items.append((item["id"], ranked))
        details.append({"id": item["id"], "query": item, "pixel_text_queries": pixel_queries,
            "sending_text_queries": context_queries,
            "pixel_text": pixel_text, "pixel_image": pixel_image,
            "pixels": pixels, "sending_context": context, "fused": ranked})
    # Keep each comparison item represented, without counting repeated captions as votes.
    selected, seen, positions = [], set(), [0] * len(ranked_items)
    while len(selected) < retriever.settings.visual_k:
        progress = False
        for i, (item_id, ranking) in enumerate(ranked_items):
            while positions[i] < len(ranking) and ranking[positions[i]]["image_id"] in seen:
                positions[i] += 1
            if positions[i] < len(ranking):
                row = ranking[positions[i]]
                positions[i] += 1
                seen.add(row["image_id"])
                selected.append({**row, "selected_for": item_id})
                progress = True
                if len(selected) >= retriever.settings.visual_k:
                    break
        if not progress:
            break
    return selected, {"items": details, "fusion": "two-stage RRF (constant 60), round-robin items",
                      "candidate_k": candidates, "caption_index": False, "always_on": True,
                      "base_queries": base_queries}
