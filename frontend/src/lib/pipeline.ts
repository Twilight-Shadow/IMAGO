import { buildNotes } from "./evidence-notes";
import type { MemoryJob } from "./memory-api";
import { IDLE_PIPELINE, type PipelineState } from "./mock";

const ms = (seconds?: number | null) => (seconds == null ? undefined : Math.round(seconds * 1000));

/** Pipeline steps of a console QA job, from its live phase and the evidence it reported. */
export function pipelineFromJob(job: MemoryJob | null | undefined): PipelineState {
  if (!job || job.action !== "ask") return IDLE_PIPELINE;
  const failed = job.status === "failed";
  const evidence = job.result?.evidence;
  if (!evidence) return { ...IDLE_PIPELINE, routing: failed ? { status: "pending" } : { status: "active", detail: job.phase } };
  const { requested_route: requested, executed_route: route, factual, background, timing } = evidence;
  const notes = buildNotes(evidence);
  const echoMs = ms(timing.echo);
  const answered = !!job.result?.answer;
  return {
    routing: { status: "done", ms: ms(timing.planner), detail: (requested === route ? `route: ${route}` : `route: ${requested} → ${route} (ECHO found no seed)`)
      + (evidence.need ? ` · ${evidence.need}` : "") },
    factual: route === "context" ? { status: "skipped" } : { status: "done", ms: ms(timing.retrieval - (timing.echo ?? 0)),
      detail: `${factual.facts.length} facts · ${factual.images.length} image hits → ${factual.turns.length} turns` },
    background: route === "fact" ? { status: "skipped" } : { status: "done", ms: echoMs,
      detail: `ECHO community · ${notes.background[0]?.entities.length ?? 0} entities → ${background?.turns ?? 0} turns` },
    organize: { status: "done", detail: `${notes.factual.length} conversation notes${notes.background.length ? " · 1 community" : ""}` },
    generate: answered ? { status: "done", ms: ms(timing.reader), detail: "Reader answered from original turns" }
      : failed ? { status: "pending" } : { status: "active", detail: job.phase },
    update: job.status === "completed" ? { status: "done", detail: job.result?.update?.committing?.length
        ? `cache closed (${job.result.update.committing.join(", ").replaceAll("_", " ")}) → committing in background`
        : `kept in the open topic cache (${job.result?.update?.open_cache ?? 1} turns)` }
      : { status: "pending" },
  };
}
