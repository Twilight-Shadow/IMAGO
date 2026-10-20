"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Sidebar } from "@/components/Sidebar";
import { ChatArea } from "@/components/ChatArea";
import { jobRunning, memoryGet, memoryPost, type MemorySnapshot, type MemoryJob, type SavedMemory } from "@/lib/memory-api";
import { buildNotes, type RetrievalEvidence } from "@/lib/evidence-notes";
import { pipelineFromJob } from "@/lib/pipeline";
import { ChatMessage, ChatImage, LAYERS, LAYER_ORDER, MemoryLayer } from "@/lib/mock";

function nowTime() {
  return new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

let uid = 100;
const nextId = () => `m${uid++}`;

/** The Reader writes "Answer: ..." and an optional "Explanation: ..." paragraph. */
function explanation(raw?: string) {
  const match = raw?.match(/Explanation:\s*([\s\S]*)$/i);
  return match ? match[1].trim() : undefined;
}

function answerMessage(job: MemoryJob, evidence?: RetrievalEvidence): ChatMessage {
  const notes = buildNotes(evidence ?? null);
  return { id: nextId(), role: "agent", time: nowTime(), text: job.result?.answer ?? "", detail: explanation(job.result?.reader_output),
    evidenceIds: [...notes.factual, ...notes.background].map((note) => note.id) };
}

export default function Home() {
  const [method, setMethod] = useState("MIRA-MEM");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [askJob, setAskJob] = useState<MemoryJob | null>(null);
  const [evidence, setEvidence] = useState<RetrievalEvidence | null>(null);
  const [layers] = useState<MemoryLayer[]>(LAYER_ORDER.map((id) => LAYERS[id]));
  const [hoveredEvidence, setHoveredEvidence] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [dirty, setDirty] = useState(false);
  const [memoryError, setMemoryError] = useState("");
  const [selectingMemory, setSelectingMemory] = useState(false);
  const selectionVersion = useRef(0);
  const currentId = useRef<string | null>(null);
  const awaited = useRef<string | null>(null);
  const answered = useRef<string | null>(null);
  const chatImageUrls = useRef(new Set<string>());
  const releaseChatImages = useCallback(() => { chatImageUrls.current.forEach((url) => URL.revokeObjectURL(url)); chatImageUrls.current.clear(); }, []);
  useEffect(() => releaseChatImages, [releaseChatImages]);
  const pipeline = pipelineFromJob(askJob);
  const changeMethod = useCallback((next: string) => {
    if (dirty) return;
    setMethod(next);
    setHoveredEvidence(null);
  }, [dirty]);

  /** Follow the console's QA job: evidence arrives after retrieval, the answer after the Reader. */
  const receiveJob = useCallback((job: MemoryJob) => {
    setSnapshot((old) => old && old.memory.id === job.memory_id ? { ...old, memory: { ...old.memory, job } } : old);
    if (job.action !== "ask" || job.id !== awaited.current) return;
    setAskJob(job);
    if (job.result?.evidence) setEvidence(job.result.evidence);
    // Show the answer as soon as the Reader returns; committing the exchange to memory continues after it.
    if (job.result?.answer != null && answered.current !== job.id) {
      answered.current = job.id;
      setMessages((old) => [...old, answerMessage(job, job.result?.evidence)]);
    }
    if (jobRunning(job)) return;
    awaited.current = null;
    if (job.status === "failed") setMemoryError(job.error || "The question could not be answered.");
  }, []);

  const selectMemory = useCallback(async (memory: SavedMemory | null) => {
    const version = ++selectionVersion.current;
    setSelectingMemory(true);
    try {
      const loaded = memory ? await memoryGet<MemorySnapshot>("graph", { memory_id: memory.id }) : null;
      if (version !== selectionVersion.current) return;
      currentId.current = memory?.id ?? null;
      setSnapshot(loaded); setDirty(false); setMemoryError("");
      releaseChatImages();
      // Show the memory's latest console exchange again after a reload.
      const job = loaded?.memory.job;
      const last = job?.action === "ask" ? job : null;
      awaited.current = last && jobRunning(last) ? last.id : null;
      answered.current = last?.result?.answer != null ? last.id : null;
      setAskJob(last); setEvidence(last?.result?.evidence ?? null);
      setMessages(last?.question != null ? [{ id: nextId(), role: "user", text: last.question, time: "",
        images: [] }, ...(last.result?.answer != null ? [answerMessage(last, last.result?.evidence)] : [])] : []);
      if (memory) localStorage.setItem("mira-memory-id", memory.id); else localStorage.removeItem("mira-memory-id");
      // Warm the resident model service so the first question does not wait for model loading.
      if (memory) memoryGet("service").catch(() => {});
    } finally { if (version === selectionVersion.current) setSelectingMemory(false); }
  }, [releaseChatImages]);
  const refreshMemory = useCallback(async () => {
    const id = currentId.current;
    if (!id) return;
    const loaded = await memoryGet<MemorySnapshot>("graph", { memory_id: id });
    if (currentId.current === id) setSnapshot(loaded);
  }, []);
  useEffect(() => {
    const saved = localStorage.getItem("mira-memory-id");
    if (saved) memoryGet<SavedMemory[]>("list").then((items) => {
      const memory = items.find((m) => m.id === saved);
      if (memory && !currentId.current) return selectMemory(memory);
    }).catch((e) => setMemoryError(e.message));
  }, [selectMemory]);
  const jobId = snapshot?.memory.job?.id;
  const working = jobRunning(snapshot?.memory.job);
  // Closed topic caches are committed in the background; the conversation stays usable meanwhile.
  const updating = !working && !!snapshot?.memory.update?.active;
  useEffect(() => {
    if (!updating || !currentId.current) return;
    const memoryId = currentId.current;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const info = await memoryGet<SavedMemory>("info", { memory_id: memoryId });
        if (stopped || currentId.current !== memoryId) return;
        if (!info.update?.active) { await refreshMemory(); return; }
      } catch { /* retry */ }
      if (!stopped) timer = setTimeout(poll, 2500);
    }
    timer = setTimeout(poll, 2500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [updating, refreshMemory]);
  useEffect(() => {
    if (!working || !currentId.current) return;
    const memoryId = currentId.current;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const job = await memoryGet<MemoryJob>("job", { memory_id: memoryId });
        if (stopped || currentId.current !== memoryId) return;
        receiveJob(job);
        if (!jobRunning(job)) {
          if (job.error && job.action !== "ask") setMemoryError(job.error);
          await refreshMemory();
          return;
        }
      } catch (e) { if (!stopped) setMemoryError(e instanceof Error ? e.message : "Could not refresh progress. Retrying…"); }
      if (!stopped) timer = setTimeout(poll, 1500);
    }
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [jobId, working, receiveJob, refreshMemory]);

  const handleSend = useCallback(
    async (text: string, images: ChatImage[]) => {
      if (sending || working || dirty) { images.forEach((image) => URL.revokeObjectURL(image.src)); return; }
      const memory = snapshot?.memory;
      if (!memory) {
        images.forEach((image) => URL.revokeObjectURL(image.src));
        setMemoryError("Open a memory under Import before asking a question.");
        return;
      }
      images.forEach((image) => chatImageUrls.current.add(image.src));
      setMessages((prev) => [...prev, { id: nextId(), role: "user", text, images, time: nowTime() }]);
      setMemoryError(""); setEvidence(null); setHoveredEvidence(null); setSending(true);
      try {
        const form = new FormData();
        form.set("op", "ask"); form.set("memory_id", memory.id); form.set("question", text);
        form.set("date", new Date().toLocaleDateString("en-CA"));
        images.forEach((image) => image.file && form.append("images", image.file, image.name));
        const job = await memoryPost<MemoryJob>(form);
        awaited.current = job.id;
        receiveJob(job);
      } catch (e) { setMemoryError(e instanceof Error ? e.message : "Could not send the question"); }
      finally { setSending(false); }
    },
    [sending, working, dirty, snapshot?.memory, receiveJob]
  );

  /** Clear the conversation; memory layers persist */
  const handleClear = useCallback(() => {
    setMessages([]);
    releaseChatImages();
    setAskJob(null); setEvidence(null);
  }, [releaseChatImages]);

  return (
    <main className="flex h-dvh overflow-hidden">
      {method === "MIRA-MEM" && selectingMemory && <div role="status" className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1421]/45 backdrop-blur-sm"><div className="rounded-xl border border-[#4A6384] bg-[#162236] px-6 py-4 text-[13px] text-[#DCE8F9]">Opening memory…</div></div>}
      {/* Desktop: permanent sidebar (3 : 7 split) */}
      <div className="hidden w-[30%] min-w-[420px] shrink-0 border-r border-ink-line md:block">
        <Sidebar
          method={method} onMethodChange={changeMethod}
          layers={layers}
          pipeline={pipeline}
          hoveredEvidence={hoveredEvidence}
          onHoverEvidence={setHoveredEvidence}
          flashLayer={null} evidence={evidence}
          snapshot={snapshot} onSelectMemory={selectMemory} onJob={receiveJob} onRefresh={refreshMemory} dirty={dirty} onDirty={setDirty}
        />
      </div>

      {/* Mobile: drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-label="Memory panels">
          <div
            className="absolute inset-0 bg-ink-950/60"
            onClick={() => setSidebarOpen(false)}
            aria-hidden
          />
          <div className="absolute inset-y-0 left-0 w-[88%] max-w-[400px] border-r border-ink-line shadow-2xl">
            <Sidebar
              method={method} onMethodChange={changeMethod}
              layers={layers}
              pipeline={pipeline}
              hoveredEvidence={hoveredEvidence}
              onHoverEvidence={setHoveredEvidence}
              flashLayer={null} evidence={evidence}
              snapshot={snapshot} onSelectMemory={selectMemory} onJob={receiveJob} onRefresh={refreshMemory} dirty={dirty} onDirty={setDirty}
            />
          </div>
        </div>
      )}

      <div className={`${method === "MIRA-MEM" ? "flex" : "hidden"} h-full min-w-0 flex-1`} aria-label="MIRA-MEM conversation">
      <ChatArea
        key={snapshot?.memory.id ?? 'sample'}
        messages={messages}
        streamedText=""
        busy={sending || working || dirty}
        memoryName={snapshot?.memory.name}
        statusText={dirty ? "Save or discard your memory edits first" : working ? snapshot?.memory.job?.phase : sending ? "Sending…" : undefined}
        updating={updating}
        error={memoryError}
        onHoverEvidence={setHoveredEvidence}
        onSend={handleSend}
        onClear={handleClear}
        onToggleSidebar={() => setSidebarOpen(true)}
      />
      </div>
      {method === "Omni-SimpleMem" && <section aria-label="Omni-SimpleMem workspace" className="h-full min-w-0 flex-1 bg-paper" />}
    </main>
  );
}
