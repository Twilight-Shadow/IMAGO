"""Bounded injective hypergraph matching with incidence constraints and top-k maps."""
import heapq
import time
import numpy as np


def match_hypergraph(plan, entities, episodes, emb, settings):
    start = time.perf_counter()
    result = {"feasible": False, "terminals": {}, "matches": [], "matched_episodes": [],
              "source": "hsgm", "exact": False, "search_nodes": 0}
    if not entities or not episodes or not plan["vertices"] or not plan["hyperedges"]:
        return result
    vertices, edges = plan["vertices"], plan["hyperedges"]
    qids = [v["id"] for v in vertices]
    qpos = {q: i for i, q in enumerate(qids)}
    entity_ids = list(entities)
    episode_ids = list(episodes)
    v_scores = emb.text([v["text"] for v in vertices]) @ np.asarray([entities[e]["vector"] for e in entity_ids]).T
    e_scores = emb.text([e["text"] for e in edges]) @ np.asarray([episodes[e]["vector"] for e in episode_ids]).T
    memberships = [{b["entity_id"] for b in episodes[e]["bindings"]} for e in episode_ids]
    candidates = [np.argsort(-v_scores[i], kind="stable")[:settings.match_candidates].tolist()
                  for i in range(len(vertices))]
    order = sorted(range(len(vertices)), key=lambda i: (len(candidates[i]), i))
    maps, used, heap = {}, set(), []
    truncated = any(len(c) < len(entity_ids) for c in candidates)
    nodes = 0
    serial = 0

    def edge_options():
        opts = []
        for edge in edges:
            assigned = {entity_ids[maps[qpos[q]]] for q in edge["vertices"] if qpos[q] in maps}
            available = [i for i, members in enumerate(memberships) if assigned <= members]
            if not available:
                return None
            opts.append(available)
        return opts

    def visit(depth, score):
        nonlocal nodes, truncated, serial
        nodes += 1
        if nodes > settings.match_node_budget:
            truncated = True
            return
        opts = edge_options()
        if opts is None:
            return
        upper = score + sum(float(v_scores[i, candidates[i][0]]) for i in order[depth:]) + \
                sum(max(float(e_scores[j, e]) for e in choices) for j, choices in enumerate(opts))
        if len(heap) >= settings.match_k and upper < heap[0][0]:
            return
        if depth == len(order):
            # Distinct query episodes map injectively to stored episodes.
            def assign_edges(j, chosen, total):
                nonlocal serial
                if j == len(edges):
                    serial += 1
                    item = (score + total, serial, dict(maps), list(chosen))
                    if len(heap) < settings.match_k:
                        heapq.heappush(heap, item)
                    elif item[0] > heap[0][0]:
                        heapq.heapreplace(heap, item)
                    return
                for ep in sorted(opts[j], key=lambda e: (-e_scores[j, e], e))[:settings.match_candidates]:
                    if ep not in chosen:
                        assign_edges(j + 1, chosen + [ep], total + float(e_scores[j, ep]))
            assign_edges(0, [], 0.0)
            return
        i = order[depth]
        for e in candidates[i]:
            if e in used:
                continue
            maps[i] = e
            used.add(e)
            visit(depth + 1, score + float(v_scores[i, e]))
            used.remove(e)
            del maps[i]
            if nodes > settings.match_node_budget:
                break

    visit(0, 0.0)
    top = sorted(heap, key=lambda x: (-x[0], x[1]))
    if top:
        scores = np.array([m[0] for m in top])
        weights = np.exp((scores - scores.max()) / 0.3)
        weights /= weights.sum()
        terminals, matched = {}, set()
        for match, weight in zip(top, weights):
            score, _, vm, em = match
            vertex_map = {qids[q]: entity_ids[e] for q, e in vm.items()}
            episode_map = {edges[j]["id"]: episode_ids[e] for j, e in enumerate(em)}
            for eid in vertex_map.values():
                terminals[eid] = terminals.get(eid, 0.0) + float(weight)
            matched.update(episode_map.values())
            result["matches"].append({"score": score, "weight": float(weight),
                                      "vertex_map": vertex_map, "episode_map": episode_map})
        norm = sum(terminals.values())
        result.update({"feasible": True, "terminals": {e: w / norm for e, w in terminals.items()},
                       "matched_episodes": sorted(matched)})
    result.update({"exact": not truncated and all(len(episodes) <= settings.match_candidates for _ in edges),
                   "search_nodes": nodes, "seconds": round(time.perf_counter() - start, 4)})
    return result

