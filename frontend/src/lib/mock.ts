export type LayerId = "episodic" | "tkg" | "image";

export interface MemoryLayer {
  id: LayerId;
  short: string;
  name: string;
  desc: string;
  statA: { label: string; value: number };
  statB: { label: string; value: number };
  hue: string;
  writesToday: number;
  lastWrite: string;
  placeholderHint: string;
}

export type StepStatus = "pending" | "active" | "done" | "skipped";

export interface StepState {
  status: StepStatus;
  ms?: number;
  detail?: string;
}

export interface PipelineState {
  routing: StepState;
  factual: StepState;
  background: StepState;
  organize: StepState;
  generate: StepState;
  update: StepState;
}

export type EvidenceKind = "factual" | "background";

export interface ChatMessage {
  id: string;
  role: "user" | "agent";
  text: string;
  time: string;
  evidenceIds?: string[];
  /** Reader explanation shown under the answer */
  detail?: string;
  streaming?: boolean;
  images?: ChatImage[];
}

export type ChatImage = { id: string; name: string; src: string; file?: File };

export const LAYERS: Record<LayerId, MemoryLayer> = {
  episodic: {
    id: "episodic",
    short: "Episodic HG",
    name: "Episodic Hypergraph",
    desc: "Time-stamped interaction episodes linked by shared entities",
    statA: { label: "nodes", value: 1284 },
    statB: { label: "hyperedges", value: 356 },
    hue: "#6E96E8",
    writesToday: 12,
    lastWrite: "11:03",
    placeholderHint: "episode × entity incidence view",
  },
  tkg: {
    id: "tkg",
    short: "Temporal KG",
    name: "Temporal Knowledge Graph",
    desc: "Facts with validity intervals",
    statA: { label: "facts", value: 892 },
    statB: { label: "triples", value: 4120 },
    hue: "#5BB8A6",
    writesToday: 5,
    lastWrite: "08:17",
    placeholderHint: "fact timeline view",
  },
  image: {
    id: "image",
    short: "MGIDT",
    name: "Multi-Granularity Image Decomposition Tree",
    desc: "Scene → region → object decomposition of stored images",
    statA: { label: "images", value: 237 },
    statB: { label: "levels", value: 3 },
    hue: "#A78BD8",
    writesToday: 3,
    lastWrite: "yesterday",
    placeholderHint: "granularity drill-down view",
  },
};

export const LAYER_ORDER: LayerId[] = ["episodic", "tkg", "image"];

/** Switchable memory methods: ours + baselines */
export const METHODS: string[] = ["MIRA-MEM", "Omni-SimpleMem"];

export const IDLE_PIPELINE: PipelineState = {
  routing: { status: "pending" }, factual: { status: "pending" },
  background: { status: "pending" }, organize: { status: "pending" },
  generate: { status: "pending" }, update: { status: "pending" },
};
