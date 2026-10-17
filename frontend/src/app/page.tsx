"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Sidebar } from "@/components/Sidebar";
import { ChatArea } from "@/components/ChatArea";
import { jobRunning, memoryGet, type MemorySnapshot, type MemoryJob, type SavedMemory } from "@/lib/memory-api";
import {
  ChatMessage,
  ChatImage,
  DEMO_TURNS,
  IDLE_PIPELINE,
  INITIAL_MESSAGES,
  INITIAL_PIPELINE,
  LAYERS,
  LAYER_ORDER,
  LayerId,
  MemoryLayer,
  PipelineState,
  StepState,
  TurnScript,
} from "@/lib/mock";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function nowTime() {
  return new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

const PENDING: StepState = { status: "pending" };

let uid = 100;
const nextId = () => `m${uid++}`;

export default function Home() {
  const [method, setMethod] = useState("MIRA-MEM");
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);
  const [pipeline, setPipeline] = useState<PipelineState>(INITIAL_PIPELINE);
  const [layers] = useState<MemoryLayer[]>(LAYER_ORDER.map((id) => LAYERS[id]));
  const [hoveredEvidence, setHoveredEvidence] = useState<string | null>(null);
  const [flashLayer, setFlashLayer] = useState<LayerId | null>(null);
  const [busy, setBusy] = useState(false);
  const [streamedText, setStreamedText] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [dirty, setDirty] = useState(false);
  const [memoryError, setMemoryError] = useState("");
  const [selectingMemory, setSelectingMemory] = useState(false);
  const selectionVersion = useRef(0);
  const currentId = useRef<string | null>(null);
  const chatImageUrls = useRef(new Set<string>());
  const releaseChatImages = useCallback(() => { chatImageUrls.current.forEach((url) => URL.revokeObjectURL(url)); chatImageUrls.current.clear(); }, []);
  useEffect(() => releaseChatImages, [releaseChatImages]);
  const changeMethod = useCallback((next: string) => {
    if (dirty) return;
    setMethod(next);
    setHoveredEvidence(null);
  }, [dirty]);

  const selectMemory = useCallback(async (memory: SavedMemory | null) => {
    const version = ++selectionVersion.current;
    setSelectingMemory(true);
    try {
      const loaded = memory ? await memoryGet<MemorySnapshot>("graph", { memory_id: memory.id }) : null;
      if (version !== selectionVersion.current) return;
      currentId.current = memory?.id ?? null;
      setSnapshot(loaded); setDirty(false); setMemoryError("");
      releaseChatImages();
      setMessages(memory ? [] : INITIAL_MESSAGES); setPipeline(IDLE_PIPELINE);
      if (memory) localStorage.setItem("mira-memory-id", memory.id); else localStorage.removeItem("mira-memory-id");
    } finally { if (version === selectionVersion.current) setSelectingMemory(false); }
  }, [releaseChatImages]);
  const refreshMemory = useCallback(async () => {
    const id = currentId.current;
    if (!id) return;
    const loaded = await memoryGet<MemorySnapshot>("graph", { memory_id: id });
    if (currentId.current === id) setSnapshot(loaded);
  }, []);
  const receiveJob = useCallback((job: MemoryJob) => {
    setSnapshot((old) => old && old.memory.id === job.memory_id ? { ...old, memory: { ...old.memory, job } } : old);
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
          if (job.error) setMemoryError(job.error);
          await refreshMemory();
          return;
        }
      } catch (e) { if (!stopped) setMemoryError(e instanceof Error ? e.message : "Could not refresh progress. Retrying…"); }
      if (!stopped) timer = setTimeout(poll, 2000);
    }
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [jobId, working, receiveJob, refreshMemory]);

  const turnRef = useRef(0);
  const reducedMotionRef = useRef(false);
  useEffect(() => {
    reducedMotionRef.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);

  /** Patch one pipeline step to the given state */
  const setStep = useCallback((key: keyof PipelineState, patch: Partial<StepState>) => {
    setPipeline((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }, []);

  const runStep = useCallback(
    async (key: keyof PipelineState, ms: number, detail: string, reduced: boolean) => {
      setStep(key, { status: "active", detail, ms: undefined });
      if (!reduced) await sleep(Math.round(ms * 0.55));
      setStep(key, { status: "done", ms, detail });
    },
    [setStep]
  );

  const handleSend = useCallback(
    async (text: string, images: ChatImage[]) => {
      if (busy || working || dirty) { images.forEach((image) => URL.revokeObjectURL(image.src)); return; }
      images.forEach((image) => chatImageUrls.current.add(image.src));
      setBusy(true);
      const reduced = reducedMotionRef.current;
      const turn: TurnScript = DEMO_TURNS[turnRef.current % DEMO_TURNS.length];
      const reply = images.length ? "Your image is attached. Open Evidence to explore the example conversation notes and TKG communities." : turn.reply;
      turnRef.current += 1;

      setMessages((prev) => [...prev, { id: nextId(), role: "user", text, images, time: nowTime() }]);
      setPipeline({
        routing: PENDING,
        factual: PENDING,
        background: PENDING,
        organize: PENDING,
        generate: PENDING,
        update: PENDING,
      });

      // 1. Query routing
      await runStep("routing", turn.routing.ms, turn.routing.detail, reduced);

      // 2. Retrieval branches (at least one runs)
      if (turn.factual.run) {
        setFlashLayer("tkg");
        await runStep("factual", turn.factual.ms, turn.factual.detail, reduced);
      } else {
        setStep("factual", { status: "skipped" });
      }

      if (turn.background.run) {
        setFlashLayer("tkg");
        await runStep("background", turn.background.ms, turn.background.detail, reduced);
      } else {
        setStep("background", { status: "skipped" });
      }
      setFlashLayer(null);

      // 3. Evidence organization -> answer generation
      await runStep("organize", turn.organize.ms, turn.organize.detail, reduced);
      await runStep("generate", turn.generate.ms, turn.generate.detail, reduced);

      // 4. Streamed reply
      const agentMsg: ChatMessage = {
        id: nextId(),
        role: "agent",
        text: reply,
        time: nowTime(),
        evidenceIds: turn.chips,
        streaming: true,
      };
      setMessages((prev) => [...prev, agentMsg]);

      if (reduced) {
        setMessages((prev) => prev.map((m) => (m.id === agentMsg.id ? { ...m, streaming: false } : m)));
      } else {
        let i = 0;
        while (i < reply.length) {
          i = Math.min(reply.length, i + 2);
          setStreamedText(reply.slice(0, i));
          await sleep(24);
        }
        setMessages((prev) => prev.map((m) => (m.id === agentMsg.id ? { ...m, streaming: false } : m)));
        setStreamedText("");
      }

      // End the preview without changing memory or its displayed statistics.
      await runStep("update", turn.update.ms, turn.update.detail, reduced);
      setFlashLayer(null);

      setBusy(false);
    },
    [busy, working, dirty, runStep, setStep]
  );

  /** Clear the conversation; memory layers persist */
  const handleClear = useCallback(() => {
    setMessages([]);
    releaseChatImages();
    setPipeline(IDLE_PIPELINE);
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
          flashLayer={flashLayer}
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
              flashLayer={flashLayer}
              snapshot={snapshot} onSelectMemory={selectMemory} onJob={receiveJob} onRefresh={refreshMemory} dirty={dirty} onDirty={setDirty}
            />
          </div>
        </div>
      )}

      <div className={`${method === "MIRA-MEM" ? "flex" : "hidden"} h-full min-w-0 flex-1`} aria-label="MIRA-MEM conversation">
      <ChatArea
        key={snapshot?.memory.id ?? 'sample'}
        messages={messages}
        streamedText={streamedText}
        busy={busy || working || dirty}
        memoryName={snapshot?.memory.name}
        statusText={dirty ? "Save or discard your memory edits first" : working ? snapshot?.memory.job?.phase : undefined}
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
