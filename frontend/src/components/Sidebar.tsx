"use client";

import { useState } from "react";
import { PipelinePanel } from "./PipelinePanel";
import { EvidencePanel } from "./EvidencePanel";
import { ImportPanel } from "./ImportPanel";
import { StoredMemoryPanel } from "./StoredMemoryPanel";
import { EmptyArchitecture, PipelineSection, ViewTabs } from "./SidebarParts";
import { OmniPanels } from "./omni/OmniPanels";
import type { OmniState } from "@/lib/use-omni";
import type { MemorySnapshot, SavedMemory, MemoryJob } from "@/lib/memory-api";
import type { RetrievalEvidence } from "@/lib/evidence-notes";
import { EvidenceKind, METHODS, PipelineState } from "@/lib/mock";

type View = "import" | "architecture" | "evidence";

function MethodMenu({ method, onChange, disabled }: { method: string; onChange: (m: string) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled}
        title={disabled ? "Save or discard your memory edits before switching methods" : "Switch memory method"}
        onClick={() => setOpen((v) => !v)}
        aria-label="Switch memory method"
        aria-expanded={open}
        className="rounded-md p-1.5 text-mist transition-colors hover:bg-ink-800 hover:text-[#EDF0F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/70 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4" aria-hidden>
          <path d="M3 6h18v2H3V6Zm0 5h18v2H3v-2Zm0 5h18v2H3v-2Z" />
        </svg>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
          <div className="absolute left-0 top-full z-50 mt-2 w-64 rounded-lg border border-ink-line bg-ink-800 p-1.5 shadow-2xl">
            <div className="px-2.5 pb-1 pt-1.5 font-mono text-[10px] uppercase tracking-wider text-mist/60">
              Memory method
            </div>
            {METHODS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  onChange(m);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] text-[#D6DBE8] transition-colors hover:bg-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/70"
              >
                {m}
                {m === method && <span className="text-signal">✓</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function Sidebar({
  pipeline,
  hoveredEvidence,
  onHoverEvidence,
  method, onMethodChange, evidence, opening,
  snapshot, onSelectMemory, onJob, onRefresh, dirty, onDirty, omni,
}: {
  omni: OmniState;
  evidence: RetrievalEvidence | null;
  pipeline: PipelineState;
  hoveredEvidence: string | null;
  onHoverEvidence: (id: string | null) => void;
  /** The memory being opened */
  opening: string | null;
  method: string;
  onMethodChange: (method: string) => void;
  snapshot: MemorySnapshot | null;
  onSelectMemory: (memory: SavedMemory | null) => Promise<void>;
  onJob: (job: MemoryJob) => void;
  onRefresh: () => Promise<void>;
  dirty: boolean;
  onDirty: (value: boolean) => void;
}) {
  const [view, setView] = useState<View>("architecture");
  const [evidenceKind, setEvidenceKind] = useState<EvidenceKind>("factual");

  const views: Array<{ id: View; label: string }> = [
    { id: "import", label: "Import" },
    { id: "architecture", label: "Memory Architecture" },
    { id: "evidence", label: "Evidence" },
  ];

  return (
    <div className="flex h-full flex-col bg-ink-900">
      {/* Brand + method menu */}
      <div className="border-b border-ink-line px-4 py-3">
        <div className="flex items-center gap-2">
          <MethodMenu method={method} onChange={onMethodChange} disabled={dirty} />
          <span className="inline-block h-2.5 w-2.5 rounded-[3px] bg-signal" aria-hidden />
          <h1 className="text-[15px] font-semibold tracking-tight text-[#EDF0F7]">{method}</h1>
        </div>
      </div>

      {method === "MIRA-MEM" ? <>
      {/* Keep the pipeline available while giving the memory canvas room. */}
      <PipelineSection steps={{ ...pipeline }} idle={!evidence}><PipelinePanel state={pipeline} /></PipelineSection>

      {/* Optional panel */}
      <div className="flex min-h-0 flex-1 flex-col">
        <ViewTabs views={views} view={view} onChange={setView} disabled={dirty} />

        <div className="min-h-0 flex-1 overflow-y-auto scroll-dark px-5 pb-4 pt-3">
          {view === "import" && <ImportPanel memory={snapshot?.memory ?? null} opening={opening} onSelect={onSelectMemory} onJob={onJob} />}
          {view === "architecture" && (snapshot ? <StoredMemoryPanel key={snapshot.memory.id} snapshot={snapshot} onRefresh={onRefresh} dirty={dirty} onDirty={onDirty} />
            : <EmptyArchitecture tabs={["Overview", "Hypergraph", "TKG", "MGIDT"]} />)}
          {view === "evidence" && (
            <EvidencePanel
              evidence={evidence}
              memoryId={snapshot?.memory.id ?? null}
              activeKind={evidenceKind}
              onSelectKind={setEvidenceKind}
              hoveredEvidence={hoveredEvidence}
              onHoverEvidence={onHoverEvidence}
            />
          )}
        </div>
      </div>

      </> : <OmniPanels omni={omni} />}
    </div>
  );
}
