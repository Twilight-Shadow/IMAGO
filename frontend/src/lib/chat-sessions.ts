import { memoryAsset, memoryGet, memoryPost, type ChatSession, type SessionHistory } from "./memory-api";
import type { ChatMessage } from "./mock";

export async function fetchSessions(memoryId: string): Promise<ChatSession[]> {
  const result = await memoryGet<{ sessions: ChatSession[] }>("sessions", { memory_id: memoryId });
  return result.sessions;
}

export async function createSession(memoryId: string, title?: string): Promise<ChatSession> {
  const result = await memoryPost<{ session: ChatSession }>({ op: "session-create", memory_id: memoryId, ...(title ? { title } : {}) });
  return result.session;
}

export async function fetchSessionHistory(memoryId: string, sessionId: string): Promise<SessionHistory> {
  return memoryGet<SessionHistory>("session-history", { memory_id: memoryId, session_id: sessionId });
}

export async function requestSessionTitle(memoryId: string, sessionId: string): Promise<ChatSession | null> {
  try {
    const result = await memoryPost<{ session: ChatSession }>({ op: "session-title", memory_id: memoryId, session_id: sessionId });
    return result.session;
  } catch {
    return null;
  }
}

export function historyMessages(history: SessionHistory, memoryId: string): ChatMessage[] {
  return history.messages.map((message) => ({
    id: message.id,
    role: message.role,
    text: message.text,
    time: message.date,
    images: message.images.map((image) => ({ id: image.id, name: image.id, src: image.src ?? memoryAsset(memoryId, image.id) })),
  }));
}
