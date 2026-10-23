"use client";

import { noteDate } from "@/lib/evidence-notes";
import { turnMessages, unitLabel, type BaselineUnit } from "@/lib/baseline";
import type { PreviewImage } from "../ImageLightbox";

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

export function MemoryUnitCard({ unit, rank, highlighted, onHover, onImage }: {
  unit: BaselineUnit; rank: number; highlighted: boolean; onHover: (id: string | null) => void; onImage: (image: PreviewImage) => void;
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
