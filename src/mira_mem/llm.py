"""One audited gateway for planning, image description, extraction and QA."""
import base64
import io
import json
import time
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
import httpx
from PIL import Image
from .util import stable_id, parse_json


class ModelError(RuntimeError):
    pass


class Gateway:
    def __init__(self, config_path: Path, store, enable_thinking=False):
        cfg = json.loads(config_path.read_text(encoding="utf-8-sig"))
        if any(not isinstance(cfg.get(k), str) or not cfg[k].strip()
               for k in ("model", "base-url", "api-key")):
            raise ValueError("llm.json requires model, base-url and api-key strings")
        self.model, self._key = cfg["model"].strip(), cfg["api-key"].strip()
        parts = urlsplit(cfg["base-url"].strip().rstrip("/"))
        path = parts.path.rstrip("/") or "/v1"
        if not path.endswith("/chat/completions"):
            path += "/chat/completions"
        self.url = urlunsplit((parts.scheme, parts.netloc, path, parts.query, ""))
        self.store, self.thinking = store, enable_thinking
        self.client = httpx.Client(timeout=httpx.Timeout(120, connect=15), follow_redirects=False)

    def complete(self, kind, system, prompt, *, image_path=None, max_tokens=3000, json_output=True):
        content = prompt
        image_signature = None
        if image_path:
            from hashlib import sha256
            image_signature = sha256(Path(image_path).read_bytes()).hexdigest()
            with Image.open(image_path) as im:
                im = im.convert("RGB")
                im.thumbnail((1280, 1280))
                buf = io.BytesIO()
                im.save(buf, format="JPEG", quality=88)
            content = [{"type": "text", "text": prompt},
                       {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," +
                                                         base64.b64encode(buf.getvalue()).decode()}}]
        request_key = stable_id("call", self.model, kind, system, prompt, image_signature,
                                max_tokens, self.thinking, 0.0, json_output)
        cached = self.store.get("response", request_key)
        if cached:
            return parse_json(cached["text"]) if json_output else cached["text"]
        payload = {"model": self.model, "messages": [{"role": "system", "content": system},
                   {"role": "user", "content": content}], "max_tokens": max_tokens, "stream": False,
                   "temperature": 0.0}
        if json_output:
            payload["response_format"] = {"type": "json_object"}
        if self.model.lower().startswith("qwen"):
            payload["enable_thinking"] = self.thinking
        start = time.perf_counter()
        for attempt in range(3):
            try:
                r = self.client.post(self.url, headers={"Authorization": "Bearer " + self._key},
                                     json=payload)
                if r.status_code in (429, 502, 503, 504) and attempt < 2:
                    self.store.log_call({"kind": kind, "request_key": request_key,
                                         "status": r.status_code, "attempt": attempt + 1})
                    time.sleep(2 ** attempt)
                    continue
                if r.status_code != 200:
                    try:
                        detail = str(r.json().get("error", {}).get("message", ""))[:400]
                    except Exception:
                        detail = "Non-JSON error response"
                    raise ModelError(f"Model HTTP {r.status_code}: " + detail.replace(self._key, "[REDACTED]"))
                data = r.json()
                text = data["choices"][0]["message"].get("content") or ""
                finish = data["choices"][0].get("finish_reason")
                self.store.log_call({"kind": kind, "request_key": request_key, "model": self.model,
                                     "status": 200, "seconds": round(time.perf_counter() - start, 3),
                                     "usage": data.get("usage", {}), "finish_reason": finish,
                                     "enable_thinking": self.thinking, "attempt": attempt + 1})
                if not text or finish == "length":
                    raise ModelError("Empty or truncated response; resume from saved inputs.")
                self.store.put("response", request_key, {"text": text, "kind": kind})
                return parse_json(text) if json_output else text
            except httpx.RequestError as exc:
                self.store.log_call({"kind": kind, "request_key": request_key,
                                     "status": type(exc).__name__, "attempt": attempt + 1})
                if attempt == 2:
                    raise ModelError("Model transport failure: " + type(exc).__name__) from None
                time.sleep(2 ** attempt)

