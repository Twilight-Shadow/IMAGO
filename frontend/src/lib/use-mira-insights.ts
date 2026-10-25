"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { memoryGet, memoryPost } from "./memory-api";

export type MiraTodo = {
  kind?: "next_step" | "revisit"; historical?: boolean;
  id: string; title: string; reason: string; prompt: string; status: "open" | "done" | "dismissed";
  rank: number; updatedAt: string;
};
export type MiraInsights = {
  recap: { text: string; updatedAt: string } | null;
  todos: MiraTodo[]; topTodo: MiraTodo | null;
  context: { sourceCount: number; latestDate: string; sessionId: string; historical: boolean };
  updatedAt: string; stale: boolean; status: "empty" | "ready" | "refreshing" | "error"; error?: string;
};

/** Insights are cached by recent conversation context, separate from retrieval and answering. */
export function useMiraInsights(memoryId: string | null, refreshKey: string | number) {
  const [data, setData] = useState<MiraInsights | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updatingTodo, setUpdatingTodo] = useState<string | null>(null);
  const generation = useRef(0);
  const currentId = useRef(memoryId);
  const controller = useRef<AbortController | null>(null);
  const previousId = useRef<string | null>(null);
  const mutation = useRef<{ memoryId: string; token: number } | null>(null);
  const pendingReload = useRef(false);
  const lifecycle = useRef(0);

  const load = useCallback(async (force = false) => {
    if (!memoryId) return;
    if (mutation.current?.memoryId === memoryId) { pendingReload.current = true; return; }
    const version = ++generation.current;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    const active = () => !request.signal.aborted && version === generation.current;
    setBusy(true); setError("");
    try {
      let next = force
        ? await memoryPost<MiraInsights>({ op: "insights-refresh", memory_id: memoryId })
        : await memoryGet<MiraInsights>("insights", { memory_id: memoryId }, request.signal);
      if (!active()) return;
      setData(next);
      // A new turn can arrive while another generation is running. Follow it through
      // to the latest context instead of leaving the new conversation on an old result.
      const deadline = Date.now() + 150_000;
      while ((next.status === "refreshing" || (next.stale && next.status !== "error")) && Date.now() < deadline) {
        if (next.status === "refreshing") {
          await new Promise<void>((resolve) => {
            const done = () => { clearTimeout(timer); request.signal.removeEventListener("abort", done); resolve(); };
            const timer = setTimeout(done, 1500);
            request.signal.addEventListener("abort", done, { once: true });
          });
          if (!active()) return;
          next = await memoryGet<MiraInsights>("insights", { memory_id: memoryId }, request.signal);
        } else {
          next = await memoryPost<MiraInsights>({ op: "insights-refresh", memory_id: memoryId });
        }
        if (!active()) return;
        setData(next);
      }
      if (next.status === "error") setError(next.error || "Insights could not be refreshed. You can try again.");
      if (next.status === "refreshing") setError("Insights are still being prepared. Refresh again in a moment.");
    } catch (e) {
      if (active()) setError(e instanceof Error ? e.message : "Insights could not be loaded.");
    } finally { if (active()) setBusy(false); }
  }, [memoryId]);

  const cancelCurrent = useCallback(() => {
    ++generation.current; ++lifecycle.current; controller.current?.abort(); currentId.current = null;
  }, []);

  useEffect(() => {
    ++lifecycle.current;
    currentId.current = memoryId;
    if (previousId.current !== memoryId) { setData(null); setError(""); setUpdatingTodo(null); pendingReload.current = false; }
    previousId.current = memoryId;
    if (memoryId) void load();
    else setBusy(false);
    return cancelCurrent;
  }, [memoryId, refreshKey, load, cancelCurrent]);

  const updateTodo = useCallback(async (todo: MiraTodo, status: MiraTodo["status"]) => {
    if (!memoryId || mutation.current?.memoryId === memoryId) return;
    const token = ++generation.current;
    const life = lifecycle.current;
    mutation.current = { memoryId, token };
    controller.current?.abort(); // A read issued before this write must not restore an older TODO state.
    setBusy(false); setUpdatingTodo(todo.id); setError("");
    const active = () => currentId.current === memoryId && lifecycle.current === life;
    try {
      const next = await memoryPost<MiraInsights>({ op: "todo-update", memory_id: memoryId, todo_id: todo.id, status });
      if (active()) { setData(next); if (next.stale && next.status !== "error") pendingReload.current = true; }
    } catch (e) { if (active()) setError(e instanceof Error ? e.message : "The TODO could not be updated."); }
    finally {
      if (mutation.current?.token === token) mutation.current = null;
      if (currentId.current === memoryId) {
        setUpdatingTodo(null);
        if (pendingReload.current) { pendingReload.current = false; void load(); }
      }
    }
  }, [memoryId, load]);

  return { data, busy, error, updatingTodo, refresh: () => load(true), updateTodo };
}
export type MiraInsightsState = ReturnType<typeof useMiraInsights>;
