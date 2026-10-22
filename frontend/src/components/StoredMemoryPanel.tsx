"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ArchitectureView } from "@/lib/architecture";
import { jobRunning, type MemorySnapshot, type RecordSelection } from "@/lib/memory-api";
import { StoredMemoryGraph } from "./StoredMemoryGraph";
import { MemoryRecordEditor } from "./MemoryRecordEditor";

const keyOf = (s: RecordSelection | null) => s ? `${s.kind}:${s.id}:${s.cropId ?? ""}` : "";
const views: { id: ArchitectureView; label: string }[] = [{ id: "overview", label: "Overview" }, { id: "episodic", label: "Hypergraph" }, { id: "tkg", label: "TKG" }, { id: "image", label: "MGIDT" }];

export function StoredMemoryPanel({ snapshot, onRefresh, dirty, onDirty }: {
  snapshot: MemorySnapshot; onRefresh: () => Promise<void>; dirty: boolean; onDirty: (dirty: boolean) => void;
}) {
  const [view, setView] = useState<ArchitectureView>("overview");
  const [selection, setSelection] = useState<RecordSelection | null>(null);
  const [kind, setKind] = useState<RecordSelection["kind"]>("entity");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const running = jobRunning(snapshot.memory.job);
  useEffect(() => { if (expanded) dialog.current?.showModal(); }, [expanded]);
  const entries = useMemo(() => {
    const g = snapshot.graph;
    if (kind === "crop") return g.image.flatMap((i) => i.crops.map((c) => ({ selection: { kind, id: i.id, cropId: c.id }, label: c.labels.join(", ") || c.id })));
    return g[kind].map((r) => ({ selection: { kind, id: r.id }, label: "name" in r ? r.name : "description" in r ? r.description : "text" in r ? r.text : r.caption || r.id }));
  }, [snapshot, kind]);
  const filtered = useMemo(() => entries.filter((r) => (r.label + r.selection.id).toLowerCase().includes(query.toLowerCase())), [entries, query]);
  function choose(next: RecordSelection | null) { if (dirty) { setNotice("Save or discard your changes before selecting another record."); return; } setSelection(next); setNotice(""); }
  async function exportMemory() {
    setExporting(true); setNotice("");
    try {
      const response = await fetch(`/api/memory?op=export&memory_id=${snapshot.memory.id}`);
      if (!response.ok) throw new Error((await response.json()).error || "Export failed");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = snapshot.memory.name.replace(/[^\w\- ]/g, "_") + ".mira.zip"; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Export failed"); }
    finally { setExporting(false); }
  }
  function close() { if (dirty) { setNotice("Save or discard your changes before closing the editor."); return; } dialog.current?.close(); setExpanded(false); }
  const tabs = <div className="flex gap-1 rounded-lg bg-[#F5F6F7] p-1">{views.map((v) => <button type="button" key={v.id} disabled={dirty} aria-pressed={view === v.id} onClick={() => setView(v.id)} className={`flex-1 rounded-md px-2 py-2 text-[11px] disabled:opacity-50 ${v.id === view ? "bg-[#E0E2E4] text-[#081D3A]" : "text-[#5F646B] hover:bg-[#E9EAEB]"}`}>{v.label}</button>)}</div>;
  const editor = selection && <MemoryRecordEditor key={`${keyOf(selection)}:${snapshot.revision}`} snapshot={snapshot} selection={selection} disabled={running || snapshot.memory.status !== "ready"} onDirty={onDirty} onSaved={async () => { await onRefresh(); setNotice("Revision saved."); }} />;
  const inventory = <div className="space-y-2 p-3">
    <div className="flex gap-2"><select aria-label="Record type" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setPage(0); }} className="w-28 rounded border border-[#D5D6D9] bg-[#F2F2F3] px-2 text-[11px] text-[#173052]">{["entity", "episode", "fact", "image", "crop"].map((k) => <option value={k} key={k}>{k === "crop" ? "Regions" : k === "entity" ? "Entities" : k[0].toUpperCase() + k.slice(1) + "s"}</option>)}</select><input aria-label="Search memory records" value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} placeholder="Find a record…" className="min-w-0 flex-1 rounded border border-[#D5D6D9] bg-[#F2F2F3] px-2 py-2 text-[11px] text-[#173052]" /></div>
    <div className="max-h-52 space-y-1 overflow-y-auto scroll-dark">{filtered.slice(page * 25, page * 25 + 25).map((r) => <button type="button" key={keyOf(r.selection)} disabled={dirty} onClick={() => choose(r.selection)} className={`block w-full truncate rounded px-2 py-1.5 text-left text-[11px] disabled:opacity-50 ${keyOf(selection) === keyOf(r.selection) ? "bg-[#DCDEE0] text-[#061D3C]" : "text-[#4A4E53] hover:bg-[#E6E7E9]"}`} title={r.label}>{r.label}</button>)}{!filtered.length && <p className="py-3 text-[11px] text-mist">No matching records.</p>}</div>
    <div className="flex items-center justify-between text-[10px] text-[#676D74]"><span>{filtered.length} records</span><div className="flex items-center gap-3"><button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="disabled:opacity-30">Previous</button><span>{page + 1}/{Math.max(1, Math.ceil(filtered.length / 25))}</span><button type="button" disabled={(page + 1) * 25 >= filtered.length} onClick={() => setPage(page + 1)} className="disabled:opacity-30">Next</button></div></div>
  </div>;
  const graph = (large = false) => <StoredMemoryGraph snapshot={snapshot} view={view} selection={selection} onSelect={choose} onView={dirty ? undefined : setView} expanded={large} />;
  const status = notice && <p role="status" className="rounded bg-[#E4E5E7] px-3 py-2 text-[11px] text-[#1B3659]">{notice}</p>;
  return <div data-memory-panel className="space-y-3">
    {tabs}
    <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h2 className="truncate text-[14px] text-[#0B1E38]">{snapshot.memory.name}</h2><p className="mt-1 text-[10px] text-[#666C73]">{snapshot.graph.entity.length} entities · {snapshot.graph.episode.length} episodes · {snapshot.graph.fact.length} facts</p></div><button type="button" disabled={dirty} aria-label="Expand memory architecture" onClick={() => setExpanded(true)} className="rounded border border-[#D2D4D6] px-2 py-1.5 text-[10px] text-[#1E3B5F] disabled:opacity-35">Expand ↗</button></div>
    {!expanded && graph()}
    <div className="flex gap-2"><button type="button" disabled={running || dirty || exporting} onClick={exportMemory} className="rounded-lg border border-[#CFD1D4] px-3 py-2 text-[11px] text-[#16365F] disabled:opacity-35">{exporting ? "Preparing export…" : "Export Memory"}</button><button type="button" disabled={dirty} onClick={() => onRefresh().catch((e) => setNotice(e.message))} className="px-3 text-[11px] text-[#585D63] disabled:opacity-35">Refresh</button><span className="ml-auto self-center font-mono text-[9px] text-[#6882A5]">rev {snapshot.revision}</span></div>
    {status}
    {!expanded && editor && <div className="rounded-lg border border-[#D9DADC] bg-[#EFF0F1]">{editor}</div>}
    {expanded && createPortal(<dialog ref={dialog} aria-label="Memory explorer" onCancel={(e) => { e.preventDefault(); close(); }} className="m-auto h-[calc(100dvh-48px)] max-h-none w-[calc(100vw-48px)] max-w-none overflow-hidden rounded-xl border border-[#D4D5D8] bg-[#F2F2F3] p-0 text-[#0C1E39] backdrop:bg-black/80">
      <div className="flex h-full flex-col"><header className="flex items-center justify-between border-b border-[#D9DADC] px-5 py-3"><h2 className="text-[16px]">{snapshot.memory.name}</h2><div className="w-[400px]">{tabs}</div><button type="button" disabled={dirty} onClick={close} className="rounded border border-[#D0D2D5] px-3 py-1.5 text-[12px] disabled:opacity-35">Close</button></header><div className="flex min-h-0 flex-1"><div className="min-w-0 flex-1 p-4">{graph(true)}</div><aside className="w-[360px] shrink-0 overflow-y-auto border-l border-[#D9DADC] scroll-dark">{status}{inventory}{editor && <div className="border-t border-[#D9DADC]">{editor}</div>}</aside></div></div>
    </dialog>, document.body)}
  </div>;
}
