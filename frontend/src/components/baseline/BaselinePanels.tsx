"use client";

import { useState } from "react";
import { baselineAsset, type BaselineFlow, type BaselineItem, type BaselineStage } from "@/lib/baseline";
import type { BaselineState } from "@/lib/use-baseline";
import { ImageLightbox, type PreviewImage } from "../ImageLightbox";
import { StepRow } from "../PipelinePanel";
import { PipelineSection } from "../SidebarParts";

const seconds = (value: number) => (value < 1 ? `${Math.round(value * 1000)} ms` : `${value.toFixed(1)} s`);

/** A baseline's query path, drawn like Omni-SimpleMem's: its steps in order, side-by-side steps in boxes, then the
 *  reader and the ingestion of the exchange. */
function FlowPanel({ flow }: { flow: BaselineFlow }) {
  return <div className="relative">
    <span className="absolute left-[3.5px] top-2 bottom-2 w-px bg-ink-line" aria-hidden />
    {flow.rows.map((row, i) => Array.isArray(row)
      ? <div key={i} className="relative pb-3 pl-5">
        <span className="absolute left-[3.5px] top-0 h-full w-px bg-ink-line" aria-hidden />
        <div className="grid grid-cols-2 gap-2">{row.map((step) => <div key={step.label} className="rounded-md border border-ink-line bg-ink-800/40 p-2">
          <StepRow label={step.label} state={step.state} note={step.note} /></div>)}</div>
      </div>
      : <div key={i} className="pb-3"><StepRow label={row.label} state={row.state} note={row.note} /></div>)}
    <div className="space-y-3">
      <StepRow label="Question Answering" state={flow.generate} />
      <StepRow label="Memory Ingestion" state={flow.ingest} />
    </div>
  </div>;
}

/** A baseline beside the conversation, laid out like MIRA-MEM's: the pipeline above the evidence. */
export function BaselineChatPanel({ name, baseline }: { name: string; baseline: BaselineState }) {
  return <div className="flex h-full flex-col bg-ink-900">
    <PipelineSection steps={baseline.flow.steps} idle={!baseline.job}><FlowPanel flow={baseline.flow} /></PipelineSection>
    <div className="min-h-0 flex-1 overflow-y-auto scroll-dark px-5 pb-4 pt-3">
      <BaselineEvidence name={name} baseline={baseline} />
    </div>
  </div>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-ink-line bg-[#EFF0F1] p-4 text-[12px] leading-relaxed text-mist">{children}</p>;
}

/** Every call the retrieval made, in order, with what it searched for; folded away by default. */
function Calls({ stages }: { stages: BaselineStage[] }) {
  const [open, setOpen] = useState(false);
  return <div className="rounded-xl border border-ink-line bg-[#EFF0F1]">
    <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}
      className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] text-[#34373B]">
      <span><span className="mr-1.5 text-[10px] text-mist">{open ? "▾" : "▸"}</span>Retrieval calls</span>
      <span className="font-mono text-[10px] text-mist">{stages.length}</span>
    </button>
    {open && <ol className="space-y-1.5 border-t border-ink-line px-3 py-2">{stages.map((stage) => <li key={stage.key} className="text-[11px] leading-relaxed">
      <div className="flex items-baseline justify-between gap-2"><span className="text-[#2C2E32]">{stage.label}</span>
        <span className="shrink-0 font-mono text-[10px] text-mist">{seconds(stage.seconds)}</span></div>
      {stage.summary && <p className="break-words text-mist">{stage.summary}</p>}
    </li>)}</ol>}
  </div>;
}

function BaselineEvidence({ name, baseline }: { name: string; baseline: BaselineState }) {
  const [preview, setPreview] = useState<PreviewImage | null>(null);
  const run = baseline.evidence, memoryId = baseline.memory?.id;
  const image = (path: string | null) => (path && memoryId ? baselineAsset(baseline.method, memoryId, path) : null);
  let body: React.ReactNode;
  if (!baseline.memory) body = <Empty>Open a memory under Memory Management (MIRA-MEM).</Empty>;
  else if (!run) body = <Empty>Ask a question to see what {name} retrieves.</Empty>;
  else body = <>
    {run.query_images.some((query) => query.image) && <div className="flex flex-wrap gap-2 rounded-xl border border-ink-line bg-[#EFF0F1] p-3">
      <span className="w-full font-mono text-[10px] uppercase tracking-wider text-mist">Query images</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {run.query_images.map((query) => image(query.image) && <img key={query.id} src={image(query.image)!} alt="Question image" className="h-14 w-14 rounded-md border border-ink-line object-cover" />)}
    </div>}
    {run.stages.length > 0 && <Calls stages={run.stages} />}
    {run.items.length === 0 ? <Empty>{name} retrieved no memories for this question.</Empty>
      : run.items.map((item, i) => <Evidence key={item.id} item={item} rank={i + 1} stage={run.stages.find((s) => s.key === item.stage)?.label}
        src={image(item.image)} hovered={baseline.hovered === item.id} onHover={baseline.setHovered} onImage={setPreview} />)}
  </>;
  return <div>
    <h3 className="text-[13px] font-medium text-[#1F2023]">Retrieved memories<span className="ml-2 text-[10px] text-mist">{run?.items.length ?? 0}</span></h3>
    <div className="mt-3 space-y-3">{body}</div>
    {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
  </div>;
}

function Evidence({ item, rank, stage, src, hovered, onHover, onImage }: {
  item: BaselineItem; rank: number; stage?: string; src: string | null; hovered: boolean;
  onHover: (id: string | null) => void; onImage: (image: PreviewImage) => void;
}) {
  return <article onMouseEnter={() => onHover(item.id)} onMouseLeave={() => onHover(null)}
    className={`overflow-hidden rounded-xl border bg-[#F5F2EB] text-[#293444] ${hovered ? "border-[#E8A33D] ring-2 ring-[#E8A33D]/30" : "border-[#D5D3CD]"}`}>
    <header className="border-b border-[#DCDAD3] px-4 pb-2.5 pt-3">
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
        <span className="rounded bg-[#DCE8ED] px-2 py-0.5 font-mono font-semibold text-[#476477]">{item.kind}</span>
        <span className="ml-auto text-[#7A817F]">#{rank}</span>
      </div>
      <h4 className="text-[13px] font-medium leading-snug text-[#263447]">{item.title}</h4>
      {stage && <p className="mt-1 text-[10px] text-[#747D83]">{stage}</p>}
    </header>
    <div className="space-y-2 px-4 py-3">
      {src && <button type="button" aria-label={`Open image of ${item.title}`} onClick={() => onImage({ src, caption: item.title })}
        className="block w-full overflow-hidden rounded-lg border border-[#D9D5CB] bg-[#E9E5DD]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={item.title} loading="lazy" className="h-40 w-full object-contain" />
      </button>}
      {item.text && <p className="whitespace-pre-wrap break-words text-[12px] leading-[1.65] text-[#344352]">{item.text.length > 900 ? `${item.text.slice(0, 900)}…` : item.text}</p>}
    </div>
  </article>;
}
