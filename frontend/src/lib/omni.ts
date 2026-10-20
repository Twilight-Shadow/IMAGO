import type { StepState } from "./mock";

/** An Omni-SimpleMem memory as the console reads it (omni.web_memory): its units, events and knowledge graph. */
export type OmniUnit = {
  id: string; n: number; modality: "text" | "visual" | "audio" | "video"; summary: string; text: string;
  tags: { session?: string; date?: string; turn?: string; image?: string };
  tier: string; status: string; raw: boolean; trigger: number; event: string | null; dim: number;
  /** URL of a visual unit's stored image */
  image: string | null;
};
export type OmniEvent = { id: string; summary: string; start: number | null; end: number | null; level: number; children: string[] };
export type OmniEntity = { id: string; name: string; type: string; sources: string[]; aliases: string[] };
export type OmniRelation = { id: string; subject: string; predicate: string; object: string; sources: string[] };
type Timed = { seconds: number };
/** One question's query path, as the service recorded it */
export type OmniRun = {
  question: string;
  analysis: Timed; dense: Timed; bm25: Timed | null; reader: Timed | null;
  query_entities: (Timed & { entities: { name: string; type: string }[] }) | null;
  graph: (Timed & { matched: string[]; related: { id: string }[]; relations: string[] }) | null;
  /** The reader's context, in order: FAISS hits first, BM25-only hits appended */
  items: { id: string }[];
};
export type OmniJob = {
  id: string; memory_id: string; action: "ingest" | "ask"; status: "queued" | "running" | "completed" | "failed";
  phase: string; completed: number; total: number; error?: string; question?: string;
  stage?: "retrieval" | "answer" | "update";
  result?: { answer?: string; reasoning?: string; evidence?: OmniRun };
};
export type OmniMemory = {
  id: string; name: string; source: string; status: "ready" | "history_ready" | "ingesting" | "importing" | "failed"; updated_at: string;
  user?: string | null; counts: Record<string, number>; total_turns?: number; total_images?: number; turns_done?: number;
  job?: OmniJob | null;
  /** Answered exchanges the service is still adding to the memory */
  update?: { active: number; last: { status: string; reason?: string | null; error?: string } | null };
};
export type OmniStructure = {
  memory: OmniMemory;
  scenario: { id: string; name: string; user: string | null; turns: number };
  stats: { units: number; by_modality: Record<string, number>; events: number; text_vectors: number; visual_vectors: number;
    text_dim: number; visual_dim: number; bm25_docs: number; entities: number; relations: number };
  units: OmniUnit[]; events: OmniEvent[]; entities: OmniEntity[]; relations: OmniRelation[];
};

export async function omniGet<T>(op: string, params: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`/api/omni?${new URLSearchParams({ op, ...params })}`, { cache: "no-store" });
  const result = await response.json();
  if (!result.ok) throw new Error(result.error || "Memory request failed");
  return result.data;
}

export async function omniPost<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/omni", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!result.ok) throw new Error(result.error || "Memory operation failed");
  return result.data;
}

export const omniAsset = (memoryId: string, unitId: string) => `/api/omni?${new URLSearchParams({ op: "asset", memory_id: memoryId, unit_id: unitId })}`;

export interface OmniPipeline {
  analysis: StepState; dense: StepState; bm25: StepState; graph: StepState;
  pyramid: StepState; generate: StepState; ingest: StepState;
}

export const unitLabel = (unit: Pick<OmniUnit, "n">) => `U${String(unit.n).padStart(2, "0")}`;
export const clock = (seconds: number | null) => seconds == null ? "open" : new Date(seconds * 1000).toLocaleTimeString("en-GB");

/** Lookups over a memory: records by ID, unit → event, unit → extracted entities, entity relations. */
export function omniIndex(memory: OmniStructure) {
  const degree = new Map<string, number>(), relationsOf = new Map<string, OmniRelation[]>(), entitiesOf = new Map<string, OmniEntity[]>();
  for (const relation of memory.relations) for (const id of new Set([relation.subject, relation.object])) {
    degree.set(id, (degree.get(id) ?? 0) + 1);
    relationsOf.set(id, [...(relationsOf.get(id) ?? []), relation]);
  }
  for (const entity of memory.entities) for (const id of new Set(entity.sources)) entitiesOf.set(id, [...(entitiesOf.get(id) ?? []), entity]);
  return {
    units: new Map(memory.units.map((unit) => [unit.id, unit])), events: new Map(memory.events.map((event) => [event.id, event])),
    entities: new Map(memory.entities.map((entity) => [entity.id, entity])),
    eventOf: new Map(memory.events.flatMap((event) => event.children.map((id) => [id, event.id] as const))),
    degree, relationsOf, entitiesOf,
    ranked: [...memory.entities].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.name.localeCompare(b.name)),
  };
}
export type OmniIndex = ReturnType<typeof omniIndex>;

/** Graph nodes and edges for a set of entities: every relation between them. */
export function entityGraph(index: OmniIndex, ids: Iterable<string>, relations: OmniRelation[]) {
  const shown = new Set(ids);
  return {
    nodes: [...shown].flatMap((id) => { const entity = index.entities.get(id); return entity ? [{ id, name: entity.name, score: index.degree.get(id) ?? 0 }] : []; }),
    edges: relations.filter((r) => shown.has(r.subject) && shown.has(r.object)).map((r) => ({ id: r.id, subject: r.subject, object: r.object, relation: r.predicate })),
  };
}

/** An entity and its most strongly related neighbours. */
export function neighbourhood(index: OmniIndex, id: string, limit = 14) {
  const counts = new Map<string, number>();
  for (const r of index.relationsOf.get(id) ?? []) {
    const other = r.subject === id ? r.object : r.subject;
    if (other !== id) counts.set(other, (counts.get(other) ?? 0) + 1);
  }
  const near = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || (index.degree.get(b) ?? 0) - (index.degree.get(a) ?? 0)).slice(0, limit);
  const ids = [id, ...near];
  return entityGraph(index, ids, [...new Set(ids.flatMap((n) => index.relationsOf.get(n) ?? []))]);
}

/** A dialogue-turn unit stores "<user>: ...\nAssistant: ..."; split it back into its two messages. */
export function turnMessages(text: string) {
  const split = text.indexOf("\nAssistant:");
  if (split < 0) return [{ speaker: "", text }];
  const head = text.slice(0, split), colon = head.indexOf(":");
  return [{ speaker: head.slice(0, colon), text: head.slice(colon + 1).trim() },
    { speaker: "Assistant", text: text.slice(split + "\nAssistant:".length).trim() }];
}


const ms = (seconds?: number | null) => (seconds == null ? undefined : Math.round(seconds * 1000));
const IDLE: StepState = { status: "pending" };
export const OMNI_IDLE: OmniPipeline = { analysis: IDLE, dense: IDLE, bm25: IDLE, graph: IDLE, pyramid: IDLE, generate: IDLE, ingest: IDLE };

/** Pipeline steps of a question's job: retrieval runs until its evidence is reported, the reader until the answer
 *  is, and ingestion while the exchange is being added to the memory. */
export function omniPipeline(job: OmniJob | null, ingesting: boolean): OmniPipeline {
  if (!job || job.action !== "ask") return OMNI_IDLE;
  const failed = job.status === "failed", run = job.result?.evidence;
  if (!run) {
    const retrieving: StepState = { status: failed ? "pending" : "active" };
    return { ...OMNI_IDLE, analysis: retrieving, dense: retrieving, bm25: retrieving, graph: retrieving, pyramid: retrieving };
  }
  const answered = job.result?.answer != null;
  return {
    analysis: { status: "done" },
    dense: { status: "done", ms: ms(run.dense.seconds) },
    bm25: run.bm25 ? { status: "done", ms: ms(run.bm25.seconds) } : { status: "skipped" },
    graph: run.graph ? { status: "done", ms: ms(run.graph.seconds) } : { status: "skipped" },
    pyramid: { status: "done" },
    generate: answered ? { status: "done", ms: ms(run.reader?.seconds) } : { status: failed ? "pending" : "active" },
    ingest: answered ? { status: ingesting ? "active" : "done" } : IDLE,
  };
}
