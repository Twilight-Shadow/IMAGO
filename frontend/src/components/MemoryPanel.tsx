"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MemoryLayer, LayerId } from "@/lib/mock";
import {
  ENTITIES, EPISODES, FACTS, IMAGES, LAYER_COLORS,
  memoryDetail, memoryLabel, selectionKey,
  type ArchitectureView, type MemorySelection,
} from "@/lib/architecture";
import { ArchitectureDiagram } from "./LayerViz";
import { GraphViewport } from "./GraphViewport";

export type { ArchitectureView } from "@/lib/architecture";

const VIEWS: { id: ArchitectureView; label: string; title: string }[] = [
  { id: "overview", label: "Overview", title: "All three memory layers and their connections" },
  { id: "episodic", label: "Hypergraph", title: "Episodic Hypergraph" },
  { id: "tkg", label: "Temporal KG", title: "Temporal Knowledge Graph" },
  { id: "image", label: "MGIDT", title: "Multi-Granularity Image Decomposition Trees" },
];

function ExpandIcon() {
  return <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden>
    <path d="M7 3H3v4m10-4h4v4M3 13v4h4m10-4v4h-4M7 7 3 3m10 4 4-4M7 13l-4 4m10-4 4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function Legend() {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px] text-[#8E9FB8]">
    <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-full border border-[#83ACEB] bg-[#83ACEB]/10" />Episode</span>
    <span className="flex items-center gap-1.5"><span className="w-4 border-t border-dashed border-[#9CAAC0]" />Cross-layer reference</span>
    <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dotted border-[#849FC8]" />Provenance</span>
  </div>;
}

function Inspector({ selection, onSelect, onClear, expanded = false }: {
  selection: MemorySelection | null;
  onSelect: (selection: MemorySelection) => void;
  onClear: () => void;
  expanded?: boolean;
}) {
  if (!selection) return <div className={expanded ? "p-5" : "px-3 py-3"}>
    <div className="mb-2 flex items-center gap-2 text-[12px] font-medium text-[#D6E0EF]">
      <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden><path d="m4 2 11 8-6 1-3 5-2-14Z" stroke="#8EB5EF" strokeWidth="1.3" strokeLinejoin="round" /></svg>
      Explore a memory
    </div>
    <p className="text-[11px] leading-relaxed text-[#8F9FB7]">Hover to trace connections. Select an episode, entity or image to inspect its context.</p>
    {expanded && <div className="mt-7 space-y-5 border-t border-ink-line pt-5">
      <div><p className="mb-1 text-[12px] font-medium text-[#B6C9E6]">One memory, three structures</p><p className="text-[12px] leading-relaxed text-[#8F9FB7]">Shared entities link interaction episodes to temporal facts. Visual references ground those facts in image regions.</p></div>
      <div><p className="mb-1 text-[12px] font-medium text-[#B6C9E6]">Trace the source</p><p className="text-[12px] leading-relaxed text-[#8F9FB7]">Document symbols represent the original interaction segments. Select one to follow its provenance.</p></div>
      <div className="rounded-lg border border-[#314158] bg-[#172132] p-3 text-[11px] leading-relaxed text-[#9CACBF]">This connected sample illustrates the architecture. Store totals include memories outside the displayed subgraph.</div>
    </div>}
  </div>;

  const detail = memoryDetail(selection);
  const facts = selection.kind === "entity" ? FACTS.filter((fact) => fact.from === selection.id || fact.to === selection.id) : [];
  return <div className={expanded ? "p-5" : "p-3"}>
    <div className="flex items-start justify-between gap-3">
      <div>
        <div className="mb-1 text-[10px] uppercase tracking-[0.12em]" style={{ color: detail.color }}>{detail.type}</div>
        <h3 className={`font-medium text-[#E8EDF6] ${expanded ? "text-[19px]" : "text-[13px]"}`}>{detail.title}</h3>
      </div>
      <button type="button" aria-label="Clear memory selection" onClick={onClear} className="rounded p-1 text-mist hover:bg-ink-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">×</button>
    </div>
    <p className="mt-1.5 font-mono text-[10px] text-[#8091AA]">{detail.meta}</p>
    <p className={`mt-3 leading-relaxed text-[#9CACBF] ${expanded ? "text-[12px]" : "text-[11px]"}`}>{detail.detail}</p>
    <div className="mt-3 flex flex-wrap gap-1.5">
      {detail.items.map((item) => <button key={selectionKey(item)} type="button" onClick={() => onSelect(item)} className="rounded-md border border-[#34425A] bg-[#192437] px-2 py-1 text-[10px] text-[#B9CAE2] hover:border-[#7394BF] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">{memoryLabel(item)}</button>)}
      {detail.source && <button type="button" onClick={() => onSelect({ kind: "source", id: detail.source! })} className="rounded-md border border-[#34425A] px-2 py-1 text-[10px] text-[#9FB7D9] hover:bg-[#24334B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">Source ↗</button>}
    </div>
    {expanded && facts.length > 0 && <div className="mt-6 border-t border-ink-line pt-4">
      <h4 className="mb-3 text-[10px] uppercase tracking-[0.12em] text-mist">Connected facts</h4>
      <div className="space-y-3">{facts.map((fact) => <div key={`${fact.from}-${fact.to}`} className="border-l-2 border-[#77CDB7]/50 pl-3 text-[12px] leading-relaxed text-[#B2C1D4]">
        {memoryLabel({ kind: "entity", id: fact.from })}<span className="block text-[10px] text-[#77CDB7]">{fact.label} →</span>{memoryLabel({ kind: "entity", id: fact.to })}
        {fact.interval && <span className="mt-1 block font-mono text-[9px] text-mist">{fact.interval}</span>}
      </div>)}</div>
    </div>}
  </div>;
}

function Inventory({ view, selection, onSelect }: {
  view: ArchitectureView;
  selection: MemorySelection | null;
  onSelect: (selection: MemorySelection) => void;
}) {
  if (view === "overview") return null;
  const entries = view === "episodic" ? EPISODES.map((e) => ({ kind: "episode" as const, id: e.id, label: e.label, meta: `${e.members.length} entities · ${e.short}`, color: e.color }))
    : view === "tkg" ? ENTITIES.map((e) => ({ kind: "entity" as const, id: e.id, label: e.label, meta: e.id, color: LAYER_COLORS.tkg }))
    : IMAGES.map((e) => ({ kind: "image" as const, id: e.id, label: e.label, meta: `${e.short} · image → regions → objects`, color: LAYER_COLORS.image }));
  return <div className="mt-3 space-y-1.5">
    {entries.map((entry) => <button type="button" key={entry.id} onClick={() => onSelect({ kind: entry.kind, id: entry.id })}
      aria-pressed={selectionKey(selection) === selectionKey(entry)}
      className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal ${selectionKey(selection) === selectionKey(entry) ? "border-[#526987] bg-[#24324A]" : "border-ink-line bg-[#141D2C] hover:border-[#3C506F]"}`}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: entry.color }} />
      <span className="flex-1 text-[12px] text-[#CDDAEB]">{entry.label}</span>
      <span className="font-mono text-[9px] text-[#8D9FB9]">{entry.meta}</span>
    </button>)}
  </div>;
}

export function MemoryPanel({ layers, activeLayer, onSelectLayer, flashLayer }: {
  layers: MemoryLayer[];
  activeLayer: ArchitectureView;
  onSelectLayer: (view: ArchitectureView) => void;
  flashLayer: LayerId | null;
}) {
  const [selection, setSelection] = useState<MemorySelection | null>(null);
  const [hover, setHover] = useState<MemorySelection | null>(null);
  const [expanded, setExpanded] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  const selectedLayer = layers.find((layer) => layer.id === activeLayer);

  useEffect(() => {
    if (expanded) dialogRef.current?.showModal();
  }, [expanded]);

  function closeExpanded() {
    dialogRef.current?.close();
    setExpanded(false);
    setHover(null);
    expandRef.current?.focus();
  }

  function chooseView(view: ArchitectureView) {
    onSelectLayer(view);
    setSelection(null);
    setHover(null);
  }

  function chooseMemory(next: MemorySelection) {
    setSelection(next);
    setHover(null);
  }

  const tabs = <div className="flex gap-1 rounded-lg bg-[#0B111D] p-1" aria-label="Memory layer views">
    {VIEWS.map((view) => <button key={view.id} type="button" title={view.title} onClick={() => chooseView(view.id)} aria-pressed={activeLayer === view.id}
      className={`flex-1 whitespace-nowrap rounded-md px-2 py-2 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal ${activeLayer === view.id ? "bg-[#26344B] text-[#E7EDF7] shadow-sm" : "text-[#8F9FB7] hover:bg-[#1B2638] hover:text-[#D8E4F4]"}`}>{view.label}</button>)}
  </div>;

  const dimensions = activeLayer === "overview" ? [610, 584] : activeLayer === "episodic" ? [515, 178] : activeLayer === "tkg" ? [515, 146] : [466, 156];
  const diagram = (expanded = false) => <GraphViewport width={dimensions[0]} height={dimensions[1]} expanded={expanded} resetKey={activeLayer}><ArchitectureDiagram view={activeLayer} selection={selection} hover={hover} onSelect={chooseMemory} onHover={setHover} flashLayer={flashLayer} /></GraphViewport>;

  return <div data-memory-panel>
    {tabs}
    <div className="mb-3 mt-4 flex items-start justify-between gap-2">
      <div>
        <h2 className="text-[14px] font-medium tracking-tight text-[#E5EDF8]">{selectedLayer ? VIEWS.find((v) => v.id === activeLayer)?.title : "Connected memory"}</h2>
        <p className="mt-1 text-[10px] text-[#8396B1]">{selectedLayer ? selectedLayer.desc : "Episodes, facts and visual evidence in one view"}</p>
      </div>
      <button ref={expandRef} type="button" onClick={() => { setHover(null); setExpanded(true); }} aria-label="Expand memory architecture" className="flex shrink-0 items-center gap-1.5 rounded-md border border-[#34425A] px-2 py-1.5 text-[10px] text-[#B9C9E0] hover:border-[#7897C1] hover:bg-[#223149] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"><ExpandIcon />Expand</button>
    </div>

    <div className="overflow-hidden rounded-xl border border-[#2A374C] bg-[#111927]">
      <div className="border-b border-[#26344A] px-3 py-2 text-[9px] uppercase tracking-[0.13em] text-[#8295B0]">Connected sample <span className="float-right tracking-normal text-[#61748F]">{activeLayer === "overview" ? "3 layers · 3 sources" : "select to inspect"}</span></div>
      <div className="p-2.5">{diagram()}</div>
      {activeLayer === "overview" && <div className="border-t border-[#26344A] px-3 py-3"><Legend /></div>}
    </div>

    <Inventory view={activeLayer} selection={selection} onSelect={chooseMemory} />

    <div className="mt-3 grid grid-cols-3 divide-x divide-[#2D3C53] rounded-lg border border-ink-line bg-[#141D2C] py-2.5">
      {layers.map((layer) => <div key={layer.id} className="px-3">
        <div className="font-mono text-[15px] leading-none" style={{ color: LAYER_COLORS[layer.id] }}>{layer.statA.value.toLocaleString("en-US")}</div>
        <div className="mt-1.5 text-[9px] text-[#8092AD]">{layer.id === "episodic" ? "HG nodes" : layer.id === "tkg" ? "TKG facts" : "Images"}</div>
      </div>)}
    </div>
    <div className="mt-3 rounded-lg border border-ink-line bg-[#141D2C]" aria-live="polite">
      <Inspector selection={selection} onSelect={chooseMemory} onClear={() => { setSelection(null); setHover(null); }} />
    </div>

    {expanded && createPortal(
      <dialog ref={dialogRef} aria-labelledby="memory-workspace-title" onCancel={(event) => { event.preventDefault(); closeExpanded(); }}
        onClick={(event) => { if (event.target === event.currentTarget) closeExpanded(); }}
        className="m-auto h-[min(960px,calc(100dvh-48px))] max-h-none w-[calc(100vw-64px)] max-w-[1420px] overflow-hidden rounded-2xl border border-[#3A4960] bg-[#101724] p-0 text-[#D6E1F1] shadow-2xl backdrop:bg-[#040811]/80 backdrop:backdrop-blur-sm">
        <div className="flex h-full flex-col">
          <header className="flex shrink-0 items-center justify-between gap-5 border-b border-[#2A374D] px-6 py-4">
            <div><p className="mb-1 text-[10px] uppercase tracking-[0.17em] text-[#7F95B5]">MIRA-MEM / MEMORY EXPLORER</p><h2 id="memory-workspace-title" className="text-[21px] font-medium tracking-tight">Memory architecture</h2></div>
            <div className="flex items-center gap-5"><span className="rounded-full border border-[#38445A] px-3 py-1 text-[10px] text-[#9AAEC9]">Demo subgraph</span><button type="button" onClick={closeExpanded} aria-label="Close memory architecture" className="rounded-lg border border-[#3A4960] px-3 py-1.5 text-[13px] text-[#A9BAD1] hover:bg-[#26344A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">Close <span className="ml-2 text-[10px] text-[#7085A4]">Esc</span></button></div>
          </header>
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center justify-between gap-5 border-b border-[#263349] px-5 py-3"><div className="w-[420px]">{tabs}</div><button type="button" disabled={!selection} onClick={() => { setSelection(null); setHover(null); }} className="text-[11px] text-[#99B5DC] hover:text-white disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">Reset selection</button></div>
              <div className="min-h-0 flex-1 bg-[#111927] p-5">{diagram(true)}</div>
              <div className="flex shrink-0 items-center justify-between gap-4 border-t border-[#263349] px-5 py-3"><Legend /><span className="text-[10px] text-[#647B9D]">Hover to trace · click to inspect</span></div>
            </div>
            <aside className="w-[290px] shrink-0 overflow-y-auto border-l border-[#2A374D] bg-[#0E1521] scroll-dark" aria-label="Memory selection details">
              <div className="border-b border-[#27344A] px-5 py-4 text-[10px] uppercase tracking-[0.14em] text-[#7990B1]">Selection details</div>
              <Inspector selection={selection} onSelect={chooseMemory} onClear={() => { setSelection(null); setHover(null); }} expanded />
              {activeLayer !== "overview" && <div className="border-t border-[#263349] p-4"><Inventory view={activeLayer} selection={selection} onSelect={chooseMemory} /></div>}
            </aside>
          </div>
        </div>
      </dialog>, document.body,
    )}
  </div>;
}
