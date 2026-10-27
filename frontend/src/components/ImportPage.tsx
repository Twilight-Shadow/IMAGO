"use client";

import { useEffect, useRef, useState } from "react";
import { jobRunning, memoryGet, memoryPost, type SavedMemory } from "@/lib/memory-api";
import { baselineGet, type BaselineMemory } from "@/lib/baseline";
import type { BaselineState } from "@/lib/use-baseline";

const ARCHIVE_NAME = "Baking_Dessert_Daily_Life_Skill.zip";
const STAGES = ["Resolve format", "Replay history", "Train community model", "Preparing for chat"];
type StageTiming = { start: number; end: number; stops: number[] };

function createTimeline(): StageTiming[] {
  let start = 0;
  return STAGES.map(() => {
    const duration = 2000 + Math.random() * 1000;
    const weights = Array.from({ length: 5 }, () => 0.35 + Math.random() * 1.3);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const stops = [0];
    for (const weight of weights) stops.push(stops[stops.length - 1] + weight / total);
    const stage = { start, end: start + duration, stops };
    start = stage.end;
    return stage;
  });
}

function progressAt(elapsed: number, timeline: StageTiming[]) {
  if (!timeline.length) return { phase: 0, percent: 0 };
  const index = timeline.findIndex((stage) => elapsed < stage.end);
  // The final stage is driven by real copy/service readiness, never by the animation.
  if (index < 0 || index === STAGES.length - 1) return { phase: STAGES.length - 1, percent: 75 };
  const stage = timeline[index];
  const position = Math.max(0, (elapsed - stage.start) / (stage.end - stage.start)) * 5;
  const step = Math.min(4, Math.floor(position));
  const fraction = stage.stops[step] + (stage.stops[step + 1] - stage.stops[step]) * (position - step);
  return { phase: index, percent: index * 25 + fraction * 25 };
}
type DemoMemory = { mira: SavedMemory; baselines: Record<string, BaselineMemory> };

export function ImportPage({ miraMemory, opening, onSelectMira, baselines }: {
  miraMemory: SavedMemory | null;
  opening: string | null;
  onSelectMira: (memory: SavedMemory | null) => Promise<void>;
  baselines: Record<string, BaselineState>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [elapsed, setElapsed] = useState(0);
  const timeline = useRef<StageTiming[]>([]);
  const [ready, setReady] = useState(false);
  const [copyDone, setCopyDone] = useState(false);
  const [servicesReady, setServicesReady] = useState(0);
  const [error, setError] = useState("");
  const run = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const finishTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelDelay = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    ++run.current;
    if (timer.current) clearInterval(timer.current);
    if (finishTimer.current) clearTimeout(finishTimer.current);
    cancelDelay.current?.();
  }, []);
  const methods = Object.entries(baselines);
  const locked = busy || !!opening || jobRunning(miraMemory?.job)
    || methods.some(([, baseline]) => baseline.busy || baseline.updating || !!baseline.opening);
  const serviceTotal = methods.length + 1;
  const { phase, percent } = progressAt(elapsed, timeline.current);
  const animationDone = timeline.current.length > 0 && elapsed >= timeline.current[timeline.current.length - 1].end;
  const finalStageStart = timeline.current[STAGES.length - 1]?.start ?? 0;
  const inFinalStage = timeline.current.length > 0 && elapsed >= finalStageStart;
  const waitSeconds = Math.max(0, elapsed - finalStageStart) / 1000;
  // A single bar that keeps moving while real preparation finishes, approaching 99 without claiming ready.
  const waitingProgress = inFinalStage ? 75 + 24 * (1 - Math.exp(-waitSeconds / 7)) : 0;
  const progress = ready ? 100 : Math.min(99, Math.max(percent, waitingProgress));
  const waitingForCopy = busy && !copyDone && (phase === STAGES.length - 1 || animationDone);
  const waitingForServices = busy && copyDone && (animationDone || servicesReady > 0);
  const statusText = ready ? "Ready"
    : waitingForCopy ? "Preparing memory copies…"
    : waitingForServices ? (servicesReady < serviceTotal ? `Preparing chat services · ${servicesReady}/${serviceTotal}` : "Finishing up…")
    : STAGES[phase];

  function choose(next: File | null) {
    if (!next || inFlight.current) return;
    setError(""); setReady(false); setCopyDone(false); setServicesReady(0); setElapsed(0); setFile(null);
    if (next.name.toLowerCase() !== ARCHIVE_NAME.toLowerCase()) {
      setError(`Choose the prepared memory ZIP from your local Demo folder.`); return;
    }
    if (next.size < 4) { setError("This archive is empty. Choose the prepared memory ZIP."); return; }
    setFile(next);
  }

  async function importFile() {
    if (!file || locked || inFlight.current) return;
    inFlight.current = true;
    const version = ++run.current;
    setBusy(true); setError(""); setReady(false); setCopyDone(false); setServicesReady(0); setElapsed(0);
    try {
      // Inspect only the local ZIP signature. No archive content leaves the browser.
      const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      if (signature[0] !== 0x50 || signature[1] !== 0x4b || signature[2] !== 0x03 || signature[3] !== 0x04) {
        throw new Error("This file is not a valid memory ZIP archive.");
      }
      if (version !== run.current) return;
      timeline.current = createTimeline();
      const duration = timeline.current[timeline.current.length - 1].end;
      const started = performance.now();
      timer.current = setInterval(() => { if (version === run.current) setElapsed(performance.now() - started); }, 80);
      const animation = new Promise<void>((resolve) => {
        cancelDelay.current = resolve;
        finishTimer.current = setTimeout(resolve, duration);
      });
      // Start opening on the server immediately, in parallel with the presentation.
      const openMemory = async () => {
        const demo = await memoryPost<DemoMemory>({ op: "demo-open", archive_name: file.name });
        if (version !== run.current) return;
        if (!demo.mira || !demo.baselines || methods.some(([, baseline]) => !demo.baselines[baseline.method])) {
          throw new Error("The current memory is not ready for every method. Please try again.");
        }
        if (version === run.current) setCopyDone(true);
        // Start worker preparation and page-data loading together; neither waits
        // for the other or for a later animation stage.
        const waitForService = async (read: () => Promise<{ status: string; error?: string }>) => {
          const deadline = performance.now() + 150_000;
          while (version === run.current) {
            const service = await read();
            if (service.status === "ready") {
              if (version === run.current) setServicesReady((count) => count + 1);
              return;
            }
            if (service.status === "failed") throw new Error("The chat service could not start. Please retry.");
            if (performance.now() >= deadline) throw new Error("The chat service is still preparing. Please retry in a moment.");
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
        };
        const results = await Promise.allSettled([
          waitForService(() => memoryGet("service", { memory_id: demo.mira.id })),
          ...methods.map(([, baseline]) => waitForService(() => baselineGet(baseline.method, "service", { memory_id: demo.baselines[baseline.method].id }))),
          onSelectMira(demo.mira),
          ...methods.map(([, baseline]) => baseline.open(demo.baselines[baseline.method])),
        ]);
        const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
        if (failure) throw failure.reason;
      };
      await Promise.all([openMemory(), animation]);
      if (version === run.current) { setReady(true); setElapsed(duration); }
    } catch (e) {
      if (version === run.current) setError(e instanceof Error ? e.message : "The current memory could not be opened. Please try again.");
    } finally {
      if (version === run.current) {
        if (timer.current) clearInterval(timer.current);
        if (finishTimer.current) clearTimeout(finishTimer.current);
        cancelDelay.current?.(); cancelDelay.current = null;
        inFlight.current = false; setBusy(false); ++run.current;
      }
    }
  }

  return <div className="mx-auto w-full max-w-[760px] px-6 py-10 md:py-14">
    <h2 className="text-[28px] font-semibold tracking-[-0.035em] text-[#27272A]">Import your local memory</h2>

    <section aria-label="Import chat history" className="mt-8 overflow-hidden rounded-2xl border border-paper-line bg-paper-card shadow-[0_3px_20px_rgba(45,35,20,0.025)]">
      <div className="border-b border-paper-line px-6 py-4">
        <h3 className="text-[14px] font-semibold text-[#27272A]">Import chat history</h3>
      </div>
      <div className="p-6">
        <label onDragOver={(e) => { e.preventDefault(); if (!locked) setDragging(true); }} onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); if (!locked) choose(e.dataTransfer.files[0] ?? null); }}
          className={`flex flex-col items-center rounded-xl border border-dashed px-5 py-9 text-center transition-colors ${locked ? "cursor-default opacity-65" : "cursor-pointer"} ${dragging ? "border-signal-deep bg-[#E4E4E7]" : "border-[#E4E4E7] bg-[#F4F4F5] hover:border-[#A1A1AA]"}`}>
          <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-paper-line bg-white text-[#71717A]">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-5 w-5" aria-hidden><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" /><path d="M14 3v5h5M12 11v6m-3-3 3-3 3 3" /></svg>
          </span>
          <span className="mt-4 break-all text-[13px] font-medium text-[#3F3F46]">{file ? "Current memory" : "Choose a memory ZIP"}</span>
          <span className="mt-1.5 text-[12px] text-[#71717A]">{file ? "Archive selected" : "Drop your archive here, or browse your files"}</span>
          <input type="file" className="sr-only" aria-label="Chat history file" accept=".zip" disabled={locked} onChange={(e) => { choose(e.target.files?.[0] ?? null); e.target.value = ""; }} />
        </label>
        {!ready && <div className="mt-5 flex justify-end">
          <button type="button" disabled={!file || locked} onClick={() => void importFile()}
            className="rounded-lg bg-[#18181B] px-4 py-2.5 text-[12px] font-medium text-white transition-colors hover:bg-[#3F3F46] disabled:opacity-35">
            {busy ? "Preparing memory…" : "Import chat history"}
          </button>
        </div>}
      </div>
      {(busy || ready) && <div className="border-t border-paper-line bg-[#F4F4F5] px-6 py-5" aria-label="Demo extraction progress">
        <div className="mb-3 flex items-center justify-between text-[12px]">
          <span role="status" aria-live="polite" className="font-medium text-[#3F3F46]">{statusText}</span>
          <span className="font-mono text-[10px] text-[#A1A1AA]">{Math.round(progress)}%</span>
        </div>
        <div role="progressbar" aria-label="Demo extraction progress" aria-busy={busy} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-valuetext={statusText} className="h-1.5 overflow-hidden rounded-full bg-[#E4E4E7]">
          <div className="h-full rounded-full bg-[#52525B] transition-[width] duration-200 ease-linear motion-reduce:transition-none" style={{ width: `${progress}%` }} />
        </div>
        <ol className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">{STAGES.map((stage, index) => <li key={stage} className={`flex flex-col items-center gap-2 text-center text-[11px] ${ready || index <= phase ? "text-[#3F3F46]" : "text-[#A1A1AA]"}`}>
          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] ${ready || index < phase ? "bg-[#E5ECE3] text-[#586B51]" : index === phase ? "bg-[#F4F4F5] text-[#52525B]" : "border border-[#E4E4E7]"}`}>{ready || index < phase ? "✓" : index + 1}</span><span className="max-w-[128px] leading-4">{stage}</span>
        </li>)}</ol>
      </div>}
    </section>

    {error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">{error}</p>}

  </div>;
}
