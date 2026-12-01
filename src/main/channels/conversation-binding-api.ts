import type { ChatSessionMeta } from "../../shared/chat-types";
import type {
  ChannelConversationBindingSnapshot,
  ChannelConversationBindingStore,
} from "./conversation-binding-store";

export interface ContextConversationSummary {
  id: string;
  title: string;
  mode: string;
  updatedAt: number;
}

export interface ContextBindingSnapshot extends ChannelConversationBindingSnapshot {
  conversations: ContextConversationSummary[];
}

export interface ContextBindingResult {
  ok: boolean;
  error?: string;
}

// 同一外部聊天的校验可能乱序完成，只有最后一次绑定请求可以写入。
const pendingBindings = new WeakMap<ChannelConversationBindingStore, Map<string, symbol>>();

export function getContextBindingSnapshot(
  store: ChannelConversationBindingStore,
  sessions: ChatSessionMeta[] | ContextConversationSummary[],
): ContextBindingSnapshot {
  const snapshot = store.list();
  return {
    externalChats: snapshot.externalChats,
    bindings: snapshot.bindings,
    conversations: sessions.map((session) => ({
      id: session.id,
      title: session.title,
      mode: session.mode ?? "work",
      updatedAt: session.updatedAt,
    })),
  };
}

export async function bindContextConversation(
  store: ChannelConversationBindingStore,
  payload: unknown,
  conversationExists: (conversationId: string) => boolean | Promise<boolean>,
): Promise<ContextBindingResult> {
  if (!payload || typeof payload !== "object") return { ok: false, error: "请求格式无效" };
  const { sessionId, conversationId } = payload as { sessionId?: unknown; conversationId?: unknown };
  if (typeof sessionId !== "string" || sessionId.length === 0 || sessionId.length > 128) {
    return { ok: false, error: "外部聊天标识无效" };
  }
  if (typeof conversationId !== "string" || conversationId.length === 0 || conversationId.length > 128) {
    return { ok: false, error: "桌面对话标识无效" };
  }
  if (!store.list().externalChats.some((chat) => chat.sessionId === sessionId)) {
    return { ok: false, error: "外部聊天不存在" };
  }
  let pending = pendingBindings.get(store);
  if (!pending) {
    pending = new Map();
    pendingBindings.set(store, pending);
  }
  const request = Symbol();
  pending.set(sessionId, request);
  try {
    const exists = await conversationExists(conversationId);
    if (pending.get(sessionId) !== request) return { ok: false, error: "绑定请求已被后续操作取代" };
    if (!exists) return { ok: false, error: "桌面对话不存在" };
    store.bind(sessionId, conversationId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (pending.get(sessionId) === request) pending.delete(sessionId);
  }
}

export function unbindContextConversation(
  store: ChannelConversationBindingStore,
  sessionId: unknown,
): ContextBindingResult {
  if (typeof sessionId !== "string" || sessionId.length === 0 || sessionId.length > 128) {
    return { ok: false, error: "外部聊天标识无效" };
  }
  pendingBindings.get(store)?.delete(sessionId);
  store.unbind(sessionId);
  return { ok: true };
}
