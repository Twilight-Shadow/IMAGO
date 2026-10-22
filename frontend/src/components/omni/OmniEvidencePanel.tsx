"use client";

import { useMemo, useState } from "react";
import { noteDate } from "@/lib/evidence-notes";
import { entityGraph, turnMessages, unitLabel, type OmniStructure, type OmniIndex, type OmniRun, type OmniUnit } from "@/lib/omni";
import { ImageLightbox, type PreviewImage } from "../ImageLightbox";
import { OmniGraph } from "./OmniGraph";

type Kind = "memories" | "graph";

/** One dialogue turn as stored in a text unit. */
export function TurnText({ text, dark = false }: { text: string; dark?: boolean }) {
  return <div className="space-y-2 text-[12px] leading-[1.65]">{turnMessages(text).map((message, i) => {
    const user = message.speaker !== "Assistant";
    return <div key={i} className="flex items-start gap-2">
      <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[8px] font-semibold ${user ? (dark ? "bg-[#DCDEE0] text-[#323438]" : "bg-[#DADCD5] text-[#606A68]") : (dark ? "bg-[#E5E4E1] text-[#705622]" : "bg-[#E7DFCE] text-[#8F764E]")}`} title={message.speaker}>{(message.speaker || "?").slice(0, 1).toUpperCase()}</span>
      <p className={`min-w-0 whitespace-pre-line break-words ${dark ? (user ? "text-[#34373B]" : "text-[#62676E]") : (user ? "text-[#344352]" : "text-[#747D80]")}`}>{message.text}</p>
    </div>;
  })}</div>;
}

function UnitCard({ unit, rank, highlighted, onHover, onImage }: {
  unit: OmniUnit; rank: number; highlighted: boolean; onHover: (id: string | null) => void; onImage: (image: PreviewImage) => void;
}) {
  const label = unitLabel(unit), visual = unit.modality === "visual";
  return <article id={`ev-${label}`} data-evidence-note={label} onMouseEnter={() => onHover(label)} onMouseLeave={() => onHover(null)}
    className={`overflow-hidden rounded-xl border bg-[#F5F2EB] text-[#293444] shadow-lg ${highlighted ? "border-[#E8A33D] ring-2 ring-[#E8A33D]/30" : "border-[#D5D3CD]"}`}>
    <header className="border-b border-[#DCDAD3] px-4 pb-3 pt-4">
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10px]">
        <span className={`rounded px-2 py-0.5 font-mono font-semibold ${visual ? "bg-[#EEE0CA] text-[#8C6938]" : "bg-[#DCE8ED] text-[#476477]"}`}>{label} · {visual ? "Image unit" : "Text unit"}</span>
        <span className="ml-auto text-[#7A817F]">#{rank}</span>
      </div>
      <h3 className="text-[13px] font-medium leading-snug text-[#263447]">{unit.summary}</h3>
      <p className="mt-2 text-[10px] text-[#747D83]">{unit.tags.date ? noteDate(unit.tags.date) : "undated"}{unit.tags.session ? ` · session ${unit.tags.session}` : ""}{unit.tags.turn ? ` · turn ${unit.tags.turn}` : ""}{unit.tags.image ? ` · ${unit.tags.image}` : ""}</p>
    </header>
    <div className="px-4 py-3">
      {visual && unit.image ? <button type="button" aria-label={`Open image ${unit.tags.image ?? label}`} onClick={() => onImage({ src: unit.image!, caption: `${unit.tags.image ?? label} · ${unit.summary}` })}
        className="block w-full overflow-hidden rounded-lg border border-[#D9D5CB] bg-[#E9E5DD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#D0CECB]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={unit.image} alt={unit.summary} loading="lazy" className="h-40 w-full object-contain" />
      </button> : <TurnText text={unit.text} />}
    </div>
  </article>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-ink-line bg-[#EFF0F1] p-4 text-[12px] leading-relaxed text-mist">{children}</p>;
}

export function OmniEvidencePanel({ memory, index, run, hovered, onHover }: {
  memory: OmniStructure | null; index: OmniIndex | null; run: OmniRun | null; hovered: string | null; onHover: (id: string | null) => void;
}) {
  const [kind, setKind] = useState<Kind>("memories");
  const [preview, setPreview] = useState<PreviewImage | null>(null);
  const graph = useMemo(() => {
    if (!run?.graph || !memory || !index) return null;
    const relations = new Map(memory.relations.map((r) => [r.id, r]));
    return { ...entityGraph(index, [...run.graph.matched, ...run.graph.related.map((r) => r.id)], run.graph.relations.flatMap((id) => relations.get(id) ?? [])),
      seeds: new Set(run.graph.matched) };
  }, [memory, index, run]);
  const counts = { memories: run?.items.length ?? 0, graph: graph?.nodes.length ?? 0 };
  const tabs = <div className="flex gap-1 rounded-lg bg-[#EAEBEC] p-1">{(["memories", "graph"] as Kind[]).map((k) => <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}
    className={`flex-1 rounded-md px-3 py-2 text-[12px] ${kind === k ? "bg-[#DADBDE] text-[#1F2023]" : "text-[#60656C] hover:text-[#0D0D0D]"}`}>{k === "memories" ? "Memories" : "Graph"}<span className="ml-2 text-[10px] opacity-60">{counts[k]}</span></button>)}</div>;
  let body: React.ReactNode;
  if (!run || !index) body = <Empty>Ask a question to see its evidence.</Empty>;
  else if (kind === "memories") body = <>
    {!!run.query_images?.length && <div className="space-y-1.5 rounded-xl border border-ink-line bg-[#EFF0F1] p-3">{run.query_images.map((image) =>
      <p key={image.id} className="text-[12px] leading-relaxed text-[#34373B]"><span className="mr-2 font-mono text-[10px] uppercase tracking-wider text-mist">Query image</span>{image.caption}</p>)}</div>}
    {run.items.map((item, i) => {
      const unit = index.units.get(item.id);
      return unit && <UnitCard key={item.id} unit={unit} rank={i + 1} highlighted={hovered === unitLabel(unit)} onHover={onHover} onImage={setPreview} />;
    })}
  </>;
  else body = !graph?.nodes.length ? <Empty>No knowledge-graph entity matched this question.</Empty>
    : <article id="ev-KG" onMouseEnter={() => onHover("KG")} onMouseLeave={() => onHover(null)} className={`space-y-2 rounded-xl ${hovered === "KG" ? "ring-2 ring-[#E8A33D]/50" : ""}`}>
      <OmniGraph key={graph.nodes.map((n) => n.id).join("|")} nodes={graph.nodes} edges={graph.edges} seeds={graph.seeds} label="Knowledge-graph entities matched by the question and their neighbours" />
    </article>;
  return <div>
    {tabs}
    <div className="mt-3 space-y-4">{body}</div>
    {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
  </div>;
}
