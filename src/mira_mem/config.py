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
    sam_score: float = 0.50
    dedup_iou: float = 0.90
    containment: float = 0.90
    parent_area_ratio: float = 1.10
    fact_k: int = 5
    visual_k: int = 5
    match_k: int = 10
    # Legacy settings accepted for existing stores; native exact HSGM ignores both.
    match_candidates: int | None = None
    match_node_budget: int | None = None
    ppr_alpha: float = 0.15
    ppr_tau: float = 0.10
    ppr_beta: float = 0.10
    echo_enabled: bool = False
    enable_thinking: bool = False
    text_embedding_model: str = "qwen3.7-text-embedding"
    text_embedding_dim: int = 1024

    def __post_init__(self):
        if self.echo_enabled:
            raise ValueError("ECHO is not trained: execution is disabled in this release.")
        if self.cache_tokens <= 0:
            raise ValueError("Cache flush threshold must be positive.")

    def to_dict(self):
        return asdict(self)


def select_gpu(index: int = 4) -> dict:
    """Resolve the physical nvidia-smi index BEFORE importing torch."""
    if index not in (3, 4):
        raise ValueError("This deployment is restricted to physical GPU 3 or 4.")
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

