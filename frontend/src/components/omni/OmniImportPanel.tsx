"use client";

import { useEffect, useState } from "react";
import { isoDate, jobRunning } from "@/lib/memory-api";
import type { OmniState } from "@/lib/use-omni";
import { Progress } from "../Progress";

const control = "w-full rounded-lg border border-[#34435B] bg-[#101827] px-3 py-2 text-[12px] text-[#DDE6F4] outline-none focus:border-[#88AEDD]";

/** Omni-SimpleMem memories: import a memory folder or a chat history (then ingest it), and open one. */
export function OmniImportPanel({ omni }: { omni: OmniState }) {
  const [mode, setMode] = useState<"memory" | "history">("memory");
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [fallbackDate, setFallbackDate] = useState("");
  const [uploaded, setUploaded] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { refreshList } = omni;
  useEffect(() => { refreshList().catch((e) => setError(e.message)); }, [refreshList]);

  async function importFile() {
    if (!file) return;
    if (mode === "history" && fallbackDate && !isoDate(fallbackDate)) { setError("Enter the date as YYYY-MM-DD, e.g. 2026-10-16."); return; }
    setUploaded(0); setError(""); setNotice("");
    try {
      await omni.importFile(mode === "history", file, name.trim(), fallbackDate, setUploaded);
      setFile(null); setName("");
      setNotice(mode === "memory" ? "Memory imported." : "History uploaded. Start ingestion below to build its memory.");
    } catch (e) { setError(e instanceof Error ? e.message : "Import failed"); }
    finally { setUploaded(null); }
  }

  async function ingest() {
    setError("");
    try { await omni.ingest(); } catch (e) { setError(e instanceof Error ? e.message : "Could not start ingestion"); }
  }

  const memory = omni.structure?.memory, job = memory?.job, ingesting = job?.action === "ingest" && jobRunning(job);
  const busy = uploaded !== null || !!omni.opening;
  return <div className="space-y-4">
    <div><h2 className="text-[16px] font-medium text-[#E6EDF8]">Import memory</h2><p className="mt-1 text-[11px] leading-relaxed text-mist">Load an Omni-SimpleMem memory, or build one from a conversation.</p></div>
    <div className="grid grid-cols-2 gap-2">
      {(["memory", "history"] as const).map((item) => <button type="button" key={item} disabled={busy} onClick={() => { setMode(item); setFile(null); setError(""); setNotice(""); }} aria-pressed={mode === item}
        className={`rounded-lg border px-3 py-3 text-left disabled:opacity-50 ${mode === item ? "border-[#7395C3] bg-[#22314A]" : "border-ink-line bg-[#151E2D] hover:border-[#4A607F]"}`}>
        <span className="block text-[12px] font-medium text-[#DCE7F8]">{item === "memory" ? "Memory Folder" : "Chat History"}</span>
        <span className="mt-1 block text-[10px] text-[#8FA3C0]">{item === "memory" ? "Import and inspect" : "Import, then ingest"}</span>
      </button>)}
    </div>

    <div className="space-y-3 rounded-xl border border-[#2E3E56] bg-[#141D2C] p-4">
      <label className="block rounded-lg border border-dashed border-[#4A607E] bg-[#101827] px-3 py-5 text-center hover:border-[#8AB0DF]">
        <span className="block break-all text-[12px] text-[#D0DEF1]">{file ? file.name : "Choose a file"}</span>
        <span className="mt-2 block text-[10px] text-[#8299BA]">{mode === "memory" ? "ZIP of an Omni-SimpleMem memory folder" : ".json · .zip with images"} · up to 512 MB</span>
        <input key={mode} type="file" aria-label={mode === "memory" ? "Memory folder archive" : "Chat history file"} accept={mode === "memory" ? ".zip" : ".json,.zip"} disabled={busy}
          onChange={(e) => { const next = e.target.files?.[0] ?? null; setFile(next); if (next) setName(next.name.replace(/\.(omni\.)?(zip|json)$/i, "")); }}
          className="mt-3 block w-full text-[10px] text-mist file:mr-2 file:rounded file:border-0 file:bg-[#293B57] file:px-2 file:py-1 file:text-[#D7E4F7]" />
      </label>
      <label className="block text-[10px] text-mist">Memory name<input value={name} maxLength={160} disabled={busy} onChange={(e) => setName(e.target.value)} placeholder="Name this memory" className={`${control} mt-1`} /></label>
      {mode === "history" && <>
        <label className="block text-[10px] text-mist">Date for rounds without timestamps (optional)<input value={fallbackDate} disabled={busy} onChange={(e) => setFallbackDate(e.target.value.trim())} placeholder="YYYY-MM-DD" inputMode="numeric" maxLength={10} className={`${control} mt-1`} /></label>
        <p className="text-[10px] leading-relaxed text-[#8DA2C0]">Accepts MemGallery JSON or a turns array with user, assistant and date. Include image files in a ZIP.</p>
      </>}
      {uploaded !== null && <Progress label={uploaded < 1 ? `Uploading ${Math.round(uploaded * 100)}%` : "Importing…"} value={uploaded < 1 ? uploaded : null} />}
      <button type="button" disabled={!file || busy} onClick={importFile} className="w-full rounded-lg bg-[#8EB5EF] px-3 py-2.5 text-[12px] font-semibold text-[#10203A] hover:bg-[#ACCDFB] disabled:opacity-40">{mode === "memory" ? "Import Memory" : "Import Chat History"}</button>
    </div>

    {(error || omni.error) && <p role="alert" className="rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-[11px] leading-relaxed text-red-200">{error || omni.error}</p>}
    {notice && <p role="status" className="rounded-lg border border-ok/30 bg-ok/10 p-3 text-[11px] leading-relaxed text-[#9DDFCA]">{notice}</p>}

    {memory && <div className="rounded-xl border border-[#3B526F] bg-[#19253A] p-4">
      <div className="text-[9px] uppercase tracking-wider text-[#8BA7CD]">Active memory</div>
      <h3 className="mt-1 break-all text-[13px] font-medium text-[#E5ECF7]">{memory.name}</h3>
      <p className="mt-2 text-[10px] text-[#9DB1CC]">{memory.counts.unit ?? 0} units · {memory.counts.event ?? 0} events · {memory.counts.entity ?? 0} entities</p>
      {memory.total_turns != null && <p className="mt-1 text-[10px] text-[#9DB1CC]">{memory.total_turns} imported rounds · {memory.total_images ?? 0} images</p>}
      {job?.action === "ingest" && <div className="mt-3" aria-live="polite">
        <Progress label={job.phase} detail={job.total ? `${job.completed}/${job.total}` : undefined} value={job.status === "completed" ? 1 : job.total ? job.completed / job.total : null} />
        {job.error && <p className="mt-2 text-[11px] leading-relaxed text-red-200">{job.error}</p>}
      </div>}
      {memory.status !== "ready" && memory.total_turns != null && <button type="button" disabled={ingesting || busy} onClick={ingest} className="mt-3 w-full rounded-lg bg-[#7CC9B2] px-3 py-2 text-[12px] font-semibold text-[#102820] disabled:opacity-40">
        {ingesting ? "Ingestion in progress…" : memory.turns_done ? "Resume ingestion" : "Start ingestion"}</button>}
    </div>}

    <div className="border-t border-ink-line pt-3">
      <div className="mb-2 flex items-center justify-between"><h3 className="text-[12px] text-[#CFDCEE]">Your memories</h3><button type="button" onClick={() => refreshList().catch((e) => setError(e.message))} className="text-[10px] text-mist">Refresh</button></div>
      {omni.memories.length === 0 && <p className="text-[11px] text-mist">Imported memories will appear here.</p>}
      <div className="space-y-1.5">{omni.memories.map((item) => <button key={item.id} type="button" disabled={busy || ingesting} onClick={() => void omni.open(item)}
        className={`w-full rounded-lg border p-2.5 text-left disabled:opacity-50 ${item.id === memory?.id ? "border-[#6F94C6] bg-[#20304A]" : "border-ink-line hover:bg-ink-800"}`}>
        <span className="block truncate text-[12px] text-[#CCD9EC]">{item.name}</span>
        <span className="mt-1 block text-[10px] text-mist">{item.counts.unit ?? 0} units · {item.counts.event ?? 0} events · {item.status.replaceAll("_", " ")}</span>
        {omni.opening === item.id && <Progress className="mt-2" label="Opening…" value={null} />}
      </button>)}</div>
      {memory && <button type="button" disabled={ingesting} onClick={omni.close} className="mt-3 text-[10px] text-mist underline underline-offset-4 disabled:opacity-50">Close memory</button>}
    </div>
  </div>;
}
