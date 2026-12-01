import { rmSync } from "node:fs";
import { describe, expect, it, onTestFinished } from "vitest";
import { makeSessionId } from "./dispatcher";
import { ChannelConversationBindingStore } from "./conversation-binding-store";
import {
  bindContextConversation,
  getContextBindingSnapshot,
  unbindContextConversation,
} from "./conversation-binding-api";

function makeStore() {
  const filePath = `${process.env.TEMP ?? "/tmp"}/cyrene-binding-api-${Date.now()}-${Math.random()}.json`;
  onTestFinished(() => rmSync(filePath, { force: true }));
  const store = new ChannelConversationBindingStore(filePath);
  const sessionId = makeSessionId("qq", "chat-1");
  store.observe({ sessionId, channel: "qq", chatId: "chat-1", chatType: "private", lastAt: 1 });
  return { store, sessionId, filePath };
}

describe("conversation binding IPC API", () => {
  it("returns metadata only and includes available conversations", async () => {
    const { store, sessionId } = makeStore();
    const result = getContextBindingSnapshot(store, [
      { id: "conversation-1", title: "主线", mode: "chat", updatedAt: 10 },
    ]);
    expect(result.externalChats[0].sessionId).toBe(sessionId);
    expect(result.conversations).toEqual([
      { id: "conversation-1", title: "主线", mode: "chat", updatedAt: 10 },
    ]);
    expect(result).not.toHaveProperty("messages");
  });

  it("rejects unknown external chats and missing conversations", async () => {
    const { store, sessionId, filePath } = makeStore();
    store.bind(sessionId, "original");
    expect(await bindContextConversation(store, { sessionId: "unknown", conversationId: "conversation-1" }, () => true)).toEqual({ ok: false, error: "外部聊天不存在" });
    expect(await bindContextConversation(store, { sessionId, conversationId: "missing" }, async () => false)).toEqual({ ok: false, error: "桌面对话不存在" });
    expect(new ChannelConversationBindingStore(filePath).resolve(sessionId)).toBe("original");
  });

  it("returns the lookup error without binding the external chat", async () => {
    const { store, sessionId } = makeStore();
    const result = await bindContextConversation(store, { sessionId, conversationId: "conversation-1" }, async () => {
      throw new Error("lookup unavailable");
    });
    expect(result).toEqual({ ok: false, error: "lookup unavailable" });
    expect(store.resolve(sessionId)).toBeNull();
  });

  it("keeps a completed unbind when an earlier rebind finishes validating", async () => {
    const { store, sessionId, filePath } = makeStore();
    store.bind(sessionId, "original");
    const rebind = bindContextConversation(store, { sessionId, conversationId: "replacement" }, async () => true);

    expect(unbindContextConversation(store, sessionId)).toEqual({ ok: true });

    const result = await rebind;
    expect(new ChannelConversationBindingStore(filePath).resolve(sessionId)).toBeNull();
    expect(result.ok).toBe(false);
  });

  it("keeps the later binding when the earlier lookup finishes last", async () => {
    const { store, sessionId, filePath } = makeStore();
    let finishLookup!: (exists: boolean) => void;
    const lookup = new Promise<boolean>((resolve) => { finishLookup = resolve; });
    const earlier = bindContextConversation(store, { sessionId, conversationId: "first" }, () => lookup);

    expect(await bindContextConversation(store, { sessionId, conversationId: "second" }, async () => true)).toEqual({ ok: true });
    finishLookup(true);

    const result = await earlier;
    expect(new ChannelConversationBindingStore(filePath).resolve(sessionId)).toBe("second");
    expect(result.ok).toBe(false);
  });

  it("binds only validated ids and unbinds the selected external chat", async () => {
    const { store, sessionId } = makeStore();
    const secondSessionId = makeSessionId("wechat", "chat-2");
    store.observe({ sessionId: secondSessionId, channel: "wechat", chatId: "chat-2", chatType: "private", lastAt: 2 });
    expect(await bindContextConversation(store, { sessionId, conversationId: "conversation-1" }, async () => true)).toEqual({ ok: true });
    const secondBind = bindContextConversation(store, { sessionId: secondSessionId, conversationId: "conversation-2" }, () => true);
    expect(unbindContextConversation(store, sessionId)).toEqual({ ok: true });
    expect(await secondBind).toEqual({ ok: true });
    expect(store.resolve(sessionId)).toBeNull();
    expect(store.resolve(secondSessionId)).toBe("conversation-2");
  });
});
