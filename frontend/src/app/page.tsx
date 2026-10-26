"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChatPanel, MemoryPage, MethodPlaceholder, MiraArchitecture, NavRail, type Page } from "@/components/Sidebar";
import { MiraRecap, TopTodo, TodoPage } from "@/components/MiraInsights";
import { useMiraInsights, type MiraTodo } from "@/lib/use-mira-insights";
import { ImportPage } from "@/components/ImportPage";
import { BaselineChatPanel } from "@/components/baseline/BaselinePanels";
import { ChatArea } from "@/components/ChatArea";
import { jobRunning, memoryAsset, memoryGet, memoryPost, type MemorySnapshot, type MemoryJob, type SavedMemory } from "@/lib/memory-api";
import { buildNotes, type RetrievalEvidence } from "@/lib/evidence-notes";
import { pipelineFromJob } from "@/lib/pipeline";
import { ChatMessage, ChatImage } from "@/lib/mock";
import { useBaselines } from "@/lib/use-baseline";

function nowTime() {
  return new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

let uid = 100;
const nextId = () => `m${uid++}`;

/** The Reader writes "Answer: ..." and an optional "Explanation: ..." paragraph. */
function explanation(raw?: string) {
  if (raw?.trimStart().startsWith("{")) return undefined;
  const match = raw?.match(/Explanation:\s*([\s\S]*)$/i);
  return match ? match[1].trim() : undefined;
}

function answerMessage(job: MemoryJob, evidence?: RetrievalEvidence): ChatMessage {
  const notes = buildNotes(evidence ?? null);
  return { id: nextId(), role: "agent", time: nowTime(), text: job.result?.answer ?? "", detail: evidence?.factual.blocks ? undefined : explanation(job.result?.reader_output),
    retrievalEvidence: evidence, evidenceJobId: job.id,
    evidenceIds: [...notes.factual.filter((note) => note.used), ...notes.background].map((note) => note.id),
    images: (job.result?.answer_images ?? []).map((image) => ({ id: image.id, name: image.id, src: memoryAsset(job.memory_id, image.id) })) };
}

export default function Home() {
  const [method, setMethod] = useState("MIRA-MEM");
  const [page, setPage] = useState<Page>("memory");
  const [insightsEpoch, setInsightsEpoch] = useState(0);
  const [draftRequest, setDraftRequest] = useState<{ id: number; text: string } | null>(null);
  // The TODO a draft was started from; sending that draft adopts it, which closes the TODO.
  const adoptedTodo = useRef<MiraTodo | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [askJob, setAskJob] = useState<MemoryJob | null>(null);
  const [inspectedMessage, setInspectedMessage] = useState<ChatMessage | null>(null);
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
  const { baselines } = useBaselines();
  const insights = useMiraInsights(snapshot?.memory.id ?? null, `${snapshot?.revision ?? 0}:${insightsEpoch}`);
  const { updateTodo } = insights;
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
    // Evidence appears with the answer: the Reader's report moves the cards it used to the top.
    if (job.result?.evidence && (job.result.answer != null || !jobRunning(job))) setEvidence(job.result.evidence);
    // Show the answer as soon as the Reader returns; committing the exchange to memory continues after it.
    if (job.result?.answer != null && answered.current !== job.id) {
      answered.current = job.id;
      // The backend publishes the answer only after append_completed persisted the turn.
      // Pending turns do not increment the graph revision, so they need their own refresh signal.
      setInsightsEpoch((value) => value + 1);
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
      setSnapshot(loaded); setDirty(false); setMemoryError(""); setDraftRequest(null); setInspectedMessage(null);
      releaseChatImages();
      // A memory opens with an empty conversation; only a question still being answered is shown again.
      const job = loaded?.memory.job;
      const last = job?.action === "ask" && jobRunning(job) ? job : null;
      awaited.current = last?.id ?? null;
      answered.current = last?.result?.answer != null ? last.id : null;
      setAskJob(last); setEvidence(last?.result?.answer != null ? last.result.evidence ?? null : null);
      setMessages(last?.question != null ? [{ id: nextId(), role: "user", text: last.question, time: "",
        images: [] }, ...(last.result?.answer != null ? [answerMessage(last, last.result?.evidence)] : [])] : []);
      // Warm the resident model service so the first question does not wait for model loading.
      if (memory) memoryGet("service", { memory_id: memory.id }).catch(() => {});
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
      setMemoryError(""); setEvidence(null); setInspectedMessage(null); setHoveredEvidence(null); setSending(true);
      try {
        const form = new FormData();
        form.set("op", "ask"); form.set("memory_id", memory.id); form.set("question", text);
        form.set("date", new Date().toLocaleDateString("en-CA"));
        images.forEach((image) => image.file && form.append("images", image.file, image.name));
        const job = await memoryPost<MemoryJob>(form);
        awaited.current = job.id;
        receiveJob(job);
        const adopted = adoptedTodo.current;
        adoptedTodo.current = null;
        if (adopted) void updateTodo(adopted, "done");
      } catch (e) { setMemoryError(e instanceof Error ? e.message : "Could not send the question"); }
      finally { setSending(false); }
    },
    [sending, working, dirty, snapshot?.memory, receiveJob, updateTodo]
  );

  /** Clear the conversation; memory layers persist */
  const handleClear = useCallback(() => {
    setMessages([]); setDraftRequest(null); adoptedTodo.current = null;
    releaseChatImages();
    setAskJob(null); setEvidence(null); setInspectedMessage(null);
  }, [releaseChatImages]);

  const startTodo = (todo: MiraTodo) => {
    if (dirty || sending || working) return;
    setMethod("MIRA-MEM"); setPage("chat");
    adoptedTodo.current = todo;
    setDraftRequest({ id: Date.now(), text: todo.prompt || todo.title });
  };

  const mira = method === "MIRA-MEM";
  const baseline = baselines[method] ?? null;
  const available = mira || !!baseline;
  const chatPanel = mira
    ? <ChatPanel pipeline={pipeline} evidence={inspectedMessage?.retrievalEvidence ?? evidence} inspection={!!inspectedMessage} onLatestEvidence={() => { setInspectedMessage(null); setHoveredEvidence(null); }} memoryId={snapshot?.memory.id ?? null} hoveredEvidence={hoveredEvidence} onHoverEvidence={setHoveredEvidence}
        answering={!inspectedMessage && (sending || (jobRunning(askJob) && askJob?.result?.answer == null))} />
    : baseline ? <BaselineChatPanel key={method} name={method} baseline={baseline} /> : null;

  return (
    <main className="flex h-dvh flex-col overflow-hidden md:flex-row">
      <NavRail method={method} onMethodChange={changeMethod} page={page} onPage={setPage} locked={dirty} />

      {/* Chat: the retrieval pipeline and evidence beside the conversation */}
      <div className={`${page === "chat" && available ? "flex" : "hidden"} min-h-0 min-w-0 flex-1`}>
        <div className="hidden w-[29%] min-w-[340px] max-w-[470px] shrink-0 border-r border-ink-line md:block">{chatPanel}</div>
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
            context={<MiraRecap insights={insights} hasMemory={!!snapshot} hidden={sending || working} />}
            recommendation={<TopTodo insights={insights} onStart={startTodo} onShowAll={() => setPage("todo")} disabled={sending || working || dirty} />}
            draftRequest={draftRequest}
            busy={sending || working || dirty}
            memoryName={snapshot?.memory.name}
            statusText={dirty ? "Save or discard your memory edits first" : working ? snapshot?.memory.job?.phase : sending ? "Sending…" : undefined}
            updating={updating}
            error={memoryError}
            onHoverEvidence={(id, message) => {
              if (!id || (inspectedMessage ? inspectedMessage.id === message?.id : message?.evidenceJobId === askJob?.id)) setHoveredEvidence(id);
            }}
            onInspectEvidence={(message, id) => {
              if (!message.retrievalEvidence) return;
              setInspectedMessage(message); setHoveredEvidence(id);
              if (window.matchMedia("(max-width: 767px)").matches) setSidebarOpen(true);
            }}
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
            onHoverEvidence={baseline.setHovered}
            onSend={baseline.ask}
            onClear={baseline.clear}
            onToggleSidebar={() => setSidebarOpen(true)}
          />
        </section>}
      </div>

      {/* Memory management (MIRA-MEM): one import serves every method */}
      <div className={`${page === "memory" && mira ? "flex" : "hidden"} min-h-0 min-w-0 flex-1`}>
        <MemoryPage
          importer={<ImportPage miraMemory={snapshot?.memory ?? null} opening={openingId} onSelectMira={selectMemory} baselines={baselines} />}
          architecture={<MiraArchitecture snapshot={snapshot} onRefresh={refreshMemory} dirty={dirty} onDirty={setDirty} />} />
      </div>

      {!available && <MethodPlaceholder method={method} />}

      {page === "todo" && mira && <TodoPage insights={insights} hasMemory={!!snapshot} onStart={startTodo} onImport={() => setPage("memory")} disabled={sending || working || dirty} />}
    </main>
  );
}
