"""Interface between MIRA-MEM's models and Omni-SimpleMem (third_party/SimpleMem, a pinned submodule).

The submodule stays unmodified. Omni-SimpleMem builds its own encoders and API clients inside its classes;
`install()` routes those entry points to MIRA-MEM's models, so both systems run with one setting:
  text embeddings   MIRA's API model (Settings.text_embedding_model, 1024-d), via mira_mem.text_embedding
  image embeddings  MIRA's Long-CLIP-B (512-d), through mira_mem.embedding (same preprocessing and cache)
  chat models       the llm.json model through its OpenAI-compatible endpoint, with MIRA's thinking setting
Memory settings are Omni-SimpleMem's own Mem-Gallery configuration; every retrieval returns at most TOP_K items.
"""
import json
import sqlite3
import sys
import tempfile
import threading
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OMNI_SOURCE = ROOT / "third_party/SimpleMem/OmniSimpleMem"
TOP_K = 5
_ORIGINALS = {}
_OPENING = threading.Lock()


def ensure_importable():
    """Use the pinned submodule in place when Omni-SimpleMem is not installed."""
    try:
        import omni_memory  # noqa: F401
    except ImportError:
        sys.path.insert(0, str(OMNI_SOURCE))
        import omni_memory  # noqa: F401


class VectorCache:
    """The vector / save_vector / log_call store MIRA's encoders cache into; usable from any thread."""

    def __init__(self, path):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        with self.lock:
            self.db.execute("CREATE TABLE IF NOT EXISTS vectors(key TEXT PRIMARY KEY, data BLOB NOT NULL)")
            self.db.commit()

    def vector(self, key):
        with self.lock:
            row = self.db.execute("SELECT data FROM vectors WHERE key=?", (key,)).fetchone()
        return np.frombuffer(row[0], dtype=np.float32).copy() if row else None

    def save_vector(self, key, vector):
        with self.lock:
            self.db.execute("INSERT OR IGNORE INTO vectors VALUES (?,?)",
                            (key, np.asarray(vector, dtype=np.float32).tobytes()))
            self.db.commit()

    def log_call(self, data):
        """MIRA memories keep a call log; Omni-SimpleMem memories have none."""


class MiraModels:
    """MIRA-MEM's text and image encoders, shared by every Omni-SimpleMem memory of a process."""

    def __init__(self, text_encoder, clip):
        self.text_encoder, self.clip = text_encoder, clip

    @classmethod
    def load(cls, cache_path, llm_config=ROOT / "llm.json", clip=None, device="cuda:0"):
        from mira_mem.config import Settings
        from mira_mem.text_embedding import TextEmbedding
        settings, cache = Settings(), VectorCache(cache_path)
        text = TextEmbedding(llm_config, cache, settings.text_embedding_model, settings.text_embedding_dim)
        if clip is None:
            from mira_mem.embedding import LongCLIP
            clip = LongCLIP(ROOT / "models/LongCLIP-B/longclip-B.pt", cache, device=device)
        return cls(text, clip)

    @property
    def text_dim(self):
        return self.text_encoder.dim

    @property
    def image_dim(self):
        return self.clip.dim

    def texts(self, texts):
        """Unit vectors as lists; an empty text gets [], Omni-SimpleMem's value for a failed embedding."""
        values = [(t or "")[:8000] for t in texts]         # Omni-SimpleMem's own input limit
        filled = [i for i, t in enumerate(values) if t.strip()]
        out = [[] for _ in values]
        if filled:
            for i, vector in zip(filled, self.text_encoder.text([values[i] for i in filled])):
                out[i] = vector.tolist()
        return out

    def images(self, images):
        """Long-CLIP unit vectors through MIRA's path-based encoder: its preprocessing and its cache keys."""
        from omni_memory.utils.openvision_clip import to_pil_image
        out = []
        for image in images:
            if isinstance(image, (str, Path)):
                out.append(self.clip.image([str(image)])[0])
                continue
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "image.png"
                to_pil_image(image).convert("RGB").save(path)
                out.append(self.clip.image([str(path)])[0])
        return [np.asarray(v, dtype=np.float32) for v in out]


def api_root(base_url):
    """llm.json may name the chat endpoint; the OpenAI SDK wants the API root."""
    parts = urlsplit(base_url.strip().rstrip("/"))
    path = parts.path.rstrip("/")
    for suffix in ("/chat/completions", "/embeddings"):
        if path.endswith(suffix):
            path = path[:-len(suffix)]
    return urlunsplit((parts.scheme, parts.netloc, path or "/v1", parts.query, ""))


def omni_config(models, llm_config=ROOT / "llm.json"):
    """Omni-SimpleMem's Mem-Gallery configuration with MIRA-MEM's models."""
    import yaml
    ensure_importable()
    from omni_memory.core.config import OmniMemoryConfig
    config = OmniMemoryConfig.from_dict(yaml.safe_load((OMNI_SOURCE / "configs/memgallery_config.yaml").read_text()))
    cfg = json.loads(Path(llm_config).read_text(encoding="utf-8-sig"))
    config.llm.api_base_url, config.llm.api_key = api_root(cfg["base-url"]), cfg["api-key"].strip()
    config.set_unified_model(cfg["model"].strip())
    config.embedding.model_name = models.text_encoder.model
    config.embedding.embedding_dim = models.text_dim
    config.embedding.visual_embedding_model = config.entropy_trigger.visual_model_name = models.clip.version
    config.embedding.visual_embedding_dim = models.image_dim
    config.retrieval.default_top_k = config.retrieval.max_expanded_items = TOP_K
    return config


def install(models, thinking=None):
    """Route Omni-SimpleMem's encoders and chat requests to MIRA-MEM's models (process-wide)."""
    ensure_importable()
    from openai.resources.chat.completions import Completions
    from omni_memory.knowledge.graph_retriever import GraphRetriever
    from omni_memory.parametric.parametric_store import ParametricMemoryStore
    from omni_memory.processors.image_processor import ImageProcessor
    from omni_memory.retrieval.bm25_store import BM25Store
    from omni_memory.retrieval.query_processor import QueryProcessor
    from omni_memory.triggers.visual_trigger import VisualEntropyTrigger
    from omni_memory.utils.embedding import EmbeddingService
    from mira_mem.config import Settings
    thinking = Settings().enable_thinking if thinking is None else thinking
    original = lambda owner, name: _ORIGINALS.get((owner, name), getattr(owner, name))
    create, strategy = original(Completions, "create"), original(QueryProcessor, "determine_retrieval_strategy")
    keywords, graph, recall = original(BM25Store, "search"), original(GraphRetriever, "retrieve"), original(ParametricMemoryStore, "recall")

    def chat(self, *args, **kwargs):
        if str(kwargs.get("model", "")).lower().startswith("qwen"):
            kwargs["extra_body"] = {"enable_thinking": thinking, **(kwargs.get("extra_body") or {})}
        return create(self, *args, **kwargs)

    def load_encoder(self):
        self._encoder = "mira-long-clip"

    def load_clip(self):
        self._clip_model = None                        # Omni-SimpleMem's own CLIP is never loaded

    def retrieve_graph(self, query, max_entities=TOP_K, max_hops=2, include_subgraph=False):
        # Omni-SimpleMem keeps twice max_entities related entities; keep TOP_K, with the relations between kept ones.
        result = graph(self, query, min(max_entities, TOP_K), max_hops, include_subgraph)
        result.related_entities = result.related_entities[:TOP_K]
        kept = {e.entity_id for e in result.entities} | {e.entity_id for e, _, _ in result.related_entities}
        result.relations = [r for r in result.relations if r.subject_id in kept and r.object_id in kept]
        result.mau_ids = list({*(m for e in result.entities for m in e.source_mau_ids),
                               *(m for e, _, _ in result.related_entities for m in e.source_mau_ids),
                               *(m for r in result.relations for m in r.source_mau_ids)})
        return result

    patches = {
        (EmbeddingService, "embed_text"): lambda self, text: models.texts([text])[0],
        (EmbeddingService, "embed_texts_batch"): lambda self, texts: models.texts(texts),
        (EmbeddingService, "embed_image"): lambda self, image: models.images([image])[0].tolist(),
        (EmbeddingService, "embed_images_batch"): lambda self, images: [v.tolist() for v in models.images(images)],
        (VisualEntropyTrigger, "_load_encoder"): load_encoder,
        (VisualEntropyTrigger, "_extract_embedding"): lambda self, image: models.images([image])[0],
        (ImageProcessor, "_load_clip"): load_clip,
        (Completions, "create"): chat,
        # Retrieval sizes: Omni-SimpleMem takes 5, 10 or 20 dense hits by query type and at least 10 BM25 hits.
        (QueryProcessor, "determine_retrieval_strategy"): lambda self, parsed: {**strategy(self, parsed), "top_k": TOP_K},
        (BM25Store, "search"): lambda self, query, top_k=TOP_K, tags_filter=None, mau_store=None: keywords(self, query, min(top_k, TOP_K), tags_filter, mau_store),
        (GraphRetriever, "retrieve"): retrieve_graph,
        (ParametricMemoryStore, "recall"): lambda self, query, top_k=TOP_K: recall(self, query, TOP_K),
    }
    for (owner, name), replacement in patches.items():
        _ORIGINALS.setdefault((owner, name), getattr(owner, name))
        setattr(owner, name, replacement)


def uninstall():
    for (owner, name), original in _ORIGINALS.items():
        setattr(owner, name, original)
    _ORIGINALS.clear()


def open_memory(data_dir, models, llm_config=ROOT / "llm.json"):
    """An Omni-SimpleMem memory stored in data_dir, running on MIRA-MEM's models."""
    install(models)
    import omni_memory.orchestrator as orchestration
    from omni_memory.knowledge.knowledge_graph import KnowledgeGraph
    graph_dir = Path(data_dir) / "index" / "knowledge_graph"
    # The orchestrator creates its knowledge graph under ./omni_memory_data, shared by every memory opened
    # from the same working directory (and loaded from there on start); keep it inside data_dir instead.
    with _OPENING:
        orchestration.KnowledgeGraph = lambda: KnowledgeGraph(storage_path=str(graph_dir))
        try:
            return orchestration.OmniMemoryOrchestrator(config=omni_config(models, llm_config), data_dir=str(data_dir))
        finally:
            orchestration.KnowledgeGraph = KnowledgeGraph
