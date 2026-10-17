"use client";

import { useCallback, useEffect, useState } from "react";
import { jobRunning, memoryGet, memoryPost, type MemoryJob, type SavedMemory } from "@/lib/memory-api";

type ServerMemory = { id: string; name: string; bytes: number };
const control = "w-full rounded-lg border border-[#34435B] bg-[#101827] px-3 py-2 text-[12px] text-[#DDE6F4] outline-none focus:border-[#88AEDD]";

export function ImportPanel({ memory, onSelect, onJob }: {
  memory: SavedMemory | null;
  onSelect: (memory: SavedMemory | null) => Promise<void>;
  onJob: (job: MemoryJob) => void;
}) {
  const [mode, setMode] = useState<"memory" | "history">("memory");
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [fallbackDate, setFallbackDate] = useState("");
  const [saved, setSaved] = useState<SavedMemory[]>([]);
  const [sources, setSources] = useState<ServerMemory[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = useCallback(async () => setSaved(await memoryGet<SavedMemory[]>("list")), []);

  useEffect(() => { refresh().catch((e) => setError(e.message)); }, [refresh, memory?.revision, memory?.job?.status]);

  async function importFile() {
    if (!file) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const form = new FormData();
      form.set("op", mode === "memory" ? "import-memory" : "import-history");
      form.set("file", file); form.set("name", name.trim() || file.name);
      if (fallbackDate) form.set("date", fallbackDate);
      const result = await memoryPost<SavedMemory>(form);
      await refresh(); await onSelect(result);
      setFile(null); setName("");
      setNotice(mode === "memory" ? "Memory imported. Open Memory Architecture to inspect or revise it." : "History uploaded. Start replay below to construct its memory.");
    } catch (e) { setError(e instanceof Error ? e.message : "Import failed"); }
    finally { setBusy(false); }
  }

  async function useSource() {
    if (!sourceId) return;
    setBusy(true); setError("");
    try {
      const result = await memoryPost<SavedMemory>({ op: "import-source", source_id: sourceId });
      await refresh(); await onSelect(result);
      setNotice("An editable copy is ready. The original run is unchanged.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not import server memory"); }
    finally { setBusy(false); }
  }

  async function replay() {
    if (!memory) return;
    setBusy(true); setError("");
    try { onJob(await memoryPost<MemoryJob>({ op: "replay", memory_id: memory.id })); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not start replay"); }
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

  const running = jobRunning(memory?.job);
  return <div className="space-y-4">
    <div><h2 className="text-[16px] font-medium text-[#E6EDF8]">Import memory</h2><p className="mt-1 text-[11px] leading-relaxed text-mist">Load an existing memory, or build one from a conversation.</p></div>
    <div className="grid grid-cols-2 gap-2">
      {(["memory", "history"] as const).map((item) => <button type="button" key={item} onClick={() => { setMode(item); setFile(null); setError(""); setNotice(""); }} aria-pressed={mode === item}
        className={`rounded-lg border px-3 py-3 text-left ${mode === item ? "border-[#7395C3] bg-[#22314A]" : "border-ink-line bg-[#151E2D] hover:border-[#4A607F]"}`}>
        <span className="block text-[12px] font-medium text-[#DCE7F8]">{item === "memory" ? "Memory File" : "Chat History"}</span>
        <span className="mt-1 block text-[10px] text-[#8FA3C0]">{item === "memory" ? "Import and revise" : "Import, then replay"}</span>
      </button>)}
    </div>

    <div className="space-y-3 rounded-xl border border-[#2E3E56] bg-[#141D2C] p-4">
      <label className="block rounded-lg border border-dashed border-[#4A607E] bg-[#101827] px-3 py-5 text-center hover:border-[#8AB0DF]">
        <span className="block break-all text-[12px] text-[#D0DEF1]">{file ? file.name : "Choose a file"}</span>
        <span className="mt-2 block text-[10px] text-[#8299BA]">{mode === "memory" ? ".sqlite3 · .db · .zip" : ".json · .zip with images"} · up to 512 MB</span>
        <input key={mode} type="file" aria-label={mode === "memory" ? "Memory file" : "Chat history file"} accept={mode === "memory" ? ".sqlite3,.db,.zip" : ".json,.zip"} disabled={busy} onChange={(e) => { const next = e.target.files?.[0] ?? null; setFile(next); if (next) setName(next.name.replace(/\.(mira\.)?(zip|sqlite3|db|json)$/i, "")); }} className="mt-3 block w-full text-[10px] text-mist file:mr-2 file:rounded file:border-0 file:bg-[#293B57] file:px-2 file:py-1 file:text-[#D7E4F7]" />
      </label>
      <label className="block text-[10px] text-mist">Memory name<input value={name} maxLength={160} onChange={(e) => setName(e.target.value)} placeholder="Name this memory" className={`${control} mt-1`} /></label>
      {mode === "history" && <>
        <label className="block text-[10px] text-mist">Date for rounds without timestamps (optional)<input type="date" value={fallbackDate} onChange={(e) => setFallbackDate(e.target.value)} className={`${control} mt-1 [color-scheme:dark]`} /></label>
        <p className="text-[10px] leading-relaxed text-[#8DA2C0]">Accepts MemGallery JSON or a turns array with user, assistant and date. Include image files in a ZIP.</p>
        <button type="button" onClick={example} className="text-[11px] text-[#9AC0F2] underline underline-offset-4">Download example history</button>
      </>}
      {mode === "memory" && <p className="text-[10px] leading-relaxed text-[#8DA2C0]">An exported ZIP includes image assets. A database alone needs its original image files to remain available.</p>}
      <button type="button" disabled={!file || busy || running} onClick={importFile} className="w-full rounded-lg bg-[#8EB5EF] px-3 py-2.5 text-[12px] font-semibold text-[#10203A] hover:bg-[#ACCDFB] disabled:opacity-40">{busy ? "Importing…" : mode === "memory" ? "Import Memory" : "Import Chat History"}</button>
    </div>

    {error && <p role="alert" className="rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-[11px] leading-relaxed text-red-200">{error}</p>}
    {notice && <p role="status" className="rounded-lg border border-ok/30 bg-ok/10 p-3 text-[11px] leading-relaxed text-[#9DDFCA]">{notice}</p>}

    {memory && <div className="rounded-xl border border-[#3B526F] bg-[#19253A] p-4">
      <div className="text-[9px] uppercase tracking-wider text-[#8BA7CD]">Active memory</div>
      <h3 className="mt-1 break-all text-[13px] font-medium text-[#E5ECF7]">{memory.name}</h3>
      <p className="mt-2 text-[10px] text-[#9DB1CC]">{memory.counts?.turn ?? 0} stored rounds · {memory.counts?.entity ?? 0} entities · revision {memory.revision ?? 0}</p>
      {memory.total_turns != null && <p className="mt-1 text-[10px] text-[#9DB1CC]">{memory.total_turns} imported rounds · {memory.total_images ?? 0} images</p>}
      {memory.job && <div className="mt-3" aria-live="polite">
        <div className="mb-2 flex justify-between gap-2 text-[11px] text-[#C4D4EA]"><span>{memory.job.phase}</span>{memory.job.total > 0 && <span>{memory.job.completed}/{memory.job.total}</span>}</div>
        <div className="h-1.5 overflow-hidden rounded bg-[#324460]"><div className={`h-full bg-[#81C9B3] ${running ? "step-live-dot" : ""}`} style={{ width: `${memory.job.status === "completed" ? 100 : memory.job.total ? (memory.job.completed / memory.job.total) * 100 : 4}%` }} /></div>
        {memory.job.error && <p className="mt-2 text-[11px] leading-relaxed text-red-200">{memory.job.error}</p>}
      </div>}
      {memory.source === "history" && memory.status !== "ready" && <button type="button" disabled={busy || running} onClick={replay} className="mt-3 w-full rounded-lg bg-[#7CC9B2] px-3 py-2 text-[12px] font-semibold text-[#102820] disabled:opacity-40">{running ? "Replay in progress…" : memory.job?.status === "failed" ? "Resume replay" : "Start replay"}</button>}
    </div>}

    <div className="border-t border-ink-line pt-3">
      <button type="button" onClick={async () => { try { setSources(await memoryGet<ServerMemory[]>("sources")); } catch (e) { setError(e instanceof Error ? e.message : "Could not list server memories"); } }} className="text-[11px] text-[#A6BEDF] hover:text-white">Use a memory already on this server ↗</button>
      {sources && <div className="mt-3 space-y-2"><select aria-label="Server memory" className={control} value={sourceId} onChange={(e) => setSourceId(e.target.value)}><option value="">Choose a saved run</option>{sources.map((s) => <option key={s.id} value={s.id}>{s.name} ({Math.round(s.bytes / 1048576)} MB)</option>)}</select><button type="button" disabled={!sourceId || busy || running} onClick={useSource} className="rounded-lg border border-[#506A8D] px-3 py-2 text-[11px] text-[#C7D7EE] disabled:opacity-40">Import editable copy</button></div>}
    </div>
    <div className="border-t border-ink-line pt-3">
      <div className="mb-2 flex items-center justify-between"><h3 className="text-[12px] text-[#CFDCEE]">Your memories</h3><button type="button" onClick={() => refresh().catch((e) => setError(e.message))} className="text-[10px] text-mist">Refresh</button></div>
      {saved.length === 0 && <p className="text-[11px] text-mist">Imported memories will appear here.</p>}
      <div className="space-y-1.5">{saved.map((item) => <button key={item.id} type="button" disabled={busy || running} onClick={() => onSelect(item).catch((e) => setError(e.message))} className={`w-full rounded-lg border p-2.5 text-left disabled:opacity-50 ${item.id === memory?.id ? "border-[#6F94C6] bg-[#20304A]" : "border-ink-line hover:bg-ink-800"}`}>
        <span className="block truncate text-[12px] text-[#CCD9EC]">{item.name}</span><span className="mt-1 block text-[10px] text-mist">{item.counts?.entity ?? 0} entities · {item.counts?.episode ?? 0} episodes · {item.status.replaceAll("_", " ")}</span>
      </button>)}</div>
      {memory && <button type="button" disabled={running} onClick={() => onSelect(null).catch((e) => setError(e.message))} className="mt-3 text-[10px] text-mist underline underline-offset-4">Return to sample overview</button>}
    </div>
  </div>;
}
