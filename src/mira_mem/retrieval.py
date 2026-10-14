"""Planner -> hypergraph matching -> QGPP, with independent visual evidence backfill."""
import copy
import json
import re
import time
from datetime import date
import numpy as np
from .prompts import PLANNER
from .context import make_snippet, image_text
from .matching import match_hypergraph
from .ppr import query_guided_ppr
from .util import estimate_tokens, normalize
from .vision import image_view


def validate_plan(raw, question):
    vertices, edges = raw.get("vertices"), raw.get("hyperedges")
    if not isinstance(vertices, list) or not vertices or not isinstance(edges, list) or not edges:
        raise ValueError("Planner must return a nonempty query hypergraph")
    if len(vertices) > 4 or len(edges) > 2:
        raise ValueError("Planner exceeded the query hypergraph size limit")
    ids = [v["id"] for v in vertices]
    if len(set(ids)) != len(ids) or any(not isinstance(v.get("text"), str) or not v["text"].strip() for v in vertices):
        raise ValueError("Invalid query vertices")
    if any(not e.get("vertices") or any(v not in ids for v in e["vertices"]) for e in edges):
        raise ValueError("Invalid query hyperedge incidence")
    if len({e["id"] for e in edges}) != len(edges):
        raise ValueError("Duplicate query hyperedge ID")
    window = raw.get("time_window")
    if window:
        date.fromisoformat(window["start"])
        date.fromisoformat(window["end"])
        if window["end"] < window["start"] or window.get("basis") not in ("valid", "observed"):
            raise ValueError("Invalid temporal window")
    route = raw.get("route", "fact")
    if route not in ("fact", "context", "both"):
        raise ValueError("Invalid route")
    visuals = raw.get("visual_queries") or []
    if not isinstance(visuals, list) or any(not isinstance(x, str) for x in visuals):
        raise ValueError("Invalid visual queries")
    return {**raw, "query": raw.get("query") or question, "route": route, "time_window": window,
            "visual_queries": visuals}


class Retriever:
    def __init__(self, store, gateway, emb, images, settings):
        self.store, self.gateway, self.emb, self.images, self.settings = store, gateway, emb, images, settings
        self._revision, self._graph = None, None

    def graph(self):
        if self._graph is None:
            self._graph = self.store.graph()
            self._revision = self.store.revision
        elif self._revision != self.store.revision:
            for kind, key, data in self.store.graph_changes(self._revision):
                self._graph[kind][key] = data
            self._revision = self.store.revision
        return self._graph

    def retrieve(self, current, pending):
        start = time.perf_counter()
        current_views = self.images.visible([a["id"] for a in current["user_images"]])
        pending_views = [v for p in pending for v in p.get("image_views", [])]
        planner_input = {"date": current["date"], "current_user": current["user"],
                         "current_images": current_views,
                         "pending_interactions": [{"id": p["id"], "date": p["date"], "user": p["user"],
                                                   "assistant": p["assistant"],
                                                   "images": p.get("image_views", [])} for p in pending]}
        plan = validate_plan(self.gateway.complete("planner", PLANNER, json.dumps(planner_input),
                                                   max_tokens=1000), current["user"])
        graph = self.graph()
        match = match_hypergraph(plan, graph["entity"], graph["episode"], self.emb, self.settings)
        query_vec = self.emb.text([plan["query"]])[0]
        if not match["terminals"] and graph["entity"]:
            # Explicit recall fallback when the complete query incidence is infeasible.
            ids = list(graph["entity"])
            vectors = np.asarray([graph["entity"][e]["vector"] for e in ids])
            texts = [v["text"] for v in plan["vertices"]]
            scores = (self.emb.text(texts) @ vectors.T).max(axis=0)
            top = np.argsort(-scores, kind="stable")[:3]
            weights = np.exp((scores[top] - scores[top].max()) / 0.1)
            weights /= weights.sum()
            match["terminals"] = {ids[i]: float(w) for i, w in zip(top, weights)}
            match["source"] = "entity_similarity_fallback"
        ppr = query_guided_ppr(graph["entity"], graph["fact"], match["terminals"], query_vec,
                               self.settings, plan["time_window"])
        ranked_turns, evidence_by_turn = {}, {}
        for rank, fact in enumerate(ppr["facts"]):
            for ev in fact["evidence"]:
                tid = ev["source_turn_id"]
                ranked_turns[tid] = max(ranked_turns.get(tid, 0), 1.0 / (rank + 1))
                evidence_by_turn.setdefault(tid, ev)
        for eid in match["matched_episodes"]:
            for tid in graph["episode"][eid]["source_turn_ids"]:
                ranked_turns[tid] = max(ranked_turns.get(tid, 0), 0.25)
        visual_queries = plan["visual_queries"] or [plan["query"]]
        vq = self.emb.text(visual_queries)
        current_features = [self.store.get("image_cache", v["id"])["vector"] for v in current_views]
        if current_features:
            vq = np.vstack([vq, np.asarray(current_features)])
        hits = []
        for descriptor in graph["image"].values():
            for crop in [{"id": descriptor["root_id"], "vector": descriptor["vector"], "labels": ["whole image"]}] + descriptor["crops"]:
                score = float((vq @ np.asarray(crop["vector"])).max())
                hits.append({"image_id": descriptor["id"], "crop_id": crop["id"],
                             "score": score, "labels": crop["labels"], "origin_turn": descriptor["turn_id"]})
        hits.sort(key=lambda h: (-h["score"], h["image_id"], h["crop_id"]))
        fact_entities = {f[k] for f in ppr["facts"] for k in ("subject_id", "object_id")}
        named_entities = {eid for eid, e in graph["entity"].items()
                          if any(re.search(r"(?<!\w)" + re.escape(normalize(name)) + r"(?!\w)",
                                           normalize(current["user"]))
                                 for name in [e["name"]] + e.get("aliases", []))}
        selected_images, visual_hits = set(), []
        # Reserve image slots for named/factual entity links before broad visual
        # similarity fills the budget with unrelated objects of the same category.
        relevant_links = [link for link in graph["alignment"].values()
                          if link["entity_id"] in named_entities | fact_entities]
        relevant_links.sort(key=lambda link: (link["entity_id"] not in named_entities, link["id"]))
        for link in relevant_links:
            if len(selected_images) >= self.settings.history_images_per_turn:
                break
            selected_images.add(link["image_id"])
            for did in link["evidence"]:
                decision = graph["decision"].get(did)
                if decision:
                    ev = decision["mention"]["evidence"]
                    tid = ev["source_turn_id"]
                    ranked_turns[tid] = max(ranked_turns.get(tid, 0),
                                            1.2 if link["entity_id"] in named_entities else 0.5)
                    evidence_by_turn.setdefault(tid, ev)
        for hit in hits:
            if hit["image_id"] in selected_images:
                continue
            if len(selected_images) >= self.settings.history_images_per_turn:
                break
            selected_images.add(hit["image_id"])
            visual_hits.append(hit)
            tid = hit["origin_turn"]
            ranked_turns[tid] = max(ranked_turns.get(tid, 0), max(0, hit["score"]) * 0.5)
            # Visual -> entity -> factual source backfill.
            for link in graph["alignment"].values():
                if link["image_id"] == hit["image_id"] and (hit["crop_id"] == link["crop_id"] or
                                                          hit["crop_id"] == graph["image"][hit["image_id"]]["root_id"]):
                    for fid, fact in graph["fact"].items():
                        if link["entity_id"] in (fact["subject_id"], fact["object_id"]):
                            for ev in fact["evidence"]:
                                st = ev["source_turn_id"]
                                ranked_turns[st] = max(ranked_turns.get(st, 0), max(0, hit["score"]) * 0.4)
                                evidence_by_turn.setdefault(st, ev)
        # Fact -> entity alignment -> image evidence.
        for link in graph["alignment"].values():
            if link["entity_id"] in fact_entities and len(selected_images) < self.settings.history_images_per_turn:
                selected_images.add(link["image_id"])
        background = []
        ordered_turns = sorted(ranked_turns, key=lambda t: (-ranked_turns[t], t))
        for tid in ordered_turns[:self.settings.snippets_per_turn]:
            turn = self.store.get("turn", tid)
            if not turn or turn["ordinal"] >= current["ordinal"]:
                continue
            views = [image_view(d) for d in graph["image"].values() if d["turn_id"] == tid]
            background.append(make_snippet(turn, self.settings, evidence_by_turn.get(tid), views))
        # Retain bounded image evidence even if its original text did not rank in the top snippets.
        if background:
            present = {v["id"] for s in background for v in s["images"]}
            for iid in sorted(selected_images - present):
                background[0]["images"].append(image_view(graph["image"][iid]))
        public_facts = [{k: v for k, v in fact.items() if k != "vector"} for fact in ppr["facts"]]
        image_links = []
        visible_images = {v["id"] for snippet in background for v in snippet["images"]}
        for link in graph["alignment"].values():
            if link["image_id"] in visible_images:
                image_links.append({"entity_name": graph["entity"][link["entity_id"]]["name"],
                    "entity_id": link["entity_id"], "image_id": link["image_id"], "crop_id": link["crop_id"],
                    "basis": "model_selected_candidate_and_single_grounded_crop",
                    "evidence": [graph["decision"][did]["mention"]["evidence"] for did in link["evidence"]]})
        return {"id": current["id"], "query": current["user"], "plan": plan,
                "requested_route": plan["route"], "executed_route": "fact", "echo_called": False,
                "revision": self.store.revision, "match": match, "facts": public_facts,
                "ppr_iterations": ppr["iterations"], "ppr_mass": ppr["mass"],
                "background": background, "visual_hits": visual_hits, "image_entity_links": image_links,
                "pending_turn_ids": [p["id"] for p in pending], "pending_image_views": pending_views,
                "current_image_views": current_views, "planner_input": planner_input,
                "seconds": round(time.perf_counter() - start, 3)}

