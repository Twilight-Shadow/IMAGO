"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { noteDate } from "@/lib/evidence-notes";
import { clock, neighbourhood, unitLabel, type OmniStructure, type OmniIndex, type OmniUnit } from "@/lib/omni";
import { ImageLightbox, type PreviewImage } from "../ImageLightbox";
import { TurnText } from "./OmniEvidencePanel";
import { OmniGraph } from "./OmniGraph";

type View = "overview" | "events" | "units" | "graph";
type Filter = "all" | "text" | "visual";
type Selection = { kind: "unit" | "event" | "entity"; id: string };
const VIEWS: { id: View; label: string }[] = [{ id: "overview", label: "Overview" }, { id: "events", label: "Events" }, { id: "units", label: "Units" }, { id: "graph", label: "Graph" }];
const same = (a: Selection | null, b: Selection) => a?.kind === b.kind && a.id === b.id;
const chip = "rounded-md border border-[#34425A] bg-[#192437] px-2 py-1 text-[10px] text-[#B9CAE2] hover:border-[#7394BF] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal";

function dateSpan(units: OmniUnit[]) {
  const dates = units.flatMap((unit) => unit.tags.date ? [unit.tags.date] : []).sort();
  if (!dates.length) return "undated";
  return dates[0] === dates[dates.length - 1] ? noteDate(dates[0]) : `${noteDate(dates[0])} – ${noteDate(dates[dates.length - 1])}`;
}

function Tile({ unit, dim, selected, onSelect, onHover }: {
  unit: OmniUnit; dim?: boolean; selected: boolean; onSelect: () => void; onHover?: (id: string | null) => void;
}) {
  return <button type="button" title={`${unitLabel(unit)} · ${unit.summary}`} aria-label={`${unitLabel(unit)}: ${unit.summary}`} onClick={onSelect}
    onMouseEnter={() => onHover?.(unit.id)} onFocus={() => onHover?.(unit.id)} onBlur={() => onHover?.(null)}
    className={`h-[18px] w-[13px] shrink-0 rounded-[2px] bg-[#6F88AC] transition-opacity hover:bg-[#9DB4D4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal ${dim ? "opacity-25" : ""} ${selected ? "ring-2 ring-signal ring-offset-1 ring-offset-[#111927]" : ""}`} />;
}

function Layer({ title, meta, onOpen, children }: { title: string; meta?: string; onOpen?: () => void; children: ReactNode }) {
  return <section className="rounded-lg border border-[#2A374C] bg-[#111927] p-2.5">
    <header className="mb-2 flex items-baseline justify-between gap-2">
      <h3 className="text-[10px] uppercase tracking-[0.12em] text-[#8EA3C2]">{title}</h3>
      {onOpen ? <button type="button" onClick={onOpen} className="text-[10px] text-[#9AC0F2] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">{meta} ↗</button>
        : meta && <span className="font-mono text-[9px] text-[#71859F]">{meta}</span>}
    </header>
    {children}
  </section>;
}

function Link({ label }: { label: string }) {
  return <div className="flex items-center gap-2 py-0.5 pl-5" aria-hidden><span className="h-3.5 w-px bg-[#3A4B64]" /><span className="text-[9px] text-[#6F84A2]">{label}</span></div>;
}

function Overview({ memory, index, selection, onSelect, onOpen, large }: {
  memory: OmniStructure; index: OmniIndex; selection: Selection | null; onSelect: (s: Selection) => void; onOpen: (view: View, filter?: Filter) => void; large: boolean;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const focus = hover ?? (selection?.kind === "unit" ? selection.id : null);
  const focusEvent = focus ? index.eventOf.get(focus) : selection?.kind === "event" ? selection.id : undefined;
  const shown = focus ? index.units.get(focus) : undefined;
  const images = memory.units.filter((unit) => unit.modality === "visual");
  const { stats } = memory;
  return <div>
    <Layer title="Events" meta={`${memory.events.length} events`} onOpen={() => onOpen("events")}>
      <div className={`space-y-1.5 ${large ? "" : "max-h-44 overflow-y-auto pr-1 scroll-dark"}`}>{memory.events.map((event, i) => {
        const target = { kind: "event" as const, id: event.id };
        return <button key={event.id} type="button" title={event.summary || undefined} onClick={() => onSelect(target)} aria-pressed={same(selection, target)}
          className={`flex w-full items-start gap-2 rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal ${focusEvent === event.id ? "border-[#5B7398] bg-[#1F2C42]" : "border-[#2A3850] bg-[#141E2E] hover:border-[#3E5373]"}`}>
          <span className="mt-px shrink-0 font-mono text-[10px] text-[#9FB3CF]">E{i + 1}</span>
          <span className={`min-w-0 flex-1 text-[11px] leading-snug ${event.summary ? "line-clamp-2 text-[#CFDBEC]" : "text-[#7F93B0]"}`}>{event.summary || "No summary yet"}</span>
          <span className="shrink-0 font-mono text-[9px] text-[#7F93B0]">{event.children.length} units</span>
        </button>;
      })}</div>
    </Layer>
    <Link label="children" />
    <Layer title="Multimodal atomic units · hot" meta={`${stats.by_modality.text ?? 0} text · ${stats.by_modality.visual ?? 0} image`} onOpen={() => onOpen("units")}>
      <div className="flex flex-wrap gap-[3px]" onMouseLeave={() => setHover(null)}>{memory.units.map((unit) => <Tile key={unit.id} unit={unit}
        dim={!!focusEvent && index.eventOf.get(unit.id) !== focusEvent} selected={same(selection, { kind: "unit", id: unit.id })}
        onSelect={() => onSelect({ kind: "unit", id: unit.id })} onHover={setHover} />)}</div>
      <p className="mt-2 min-h-[28px] text-[10px] leading-snug text-[#9FB0C8]">{shown && <><span className="mr-1 font-mono text-[#D3DFF0]">{unitLabel(shown)}</span>{shown.summary}</>}</p>
    </Layer>
    <div className="grid grid-cols-2 gap-2">
      <div><Link label="raw pointer" />
        <Layer title="Cold storage" meta={`${images.length} images`} onOpen={() => onOpen("units", "visual")}>
          <div className="grid grid-cols-4 gap-1">{images.slice(0, 8).map((unit) => <button key={unit.id} type="button" onClick={() => onSelect({ kind: "unit", id: unit.id })} aria-label={`${unitLabel(unit)}: ${unit.summary}`}
            className="overflow-hidden rounded border border-[#2F3D53] bg-[#0C1320] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={unit.image ?? ""} alt="" loading="lazy" className="h-8 w-full object-cover" />
          </button>)}</div>
        </Layer>
      </div>
      <div><Link label="entity extraction" />
        <Layer title="Knowledge graph" meta={`${stats.entities} entities`} onOpen={() => onOpen("graph")}>
          <div className="flex flex-wrap gap-1">{index.ranked.slice(0, 6).map((entity) => <button key={entity.id} type="button" onClick={() => onSelect({ kind: "entity", id: entity.id })}
            className="rounded border border-[#2E4A4A] bg-[#13232A] px-1.5 py-0.5 text-[10px] text-[#A8DCCD] hover:border-[#77CDB7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">{entity.name}</button>)}</div>
          <p className="mt-1.5 font-mono text-[9px] text-[#71859F]">{stats.relations} relations</p>
        </Layer>
      </div>
    </div>
    <div className="mt-2"><Layer title="Indexes">
      <div className="grid grid-cols-3 gap-1.5 text-center">{[["FAISS text", `${stats.text_vectors} × ${stats.text_dim}`], ["FAISS visual", `${stats.visual_vectors} × ${stats.visual_dim}`], ["BM25", `${stats.bm25_docs} docs`]].map(([name, value]) =>
        <div key={name} className="rounded-md border border-[#2A3850] bg-[#141E2E] px-1.5 py-2"><div className="font-mono text-[12px] text-[#D3DFF0]">{value}</div><div className="mt-1 text-[9px] text-[#8296B2]">{name}</div></div>)}</div>
    </Layer></div>
  </div>;
}

/** Events, collapsed to their first lines; one opens, with its units, when it is clicked or selected. */
function Events({ memory, index, selection, onSelect }: { memory: OmniStructure; index: OmniIndex; selection: Selection | null; onSelect: (s: Selection) => void }) {
  const [opened, setOpened] = useState<string | null>(null);
  return <div className="space-y-2">{memory.events.map((event, i) => {
    const units = event.children.flatMap((id) => index.units.get(id) ?? []);
    const sessions = [...new Set(units.flatMap((unit) => unit.tags.session ?? []))];
    const target = { kind: "event" as const, id: event.id }, open = opened === event.id || same(selection, target);
    return <div key={event.id} className={`rounded-lg border p-3 ${same(selection, target) ? "border-[#526987] bg-[#1D2A3F]" : "border-ink-line bg-[#141D2C]"}`}>
      <button type="button" aria-expanded={open} onClick={() => { setOpened(open ? null : event.id); if (!open) onSelect(target); }} className="w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">
        <span className="flex items-center gap-2 text-[10px]">
          <span className="text-[9px] text-[#7F93B0]">{open ? "▾" : "▸"}</span>
          <span className="font-mono text-[#C9D7EA]">E{i + 1}</span><span className="text-[#8296B2]">{dateSpan(units)}{sessions.length ? ` · ${sessions.join(", ")}` : ""}</span>
          <span className="ml-auto font-mono text-[9px] text-[#7F93B0]">{units.filter((u) => u.modality === "text").length} text · {units.filter((u) => u.modality === "visual").length} image</span></span>
        <span className={`mt-1.5 block text-[12px] leading-relaxed ${event.summary ? "text-[#CFDBEC]" : "text-[#7F93B0]"} ${open ? "" : "line-clamp-2"}`}>{event.summary || "No summary yet"}</span>
      </button>
      {open && <div className="mt-2.5 flex flex-wrap gap-[3px]">{units.map((unit) => <Tile key={unit.id} unit={unit} selected={same(selection, { kind: "unit", id: unit.id })} onSelect={() => onSelect({ kind: "unit", id: unit.id })} />)}</div>}
    </div>;
  })}</div>;
}

function Units({ memory, selection, onSelect, filter, onFilter, large }: {
  memory: OmniStructure; selection: Selection | null; onSelect: (s: Selection) => void; filter: Filter; onFilter: (f: Filter) => void; large: boolean;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = memory.units.filter((unit) => (filter === "all" || unit.modality === filter)
    && (!needle || [unitLabel(unit), unit.summary, unit.text, ...Object.values(unit.tags)].join(" ").toLowerCase().includes(needle)));
  return <div className="space-y-2">
    <div className="flex gap-2">
      <div className="flex shrink-0 gap-0.5 rounded-md bg-[#0B111D] p-0.5">{(["all", "text", "visual"] as Filter[]).map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => onFilter(f)}
        className={`rounded px-2 py-1 text-[10px] ${filter === f ? "bg-[#293C58] text-[#E3EDFB]" : "text-[#8FA5C3] hover:bg-[#1D2B40]"}`}>{f === "all" ? "All" : f === "text" ? "Text" : "Image"}</button>)}</div>
      <input aria-label="Search units" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a unit…" className="min-w-0 flex-1 rounded border border-[#354B6A] bg-[#101827] px-2 py-1.5 text-[11px] text-[#C5D7EF] outline-none focus:border-[#88AEDD]" />
    </div>
    <div className={`${large ? "max-h-none" : "max-h-72"} space-y-1 overflow-y-auto scroll-dark`}>{shown.map((unit) => {
      const target = { kind: "unit" as const, id: unit.id };
      return <button key={unit.id} type="button" onClick={() => onSelect(target)} aria-pressed={same(selection, target)}
        className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal ${same(selection, target) ? "bg-[#2D4465] text-[#E2EDFC]" : "text-[#A8BDD8] hover:bg-[#203149]"}`}>
        <span className="shrink-0 font-mono text-[10px] text-[#8FA6C6]">{unitLabel(unit)}</span>
        <span className="min-w-0 flex-1 truncate" title={unit.summary}>{unit.summary}</span>
        <span className="shrink-0 font-mono text-[9px] text-[#6F86A6]">{unit.tags.turn ?? ""}</span>
      </button>;
    })}{!shown.length && <p className="py-3 text-[11px] text-mist">No matching units.</p>}</div>
    <p className="text-[10px] text-[#849CBD]">{shown.length} of {memory.units.length} units</p>
  </div>;
}

function Graph({ index, selection, onSelect, large }: { index: OmniIndex; selection: Selection | null; onSelect: (s: Selection) => void; large: boolean }) {
  const [query, setQuery] = useState("");
  const focus = selection?.kind === "entity" ? selection.id : index.ranked[0]?.id;
  const graph = useMemo(() => focus ? { ...neighbourhood(index, focus), seeds: new Set([focus]) } : null, [index, focus]);
  const needle = query.trim().toLowerCase();
  const list = index.ranked.filter((entity) => !needle || `${entity.name} ${entity.type} ${entity.aliases.join(" ")}`.toLowerCase().includes(needle));
  return <div className="space-y-2">
    {graph && <OmniGraph key={focus} nodes={graph.nodes} edges={graph.edges} seeds={graph.seeds} onSelect={(id) => onSelect({ kind: "entity", id })}
      label={`${index.entities.get(focus!)?.name}: its most related entities`} viewHeight={large ? 560 : 330} />}
    <input aria-label="Search entities" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an entity…" className="w-full rounded border border-[#354B6A] bg-[#101827] px-2 py-1.5 text-[11px] text-[#C5D7EF] outline-none focus:border-[#88AEDD]" />
    <div className={`${large ? "max-h-none" : "max-h-52"} space-y-0.5 overflow-y-auto scroll-dark`}>{list.map((entity) => <button key={entity.id} type="button" onClick={() => onSelect({ kind: "entity", id: entity.id })}
      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal ${entity.id === focus ? "bg-[#21413F] text-[#DDF5EE]" : "text-[#A8BDD8] hover:bg-[#203149]"}`}>
      <span className="min-w-0 flex-1 truncate">{entity.name}</span>
      <span className="shrink-0 font-mono text-[9px] text-[#7C93B3]">{entity.type.toLowerCase()}</span>
      <span className="w-6 shrink-0 text-right font-mono text-[9px] text-[#77CDB7]">{index.degree.get(entity.id) ?? 0}</span>
    </button>)}</div>
  </div>;
}

function Fields({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-[84px_1fr] gap-x-3 gap-y-1.5 text-[10px] leading-relaxed">{rows.map(([name, value]) => <div key={name} className="contents">
    <dt className="text-[#7D91AE]">{name}</dt><dd className="min-w-0 break-words text-[#C3D1E4]">{value}</dd></div>)}</dl>;
}

function Inspector({ memory, index, selection, onSelect, onImage }: {
  memory: OmniStructure; index: OmniIndex; selection: Selection | null; onSelect: (s: Selection) => void; onImage: (image: PreviewImage) => void;
}) {
  if (!selection) return null;
  const eventName = (id: string) => `E${memory.events.findIndex((event) => event.id === id) + 1}`;
  if (selection.kind === "unit") {
    const unit = index.units.get(selection.id)!, visual = unit.modality === "visual", event = index.eventOf.get(unit.id);
    const entities = index.entitiesOf.get(unit.id) ?? [];
    return <div className="space-y-3 p-4">
      <div><div className="text-[10px] uppercase tracking-[0.12em] text-[#8EA3C2]">{visual ? "Image unit" : "Text unit"} · {unitLabel(unit)}</div>
        <h3 className="mt-1 text-[13px] font-medium leading-snug text-[#E8EDF6]">{unit.summary}</h3></div>
      {visual && unit.image ? <button type="button" onClick={() => onImage({ src: unit.image!, caption: `${unit.tags.image ?? unitLabel(unit)} · ${unit.summary}` })} aria-label="Open the stored image"
        className="block w-full overflow-hidden rounded-lg border border-[#33445C] bg-[#0C1320] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={unit.image} alt={unit.summary} className="h-40 w-full object-contain" />
      </button> : <div className="rounded-lg border border-[#2B3D56] bg-[#111927] p-3"><TurnText text={unit.text} dark /></div>}
      <Fields rows={[
        ["Dialogue", [unit.tags.date && noteDate(unit.tags.date), unit.tags.session && `session ${unit.tags.session}`, unit.tags.turn && `turn ${unit.tags.turn}`, unit.tags.image].filter(Boolean).join(" · ")],
        ["Vector", visual ? `Long-CLIP image embedding · ${unit.dim}-d · FAISS visual` : `text embedding of the turn · ${unit.dim}-d · FAISS text`],
        ["Storage", `${unit.tier.toLowerCase()} tier · ${unit.status.toLowerCase()}${unit.raw ? " · raw image in cold storage" : ""}`],
        ["Trigger score", unit.trigger.toFixed(2)],
        ["Event", event ? <button type="button" onClick={() => onSelect({ kind: "event", id: event })} className="text-[#9AC0F2] underline-offset-2 hover:underline">{eventName(event)}</button> : "—"],
        ["ID", <span key="id" className="font-mono">{unit.id}</span>],
      ]} />
      <div><h4 className="mb-1.5 text-[10px] uppercase tracking-[0.12em] text-mist">Extracted entities</h4>
        {entities.length ? <div className="flex flex-wrap gap-1.5">{entities.map((entity) => <button key={entity.id} type="button" onClick={() => onSelect({ kind: "entity", id: entity.id })} className={chip}>{entity.name}</button>)}</div>
          : <p className="text-[10px] text-mist">None.</p>}</div>
    </div>;
  }
  if (selection.kind === "event") {
    const event = index.events.get(selection.id)!, units = event.children.flatMap((id) => index.units.get(id) ?? []);
    return <div className="space-y-3 p-4">
      <div><div className="text-[10px] uppercase tracking-[0.12em] text-[#93C47B]">Event {eventName(event.id)} · level {event.level}</div>
        <h3 className="mt-1 text-[13px] font-medium leading-snug text-[#E8EDF6]">{event.summary}</h3></div>
      <Fields rows={[
        ["Units", `${units.length} · ${units.filter((u) => u.modality === "text").length} text, ${units.filter((u) => u.modality === "visual").length} image`],
        ["Dialogue", dateSpan(units)],
        ["Ingested", `${clock(event.start)} – ${clock(event.end)}`],
        ["ID", <span key="id" className="font-mono">{event.id}</span>],
      ]} />
      <div className="flex flex-wrap gap-1.5">{units.map((unit) => <button key={unit.id} type="button" onClick={() => onSelect({ kind: "unit", id: unit.id })} title={unit.summary} className={chip}>{unitLabel(unit)}</button>)}</div>
    </div>;
  }
  const entity = index.entities.get(selection.id)!, relations = index.relationsOf.get(entity.id) ?? [];
  const name = (id: string) => index.entities.get(id)?.name ?? id;
  const sources = entity.sources.flatMap((id) => index.units.get(id) ?? []);
  return <div className="space-y-3 p-4">
    <div><div className="text-[10px] uppercase tracking-[0.12em] text-[#77CDB7]">Entity · {entity.type.toLowerCase()}</div>
      <h3 className="mt-1 text-[14px] font-medium text-[#E8EDF6]">{entity.name}</h3>
      {!!entity.aliases.length && <p className="mt-1 text-[10px] text-[#8DA0BC]">also {entity.aliases.join(", ")}</p>}</div>
    <div><h4 className="mb-1.5 text-[10px] uppercase tracking-[0.12em] text-mist">Mentioned in {sources.length} units</h4>
      <div className="flex flex-wrap gap-1.5">{sources.map((unit) => <button key={unit.id} type="button" onClick={() => onSelect({ kind: "unit", id: unit.id })} title={unit.summary} className={chip}>{unitLabel(unit)}</button>)}</div></div>
    <div><h4 className="mb-1.5 text-[10px] uppercase tracking-[0.12em] text-mist">{relations.length} relations</h4>
      <ul className="space-y-1.5">{relations.slice(0, 16).map((r) => <li key={r.id} className="border-l-2 border-[#77CDB7]/40 pl-2.5 text-[11px] leading-relaxed text-[#B2C1D4]">
        {[r.subject, r.object].map((id, i) => <span key={i}>{i === 1 && <span className="mx-1 text-[10px] text-[#77CDB7]">{r.predicate} →</span>}
          {id === entity.id ? <span className="text-[#E8EDF6]">{name(id)}</span> : <button type="button" onClick={() => onSelect({ kind: "entity", id })} className="text-[#9AC0F2] hover:underline">{name(id)}</button>}</span>)}
      </li>)}</ul>
      {relations.length > 16 && <p className="mt-1.5 text-[10px] text-mist">+{relations.length - 16} more</p>}</div>
  </div>;
}

export function OmniArchitecturePanel({ memory, index }: { memory: OmniStructure; index: OmniIndex }) {
  const [view, setView] = useState<View>("overview");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState<PreviewImage | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (expanded) dialog.current?.showModal(); }, [expanded]);
  const { stats } = memory;
  function select(next: Selection) {
    setSelection(next);
    if (next.kind === "entity") setView("graph");
  }
  function open(next: View, units?: Filter) { setView(next); if (units) setFilter(units); }
  function close() { dialog.current?.close(); setExpanded(false); }
  const tabs = <div className="flex gap-1 rounded-lg bg-[#0B111D] p-1" aria-label="Memory structure views">{VIEWS.map((v) => <button type="button" key={v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)}
    className={`flex-1 rounded-md px-2 py-2 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal ${v.id === view ? "bg-[#293C58] text-[#E3EDFB]" : "text-[#8FA5C3] hover:bg-[#1D2B40]"}`}>{v.label}</button>)}</div>;
  const body = (large: boolean) => view === "overview" ? <Overview memory={memory} index={index} selection={selection} onSelect={select} onOpen={open} large={large} />
    : view === "events" ? <Events memory={memory} index={index} selection={selection} onSelect={select} />
    : view === "units" ? <Units memory={memory} selection={selection} onSelect={select} filter={filter} onFilter={setFilter} large={large} />
    : <Graph index={index} selection={selection} onSelect={select} large={large} />;
  const inspector = <Inspector memory={memory} index={index} selection={selection} onSelect={select} onImage={setPreview} />;
  return <div data-memory-panel className="space-y-3">
    {tabs}
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0"><h2 className="truncate text-[14px] text-[#E1EBF9]">{memory.scenario.name}</h2>
        <p className="mt-1 text-[10px] text-[#859FBE]">{stats.units} units · {stats.events} events · {stats.entities} entities · {stats.relations} relations</p></div>
      <button type="button" aria-label="Expand memory architecture" onClick={() => setExpanded(true)} className="shrink-0 rounded border border-[#3C5576] px-2 py-1.5 text-[10px] text-[#B7CDE8] hover:bg-[#223149] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">Expand ↗</button>
    </div>
    {!expanded && body(false)}
    {!expanded && selection && <div className="rounded-lg border border-[#2B3D56] bg-[#141F30]" aria-live="polite">{inspector}</div>}
    {expanded && createPortal(<dialog ref={dialog} aria-label="Omni-SimpleMem memory explorer" onCancel={(e) => { e.preventDefault(); close(); }}
      className="m-auto h-[calc(100dvh-48px)] max-h-none w-[calc(100vw-48px)] max-w-[1420px] overflow-hidden rounded-xl border border-[#3A506E] bg-[#101827] p-0 text-[#DFE9F8] backdrop:bg-black/80">
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between gap-5 border-b border-[#2B3D56] px-5 py-3">
          <div className="min-w-0"><p className="text-[10px] uppercase tracking-[0.17em] text-[#7F95B5]">Omni-SimpleMem / memory explorer</p><h2 className="truncate text-[16px]">{memory.scenario.name}</h2></div>
          <div className="w-[400px]">{tabs}</div>
          <button type="button" onClick={close} className="rounded border border-[#415B7F] px-3 py-1.5 text-[12px] hover:bg-[#26344A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">Close</button>
        </header>
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-y-auto p-5 scroll-dark"><div className={view === "overview" ? "mx-auto max-w-[760px]" : ""}>{body(true)}</div></div>
          <aside className="w-[360px] shrink-0 overflow-y-auto border-l border-[#2B3D56] scroll-dark" aria-label="Selection details">{inspector}</aside>
        </div>
      </div>
    </dialog>, document.body)}
    {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
  </div>;
}
