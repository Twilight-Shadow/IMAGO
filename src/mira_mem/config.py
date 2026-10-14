from dataclasses import asdict, dataclass
import os
import subprocess
import sys


@dataclass
class Settings:
    cache_tokens: int = 400
    topic_threshold: float = 0.50
    topic_window: int = 2
    entity_threshold: float = 0.95
    relation_threshold: float = 0.97
    snippet_tokens: int = 160
    snippets_per_turn: int = 3
    background_tokens: int = 1200
    history_images_per_turn: int = 4
    history_images_per_prompt: int = 8
    prompt_tokens: int = 8000
    extraction_output_tokens: int = 3000
    sam_score: float = 0.50
    dedup_iou: float = 0.90
    containment: float = 0.90
    parent_area_ratio: float = 1.10
    max_concepts: int = 12
    max_masks_per_concept: int = 8
    fact_k: int = 10
    match_k: int = 10
    match_candidates: int = 12
    match_node_budget: int = 20000
    ppr_alpha: float = 0.15
    ppr_tau: float = 0.10
    ppr_beta: float = 0.10
    echo_enabled: bool = False
    enable_thinking: bool = False

    def __post_init__(self):
        if self.echo_enabled:
            raise ValueError("ECHO is not trained: execution is disabled in this release.")
        if self.cache_tokens <= 0 or self.prompt_tokens <= 0:
            raise ValueError("Token budgets must be positive.")

    def to_dict(self):
        return asdict(self)


def select_gpu(index: int = 4) -> dict:
    """Resolve the physical nvidia-smi index BEFORE importing torch."""
    if index != 4:
        raise ValueError("This deployment is restricted to physical GPU 4.")
    if "torch" in sys.modules:
        raise RuntimeError("GPU isolation must precede torch imports.")
    uuid = subprocess.check_output(
        ["nvidia-smi", "-i", str(index), "--query-gpu=uuid", "--format=csv,noheader"],
        text=True, timeout=10,
    ).strip()
    if not uuid.startswith("GPU-") or "\n" in uuid:
        raise RuntimeError("Cannot resolve the authorized GPU.")
    os.environ["CUDA_DEVICE_ORDER"] = "PCI_BUS_ID"
    os.environ["CUDA_VISIBLE_DEVICES"] = uuid
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    return {"physical_index": index, "uuid": uuid, "torch_device": "cuda:0"}

