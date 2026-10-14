import hashlib
import json
import math
import re
from pathlib import Path


def estimate_tokens(text: str) -> int:
    return max(math.ceil(len(text) / 4), math.ceil(1.3 * len(text.split()))) if text else 0


def normalize(text: str) -> str:
    return " ".join(text.casefold().split())


def stable_id(prefix: str, *parts) -> str:
    raw = json.dumps(parts, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return prefix + "_" + hashlib.sha256(raw.encode()).hexdigest()[:20]


def canonical_json(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def write_json(path: Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def parse_json(text: str):
    text = text.strip()
    fence = chr(96) * 3
    if text.startswith(fence):
        lines = text.splitlines()
        if lines[-1].strip() != fence:
            raise ValueError("Unclosed JSON code fence")
        text = "\n".join(lines[1:-1])
    obj = json.loads(text)
    if not isinstance(obj, dict):
        raise ValueError("Expected a JSON object")
    return obj


def quote_spans(text: str, quote: str) -> list[list[int]]:
    return [[m.start(), m.start() + len(quote)] for m in re.finditer(re.escape(quote), text)] if quote else []


def round_text(turn: dict) -> str:
    from .speakers import speaker_name
    return f"{speaker_name(turn, 'user')}: {turn['user']}\n{speaker_name(turn, 'assistant')}: {turn['assistant']}"

