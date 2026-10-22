"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { jobRunning } from "./memory-api";
import type { ChatImage, ChatMessage } from "./mock";
import { baselineFlow, baselineGet, baselinePost, type BaselineJob, type BaselineMemory } from "./baseline";

function nowTime() {
  return new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

let uid = 0;
const nextId = () => `b${uid++}`;

/** A baseline's workspace (method: mma, m2a or visualmem): its memory library, the open memory and the conversation
 *  with it. Opening a memory starts a new conversation. */
export function useBaseline(method: string) {
  const [memories, setMemories] = useState<BaselineMemory[]>([]);
  const [memory, setMemory] = useState<BaselineMemory | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [job, setJob] = useState<BaselineJob | null>(null);
  const [sending, setSending] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const current = useRef<string | null>(null), answered = useRef<string | null>(null);
  const imageUrls = useRef(new Set<string>());
  const releaseImages = useCallback(() => { imageUrls.current.forEach((url) => URL.revokeObjectURL(url)); imageUrls.current.clear(); }, []);
  useEffect(() => releaseImages, [releaseImages]);

  const refreshList = useCallback(async () => { setMemories(await baselineGet<BaselineMemory[]>(method, "list")); }, [method]);
  const open = useCallback(async (next: BaselineMemory) => {
    setOpening(next.id); setError("");
    try {
      const info = await baselineGet<BaselineMemory>(method, "info", { memory_id: next.id });
      current.current = next.id; answered.current = null;
      setMemory(info); setMessages([]); releaseImages(); setJob(null); setHovered(null);
      if (info.status === "ready") baselineGet(method, "service").catch(() => {});
    } catch (e) { setError(messageOf(e, "The memory could not be opened.")); }
    finally { setOpening(null); }
  }, [method, releaseImages]);
  const close = useCallback(() => {
    current.current = null;
    setMemory(null); setMessages([]); releaseImages(); setJob(null); setHovered(null); setError("");
  }, [releaseImages]);
  const reload = useCallback(async () => {
    const id = current.current;
    if (!id) return;
    const info = await baselineGet<BaselineMemory>(method, "info", { memory_id: id });
    if (current.current === id) setMemory(info);
  }, [method]);

  const busy = sending || jobRunning(job);
  const ask = useCallback(async (text: string, images: ChatImage[]) => {
    if (busy || !memory) {
      images.forEach((image) => URL.revokeObjectURL(image.src));
      if (!memory) setError("Open a memory under Memory Management (MIRA-MEM) before asking a question.");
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
      setJob(await baselinePost<BaselineJob>(method, form));
    } catch (e) { setError(messageOf(e, "Could not send the question")); }
    finally { setSending(false); }
  }, [busy, memory, method]);

  // Follow the question's job: its evidence arrives after retrieval, the answer after the reader.
  const jobId = job?.id, running = jobRunning(job);
  useEffect(() => {
    if (!jobId || !running || !current.current) return;
    const memoryId = current.current;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const latest = await baselineGet<BaselineJob | null>(method, "job", { memory_id: memoryId });
        if (stopped || !latest || latest.id !== jobId) return;
        setJob(latest);
        if (!jobRunning(latest)) {
          if (latest.status === "failed") setError(latest.error || "The question could not be answered.");
          const info = await baselineGet<BaselineMemory>(method, "info", { memory_id: memoryId });
          if (!stopped && current.current === memoryId) setMemory(info);
          return;
        }
      } catch { /* retry */ }
      if (!stopped) timer = setTimeout(poll, 1200);
    }
    timer = setTimeout(poll, 800);
    return () => { stopped = true; clearTimeout(timer); };
  }, [jobId, running, method]);
  useEffect(() => {
    const answer = job?.result?.answer;
    if (!job || answer == null || answered.current === job.id) return;
    answered.current = job.id;
    setMessages((old) => [...old, { id: nextId(), role: "agent", time: nowTime(), text: answer, evidenceIds: [] }]);
  }, [job]);

  // While the open memory changes in the background (a history being ingested, or answered exchanges being added),
  // follow it, and reread the library once it settles.
  const updating = (memory?.update?.active ?? 0) > 0;
  const ingesting = memory?.job?.action === "ingest" && jobRunning(memory.job);
  const changing = updating || ingesting;
  useEffect(() => {
    if (!changing || !current.current) return;
    const memoryId = current.current;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const info = await baselineGet<BaselineMemory>(method, "info", { memory_id: memoryId });
        if (stopped || current.current !== memoryId) return;
        setMemory(info);
        const settled = !(info.update?.active ?? 0) && !(info.job?.action === "ingest" && jobRunning(info.job));
        if (settled) { refreshList().catch(() => {}); return; }
      } catch { /* retry */ }
      if (!stopped) timer = setTimeout(poll, 2000);
    }
    timer = setTimeout(poll, 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [changing, method, refreshList]);

  const ingest = useCallback(async () => {
    if (!memory) return;
    const started = await baselinePost<BaselineJob>(method, { op: "ingest", memory_id: memory.id });
    setMemory((old) => old && { ...old, status: "ingesting", job: started });
  }, [memory, method]);
  const clear = useCallback(() => { setMessages([]); releaseImages(); setHovered(null); if (!jobRunning(job)) setJob(null); }, [job, releaseImages]);

  return {
    method, memories, memory, opening, error, messages, job, busy, updating, hovered, setHovered,
    refreshList, open, close, reload, ask, clear, ingest,
    flow: baselineFlow(method, job, updating), evidence: job?.result?.evidence ?? null,
    status: running ? job?.phase : sending ? "Sending…" : undefined,
  };
}

export type BaselineState = ReturnType<typeof useBaseline>;
