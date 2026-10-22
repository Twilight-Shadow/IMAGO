"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChatPanel, MemoryPage, MethodPlaceholder, MiraArchitecture, NavRail, TodoPage, type Page } from "@/components/Sidebar";
import { ImportPage } from "@/components/ImportPage";
import { OmniChatPanel } from "@/components/omni/OmniPanels";
import { BaselineChatPanel } from "@/components/baseline/BaselinePanels";
import { ChatArea } from "@/components/ChatArea";
import { jobRunning, memoryGet, memoryPost, type MemorySnapshot, type MemoryJob, type SavedMemory } from "@/lib/memory-api";
import { buildNotes, type RetrievalEvidence } from "@/lib/evidence-notes";
import { pipelineFromJob } from "@/lib/pipeline";
import { ChatMessage, ChatImage } from "@/lib/mock";
import { useOmni } from "@/lib/use-omni";
import { useBaseline } from "@/lib/use-baseline";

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
  const [page, setPage] = useState<Page>("chat");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [askJob, setAskJob] = useState<MemoryJob | null>(null);
  const [evidence, setEvidence] = useState<RetrievalEvidence | null>(null);
  const [hoveredEvidence, setHoveredEvidence] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [dirty, setDirty] = useState(false);
  const [memoryError, setMemoryError] = useState("");
  const [openingId, setOpeningId] = useState<string | null>(null);
  const selectionVersion = useRef(0);
  const currentId = useRef<string | null>(null);
  const awaited = useRef<string | null>(null);
  const answered = useRef<string | null>(null);
  const chatImageUrls = useRef(new Set<string>());
  const releaseChatImages = useCallback(() => { chatImageUrls.current.forEach((url) => URL.revokeObjectURL(url)); chatImageUrls.current.clear(); }, []);
  useEffect(() => releaseChatImages, [releaseChatImages]);
  const pipeline = pipelineFromJob(askJob);
  const omni = useOmni();
  const mma = useBaseline("mma"), m2a = useBaseline("m2a"), visualmem = useBaseline("visualmem");
  const baselines: Record<string, typeof mma> = { MMA: mma, M2A: m2a, VisualMem: visualmem };
  const changeMethod = useCallback((next: string) => {
    if (dirty) return;
    setMethod(next);
    if (next !== "MIRA-MEM") setPage("chat");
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
    setOpeningId(memory?.id ?? null);
    try {
      const loaded = memory ? await memoryGet<MemorySnapshot>("graph", { memory_id: memory.id }) : null;
      if (version !== selectionVersion.current) return;
      currentId.current = memory?.id ?? null;
      setSnapshot(loaded); setDirty(false); setMemoryError("");
      releaseChatImages();
      // A memory opens with an empty conversation; only a question still being answered is shown again.
      const job = loaded?.memory.job;
      const last = job?.action === "ask" && jobRunning(job) ? job : null;
      awaited.current = last?.id ?? null;
      answered.current = last?.result?.answer != null ? last.id : null;
      setAskJob(last); setEvidence(last?.result?.evidence ?? null);
      setMessages(last?.question != null ? [{ id: nextId(), role: "user", text: last.question, time: "",
        images: [] }, ...(last.result?.answer != null ? [answerMessage(last, last.result?.evidence)] : [])] : []);
      // Warm the resident model service so the first question does not wait for model loading.
      if (memory) memoryGet("service").catch(() => {});
    } finally { if (version === selectionVersion.current) setOpeningId(null); }
  }, [releaseChatImages]);
  const refreshMemory = useCallback(async () => {
    const id = currentId.current;
    if (!id) return;
    const loaded = await memoryGet<MemorySnapshot>("graph", { memory_id: id });
    if (currentId.current === id) setSnapshot(loaded);
  }, []);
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

  const mira = method === "MIRA-MEM";
  const baseline = baselines[method] ?? null;
  const available = mira || method === "Omni-SimpleMem" || !!baseline;
  const chatPanel = mira
    ? <ChatPanel pipeline={pipeline} evidence={evidence} memoryId={snapshot?.memory.id ?? null} hoveredEvidence={hoveredEvidence} onHoverEvidence={setHoveredEvidence} />
    : baseline ? <BaselineChatPanel name={method} baseline={baseline} /> : <OmniChatPanel omni={omni} />;

  return (
    <main className="flex h-dvh flex-col overflow-hidden md:flex-row">
      <NavRail method={method} onMethodChange={changeMethod} page={page} onPage={setPage} locked={dirty} />

      {/* Chat: the retrieval pipeline and evidence beside the conversation */}
      <div className={`${page === "chat" && available ? "flex" : "hidden"} min-h-0 min-w-0 flex-1`}>
        <div className="hidden w-[30%] min-w-[400px] shrink-0 border-r border-ink-line md:block">{chatPanel}</div>
        {sidebarOpen && (
          <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-label="Retrieval pipeline and evidence">
            <div className="absolute inset-0 bg-black/30" onClick={() => setSidebarOpen(false)} aria-hidden />
            <div className="absolute inset-y-0 left-0 w-[88%] max-w-[400px] border-r border-ink-line shadow-2xl">{chatPanel}</div>
          </div>
        )}
        <div className={`${mira ? "flex" : "hidden"} h-full min-w-0 flex-1`} aria-label="MIRA-MEM conversation">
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
        {baseline && <section aria-label={`${method} conversation`} className="flex h-full min-w-0 flex-1">
          <ChatArea
            key={method}
            agentName={method}
            messages={baseline.messages}
            streamedText=""
            busy={baseline.busy}
            memoryName={baseline.memory?.name}
            statusText={baseline.status}
            error={baseline.error}
            updating={baseline.updating}
            emptyHint={`Answers are retrieved by ${method}, and each exchange is offered to the memory.`}
            onHoverEvidence={baseline.setHovered}
            onSend={baseline.ask}
            onClear={baseline.clear}
            onToggleSidebar={() => setSidebarOpen(true)}
          />
        </section>}
        {method === "Omni-SimpleMem" && <section aria-label="Omni-SimpleMem conversation" className="flex h-full min-w-0 flex-1">
          <ChatArea
            agentName="Omni"
            messages={omni.messages}
            streamedText=""
            busy={omni.busy}
            memoryName={omni.structure?.memory.name}
            statusText={omni.status}
            error={omni.error}
            updating={omni.updating}
            emptyHint="Answers are retrieved by Omni-SimpleMem, and each exchange is offered to the memory."
            onHoverEvidence={omni.setHovered}
            onSend={omni.ask}
            onClear={omni.clear}
            onToggleSidebar={() => setSidebarOpen(true)}
          />
        </section>}
      </div>

      {/* Memory management (MIRA-MEM): one import serves every method */}
      <div className={`${page === "memory" && mira ? "flex" : "hidden"} min-h-0 min-w-0 flex-1`}>
        <MemoryPage
          importer={<ImportPage miraMemory={snapshot?.memory ?? null} opening={openingId} onSelectMira={selectMemory} onMiraJob={receiveJob} omni={omni} baselines={baselines} />}
          architecture={<MiraArchitecture snapshot={snapshot} onRefresh={refreshMemory} dirty={dirty} onDirty={setDirty} />} />
      </div>

      {!available && <MethodPlaceholder method={method} />}

      {page === "todo" && mira && <TodoPage />}
    </main>
  );
}
