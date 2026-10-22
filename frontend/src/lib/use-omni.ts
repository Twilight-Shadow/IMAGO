"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { jobRunning } from "./memory-api";
import type { ChatImage, ChatMessage } from "./mock";
import { omniAsset, omniGet, omniIndex, omniPipeline, omniPost, unitLabel, type OmniJob, type OmniMemory, type OmniStructure } from "./omni";

function nowTime() {
  return new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

let uid = 0;
const nextId = () => `o${uid++}`;

/** The Omni-SimpleMem workspace: its memory library, the open memory and the conversation with it. Nothing is open
 *  at first; opening a memory starts a new conversation. */
export function useOmni() {
  const [memories, setMemories] = useState<OmniMemory[]>([]);
  const [structure, setStructure] = useState<OmniStructure | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [job, setJob] = useState<OmniJob | null>(null);
  const [sending, setSending] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const current = useRef<string | null>(null), answered = useRef<string | null>(null);
  const imageUrls = useRef(new Set<string>());
  const releaseImages = useCallback(() => { imageUrls.current.forEach((url) => URL.revokeObjectURL(url)); imageUrls.current.clear(); }, []);
  useEffect(() => releaseImages, [releaseImages]);

  const refreshList = useCallback(async () => { setMemories(await omniGet<OmniMemory[]>("list")); }, []);
  const load = useCallback(async (id: string) => {
    const loaded = await omniGet<OmniStructure>("graph", { memory_id: id });
    return { ...loaded, units: loaded.units.map((unit) => ({ ...unit, image: unit.raw && unit.modality === "visual" ? omniAsset(id, unit.id) : null })) };
  }, []);
  const open = useCallback(async (memory: OmniMemory) => {
    setOpening(memory.id); setError("");
    try {
      const loaded = await load(memory.id);
      current.current = memory.id; answered.current = null;
      setStructure(loaded); setMessages([]); releaseImages(); setJob(null); setHovered(null);
      // Start the encoders now, so the first question does not wait for them.
      if (loaded.memory.status === "ready") omniGet("service").catch(() => {});
    } catch (e) { setError(messageOf(e, "The memory could not be opened.")); }
    finally { setOpening(null); }
  }, [load, releaseImages]);
  const close = useCallback(() => {
    current.current = null;
    setStructure(null); setMessages([]); releaseImages(); setJob(null); setHovered(null); setError("");
  }, [releaseImages]);
  const reload = useCallback(async () => {
    const id = current.current;
    if (!id) return;
    const loaded = await load(id);
    if (current.current === id) setStructure(loaded);
  }, [load]);

  const busy = sending || jobRunning(job);
  const ask = useCallback(async (text: string, images: ChatImage[]) => {
    const memory = structure?.memory;
    if (busy || !memory) {
      images.forEach((image) => URL.revokeObjectURL(image.src));
      if (!memory) setError("Open a memory under Import before asking a question.");
      return;
    }
    images.forEach((image) => imageUrls.current.add(image.src));
    setMessages((old) => [...old, { id: nextId(), role: "user", text, time: nowTime(), images }]);
    setError(""); setHovered(null); setSending(true);
    try {
      const form = new FormData();
      form.set("op", "ask"); form.set("memory_id", memory.id); form.set("question", text);
      form.set("date", new Date().toLocaleDateString("en-CA"));
      images.forEach((image) => image.file && form.append("images", image.file, image.name));
      setJob(await omniPost<OmniJob>(form));
    } catch (e) { setError(messageOf(e, "Could not send the question")); }
    finally { setSending(false); }
  }, [busy, structure?.memory]);

  // Follow the question's job: its evidence arrives after retrieval, the answer after the reader.
  const jobId = job?.id, running = jobRunning(job);
  useEffect(() => {
    if (!jobId || !running || !current.current) return;
    const memoryId = current.current;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const latest = await omniGet<OmniJob | null>("job", { memory_id: memoryId });
        if (stopped || !latest || latest.id !== jobId) return;
        setJob(latest);
        if (!jobRunning(latest)) {
          if (latest.status === "failed") setError(latest.error || "The question could not be answered.");
          // The exchange is now being added to the memory in the background.
          const info = await omniGet<OmniMemory>("info", { memory_id: memoryId });
          if (!stopped && current.current === memoryId) setStructure((old) => old && { ...old, memory: info });
          return;
        }
      } catch { /* retry */ }
      if (!stopped) timer = setTimeout(poll, 1200);
    }
    timer = setTimeout(poll, 800);
    return () => { stopped = true; clearTimeout(timer); };
  }, [jobId, running]);
  useEffect(() => {
    const answer = job?.result?.answer;
    if (!job || answer == null || answered.current === job.id) return;
    answered.current = job.id;
    const units = new Map(structure?.units.map((unit) => [unit.id, unit]) ?? []), run = job.result?.evidence;
    const cited = (run?.items ?? []).slice(0, 3).flatMap((item) => { const unit = units.get(item.id); return unit ? [unitLabel(unit)] : []; });
    setMessages((old) => [...old, { id: nextId(), role: "agent", time: nowTime(), text: answer,
      evidenceIds: [...cited, ...(run?.graph?.matched.length ? ["KG"] : [])] }]);
  }, [job, structure?.units]);

  // While the open memory changes in the background (a chat history being ingested, or answered exchanges being
  // added), follow it, and reread it once it settles.
  const memoryJob = structure?.memory.job;
  const updating = (structure?.memory.update?.active ?? 0) > 0;
  const ingesting = memoryJob?.action === "ingest" && jobRunning(memoryJob);
  const changing = updating || ingesting;
  useEffect(() => {
    if (!changing || !current.current) return;
    const memoryId = current.current;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const info = await omniGet<OmniMemory>("info", { memory_id: memoryId });
        if (stopped || current.current !== memoryId) return;
        const settled = !(info.update?.active ?? 0) && !(info.job?.action === "ingest" && jobRunning(info.job));
        if (settled) { await reload(); refreshList().catch(() => {}); return; }
        setStructure((old) => old && { ...old, memory: info });
      } catch { /* retry */ }
      if (!stopped) timer = setTimeout(poll, 2000);
    }
    timer = setTimeout(poll, 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [changing, reload, refreshList]);

  const ingest = useCallback(async () => {
    const memory = structure?.memory;
    if (!memory) return;
    const started = await omniPost<OmniJob>({ op: "ingest", memory_id: memory.id });
    setStructure((old) => old && { ...old, memory: { ...old.memory, status: "ingesting", job: started } });
  }, [structure?.memory]);
  const clear = useCallback(() => { setMessages([]); releaseImages(); setHovered(null); if (!jobRunning(job)) setJob(null); }, [job, releaseImages]);

  const index = useMemo(() => structure && omniIndex(structure), [structure]);
  return {
    memories, structure, index, opening, error, messages, job, busy, updating, hovered, setHovered,
    refreshList, open, close, ask, clear, ingest,
    pipeline: omniPipeline(job, updating), evidence: job?.result?.evidence ?? null,
    status: running ? job?.phase : sending ? "Sending…" : undefined,
  };
}

export type OmniState = ReturnType<typeof useOmni>;
