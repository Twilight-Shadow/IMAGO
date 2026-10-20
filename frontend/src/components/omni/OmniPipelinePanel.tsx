"use client";

import type { OmniPipeline } from "@/lib/omni";
import { StepRow } from "../PipelinePanel";

/** Omni-SimpleMem's query path: rule-based analysis, FAISS + BM25 hybrid search, knowledge-graph lookup,
 *  pyramid expansion, the reader, and ingestion of the exchange. */
export function OmniPipelinePanel({ state }: { state: OmniPipeline }) {
  return (
    <div className="relative">
      <span className="absolute left-[3.5px] top-2 bottom-2 w-px bg-ink-line" aria-hidden />
      <div className="pb-3"><StepRow label="Query Analysis" state={state.analysis} /></div>
      <div className="relative pb-3 pl-5">
        <span className="absolute left-[3.5px] top-0 h-full w-px bg-ink-line" aria-hidden />
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-md border border-ink-line bg-ink-800/40 p-2"><StepRow label="Dense Search" state={state.dense} /></div>
          <div className="rounded-md border border-ink-line bg-ink-800/40 p-2"><StepRow label="Keyword Search" state={state.bm25} /></div>
        </div>
      </div>
      <div className="space-y-3">
        <StepRow label="Graph Retrieval" state={state.graph} />
        <StepRow label="Pyramid Expansion" state={state.pyramid} />
        <StepRow label="Question Answering" state={state.generate} />
        <StepRow label="Memory Ingestion" state={state.ingest} />
      </div>
    </div>
  );
}
