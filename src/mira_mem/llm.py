"""One audited gateway for planning, image description, extraction and QA."""
import base64
import io
import json
import mimetypes
from hashlib import sha256
import time
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
import httpx
from PIL import Image
from .util import stable_id, parse_json
from .image_io import model_image


class ModelError(RuntimeError):
    pass


# Short calls normally finish in seconds (stored runs: planner <= 35 s, Reader <= 17 s). A provider that
# stalls beyond this is retried with the identical request instead of holding the question for minutes.
# Extraction legitimately runs longer and keeps the client's 120 s read timeout.
INTERACTIVE_TIMEOUT = {"planner": 40, "reader": 40, "image_description": 40}


def encode_original_image(path, uri_limit=20 * 1024 * 1024):
    """Send a full-frame image with longest edge <=2048; never overwrite the source."""
    data = Path(path).read_bytes()
    original_hash = sha256(data).hexdigest()
    mime = mimetypes.guess_type(path)[0] or "image/jpeg"
    info = {"path": str(path), "original_sha256": original_hash,
            "original_bytes": len(data), "reencoded": False}
    def uri(raw, content_type):
        return f"data:{content_type};base64," + base64.b64encode(raw).decode()
    encoded = uri(data, mime)
    with Image.open(io.BytesIO(data)) as opened:
        original = model_image(opened)
        resized = original.size != opened.size
        info.update({"dimensions": list(opened.size), "transport_dimensions": list(original.size),
                     "resized": resized})
        if resized or len(encoded) > uri_limit:
            for quality in (90, 85, 80, 75):
                buffer = io.BytesIO()
                original.save(buffer, format="JPEG", quality=quality, optimize=True,
                              exif=opened.info.get("exif", b""))
                data = buffer.getvalue()
                encoded = uri(data, "image/jpeg")
                if len(encoded) <= uri_limit:
                    info.update({"reencoded": True, "jpeg_quality": quality})
                    break
            else:
                raise ModelError("Full-frame image exceeds provider data-URI limit after re-encoding.")
    info.update({"transport_sha256": sha256(data).hexdigest(), "transport_bytes": len(data)})
    return encoded, info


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
        self._encoded_images = {}
        self.client = httpx.Client(timeout=httpx.Timeout(120, connect=15), follow_redirects=False)

    def complete(self, kind, system, prompt, *, image_path=None, json_output=True):
        content = prompt
        if image_path:
            content = [{"type": "text", "text": prompt}, {"type": "image", "path": str(image_path)}]
        signatures = []
        image_transport = []
        if isinstance(content, list):
            encoded = []
            for part in content:
                if part["type"] == "text":
                    encoded.append({"type": "text", "text": part["text"]})
                elif part["type"] == "image":
                    path = Path(part["path"])
                    key = (str(path), path.stat().st_size, path.stat().st_mtime_ns)
                    if key not in self._encoded_images:
                        self._encoded_images[key] = encode_original_image(path)
                    url, info = self._encoded_images[key]
                    signatures.append(info["transport_sha256"])
                    image_transport.append(info)
                    encoded.append({"type": "image_url", "image_url": {
                        "url": url}})
                else:
                    raise ValueError("Unsupported multimodal part")
            content = encoded
        # This provider's Qwen 3.8 Flash JSON mode repeatedly turns planner
        # string arrays into ID objects. Paired real-input probes pass with the
        # same JSON prompt and ordinary decoding. Keep parsing/validation strict
        # and isolate this transport change from previously cached responses.
        prompt_json = json_output and kind == "planner" and self.model.lower() == "qwen3.8-flash"
        request_key = stable_id("call_prompt_json_v1" if prompt_json else "call_unbounded_v2",
                                self.model, kind, system, prompt, signatures,
                                self.thinking, 0.0, json_output)
        cached = self.store.get("response", request_key)
        if cached:
            if cached.get("finish_reason") == "length":
                raise ModelError("Provider truncated the saved response; no local output cap was set.")
            return parse_json(cached["text"]) if json_output else cached["text"]
        payload = {"model": self.model, "messages": [{"role": "system", "content": system},
                   {"role": "user", "content": content}], "stream": False,
                   "temperature": 0.0}
        if json_output and not prompt_json:
            payload["response_format"] = {"type": "json_object"}
        if self.model.lower().startswith("qwen"):
            payload["enable_thinking"] = self.thinking
        start = time.perf_counter()
        for attempt in range(3):
            try:
                limit = INTERACTIVE_TIMEOUT.get(kind)
                r = self.client.post(self.url, headers={"Authorization": "Bearer " + self._key}, json=payload,
                                     **({"timeout": httpx.Timeout(limit, connect=15)} if limit else {}))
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
                                     "image_transport": image_transport,
                                     "enable_thinking": self.thinking, "attempt": attempt + 1,
                                     "response_format": payload.get("response_format", {"type": "text"})})
                self.store.put("response", request_key, {"text": text, "kind": kind, "finish_reason": finish})
                if not text or finish == "length":
                    raise ModelError("Empty or provider-truncated response; no local output cap was set.")
                return parse_json(text) if json_output else text
            except httpx.RequestError as exc:
                self.store.log_call({"kind": kind, "request_key": request_key,
                                     "status": type(exc).__name__, "attempt": attempt + 1})
                if attempt == 2:
                    raise ModelError("Model transport failure: " + type(exc).__name__) from None
                time.sleep(2 ** attempt)

