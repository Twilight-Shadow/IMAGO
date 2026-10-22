import type { StepState } from "./mock";
import type { OmniJob, OmniMemory } from "./omni";

/** The baselines served by baselines.web_memory, by their names in the method switch. */
export const BASELINES: Record<string, string> = { MMA: "mma", M2A: "m2a", VisualMem: "visualmem" };

/** One stage of a question's retrieval as the method's adapter recorded it, in order. */
export type BaselineStage = { key: string; label: string; seconds: number; summary: string };
/** One retrieved memory: image is its path inside the memory, read through the asset route. */
export type BaselineItem = {
  id: string; kind: string; title: string; text: string; image: string | null;
  meta: Record<string, unknown>; stage: string; score: number | null;
};
export type BaselineRun = {
  question: string; query_images: { id: string; image: string | null }[];
  stages: BaselineStage[]; items: BaselineItem[]; reader: { seconds: number } | null;
};
export type BaselineJob = Omit<OmniJob, "result"> & { result?: { answer?: string; evidence?: BaselineRun } };
export type BaselineMemory = Omit<OmniMemory, "job"> & { method: string; job?: BaselineJob | null };

export async function baselineGet<T>(method: string, op: string, params: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`/api/baseline?${new URLSearchParams({ method, op, ...params })}`, { cache: "no-store" });
  const result = await response.json();
  if (!result.ok) throw new Error(result.error || "Memory request failed");
  return result.data;
}

export async function baselinePost<T>(method: string, body: Record<string, unknown> | FormData): Promise<T> {
  if (body instanceof FormData) body.set("method", method);
  const response = await fetch("/api/baseline", body instanceof FormData ? { method: "POST", body }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, method }) });
  const result = await response.json();
  if (!result.ok) throw new Error(result.error || "Memory operation failed");
  return result.data;
}

export const baselineAsset = (method: string, memoryId: string, path: string) =>
  `/api/baseline?${new URLSearchParams({ method, op: "asset", memory_id: memoryId, path })}`;

/** One step of a baseline's query path as the console draws it; a list of steps sits side by side. */
export type BaselineStep = { label: string; state: StepState; note?: string };
export type BaselineFlow = {
  rows: (BaselineStep | BaselineStep[])[];
  generate: StepState; ingest: StepState;
  /** Every step, for the collapsed pipeline's status bar */
  steps: Record<string, StepState>;
};

/** A step drawn from the stages its adapter recorded (matched by stage key); optional steps the question did not
 *  use show as skipped. */
type Spec = { label: string; match: (key: string) => boolean; optional?: boolean;
  ms?: (all: BaselineStage[], matched: BaselineStage[]) => number | undefined; note?: (matched: BaselineStage[]) => string | undefined };

const total = (stages: BaselineStage[]) => stages.reduce((sum, stage) => sum + stage.seconds, 0);
const calls = (matched: BaselineStage[]) => (matched.length > 1 ? `×${matched.length}` : undefined);

/** Each method's query path, as its question answering runs it (src/baselines/<method>.py records the stages). */
const FLOWS: Record<string, (Spec | Spec[])[]> = {
  // A chat agent asks M2A's memory manager, which searches the semantic store and may read raw messages.
  m2a: [
    { label: "Query Planning", match: (k) => k === "agent", ms: (all, m) => total(m) - total(all.filter((s) => s.key.startsWith("query"))) },
    { label: "Memory Manager", match: (k) => k.startsWith("query"), optional: true, note: calls },
    [{ label: "Semantic Search", match: (k) => k.startsWith("search"), optional: true, note: calls },
      { label: "Raw Message Fetch", match: (k) => k.startsWith("fetch"), optional: true, note: calls }],
  ],
  // MMA's chat agent extracts keywords, reads its memories into its prompt, and may call its search tool.
  mma: [
    { label: "Keyword Extraction", match: (k) => k === "agent", ms: () => undefined },
    { label: "Memory Lookup", match: (k) => k.startsWith("lookup-"),
      note: (m) => `${new Set(m.map((s) => s.key.replace(/^lookup-|\d+$/g, ""))).size} memory types` },
    { label: "Search Tool", match: (k) => /^search\d+$/.test(k), optional: true, note: calls },
  ],
  // VisualMem analyses the question, then reads its visual store and its MemOS text memory.
  visualmem: [
    { label: "Question Analysis", match: (k) => k === "analysis" },
    [{ label: "Visual Store", match: (k) => k === "visual" }, { label: "Text Memory", match: (k) => k === "memos" }],
  ],
};

const IDLE: StepState = { status: "pending" };
const ms = (seconds?: number | null) => (seconds == null ? undefined : Math.max(0, Math.round(seconds * 1000)));

/** A question's steps: retrieval steps run until its evidence is reported, the reader until the answer is, and
 *  ingestion while the exchange is being added to the memory. */
export function baselineFlow(method: string, job: BaselineJob | null, ingesting: boolean): BaselineFlow {
  const asking = job?.action === "ask" ? job : null, failed = asking?.status === "failed", run = asking?.result?.evidence;
  const stages = run?.stages ?? [];
  const step = (spec: Spec): BaselineStep => {
    if (!asking) return { label: spec.label, state: IDLE };
    if (!run) return { label: spec.label, state: { status: failed ? "pending" : "active" } };
    const matched = stages.filter((stage) => spec.match(stage.key));
    if (!matched.length) return { label: spec.label, state: { status: spec.optional ? "skipped" : "done" } };
    const seconds = spec.ms ? spec.ms(stages, matched) : total(matched);
    return { label: spec.label, state: { status: "done", ms: seconds == null ? undefined : ms(seconds) }, note: spec.note?.(matched) };
  };
  const rows = (FLOWS[method] ?? []).map((row) => (Array.isArray(row) ? row.map(step) : step(row)));
  const answered = asking?.result?.answer != null;
  const generate: StepState = !asking ? IDLE : answered ? { status: "done", ms: ms(run?.reader?.seconds) } : run ? { status: failed ? "pending" : "active" } : IDLE;
  const ingest: StepState = answered ? { status: ingesting ? "active" : "done" } : IDLE;
  const steps = Object.fromEntries([...rows.flat().map((s) => [s.label, s.state] as const), ["Question Answering", generate], ["Memory Ingestion", ingest]]);
  return { rows, generate, ingest, steps };
}
