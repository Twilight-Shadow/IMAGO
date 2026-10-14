"""SAM grounding, MGIDT containment, immutable crop IDs and initial image views."""
import copy
import hashlib
import time
from collections import Counter
from pathlib import Path
import numpy as np
from PIL import Image
from .prompts import IMAGE_DESCRIBER
from .util import normalize, stable_id


class SAM3:
    def __init__(self, checkpoint: Path, settings, device="cuda:0"):
        import torch
        from sam3 import build_sam3_image_model
        from sam3.model.sam3_image_processor import Sam3Processor
        if device.startswith("cuda") and torch.cuda.device_count() != 1:
            raise RuntimeError("SAM3 requires the single authorized GPU.")
        self.torch, self.device, self.settings = torch, device, settings
        self.model = build_sam3_image_model(checkpoint_path=str(checkpoint), device=device,
                                           load_from_HF=False, eval_mode=True).eval().to(device)
        self.processor = Sam3Processor(self.model, device=device, confidence_threshold=settings.sam_score)
        self.cached_key, self.state = None, None
        self.version = "sam3-9999e2341ceef5e1-score-" + str(settings.sam_score)
        self.stats = {"backbone_calls": 0, "prompt_calls": 0, "backbone_hits": 0, "seconds": 0.0}

    def ground(self, image_path: str, concept: str) -> list[dict]:
        torch, start = self.torch, time.perf_counter()
        path = Path(image_path)
        key = (str(path.resolve()), path.stat().st_mtime_ns, path.stat().st_size)
        with Image.open(path) as opened:
            image = opened.convert("RGB")
        with torch.inference_mode(), torch.autocast("cuda", dtype=torch.bfloat16,
                                                    enabled=self.device.startswith("cuda")):
            if self.cached_key != key:
                self.state = None
                self.state = self.processor.set_image(image)
                self.cached_key = key
                self.stats["backbone_calls"] += 1
            else:
                self.stats["backbone_hits"] += 1
            self.processor.reset_all_prompts(self.state)
            out = self.processor.set_text_prompt(state=self.state, prompt=concept)
            self.stats["prompt_calls"] += 1
            masks, scores = out.get("masks"), out.get("scores")
            result = []
            if masks is not None:
                masks = masks.detach().float().cpu().numpy()
                if masks.ndim == 4:
                    masks = masks[:, 0]
                scores = scores.detach().float().cpu().numpy().reshape(-1) if scores is not None else np.ones(len(masks))
                for i in np.argsort(-scores, kind="stable"):
                    if len(result) >= self.settings.max_masks_per_concept:
                        break
                    if not np.isfinite(scores[i]) or scores[i] < self.settings.sam_score:
                        continue
                    mask = masks[i] > 0.5
                    if mask.shape != (image.height, image.width):
                        mask = np.asarray(Image.fromarray(mask.astype(np.uint8)).resize(
                            image.size, Image.Resampling.NEAREST)) > 0
                    ys, xs = np.where(mask)
                    if not len(xs):
                        continue
                    box = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]
                    if box[2] - box[0] < 8 or box[3] - box[1] < 8 or int(mask.sum()) < 64:
                        continue
                    result.append({"mask": mask, "box": box, "score": float(scores[i])})
            self.processor.reset_all_prompts(self.state)
        self.stats["seconds"] += time.perf_counter() - start
        return result


def label_counts(descriptor: dict) -> dict[str, int]:
    labels = {}
    for crop in descriptor.get("crops", []):
        for label in set(crop["labels"]):
            labels.setdefault(normalize(label), set()).add(crop["id"])
    return {label: len(ids) for label, ids in sorted(labels.items())}


def image_view(descriptor: dict) -> dict:
    return {"id": descriptor["id"], "origin_turn": descriptor["turn_id"],
            "role": descriptor["role"], "caption": descriptor["caption"],
            "grounded_objects": label_counts(descriptor), "version": descriptor["version"]}


class ImageManager:
    def __init__(self, store, gateway, embedder, sam, settings):
        self.store, self.gateway, self.emb, self.sam, self.settings = store, gateway, embedder, sam, settings
        self.assets = store.directory / "assets"
        self.assets.mkdir(exist_ok=True)
        self.stats = {"new_images": 0, "new_crops": 0, "reused_crops": 0, "grounding_cache_hits": 0}

    def _mask(self, crop):
        with np.load(crop["mask_path"], allow_pickle=False) as arr:
            return np.unpackbits(arr["bits"])[:int(np.prod(arr["shape"]))].reshape(arr["shape"]).astype(bool)

    def _add(self, descriptor, concept, records):
        changed = False
        ids = []
        for record in records:
            mask = record["mask"]
            duplicate = None
            for old in descriptor["crops"]:
                old_mask = self._mask(old)
                union = int((old_mask | mask).sum())
                if union and float((old_mask & mask).sum()) / union >= self.settings.dedup_iou:
                    duplicate = old
                    break
            if duplicate:
                ids.append(duplicate["id"])
                if concept not in duplicate["labels"]:
                    duplicate["labels"].append(concept)
                    changed = True
                self.stats["reused_crops"] += 1
                continue
            mask_digest = hashlib.sha256(np.packbits(mask).tobytes()).hexdigest()
            cid = stable_id("crop", descriptor["key"], descriptor["content_sha256"], mask.shape, mask_digest)
            mask_path, crop_path = self.assets / (cid + ".npz"), self.assets / (cid + ".jpg")
            if not mask_path.exists():
                np.savez_compressed(mask_path, bits=np.packbits(mask), shape=np.array(mask.shape))
            if not crop_path.exists():
                with Image.open(descriptor["path"]) as original:
                    original.convert("RGB").crop(record["box"]).save(crop_path)
            crop = {"id": cid, "image_id": descriptor["id"], "labels": [concept],
                    "box": record["box"], "area": int(mask.sum()), "score": record["score"],
                    "mask_path": str(mask_path), "path": str(crop_path), "parent_id": descriptor["root_id"],
                    "vector": self.emb.image([str(crop_path)])[0].tolist()}
            descriptor["crops"].append(crop)
            ids.append(cid)
            changed = True
            self.stats["new_crops"] += 1
        if changed:
            # Choose the smallest containing region; strict area ratio prevents cycles.
            masks = {c["id"]: self._mask(c) for c in descriptor["crops"]}
            for crop in descriptor["crops"]:
                parents = [p for p in descriptor["crops"]
                           if p["area"] >= crop["area"] * self.settings.parent_area_ratio
                           and float((masks[crop["id"]] & masks[p["id"]]).sum()) / crop["area"]
                           >= self.settings.containment]
                crop["parent_id"] = min(parents, key=lambda p: (p["area"], p["id"]))["id"] if parents else descriptor["root_id"]
            descriptor["version"] += 1
        return sorted(set(ids))

    def ground(self, descriptor, concept):
        concept = normalize(concept)
        cache_key = stable_id("ground", descriptor["content_sha256"], self.sam.version, concept,
                              self.settings.max_masks_per_concept)
        # A cached concept maps to canonical IDs, including the empty failure result.
        if cache_key in descriptor["grounded_concepts"]:
            self.stats["grounding_cache_hits"] += 1
            return descriptor["grounded_concepts"][cache_key]
        records = self.sam.ground(descriptor["path"], concept)
        ids = self._add(descriptor, concept, records)
        descriptor["grounded_concepts"][cache_key] = ids
        return ids

    def ensure(self, attachment):
        old = self.store.get("image_cache", attachment["id"])
        signature = hashlib.sha256(Path(attachment["path"]).read_bytes()).hexdigest()
        if old:
            if old["content_sha256"] != signature or old["key"] != attachment["key"]:
                raise ValueError("An image ID must not change pixels or namespace")
            return old
        description = self.gateway.complete("image_description", IMAGE_DESCRIBER,
                                             "Describe this new image.", image_path=attachment["path"],
                                             max_tokens=650)
        if not isinstance(description.get("caption"), str) or not isinstance(description.get("concepts"), list):
            raise ValueError("Invalid image description response")
        descriptor = {**attachment, "caption": description["caption"], "crops": [],
                      "root_id": stable_id("root", attachment["key"], signature),
                      "content_sha256": signature, "version": 0, "grounded_concepts": {},
                      "vector": self.emb.image([attachment["path"]])[0].tolist()}
        concepts = list(dict.fromkeys(normalize(x) for x in description["concepts"] if isinstance(x, str) and x.strip()))
        for concept in concepts[:self.settings.max_concepts]:
            self.ground(descriptor, concept)
        self.store.put("image_cache", attachment["id"], descriptor)
        self.stats["new_images"] += 1
        return descriptor

    def visible(self, ids):
        return [image_view(d) for iid in dict.fromkeys(ids)
                if (d := self.store.get("image_cache", iid)) is not None]

    def align(self, graph, mention, canonical_entity_id, cache_id):
        decisions = []
        for iid in mention["candidate_image_ids"]:
            descriptor = copy.deepcopy(graph["image"].get(iid) or self.store.get("image_cache", iid))
            if not descriptor:
                continue
            previous = {c["id"] for c in descriptor["crops"]}
            ids = self.ground(descriptor, mention["concept"])
            graph["image"][iid] = descriptor
            status = "grounding_failed" if not ids else "ambiguous" if len(ids) > 1 else "accepted"
            decision_id = stable_id("align", cache_id, canonical_entity_id, mention["source_message_id"],
                                    mention["source_quote"], iid, mention["concept"])
            decision = {"id": decision_id, "entity_id": canonical_entity_id, "image_id": iid,
                        "candidate_crop_ids": ids, "status": status,
                        "mention": mention, "cache_id": cache_id, "revision": self.store.revision + 1,
                        "historical_image": descriptor["turn_id"] != mention["source_turn_id"],
                        "reused_crop_ids": [cid for cid in ids if cid in previous]}
            graph["decision"][decision_id] = decision
            if status == "accepted":
                alignment_id = stable_id("link", canonical_entity_id, iid, ids[0])
                alignment = graph["alignment"].setdefault(
                    alignment_id, {"id": alignment_id, "entity_id": canonical_entity_id, "image_id": iid,
                                   "crop_id": ids[0], "evidence": [], "created_revision": self.store.revision + 1})
                if decision_id not in alignment["evidence"]:
                    alignment["evidence"].append(decision_id)
            decisions.append(decision)
        if not mention["candidate_image_ids"]:
            did = stable_id("unresolved", cache_id, canonical_entity_id, mention["source_message_id"], mention["source_quote"])
            graph["decision"][did] = {"id": did, "status": "no_candidate", "mention": mention,
                                     "entity_id": canonical_entity_id, "revision": self.store.revision + 1}
        return decisions

