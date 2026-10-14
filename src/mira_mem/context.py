"""Bounded verbatim evidence, per-prompt reference registry and image allowlists."""
import json
import re
from .util import estimate_tokens, stable_id


def clip_message(text, quote="", budget=80):
    if estimate_tokens(text) <= budget:
        return text, [0, len(text)]
    if quote and quote in text:
        start, end = text.index(quote), text.index(quote) + len(quote)
        if estimate_tokens(quote) >= budget:
            return quote, [start, end]
    else:
        start, end = 0, 0
    remaining = max(0, budget * 4 - (end - start))
    lo, hi = max(0, start - remaining // 3), min(len(text), end + remaining * 2 // 3)
    if not quote:
        hi = min(len(text), budget * 4)
    # Prefer sentence boundaries, otherwise preserve a contiguous word-boundary span.
    left = text.rfind(". ", 0, lo)
    if left >= 0 and start - left < budget * 4:
        lo = left + 2
    elif lo > 0:
        space = text.find(" ", lo, start + 1)
        if space >= 0:
            lo = space + 1
    stop = text.find(". ", end, hi)
    if stop >= 0:
        hi = stop + 1
    elif hi < len(text):
        space = text.rfind(" ", end, hi)
        if space >= end:
            hi = space
    return text[lo:hi], [lo, hi]


def make_snippet(turn, settings, evidence=None, images=None):
    evidence = evidence or {}
    messages = []
    for role in ("user", "assistant"):
        quote = evidence.get("source_quote", "") if evidence.get("speaker") == role else ""
        text, span = clip_message(turn[role], quote, settings.snippet_tokens // 2)
        messages.append({"id": f"{turn['id']}:{role}", "role": role, "text": text, "span": span})
    sid = stable_id("snippet", turn["key"], messages)
    return {"id": sid, "turn_id": turn["id"], "date": turn["date"], "messages": messages,
            "images": images or turn.get("image_views", [])}


def snippet_text(snippet):
    lines = [f"ORIGINAL TURN {snippet['turn_id']} DATE {snippet['date']}"]
    for message in snippet["messages"]:
        lines.append(f"{message['role'].upper()} ({message['id']}): {message['text']}")
    return "\n".join(lines)


def image_text(view):
    objects = "; ".join(f"{k} x {v}" for k, v in view["grounded_objects"].items()) or "(none grounded)"
    return (f"IMAGE {view['id']} version={view['version']} origin={view['origin_turn']} role={view['role']}\n"
            f"caption: {view['caption']}\ngrounded_objects: {objects}")


def render_extraction(turns, traces, store, settings):
    histories, image_registry, allowed = {}, {}, {}
    manifest = {"history_definitions": {}, "image_definitions": {}, "dropped_background": [],
                "history_tokens": 0, "target_turns": [t["id"] for t in turns], "quote_sources": {}}
    target_ids, preceding = {t["id"] for t in turns}, set()
    history_images = set()
    blocks = [f"SCENARIO {store.scenario}\nCURRENT INTERACTIONS (chronological):"]

    def render_image(view, tid, current=False):
        iid = view["id"]
        if not current and iid not in image_registry and iid not in history_images:
            if len(history_images) >= settings.history_images_per_prompt:
                return None
            history_images.add(iid)
        if iid in image_registry:
            return f"IMAGE_REF {iid} (expanded at {image_registry[iid]})"
        image_registry[iid] = tid
        manifest["image_definitions"][iid] = {"at_turn": tid, "version": view["version"]}
        return image_text(view)

    for turn in turns:
        tid = turn["id"]
        block = [f"\nINTERACTION {tid} DATE {turn['date']}"]
        for role in ("user", "assistant"):
            block.append(f"{role.upper()} (message_id={tid}:{role}; turn_id={tid}):")
            for part in re.finditer(r"\S.*?(?:[.!?](?=\s|$)|$)", turn[role], re.S):
                qid = f"Q{len(manifest['quote_sources']) + 1:03d}"
                quote = part.group()
                manifest["quote_sources"][qid] = {"source_turn_id": tid,
                    "source_message_id": f"{tid}:{role}", "source_quote": quote}
                block.append(f"[{qid}] {quote}")
        allowed[tid] = set()
        for view in turn.get("image_views", []):
            block.append(render_image(view, tid, current=True))
            allowed[tid].add(view["id"])
        trace = traces.get(tid, {})
        backgrounds = list(trace.get("background", []))
        # Previous pending rounds can become history after an overflow flush.
        known = {s["turn_id"] for s in backgrounds}
        for pid in trace.get("pending_turn_ids", []):
            if pid in preceding:
                block.append(f"PENDING_REF INTERACTION {pid}")
                continue
            if pid not in target_ids and pid not in known:
                prior = store.get("turn", pid)
                if prior:
                    backgrounds.append(make_snippet(prior, settings))
                    known.add(pid)
        selected_image_ids = set()
        block.append("<BACKGROUND_READ_ONLY>\nBACKGROUND (reference resolution only; never extraction targets):")
        for snippet in backgrounds:
            if snippet["turn_id"] in preceding:
                block.append(f"BACKGROUND_REF INTERACTION {snippet['turn_id']}")
            else:
                sid = snippet["id"]
                text = snippet_text(snippet)
                cost = estimate_tokens(text)
                if sid not in histories and manifest["history_tokens"] + cost > settings.background_tokens:
                    manifest["dropped_background"].append({"at_turn": tid, "snippet_id": sid, "reason": "budget"})
                    continue
                if sid in histories:
                    block.append(f"BACKGROUND_REF {histories[sid]['ref']} (expanded at {histories[sid]['at_turn']})")
                else:
                    ref = f"H{len(histories) + 1:04d}"
                    histories[sid] = {"ref": ref, "at_turn": tid}
                    manifest["history_definitions"][ref] = {"snippet_id": sid, "at_turn": tid}
                    manifest["history_tokens"] += cost
                    block.append(f"{ref} [FULL]\n{text}")
            for view in snippet.get("images", []):
                if len(selected_image_ids) >= settings.history_images_per_turn:
                    break
                rendered = render_image(view, tid)
                if rendered:
                    block.append(rendered)
                    allowed[tid].add(view["id"])
                    selected_image_ids.add(view["id"])
        for view in trace.get("pending_image_views", []):
            if view["origin_turn"] in preceding:
                rendered = render_image(view, tid, current=True)
                block.append(rendered)
                allowed[tid].add(view["id"])
        block.append("</BACKGROUND_READ_ONLY>")
        block.append("ALLOWED_IMAGES: " + json.dumps(sorted(allowed[tid])))
        blocks.append("\n".join(block))
        preceding.add(tid)
    blocks.append("\nEXTRACTION TARGETS ONLY: " + json.dumps(manifest["target_turns"]) +
                  "\nExtract CURRENT [Q...] assertions, mentions and episodes only. "
                  "BACKGROUND is already stored: do not repeat its facts or episodes. "
                  "Every entity needs source_text_ids citing CURRENT Q lines where it is mentioned "
                  "(a resolved pronoun is valid). Empty facts is valid for a discussion of hypotheses. "
                  "Return the four JSON arrays now.")
    prompt = "\n".join(blocks)
    manifest["allowed_images"] = {k: sorted(v) for k, v in allowed.items()}
    manifest["estimated_tokens"] = estimate_tokens(prompt)
    if manifest["estimated_tokens"] > settings.prompt_tokens:
        # No silent truncation of target interactions, and no extra extraction window.
        raise ValueError("Extraction input exceeds configured budget; pending cache is preserved.")
    return prompt, manifest


def qa_context(current, trace, pending, current_images):
    blocks = ["RETRIEVED EVIDENCE:",
              "IMAGE IDENTITY: image captions and similarity hits are candidates only; proximity "
              "to a snippet does not associate that image with its named entity. Each image has its "
              "own origin turn. Explicit stored crop links follow; these are model-supported links, "
              "not independently verified identities.",
              "STORED_IMAGE_ENTITY_LINKS: " + json.dumps(trace.get("image_entity_links", []), ensure_ascii=False)]
    seen = set()
    for fact in trace.get("facts", []):
        blocks.append("FACT " + json.dumps(fact, ensure_ascii=False))
    for snippet in trace.get("background", []):
        if snippet["turn_id"] not in {p["id"] for p in pending} and snippet["id"] not in seen:
            blocks.append(snippet_text(snippet))
            blocks.extend(image_text(v) for v in snippet.get("images", []))
            seen.add(snippet["id"])
    blocks.append("ALL UNFLUSHED INTERACTIONS:")
    for turn in pending:
        blocks.append(f"INTERACTION {turn['id']} DATE {turn['date']}\n"
                      f"USER: {turn['user']}\nASSISTANT: {turn['assistant']}")
        blocks.extend(image_text(v) for v in turn.get("image_views", []))
    blocks.append(f"CURRENT USER {current['id']} DATE {current['date']}:\n{current['user']}")
    blocks.extend(image_text(v) for v in current_images)
    return "\n".join(blocks)

