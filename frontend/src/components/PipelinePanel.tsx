"use client";

import { PipelineState, StepState } from "@/lib/mock";

function Dot({ status }: { status: StepState["status"] }) {
  const cls =
    status === "active"
      ? "bg-signal step-live-dot"
      : status === "done"
        ? "bg-ok"
        : status === "skipped"
          ? "bg-transparent"
          : "bg-ink-600";
  return (
    <span
      className={`absolute left-0 top-[5px] h-2 w-2 rounded-full border border-ink-900 ${cls} ${
        status === "skipped" ? "border-ink-600" : ""
      }`}
      aria-hidden
    />
  );
}

function StepRow({
  label,
  state,
}: {
  label: string;
  state: StepState;
}) {
  const dim = state.status === "pending" || state.status === "skipped";
  return (
    <div className="relative pl-5">
      <Dot status={state.status} />
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-[13px] ${dim ? "text-mist/50" : "text-[#D6DBE8]"}`}>{label}</span>
        <span className="font-mono text-[10px] text-mist/80">
          {state.status === "active" && <span className="text-signal">running…</span>}
          {state.status === "done" && state.ms != null && `${state.ms} ms`}
          {state.status === "pending" && "—"}
          {state.status === "skipped" && <span className="text-mist/50">skipped</span>}
        </span>
      </div>
      {state.detail && state.status !== "skipped" && state.status !== "pending" && (
        <p
          className={`mt-0.5 font-mono text-[10px] leading-relaxed ${
            state.status === "active" ? "text-signal/90" : "text-mist/60"
          }`}
        >
          {state.detail}
        </p>
      )}
    </div>
  );
}

export function PipelinePanel({ state }: { state: PipelineState }) {
  return (
    <div className="relative">
      {/* Spine connector */}
      <span className="absolute left-[3.5px] top-2 bottom-2 w-px bg-ink-line" aria-hidden />

      <div className="pb-3">
        <StepRow label="Query Routing" state={state.routing} />
      </div>

      {/* Branches: factual / background */}
      <div className="relative pb-3 pl-5">
        <span className="absolute left-[3.5px] top-0 h-full w-px bg-ink-line" aria-hidden />
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-md border border-ink-line bg-ink-800/40 p-2">
            <StepRow label="Factual Retrieval" state={state.factual} />
          </div>
          <div className="rounded-md border border-ink-line bg-ink-800/40 p-2">
            <StepRow label="Background Retrieval" state={state.background} />
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <StepRow label="Evidence Consolidation" state={state.organize} />
        <StepRow label="Question Answering" state={state.generate} />
        <StepRow label="Memory Update" state={state.update} />
      </div>
    </div>
  );
}
