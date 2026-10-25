"use client";

import { useState } from "react";
import type { MiraInsightsState, MiraTodo } from "@/lib/use-mira-insights";

const quietButton = "rounded-md px-2 py-1 text-[11px] text-[#8A7764] transition-colors hover:bg-[#F1EBE3] hover:text-[#493A2C] disabled:opacity-40";

export function MiraRecap({ insights, hasMemory, hidden = false }: { insights: MiraInsightsState; hasMemory: boolean; hidden?: boolean }) {
  const [expanded, setExpanded] = useState(true);
  if (!hasMemory || hidden) return null;
  return <section aria-label="Conversation recap" className="mx-auto w-full max-w-[760px] rounded-xl border border-[#E6DED4] bg-[#FBF8F3] px-4 py-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="flex items-center gap-2 text-[12px] font-medium text-[#65513F]">
        <span aria-hidden className="text-[#A48A70]">{expanded ? "⌄" : "›"}</span>Recap
        {insights.busy && <span className="h-1 w-1 rounded-full bg-signal-deep step-live-dot" aria-hidden />}
      </button>
      <button type="button" disabled={insights.busy || !!insights.updatingTodo} onClick={() => void insights.refresh()} className={quietButton}>{insights.busy ? "Updating…" : "Refresh"}</button>
    </div>
    {expanded && <div className="mt-2 pl-4">
      <p className="text-[13px] leading-[1.85] text-[#817162]">{insights.data?.recap?.text || (insights.busy ? "Looking back through your recent conversations…" : "Your recent conversation recap will appear here.")}</p>
      {insights.error && <p role="alert" className="mt-2 text-[11px] text-[#A4654E]">{insights.error}</p>}
    </div>}
  </section>;
}

export function TopTodo({ insights, onStart, onShowAll, disabled }: {
  insights: MiraInsightsState; onStart: (todo: MiraTodo) => void; onShowAll: () => void; disabled: boolean;
}) {
  const todo = insights.data?.topTodo;
  if (!todo || todo.status !== "open") return null;
  return <aside aria-label="Recommended TODO" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[#E6DED2] bg-[#F9F6F0] px-3.5 py-3">
    <span className="text-[#AE8E66]" aria-hidden>✦</span>
    <div className="min-w-0 flex-1"><p className="mb-1 text-[9px] font-medium uppercase tracking-[0.12em] text-[#A08A70]">{todo.kind === "revisit" ? "Recommended TODO · idea to revisit" : "Recommended TODO"}</p><p className="text-[12px] leading-5 text-[#64523F]">{todo.title}</p></div>
    <button type="button" disabled={disabled} onClick={() => onStart(todo)} className="rounded-lg border border-[#DBCDBB] bg-[#FFFDFA] px-3 py-1.5 text-[11px] font-medium text-[#776045] hover:bg-[#F2EADF] disabled:opacity-40">Start in chat</button>
    <button type="button" disabled={disabled} onClick={onShowAll} className={quietButton}>All TODOs</button>
  </aside>;
}

export function TodoPage({ insights, hasMemory, onStart, onImport, disabled }: {
  insights: MiraInsightsState; hasMemory: boolean; onStart: (todo: MiraTodo) => void; onImport: () => void; disabled: boolean;
}) {
  const [showCompleted, setShowCompleted] = useState(false);
  const todos = insights.data?.todos ?? [];
  const open = todos.filter((todo) => todo.status === "open").sort((a, b) => a.rank - b.rank).slice(0, 5);
  const archived = todos.filter((todo) => todo.status !== "open");
  const locked = disabled || insights.busy || !!insights.updatingTodo;
  return <div className="h-full min-w-0 flex-1 overflow-y-auto bg-paper px-6 py-10 scroll-paper md:py-14">
    <div className="mx-auto max-w-[780px]">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-[28px] font-semibold tracking-[-0.035em] text-[#332D27]">Recommended TODOs</h2>
        {hasMemory && <button type="button" disabled={locked} onClick={() => void insights.refresh()} className="rounded-lg border border-paper-line bg-paper-card px-3 py-2 text-[12px] text-[#81705D] disabled:opacity-40">{insights.busy ? "Updating…" : "Refresh suggestions"}</button>}
      </div>
      {insights.error && <p role="alert" className="mt-5 rounded-xl border border-[#E6CEC2] bg-[#FCF5EE] px-4 py-3 text-[12px] text-[#9D6046]">{insights.error}</p>}
      {!hasMemory ? <div className="mt-8 rounded-2xl border border-paper-line bg-paper-card p-8 text-center"><p className="text-[13px] text-[#8D7C6B]">Open a memory to discover useful next steps.</p><button type="button" onClick={onImport} className="mt-4 rounded-lg bg-[#44392F] px-4 py-2 text-[12px] text-white">Import chat history</button></div>
        : <div className="mt-7 space-y-3">
          {!open.length && <div role="status" className="rounded-2xl border border-dashed border-[#DBD1C4] px-6 py-10 text-center text-[13px] text-[#978674]">{insights.busy ? "Finding a few worthwhile next steps…" : "Nothing to follow up on right now. New conversations will bring fresh suggestions."}</div>}
          {open.map((todo, index) => <article key={todo.id} className="rounded-2xl border border-paper-line bg-paper-card px-5 py-5 shadow-[0_2px_8px_rgba(50,35,20,0.02)]">
            <div className="flex items-start gap-4"><span className="pt-0.5 font-mono text-[11px] text-[#BBA78F]">0{index + 1}</span><div className="min-w-0 flex-1">
              {index === 0 && <span className="mb-2 inline-flex rounded-full bg-[#F2E8D8] px-2 py-0.5 text-[9px] font-medium uppercase tracking-wider text-[#9D7D51]">Top recommendation</span>}
              <h3 className="text-[15px] font-medium leading-6 text-[#544433]">{todo.title}</h3>
              {todo.kind === "revisit" && <p className="mt-1 text-[10px] text-[#AF987C]">An idea to revisit from past conversations</p>}
              <p className="mt-2 text-[12px] leading-6 text-[#93806C]">{todo.reason}</p>
              <div className="mt-4 flex flex-wrap items-center gap-2"><button type="button" disabled={locked} onClick={() => onStart(todo)} className="rounded-lg bg-[#514333] px-3 py-2 text-[11px] font-medium text-white hover:bg-[#6D5942] disabled:opacity-40">Start in chat <span aria-hidden>↗</span></button>
                <button type="button" disabled={locked} onClick={() => void insights.updateTodo(todo, "done")} className={quietButton}>{insights.updatingTodo === todo.id ? "Saving…" : "Mark done"}</button>
                <button type="button" disabled={locked} onClick={() => void insights.updateTodo(todo, "dismissed")} className={quietButton}>Dismiss</button>
              </div>
            </div></div>
          </article>)}
        </div>}
      {!!archived.length && <div className="mt-7"><button type="button" aria-expanded={showCompleted} onClick={() => setShowCompleted(!showCompleted)} className={quietButton}>{showCompleted ? "Hide" : "Show"} completed & dismissed ({archived.length})</button>
        {showCompleted && <div className="mt-2 space-y-2">{archived.map((todo) => <div key={todo.id} className="flex items-center justify-between gap-3 rounded-xl border border-paper-line px-4 py-3"><div><p className="text-[12px] text-[#9E8E7A]">{todo.title}</p><p className="mt-1 text-[9px] uppercase tracking-wider text-[#B9A78F]">{todo.status}</p></div><button type="button" disabled={locked || open.length >= 5} onClick={() => void insights.updateTodo(todo, "open")} className={quietButton}>Restore</button></div>)}</div>}
      </div>}
    </div>
  </div>;
}
