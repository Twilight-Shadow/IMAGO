"""Full provenance interactions and interleaved original images for QA."""
import json
import re
from .util import estimate_tokens, stable_id
from .speakers import speaker_name, dialogue_message


def make_snippet(turn, settings=None, evidence=None, images=None):
    messages = [{**dialogue_message(turn, role),
                 "span": [0, len(turn[role])]} for role in ("user", "assistant")]
    return {"id": stable_id("snippet", turn["key"], messages), "turn_id": turn["id"],
            "session_id": turn.get("session_id"), "date_precision": turn.get("date_precision", "day"),
            "date": turn["date"], "ordinal": turn["ordinal"], "messages": messages,
            "attachments": turn["user_images"] + turn["assistant_images"],
            "images": turn.get("image_views", []) if images is None else images}


def snippet_text(snippet):
    return "\n".join([f"ORIGINAL TURN {snippet['turn_id']} DATE {snippet['date']}"] +
                     [message_text(m, []) for m in snippet["messages"]])


def image_text(view):
    objects = "; ".join(f"{v} x {k}" for k, v in view["grounded_objects"].items()) or "(none grounded)"
    return (f"IMAGE {view['id']} version={view['version']} origin={view['origin_turn']} role={view['role']}\n"
            f"caption: {view['caption']}\ngrounded_objects: {objects}")


def interaction_header(turn, current=False):
    tid = turn.get("turn_id", turn.get("id"))
    return (f"{'CURRENT ' if current else ''}INTERACTION {tid} DATE {turn['date']} "
            f"SESSION {turn.get('session_id') or 'unknown'} ORDER {turn['ordinal']} "
            f"DATE_PRECISION {turn.get('date_precision', 'day')}")


def message_text(message, attachments):
    markers = " ".join(f"[IMAGE {a['id']}]" for a in attachments)
    label = message.get("speaker") or f"{message['role'].upper()} ({message['id']})"
    return (f"{label}: {message['text']}" +
            (f"\n{markers}" if markers else ""))


def planner_parts(current, pending, current_views):
    """Same interaction/message format as QA evidence. Cache images are text-only."""
    parts = [{"type": "text", "text": "RECENT COMPLETED INTERACTIONS (short-term context):"}]
    for turn in sorted(pending, key=lambda t: t["ordinal"]):
        if turn["ordinal"] >= current["ordinal"]:
            raise ValueError("Planner history contains a current/future interaction")
        parts.append({"type": "text", "text": interaction_header(turn)})
        for role in ("user", "assistant"):
            attachments = turn.get(role + "_images", [])
            parts.append({"type": "text", "text": message_text(
                dialogue_message(turn, role), attachments)})
            for view in turn.get("image_views", []):
                if view["role"] == role:
                    parts.append({"type": "text", "text": image_text(view)})
    parts.append({"type": "text", "text": interaction_header(current, current=True)})
    parts.append({"type": "text", "text": message_text(
        dialogue_message(current, "user"), current["user_images"])})
    views = {v["id"]: v for v in current_views}
    for attachment in current["user_images"]:
        if attachment["id"] in views:
            parts.append({"type": "text", "text": image_text(views[attachment["id"]])})
        parts.append({"type": "text", "text": "CURRENT QUERY IMAGE " + attachment["id"]})
        parts.append({"type": "image", "image_id": attachment["id"], "path": attachment["path"]})
    return parts


def provenance_context(store, provenance, current, graph):
    """Add one complete predecessor/successor, stopping at session boundaries."""
    turns = sorted((t for t in store.all("turn") if t["ordinal"] < current["ordinal"]),
                   key=lambda t: (t["ordinal"], t["id"]))
    positions = {t["id"]: i for i, t in enumerate(turns)}
    expanded = {tid: list(reasons) for tid, reasons in provenance.items() if tid in positions}
    for tid in list(expanded):
        pos = positions[tid]
        for adjacent in (pos - 1, pos + 1):
            if 0 <= adjacent < len(turns):
                if turns[adjacent].get("session_id") != turns[pos].get("session_id"):
                    continue
                neighbor = turns[adjacent]["id"]
                reason = {"kind": "neighbor", "anchor_turn": tid,
                          "direction": "before" if adjacent < pos else "after"}
                expanded.setdefault(neighbor, [])
                if reason not in expanded[neighbor]:
                    expanded[neighbor].append(reason)
    views = {}
    from .vision import image_view
    for descriptor in graph["image"].values():
        views.setdefault(descriptor["turn_id"], []).append(image_view(descriptor))
    background = [make_snippet(t, images=views.get(t["id"], t.get("image_views", [])))
                  for t in turns if t["id"] in expanded]
    return background, expanded


def echo_context(store, turn_ids, current, graph):
    """ECHO's community turns as complete original interactions, with the original images sent in them."""
    wanted = set(turn_ids)
    turns = sorted((t for t in store.all("turn") if t["id"] in wanted and t["ordinal"] < current["ordinal"]),
                   key=lambda t: (t["ordinal"], t["id"]))
    views = {}
    from .vision import image_view
    for descriptor in graph["image"].values():
        views.setdefault(descriptor["turn_id"], []).append(image_view(descriptor))
    background = [make_snippet(t, images=views.get(t["id"], t.get("image_views", []))) for t in turns]
    images = [{k: graph["image"][a["id"]][k] for k in ("id", "key", "path", "turn_id", "role")}
              for t in turns for a in t["user_images"] + t["assistant_images"] if a["id"] in graph["image"]]
    return background, images


def render_extraction(turns, traces, store, settings):
    histories, image_registry, allowed = {}, {}, {}
    manifest = {"history_definitions": {}, "image_definitions": {}, "dropped_background": [],
                "history_tokens": 0, "target_turns": [t["id"] for t in turns], "quote_sources": {}}
    target_ids, preceding = {t["id"] for t in turns}, set()
    blocks = [f"SCENARIO {store.scenario}\nCURRENT INTERACTIONS (chronological):"]

    def render_image(view, tid):
        iid = view["id"]
        if iid in image_registry:
            return f"IMAGE_REF {iid} (expanded at {image_registry[iid]})"
        image_registry[iid] = tid
        manifest["image_definitions"][iid] = {"at_turn": tid, "version": view["version"]}
        return image_text(view)

    for turn in turns:
        tid = turn["id"]
        block = [f"\nINTERACTION {tid} DATE {turn['date']}"]
        for role in ("user", "assistant"):
            block.append(f"{speaker_name(turn, role)}: (message_id={tid}:{role}; turn_id={tid})")
            for part in re.finditer(r"\S.*?(?:[.!?](?=\s|$)|$)", turn[role], re.S):
                qid = f"TEXT_{len(manifest['quote_sources']) + 1:03d}"
                manifest["quote_sources"][qid] = {"source_turn_id": tid,
                    "source_message_id": f"{tid}:{role}", "source_quote": part.group()}
                block.append(f"[{qid}] {part.group()}")
        allowed[tid] = set()
        for view in turn.get("image_views", []):
            block.append(render_image(view, tid))
            allowed[tid].add(view["id"])
        trace = traces.get(tid) or {}
        backgrounds = list(trace.get("background", []))
        known = {s["turn_id"] for s in backgrounds}
        for pid in trace.get("pending_turn_ids", []):
            if pid in preceding:
                block.append(f"PENDING_REF INTERACTION {pid}")
            elif pid not in target_ids and pid not in known:
                prior = store.get("turn", pid)
                if prior:
                    backgrounds.append(make_snippet(prior))
                    known.add(pid)
        block.append("<BACKGROUND_READ_ONLY>")
        for snippet in backgrounds:
            if snippet["turn_id"] in target_ids:
                block.append(f"BACKGROUND_REF INTERACTION {snippet['turn_id']}")
            else:
                sid = snippet["id"]
                if sid in histories:
                    block.append(f"BACKGROUND_REF {histories[sid]['ref']} (expanded at {histories[sid]['at_turn']})")
                else:
                    ref = f"H{len(histories) + 1:04d}"
                    histories[sid] = {"ref": ref, "at_turn": tid}
                    manifest["history_definitions"][ref] = {"snippet_id": sid, "at_turn": tid}
                    text = snippet_text(snippet)
                    manifest["history_tokens"] += estimate_tokens(text)
                    block.append(f"{ref} [FULL]\n{text}")
            for view in snippet.get("images", []):
                block.append(render_image(view, tid))
                allowed[tid].add(view["id"])
        for view in trace.get("retrieved_image_views", []):
            block.append(render_image(view, tid))
            allowed[tid].add(view["id"])
        for view in trace.get("pending_image_views", []):
            if view["origin_turn"] in preceding:
                block.append(render_image(view, tid))
                allowed[tid].add(view["id"])
        block.extend(["</BACKGROUND_READ_ONLY>", "ALLOWED_IMAGES: " + json.dumps(sorted(allowed[tid]))])
        blocks.append("\n".join(block))
        preceding.add(tid)
    blocks.append("\nEXTRACTION TARGETS ONLY: " + json.dumps(manifest["target_turns"]))
    prompt = "\n".join(blocks)
    manifest["allowed_images"] = {k: sorted(v) for k, v in allowed.items()}
    manifest["estimated_tokens"] = estimate_tokens(prompt)
    return prompt, manifest


def qa_parts(current, trace, pending, current_images=None):
    """No generated facts, captions, episodes or graph associations reach Reader."""
    parts, placed = [], set()
    echo = trace.get("echo") or {}
    selected = {a["id"]: a for a in trace.get("retrieved_images", []) + echo.get("images", [])}
    all_pending = {p["id"]: p for p in pending}
    interactions = {s["turn_id"]: s for s in trace.get("background", [])
                    if s["turn_id"] not in all_pending}
    for turn in pending:
        interactions[turn["id"]] = make_snippet(turn)
        for attachment in turn["user_images"] + turn["assistant_images"]:
            selected[attachment["id"]] = attachment
    # ECHO turns keep their evidence type: a separate section, never repeating an interaction above.
    related = [s for s in echo.get("background", []) if s["turn_id"] not in interactions]

    def text(value):
        parts.append({"type": "text", "text": value})

    def photo(attachment):
        iid = attachment["id"]
        if iid in placed:
            text(f"IMAGE_REF {iid} (original image shown earlier)")
            return
        text(f"ORIGINAL IMAGE {iid} | sent in {attachment['turn_id']}:{attachment['role']}")
        parts.append({"type": "image", "image_id": iid, "path": attachment["path"],
                      "origin_turn": attachment["turn_id"], "role": attachment["role"]})
        placed.add(iid)

    def dialogue(snippets):
        for snippet in sorted(snippets, key=lambda s: (s["ordinal"], s["turn_id"])):
            text("\n" + interaction_header(snippet))
            for message in snippet["messages"]:
                attachments = [a for a in snippet.get("attachments", []) if a["role"] == message["role"]]
                text(message_text(message, attachments))
                for attachment in attachments:
                    if attachment["id"] in selected:
                        photo(selected[attachment["id"]])

    if related:
        text("RELATED BACKGROUND DIALOGUE (earlier interactions on the topic; original messages):")
        dialogue(related)
    text(("\n" if related else "") + "RAW DIALOGUE (chronological; original messages):")
    dialogue(interactions.values())
    if set(selected) - placed:
        raise ValueError(f"Retrieved images lack provenance interactions: {sorted(set(selected) - placed)}")
    text("\n" + interaction_header(current, current=True))
    text(message_text(dialogue_message(current, "user"),
                      current['user_images']))
    for attachment in current["user_images"]:
        photo(attachment)
    return parts


def referenced_images(parts):
    """Every image the Reader input refers to, as pixels or as an [IMAGE id] marker, with the interaction that
    sent it, in order of appearance."""
    images, turn = {}, None
    for part in parts:
        if part["type"] == "image":
            images.setdefault(part["image_id"], part.get("origin_turn"))
            continue
        for line in part["text"].splitlines():
            header = re.match(r"(?:CURRENT )?INTERACTION (\S+) DATE ", line)
            turn = header.group(1) if header else turn
            for iid in re.findall(r"\[IMAGE ([^\]\s]+)\]", line):
                images.setdefault(iid, turn)
    return images


def qa_context(current, trace, pending, current_images=None):
    return "\n".join(p["text"] if p["type"] == "text" else f"[ORIGINAL IMAGE {p['image_id']}]"
                     for p in qa_parts(current, trace, pending, current_images))


def factual_source_blocks(snippets):
    """Stable console card IDs, independent of Reader usage and retrieval ranking."""
    ordered = sorted(snippets, key=lambda s: (s["date"], s.get("session_id") or "", s["ordinal"]))
    blocks, previous = [], None
    for snippet in ordered:
        if (previous is None or previous.get("session_id") != snippet.get("session_id")
                or previous["ordinal"] + 1 != snippet["ordinal"]):
            blocks.append({"id": f"F{len(blocks) + 1}", "turn_ids": []})
        blocks[-1]["turn_ids"].append(snippet["turn_id"])
        previous = snippet
    return blocks


def label_factual_parts(parts, blocks):
    """Label original interactions in a console-only copy, preserving image order and bytes.

    Prepared QA input stays immutable and evaluation never receives console labels. Only blocks
    actually present in that prepared input may be reported by the Reader as used evidence.
    """
    headers = {tid: block["id"] for block in blocks for tid in block["turn_ids"]}
    result, presented = [], set()
    for part in parts:
        value = part.get("text", "")
        match = re.match(r"\s*INTERACTION (\S+) DATE ", value) if part["type"] == "text" else None
        bid = headers.get(match.group(1)) if match else None
        if bid:
            result.append({**part, "text": f"\nFACTUAL SOURCE {bid}\n{value.lstrip()}"})
            presented.add(bid)
        else:
            result.append(part)
    return result, [block["id"] for block in blocks if block["id"] in presented]

