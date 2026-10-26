"use client";

import { useEffect, useState } from "react";
import { PipelinePanel } from "./PipelinePanel";
import { EvidencePanel } from "./EvidencePanel";
import { StoredMemoryPanel } from "./StoredMemoryPanel";
import { EmptyArchitecture, PipelineSection } from "./SidebarParts";
import type { MemorySnapshot } from "@/lib/memory-api";
import type { RetrievalEvidence } from "@/lib/evidence-notes";
import { EvidenceKind, METHODS, PipelineState } from "@/lib/mock";

export type Page = "chat" | "memory" | "todo";

const PAGES: { id: Page; label: string; icon: React.ReactNode }[] = [
  { id: "chat", label: "Chat", icon: <path d="M4 5h16v10H9l-5 4V5Z" /> },
  { id: "memory", label: "Memory", icon: <><ellipse cx="12" cy="6" rx="7" ry="2.5" /><path d="M5 6v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6" /></> },
  { id: "todo", label: "TODO", icon: <path d="M5 6h14M5 12h14M5 18h9" /> },
];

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
        className="rounded-md p-1.5 text-mist transition-colors hover:bg-ink-800 hover:text-[#1F2023] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/70 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4" aria-hidden>
          <path d="M3 6h18v2H3V6Zm0 5h18v2H3v-2Zm0 5h18v2H3v-2Z" />
        </svg>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
          <div className="absolute left-0 top-full z-50 mt-2 w-64 rounded-lg border border-ink-line bg-white p-1.5 shadow-lg">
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
                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] text-[#2C2E32] transition-colors hover:bg-[#F0F0F0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/70"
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

/** The left navigation: the method switch, then the console's pages. */
export function NavRail({ method, onMethodChange, page, onPage, locked }: {
  method: string; onMethodChange: (method: string) => void; page: Page; onPage: (page: Page) => void;
  /** Unsaved memory edits keep the console on its current page and method */
  locked: boolean;
}) {
  return (
    <nav aria-label="Console" className="flex shrink-0 flex-col border-ink-line bg-ink-950 md:h-full md:w-[204px] md:border-r">
      <div className="flex items-center gap-2 border-b border-ink-line px-4 py-3">
        <MethodMenu method={method} onChange={onMethodChange} disabled={locked} />
        <span className="inline-block h-2.5 w-2.5 rounded-[3px] bg-signal" aria-hidden />
        <h1 className="truncate text-[15px] font-semibold tracking-tight text-[#1F2023]">{method}</h1>
      </div>
      <div className="flex gap-1 p-2 md:flex-col">
        {PAGES.map((item) => {
          const active = item.id === page;
          // Memory management and TODO belong to MIRA-MEM; the baselines show their retrieval in Chat only.
          const offered = item.id === "chat" || method === "MIRA-MEM";
          return <button key={item.id} type="button" aria-current={active ? "page" : undefined} disabled={(locked && !active) || !offered} onClick={() => onPage(item.id)}
            title={!offered ? `${item.label} is available for MIRA-MEM` : locked && !active ? "Save or discard your memory edits first" : item.label}
            className={`flex flex-1 items-center gap-2.5 rounded-md px-3 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/70 disabled:cursor-not-allowed disabled:opacity-40 md:flex-none ${
              active ? "bg-[#E9E2D8] text-[#564431]" : "text-[#4D5157] hover:bg-ink-800 hover:text-[#1F2023]"}`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden>{item.icon}</svg>
            <span className="truncate">{item.label}</span>
          </button>;
        })}
      </div>
      <div className="mt-auto hidden px-5 pb-5 pt-8 md:block"><div className="border-t border-ink-line pt-4 text-[10px] leading-5 text-[#A3927E]">Current memory<span className="block text-[#BCAD9B]">MIRA-MEM · Research demo</span></div></div>
    </nav>
  );
}

/** MIRA-MEM beside the conversation: the retrieval pipeline above the evidence of the latest question. */
export function ChatPanel({ pipeline, evidence, memoryId, hoveredEvidence, onHoverEvidence, inspection, onLatestEvidence, answering = false }: {
  inspection?: boolean; onLatestEvidence?: () => void;
  pipeline: PipelineState; evidence: RetrievalEvidence | null; memoryId: string | null;
  hoveredEvidence: string | null; onHoverEvidence: (id: string | null) => void;
  /** The latest question is still being answered; its evidence appears with the answer */
  answering?: boolean;
}) {
  const [evidenceKind, setEvidenceKind] = useState<EvidenceKind>("factual");
  useEffect(() => {
    if (hoveredEvidence?.startsWith("F")) setEvidenceKind("factual");
    else if (hoveredEvidence?.startsWith("B")) setEvidenceKind("background");
  }, [hoveredEvidence]);
  return (
    <div className="flex h-full flex-col bg-ink-900">
      {inspection ? <div className="flex items-center justify-between gap-3 border-b border-ink-line px-5 py-4 text-[11px] text-[#8B7763]"><span>Evidence for selected answer</span><button type="button" onClick={onLatestEvidence} className="rounded-md border border-ink-line px-2 py-1 hover:bg-ink-800">Latest question</button></div>
        : <PipelineSection steps={{ ...pipeline }} idle={!evidence}><PipelinePanel state={pipeline} /></PipelineSection>}
      <div className="min-h-0 flex-1 overflow-y-auto scroll-dark px-5 pb-4 pt-3">
        <EvidencePanel evidence={evidence} memoryId={memoryId} activeKind={evidenceKind} onSelectKind={setEvidenceKind}
          hoveredEvidence={hoveredEvidence} onHoverEvidence={onHoverEvidence} answering={answering} />
      </div>
    </div>
  );
}

type MemoryTab = "import" | "architecture";

/** Memory management: importing, and for MIRA-MEM its memory architecture, one tab at a time. */
export function MemoryPage({ importer, architecture }: { importer: React.ReactNode; architecture: React.ReactNode | null }) {
  const [tab, setTab] = useState<MemoryTab>("import");
  const shown = architecture ? tab : "import";
  const tabs: { id: MemoryTab; label: string }[] = [{ id: "import", label: "Import memory" }, { id: "architecture", label: "Memory architecture" }];
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-paper">
      {architecture && <div role="tablist" aria-label="Memory management" className="flex gap-1 border-b border-paper-line bg-paper-card px-6 pt-3">
        {tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={shown === t.id} onClick={() => setTab(t.id)}
          className={`-mb-px border-b-2 px-3 pb-2.5 pt-1 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3A3A3] ${
            shown === t.id ? "border-[#0D0D0D] font-medium text-[#0D0D0D]" : "border-transparent text-[#6E6E6E] hover:text-[#0D0D0D]"}`}>{t.label}</button>)}
      </div>}
      <div className={shown === "import" ? "min-h-0 flex-1 overflow-y-auto scroll-paper" : "hidden"}>{importer}</div>
      {architecture && <div className={shown === "architecture" ? "min-h-0 flex-1 overflow-y-auto scroll-paper px-6 py-5" : "hidden"}>{architecture}</div>}
    </div>
  );
}

export function MiraArchitecture({ snapshot, onRefresh, dirty, onDirty }: {
  snapshot: MemorySnapshot | null; onRefresh: () => Promise<void>; dirty: boolean; onDirty: (value: boolean) => void;
}) {
  return snapshot ? <StoredMemoryPanel key={snapshot.memory.id} snapshot={snapshot} onRefresh={onRefresh} dirty={dirty} onDirty={onDirty} />
    : <EmptyArchitecture tabs={["Overview", "Hypergraph", "TKG", "MGIDT"]} />;
}

/** A method of the console whose pages are not built yet. */
export function MethodPlaceholder({ method }: { method: string }) {
  return <div className="flex h-full min-w-0 flex-1 bg-white px-6 py-5"><h2 className="text-[16px] font-medium text-[#0D0D0D]">{method}</h2></div>;
}
