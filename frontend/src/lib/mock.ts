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

export interface Evidence {
  id: string;
  kind: EvidenceKind;
  layer: LayerId;
  score: number;
  time: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "agent";
  text: string;
  time: string;
  evidenceIds?: string[];
  streaming?: boolean;
  images?: ChatImage[];
}

export type ChatImage = { id: string; name: string; src: string };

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

export const INITIAL_PIPELINE: PipelineState = {
  routing: { status: "done", ms: 210, detail: "visual references → factual + background" },
  factual: { status: "done", ms: 640, detail: "top 5 text + top 5 images → provenance ±1 turn" },
  background: { status: "done", ms: 430, detail: "ECHO on TKG → 5 communities" },
  organize: { status: "done", ms: 180, detail: "15 turns → 5 conversation notes · 5 community notes" },
  generate: { status: "done", ms: 880, detail: "cites F1 F3 B1 B3" },
  update: { status: "done", ms: 0, detail: "preview complete" },
};

export const IDLE_PIPELINE: PipelineState = {
  routing: { status: "pending" }, factual: { status: "pending" },
  background: { status: "pending" }, organize: { status: "pending" },
  generate: { status: "pending" }, update: { status: "pending" },
};

export const INITIAL_MESSAGES: ChatMessage[] = [
  { id: "m1", role: "user", text: "Which visual references did I save from the gallery visits?", time: "11:12" },
  { id: "m2", role: "agent", text: "Your visit notes bring together the water-lily painting, the dahlia, the teal bust, the lighting installation and the robot. The conversation notes retain the surrounding context; the community notes show how these references connect to your painting, sketching and silhouette studies.", time: "11:12", evidenceIds: ["F1", "F2", "F3", "F4", "F5", "B1", "B3"] },
];

export interface TurnScript {
  routing: { ms: number; detail: string };
  factual: { run: boolean; ms: number; detail: string };
  background: { run: boolean; ms: number; detail: string };
  organize: { ms: number; detail: string };
  generate: { ms: number; detail: string };
  update: { ms: number; detail: string; layer: LayerId; stat: "A" | "B"; delta: number };
  reply: string;
  chips: string[];
}

export const DEMO_TURNS: TurnScript[] = [
  {
    routing: { ms: 210, detail: "visual references → factual + background" },
    factual: { run: true, ms: 640, detail: "top 5 text + top 5 images → provenance ±1 turn" },
    background: { run: true, ms: 430, detail: "ECHO on TKG → 5 communities" },
    organize: { ms: 180, detail: "15 turns → 5 conversation notes · 5 community notes" },
    generate: { ms: 880, detail: "cites F1 F3 B1 B3" },
    update: { ms: 0, detail: "preview complete", layer: "episodic", stat: "A", delta: 0 },
    reply: "The water-lily painting is your reference for a blue-green palette. The teal bust is linked to the two-viewpoint contour sketches. Open Factual for the original conversations and their neighboring turns, or Background for the connected TKG communities and cropped visual references.",
    chips: ["F1", "F3", "B1", "B3"],
  },
  {
    routing: { ms: 200, detail: "contextual recall → factual + background" },
    factual: { run: true, ms: 620, detail: "top 5 text + top 5 images → session-local context" },
    background: { run: true, ms: 410, detail: "ECHO on TKG → 5 communities" },
    organize: { ms: 160, detail: "contiguous turns grouped · session boundaries preserved" },
    generate: { ms: 840, detail: "cites F2 F4 F5 B2 B4 B5" },
    update: { ms: 0, detail: "preview complete", layer: "tkg", stat: "A", delta: 0 },
    reply: "The dahlia belongs to the natural-light still-life study, while the stage photo was saved for the reflected beams. The robot's thinking pose reconnects with your silhouette study. Each reference has a conversation note and a corresponding community note in Evidence.",
    chips: ["F2", "F4", "F5", "B2", "B4", "B5"],
  },
];
