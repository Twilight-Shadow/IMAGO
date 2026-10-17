import type { LayerId } from "./mock";

export type MemorySelection = { kind: "episode" | "entity" | "image" | "source"; id: string };
export type ArchitectureView = LayerId | "overview";

export const LAYER_COLORS: Record<LayerId, string> = {
  episodic: "#8EB5EF",
  tkg: "#77CDB7",
  image: "#E5B563",
};

// A small, connected sample of the demo memory. Coordinates are shared across
// layers so that entity occurrences, facts and visual references stay aligned.
export const ENTITIES = [
  { id: "v1", label: "ECHO", x: 46, ey: 126, ky: 310, detail: "The benchmark at the center of the coverage discussion." },
  { id: "v2", label: "Image coverage", x: 104, ey: 90, ky: 267, detail: "The fraction of benchmark vertices with an associated image." },
  { id: "v3", label: "Eight datasets", x: 164, ey: 140, ky: 323, detail: "The dataset collection recorded in the paper audit." },
  { id: "v4", label: "100% coverage", x: 224, ey: 88, ky: 269, detail: "The coverage value observed in the published experiments." },
  { id: "v5", label: "Sparse images", x: 284, ey: 127, ky: 308, detail: "The missing-modality setting shared by the audit and experiment discussion." },
  { id: "v6", label: "MIRA-MEM", x: 344, ey: 82, ky: 265, detail: "The memory system used to organize the experiment discussion." },
  { id: "v7", label: "Fusion path", x: 402, ey: 143, ky: 350, detail: "The visual fusion component discussed in the sparse-coverage experiment." },
  { id: "v8", label: "5–10% coverage", x: 461, ey: 109, ky: 291, detail: "The proposed sparse-image range in the experiment notes." },
];

export const EPISODES = [
  { id: "ep1", label: "Paper audit", short: "EP.01", color: "#93C47B", members: ["v1", "v2", "v3"], source: "s1", time: "Oct 07 · 14:32", detail: "The ECHO paper audit connects the benchmark, image coverage and its eight datasets in one interaction episode.", labelX: 78, labelY: 57 },
  { id: "ep2", label: "Coverage review", short: "EP.02", color: "#83ACEB", members: ["v3", "v4", "v5"], source: "s2", time: "Oct 14 · 14:32", detail: "A follow-up review links the dataset collection and full coverage to the untested sparse-image setting.", labelX: 207, labelY: 51 },
  { id: "ep3", label: "Experiment plan", short: "EP.03", color: "#BE9CD9", members: ["v5", "v6", "v7", "v8"], source: "s3", time: "Oct 16 · 11:05", detail: "The experiment-planning episode connects sparse images, MIRA-MEM, the fusion path and the 5–10% coverage range.", labelX: 369, labelY: 46 },
];

export const FACTS = [
  { from: "v1", to: "v2", label: "has attribute" },
  { from: "v3", to: "v1", label: "evaluates" },
  { from: "v3", to: "v2", label: "reports" },
  { from: "v2", to: "v4", label: "has value", interval: "Oct 07 → Oct 14" },
  { from: "v4", to: "v5", label: "contrasts with" },
  { from: "v5", to: "v6", label: "investigated by" },
  { from: "v6", to: "v7", label: "uses" },
  { from: "v8", to: "v6", label: "tested in" },
  { from: "v8", to: "v7", label: "affects" },
];

export const IMAGES = [
  { id: "im1", label: "Dataset figure", short: "IMG.01", x: 137, entities: ["v1", "v3"], source: "s1", detail: "A stored dataset figure, decomposed into visual regions and finer object nodes.", branch: 0 },
  { id: "im2", label: "Coverage chart", short: "IMG.02", x: 294, entities: ["v5"], source: "s2", detail: "The coverage illustration referenced by the sparse-image entity.", branch: 1 },
  { id: "im3", label: "Experiment sketch", short: "IMG.03", x: 449, entities: ["v7", "v8"], source: "s3", detail: "An experiment sketch linked to the fusion path and the target coverage range.", branch: 0 },
];

export const SOURCES = [
  { id: "s1", label: "Paper discussion", short: "S.01", time: "Oct 07", y: 112, detail: "The original interaction segment for the paper audit and dataset figure." },
  { id: "s2", label: "Lab meeting", short: "S.02", time: "Oct 14", y: 302, detail: "The source interaction for the coverage review and its visual evidence." },
  { id: "s3", label: "Experiment notes", short: "S.03", time: "Oct 16", y: 500, detail: "The source interaction for the experiment plan and sketch." },
];

export function selectionKey(selection: MemorySelection | null) {
  return selection ? `${selection.kind}:${selection.id}` : "";
}

export function relatedMemory(selection: MemorySelection | null) {
  const entities = new Set<string>();
  const episodes = new Set<string>();
  const images = new Set<string>();
  const sources = new Set<string>();
  if (!selection) return { entities, episodes, images, sources };

  if (selection.kind === "entity") entities.add(selection.id);
  if (selection.kind === "episode") {
    const episode = EPISODES.find((e) => e.id === selection.id);
    episode?.members.forEach((id) => entities.add(id));
    episodes.add(selection.id);
    if (episode) sources.add(episode.source);
  }
  if (selection.kind === "image") {
    const image = IMAGES.find((i) => i.id === selection.id);
    image?.entities.forEach((id) => entities.add(id));
    images.add(selection.id);
    if (image) sources.add(image.source);
  }
  if (selection.kind === "source") {
    sources.add(selection.id);
    EPISODES.filter((e) => e.source === selection.id).forEach((e) => {
      episodes.add(e.id);
      e.members.forEach((id) => entities.add(id));
    });
  }
  EPISODES.filter((e) => e.members.some((id) => entities.has(id))).forEach((e) => {
    if (selection.kind === "entity" || selection.kind === "image") episodes.add(e.id);
    if (episodes.has(e.id)) sources.add(e.source);
  });
  IMAGES.filter((i) => i.entities.some((id) => entities.has(id))).forEach((i) => {
    images.add(i.id);
    sources.add(i.source);
  });
  return { entities, episodes, images, sources };
}

export function memoryDetail(selection: MemorySelection) {
  if (selection.kind === "episode") {
    const e = EPISODES.find((item) => item.id === selection.id)!;
    return { title: e.label, type: "Episodic hyperedge", color: e.color, detail: e.detail, meta: `${e.short} · ${e.time}`, items: e.members.map((id) => ({ kind: "entity" as const, id })), source: e.source };
  }
  if (selection.kind === "entity") {
    const e = ENTITIES.find((item) => item.id === selection.id)!;
    return { title: e.label, type: "Temporal entity", color: LAYER_COLORS.tkg, detail: e.detail, meta: `${e.id.toUpperCase()} · ${FACTS.filter((f) => f.from === e.id || f.to === e.id).length} connected facts`, items: EPISODES.filter((ep) => ep.members.includes(e.id)).map((ep) => ({ kind: "episode" as const, id: ep.id })), source: null };
  }
  if (selection.kind === "image") {
    const i = IMAGES.find((item) => item.id === selection.id)!;
    return { title: i.label, type: "Image decomposition tree", color: LAYER_COLORS.image, detail: i.detail, meta: `${i.short} · 3 regions · 2 object nodes`, items: i.entities.map((id) => ({ kind: "entity" as const, id })), source: i.source };
  }
  const s = SOURCES.find((item) => item.id === selection.id)!;
  return { title: s.label, type: "Interaction segment", color: "#94AED9", detail: s.detail, meta: `${s.short} · ${s.time}`, items: EPISODES.filter((e) => e.source === s.id).map((e) => ({ kind: "episode" as const, id: e.id })), source: null };
}

export function memoryLabel(selection: MemorySelection) {
  const pool = selection.kind === "entity" ? ENTITIES : selection.kind === "episode" ? EPISODES : selection.kind === "image" ? IMAGES : SOURCES;
  return pool.find((item) => item.id === selection.id)?.label ?? selection.id;
}
