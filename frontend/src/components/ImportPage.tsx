"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { isoDate, jobRunning, memoryGet, memoryPost, type MemoryJob, type SavedMemory } from "@/lib/memory-api";
import type { OmniMemory } from "@/lib/omni";
import type { OmniState } from "@/lib/use-omni";
import { BASELINES, type BaselineMemory } from "@/lib/baseline";
import type { BaselineState } from "@/lib/use-baseline";
import { upload } from "@/lib/upload";
import { Progress } from "./Progress";

type Mode = "history" | "export";
/** One memory across the console's methods: the copies one import created, or legacy copies sharing a name. */
type Entry = { key: string; name: string; mira?: SavedMemory; omni?: OmniMemory; others?: Record<string, BaselineMemory> };

const keyOf = (memory: { group?: string; name: string }) => memory.group ?? `name:${memory.name}`;
const control = "w-full rounded-xl border border-[#E5E5E5] bg-white px-3.5 py-2.5 text-[13px] text-[#0D0D0D] outline-none transition-colors placeholder:text-[#A3A3A3] focus:border-[#A3A3A3]";

function Icon({ d, className = "h-5 w-5" }: { d: React.ReactNode; className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>{d}</svg>;
}
const ICONS = {
  chat: <><path d="M4 5h16v10H9l-5 4V5Z" /><path d="M8 9h8M8 12h5" /></>,
  archive: <><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v10h14V9M10 13h4" /></>,
  upload: <><path d="M12 16V4m0 0-4 4m4-4 4 4" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></>,
  file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" /><path d="M14 3v5h5" /></>,
  library: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 13h8M8 16h5" /></>,
  play: <path d="M8 5v14l11-7L8 5Z" />,
  download: <><path d="M12 4v12m0 0-4-4m4 4 4-4" /><path d="M4 20h16" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  refresh: <><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></>,
};

/** A method's state for one memory, as a small labelled pill. */
function MethodPill({ label, state }: { label: string; state: string | null }) {
  const ready = state === "ready", missing = state == null;
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] ${missing ? "border-dashed border-[#E5E5E5] text-[#A3A3A3]" : "border-[#E5E5E5] text-[#404040]"}`}>
    <span className={`h-1.5 w-1.5 rounded-full ${ready ? "bg-ok" : missing ? "bg-[#D4D4D4]" : "bg-signal"}`} aria-hidden />
    {label}{!missing && !ready && <span className="text-[#8F8F8F]">· {state.replaceAll("_", " ")}</span>}
  </span>;
}

export function ImportPage({ miraMemory, opening, onSelectMira, onMiraJob, omni, baselines }: {
  /** The MIRA-MEM memory that is open */
  miraMemory: SavedMemory | null;
  /** The MIRA-MEM memory being opened */
  opening: string | null;
  onSelectMira: (memory: SavedMemory | null) => Promise<void>;
  onMiraJob: (job: MemoryJob) => void;
  omni: OmniState;
  /** MMA, M2A and VisualMem, by their names in the method switch */
  baselines: Record<string, BaselineState>;
}) {
  const others = Object.entries(baselines);
  const [mode, setMode] = useState<Mode>("history");
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [fallbackDate, setFallbackDate] = useState("");
  const [miraList, setMiraList] = useState<SavedMemory[]>([]);
  const [uploaded, setUploaded] = useState<{ label: string; value: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { refreshList: refreshOmni } = omni;
  // Each baseline's refreshList is stable, so the list is reread only when the open memory changes.
  const [refreshMma, refreshM2a, refreshVisualMem] = ["MMA", "M2A", "VisualMem"].map((label) => baselines[label].refreshList);
  const refresh = useCallback(async () => {
    const [mira] = await Promise.all([memoryGet<SavedMemory[]>("list"), refreshOmni(), refreshMma(), refreshM2a(), refreshVisualMem()]);
    setMiraList(mira);
  }, [refreshOmni, refreshMma, refreshM2a, refreshVisualMem]);
  useEffect(() => { refresh().catch((e) => setError(e.message)); }, [refresh, miraMemory?.revision, miraMemory?.job?.status]);

  const entries = useMemo(() => {
    const merged = new Map<string, Entry>();
    for (const memory of miraList) merged.set(keyOf(memory), { key: keyOf(memory), name: memory.name, mira: memory });
    for (const memory of omni.memories) {
      const key = keyOf(memory);
      merged.set(key, { ...(merged.get(key) ?? { key, name: memory.name }), omni: memory });
    }
    for (const [label, baseline] of others) for (const memory of baseline.memories) {
      const key = keyOf(memory), entry = merged.get(key) ?? { key, name: memory.name };
      merged.set(key, { ...entry, others: { ...entry.others, [label]: memory } });
    }
    return [...merged.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }, [miraList, omni.memories, others]);

  const omniMemory = omni.structure?.memory ?? null;
  const active = entries.find((e) => (miraMemory && e.mira?.id === miraMemory.id) || (omniMemory && e.omni?.id === omniMemory.id)
    || others.some(([label, baseline]) => baseline.memory && e.others?.[label]?.id === baseline.memory.id)) ?? null;
  const othersIngesting = others.some(([, baseline]) => baseline.memory?.job?.action === "ingest" && jobRunning(baseline.memory.job));
  const miraRunning = jobRunning(miraMemory?.job);
  const omniIngesting = omniMemory?.job?.action === "ingest" && jobRunning(omniMemory.job);
  const locked = busy || miraRunning || omniIngesting || othersIngesting || !!opening || !!omni.opening || others.some(([, baseline]) => !!baseline.opening);

  async function open(entry: Entry | null) {
    setError("");
    try {
      await Promise.all([onSelectMira(entry?.mira ?? null), entry?.omni ? omni.open(entry.omni) : Promise.resolve(omni.close()),
        ...others.map(([label, baseline]) => { const memory = entry?.others?.[label]; return memory ? baseline.open(memory) : Promise.resolve(baseline.close()); })]);
    } catch (e) { setError(e instanceof Error ? e.message : "The memory could not be opened"); }
  }

  function choose(next: File | null) {
    setFile(next); setError(""); setNotice("");
    if (next) setName(next.name.replace(/\.(mira\.|omni\.)?(zip|sqlite3|db|json)$/i, ""));
  }

  async function send<T>(url: string, op: string, label: string, extra: Record<string, string> = {}) {
    const form = new FormData();
    form.set("op", op); form.set("file", file!); form.set("name", name.trim() || file!.name);
    for (const [key, value] of Object.entries(extra)) form.set(key, value);
    return upload<T>(url, form, (value) => setUploaded({ label, value }));
  }

  async function importFile() {
    if (!file) return;
    if (mode === "history" && fallbackDate && !isoDate(fallbackDate)) { setError("Enter the date as YYYY-MM-DD, e.g. 2026-10-16."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      if (mode === "history") {
        // One history becomes a memory of every method, tied by one import group.
        const group = crypto.randomUUID().replaceAll("-", "");
        const extra: Record<string, string> = { group, ...(fallbackDate ? { date: fallbackDate } : {}) };
        const mira = await send<SavedMemory>("/api/memory", "import-history", "Uploading to MIRA-MEM", extra);
        const other = await send<OmniMemory>("/api/omni", "import-history", "Uploading to Omni-SimpleMem", extra);
        const copies: Record<string, BaselineMemory> = {};
        for (const [label] of others) copies[label] = await send<BaselineMemory>("/api/baseline", "import-history", `Uploading to ${label}`, { ...extra, method: BASELINES[label] });
        await refresh();
        await open({ key: group, name: mira.name, mira, omni: other, others: copies });
        setNotice("History imported for every method. Build the memories below.");
      } else {
        // An export belongs to the method that wrote it; a database is always MIRA-MEM's.
        let opened: Entry;
        try {
          const mira = await send<SavedMemory>("/api/memory", "import-memory", "Uploading");
          opened = { key: keyOf(mira), name: mira.name, mira };
        } catch (miraError) {
          if (!/\.zip$/i.test(file.name)) throw miraError;
          try {
            const other = await send<OmniMemory>("/api/omni", "import-memory", "Uploading");
            opened = { key: keyOf(other), name: other.name, omni: other };
          } catch (omniError) {
            const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
            throw new Error(`Not a memory export of any method. MIRA-MEM: ${reason(miraError)} Omni-SimpleMem: ${reason(omniError)}`);
          }
        }
        await refresh();
        await open(opened);
        setNotice(`Memory imported for ${opened.mira ? "MIRA-MEM" : "Omni-SimpleMem"}.`);
      }
      setFile(null); setName("");
    } catch (e) { setError(e instanceof Error ? e.message : "Import failed"); }
    finally { setBusy(false); setUploaded(null); }
  }

  const miraBuildable = !!miraMemory && miraMemory.source === "history" && miraMemory.status !== "ready";
  const omniBuildable = !!omniMemory && omniMemory.total_turns != null && omniMemory.status !== "ready";
  const buildableOthers = others.filter(([, baseline]) => baseline.memory && baseline.memory.total_turns != null && baseline.memory.status !== "ready"
    && !(baseline.memory.job?.action === "ingest" && jobRunning(baseline.memory.job)));
  async function build() {
    setBusy(true); setError("");
    try {
      await Promise.all([
        miraBuildable && !miraRunning ? memoryPost<MemoryJob>({ op: "replay", memory_id: miraMemory!.id }).then(onMiraJob) : null,
        omniBuildable && !omniIngesting ? omni.ingest() : null,
        ...buildableOthers.map(([, baseline]) => baseline.ingest()),
      ]);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not start building"); }
    finally { setBusy(false); }
  }

  function example() {
    const data = { speakers: { user: "Nora", assistant: "Mira" }, turns: [
      { id: "r1", session_id: "session-1", date: "2026-10-16", user: "My dog Milo is a golden retriever. We live in Boston.", assistant: "Milo is your golden retriever, and you live in Boston." },
      { id: "r2", session_id: "session-1", date: "2026-10-16", user: "Milo has a vet appointment on October 20, 2026.", assistant: "I noted Milo's appointment on October 20, 2026." },
    ] };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "history-example.json"; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const MODES: { id: Mode; title: string; detail: string; icon: React.ReactNode }[] = [
    { id: "history", title: "Chat History", detail: "Builds a memory for every method", icon: ICONS.chat },
    { id: "export", title: "Memory Export", detail: "Restores a method's exported memory", icon: ICONS.archive },
  ];

  return <div className="mx-auto w-full max-w-3xl space-y-6 px-6 py-8">
    <header className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F4F4] text-[#0D0D0D]"><Icon d={ICONS.upload} /></span>
      <div><h2 className="text-[20px] font-semibold tracking-tight text-[#0D0D0D]">Import memory</h2>
        <p className="mt-1 text-[13px] text-[#6E6E6E]">One import serves every method, so switching methods needs no second import.</p></div>
    </header>

    <div className="grid gap-3 sm:grid-cols-2">
      {MODES.map((item) => <button type="button" key={item.id} disabled={locked} aria-pressed={mode === item.id} onClick={() => { setMode(item.id); choose(null); }}
        className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition-colors disabled:opacity-50 ${mode === item.id ? "border-[#0D0D0D] bg-white shadow-sm" : "border-[#E5E5E5] bg-white hover:border-[#C4C4C4]"}`}>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${mode === item.id ? "bg-[#0D0D0D] text-white" : "bg-[#F4F4F4] text-[#404040]"}`}><Icon d={item.icon} className="h-[18px] w-[18px]" /></span>
        <span><span className="block text-[14px] font-medium text-[#0D0D0D]">{item.title}</span><span className="mt-0.5 block text-[12px] text-[#6E6E6E]">{item.detail}</span></span>
      </button>)}
    </div>

    <section className="space-y-4 rounded-2xl border border-[#E5E5E5] bg-white p-5">
      <label onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); if (!locked) choose(e.dataTransfer.files[0] ?? null); }}
        className={`flex cursor-pointer flex-col items-center rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${dragging ? "border-[#0D0D0D] bg-[#F4F4F4]" : "border-[#D4D4D4] bg-[#FAFAFA] hover:border-[#A3A3A3]"}`}>
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#404040] shadow-sm"><Icon d={file ? ICONS.file : ICONS.upload} /></span>
        <span className="mt-3 break-all text-[14px] font-medium text-[#0D0D0D]">{file ? file.name : "Drop a file here, or click to choose"}</span>
        <span className="mt-1 text-[12px] text-[#8F8F8F]">{mode === "history" ? "MemGallery JSON or a turns array · a ZIP may include images" : "MIRA-MEM .sqlite3 · .db · .zip, or an Omni-SimpleMem .zip"} · up to 512 MB</span>
        <input key={mode} type="file" className="sr-only" aria-label={mode === "history" ? "Chat history file" : "Memory export"} accept={mode === "history" ? ".json,.zip" : ".sqlite3,.db,.zip"} disabled={locked}
          onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      </label>
      <div className={`grid gap-3 ${mode === "history" ? "sm:grid-cols-2" : ""}`}>
        <label className="block text-[12px] text-[#6E6E6E]">Memory name<input value={name} maxLength={160} disabled={locked} onChange={(e) => setName(e.target.value)} placeholder="Name this memory" className={`${control} mt-1.5`} /></label>
        {mode === "history" && <label className="block text-[12px] text-[#6E6E6E]">Date for rounds without timestamps<input value={fallbackDate} disabled={locked} onChange={(e) => setFallbackDate(e.target.value.trim())} placeholder="YYYY-MM-DD (optional)" inputMode="numeric" maxLength={10} className={`${control} mt-1.5`} /></label>}
      </div>
      {uploaded && <Progress label={uploaded.value < 1 ? `${uploaded.label} ${Math.round(uploaded.value * 100)}%` : "Importing…"} value={uploaded.value < 1 ? uploaded.value : null} />}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!file || locked} onClick={importFile} className="inline-flex items-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-[#2F2F2F] disabled:opacity-30">
          <Icon d={ICONS.upload} className="h-4 w-4" />{busy && uploaded ? "Importing…" : mode === "history" ? "Import for all methods" : "Import memory"}</button>
        {mode === "history" && <button type="button" onClick={example} className="inline-flex items-center gap-1.5 text-[12px] text-[#6E6E6E] hover:text-[#0D0D0D]"><Icon d={ICONS.download} className="h-4 w-4" />Example history</button>}
      </div>
    </section>

    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-[#D1E9DF] bg-[#F1FAF6] px-4 py-3 text-[13px] text-[#1E6B52]">{notice}</p>}

    {active && <section aria-label="Open memory" className="rounded-2xl border border-[#E5E5E5] bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><div className="text-[11px] font-medium uppercase tracking-wider text-[#8F8F8F]">Open memory</div>
          <h3 className="mt-1 break-all text-[16px] font-semibold text-[#0D0D0D]">{active.name}</h3></div>
        <button type="button" disabled={locked} onClick={() => open(null)} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#E5E5E5] px-3 py-1.5 text-[12px] text-[#404040] hover:bg-[#F4F4F4] disabled:opacity-40"><Icon d={ICONS.close} className="h-3.5 w-3.5" />Close</button>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-[#FAFAFA] p-3.5">
          <MethodPill label="MIRA-MEM" state={miraMemory?.status ?? null} />
          {miraMemory && <p className="mt-2 text-[12px] text-[#6E6E6E]">{miraMemory.counts?.turn ?? 0} stored rounds · {miraMemory.counts?.entity ?? 0} entities{miraMemory.total_turns != null ? ` · ${miraMemory.total_turns} imported rounds` : ""}</p>}
          {miraMemory?.job?.action === "replay" && <div className="mt-3"><Progress label={miraMemory.job.phase} detail={miraMemory.job.total > 0 ? `${miraMemory.job.completed}/${miraMemory.job.total}` : undefined}
            value={miraMemory.job.status === "completed" ? 1 : miraMemory.job.total ? miraMemory.job.completed / miraMemory.job.total : miraRunning ? null : 0} />
            {miraMemory.job.error && <p className="mt-2 text-[12px] text-red-700">{miraMemory.job.error}</p>}</div>}
        </div>
        <div className="rounded-xl bg-[#FAFAFA] p-3.5">
          <MethodPill label="Omni-SimpleMem" state={omniMemory?.status ?? null} />
          {omniMemory && <p className="mt-2 text-[12px] text-[#6E6E6E]">{omniMemory.counts.unit ?? 0} units · {omniMemory.counts.event ?? 0} events{omniMemory.total_turns != null ? ` · ${omniMemory.total_turns} imported rounds` : ""}</p>}
          {omniMemory?.job?.action === "ingest" && <div className="mt-3"><Progress label={omniMemory.job.phase} detail={omniMemory.job.total ? `${omniMemory.job.completed}/${omniMemory.job.total}` : undefined}
            value={omniMemory.job.status === "completed" ? 1 : omniMemory.job.total ? omniMemory.job.completed / omniMemory.job.total : null} />
            {omniMemory.job.error && <p className="mt-2 text-[12px] text-red-700">{omniMemory.job.error}</p>}</div>}
        </div>
        {others.map(([label, baseline]) => { const memory = baseline.memory, job = memory?.job;
          return <div key={label} className="rounded-xl bg-[#FAFAFA] p-3.5">
            <MethodPill label={label} state={memory?.status ?? null} />
            {memory && <p className="mt-2 text-[12px] text-[#6E6E6E]">{Object.entries(memory.counts ?? {}).map(([kind, n]) => `${n} ${kind}`).join(" · ") || "Not built yet"}{memory.total_turns != null ? ` · ${memory.total_turns} imported rounds` : ""}</p>}
            {job?.action === "ingest" && <div className="mt-3"><Progress label={job.phase} detail={job.total ? `${job.completed}/${job.total}` : undefined}
              value={job.status === "completed" ? 1 : job.total ? job.completed / job.total : null} />
              {job.error && <p className="mt-2 text-[12px] text-red-700">{job.error}</p>}</div>}
          </div>; })}
      </div>
      {(miraBuildable || omniBuildable || buildableOthers.length > 0) && <button type="button" disabled={locked} onClick={build}
        className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-2.5 text-[13px] font-medium text-white hover:bg-[#2F2F2F] disabled:opacity-30">
        <Icon d={ICONS.play} className="h-4 w-4" />{miraRunning || omniIngesting || othersIngesting ? "Building…" : "Build memories for all methods"}</button>}
    </section>}

    <section aria-label="Your memories">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-[14px] font-medium text-[#0D0D0D]"><Icon d={ICONS.library} className="h-4 w-4 text-[#6E6E6E]" />Your memories<span className="text-[12px] font-normal text-[#8F8F8F]">{entries.length}</span></h3>
        <button type="button" onClick={() => refresh().catch((e) => setError(e.message))} className="inline-flex items-center gap-1.5 text-[12px] text-[#6E6E6E] hover:text-[#0D0D0D]"><Icon d={ICONS.refresh} className="h-3.5 w-3.5" />Refresh</button>
      </div>
      {!entries.length && <p className="rounded-xl border border-dashed border-[#E5E5E5] px-4 py-6 text-center text-[13px] text-[#8F8F8F]">Imported memories will appear here.</p>}
      <div className="overflow-hidden rounded-2xl border border-[#E5E5E5] bg-white">{entries.map((entry, i) => {
        const current = entry.key === active?.key, openingThis = (entry.mira && opening === entry.mira.id) || (entry.omni && omni.opening === entry.omni.id)
          || others.some(([label, baseline]) => entry.others?.[label] && baseline.opening === entry.others[label].id);
        return <button key={entry.key} type="button" disabled={locked} onClick={() => open(entry)}
          className={`block w-full px-4 py-3 text-left transition-colors disabled:cursor-not-allowed ${i ? "border-t border-[#F0F0F0]" : ""} ${current ? "bg-[#F4F4F4]" : "hover:bg-[#FAFAFA]"}`}>
          <span className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-[13px] font-medium text-[#0D0D0D]">{entry.name}</span>
            <span className="flex shrink-0 gap-1.5"><MethodPill label="MIRA" state={entry.mira?.status ?? null} /><MethodPill label="Omni" state={entry.omni?.status ?? null} />
              {others.map(([label]) => <MethodPill key={label} label={label} state={entry.others?.[label]?.status ?? null} />)}</span>
          </span>
          {openingThis && <Progress className="mt-2" label="Opening…" value={null} />}
        </button>;
      })}</div>
    </section>
  </div>;
}
