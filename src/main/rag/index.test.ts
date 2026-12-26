import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { EmbeddingProvider } from "./embedding";

const provider: EmbeddingProvider = {
  name: "deterministic",
  dims: 2,
  async embed(text: string): Promise<number[]> {
    return text.includes("paragraph") ? [0, 1] : [1, 0];
  },
  async embedBatch(texts: string[]): Promise<number[][]> {
    return Promise.all(texts.map((text) => this.embed(text)));
  },
};

const { userDataDir, appPath } = vi.hoisted(() => ({ userDataDir: { value: "" }, appPath: { value: "" } }));

vi.mock("electron", () => ({
  app: {
    getPath: () => userDataDir.value,
    getAppPath: () => appPath.value,
  },
}));

vi.mock("./embedding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./embedding")>()),
  getEmbeddingProvider: () => provider,
}));

import {
  addL2MemoryVector,
  addMemory,
  deleteUserMemoryVectors,
  getEntriesBySource,
  initRAG,
  isUserMemoryVectorStoreReady,
  resetRAG,
  searchMemoryEntries,
} from "./index";

let tmpDir = "";

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-index-test-"));
  userDataDir.value = tmpDir;
  appPath.value = tmpDir;
  await initRAG();
});

afterEach(() => {
  resetRAG();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("user memory vector store", () => {
  it("reports that user memory vectors are writable after RAG initialization", () => {
    expect(isUserMemoryVectorStoreReady()).toBe(true);
  });
});

describe("recall_history date range", () => {
  it("includes a recent result behind five older matches through the registered tool", async () => {
    const { JsonVectorStore } = await import("./vectorstore");
    const { initVectorMemory } = await import("./index");
    const { registerRecallHistoryTool } = await import("../orchestrator/tools/history-tools");
    const { toolRegistry } = await import("../orchestrator/tools/registry/tool-registry");
    const store = new JsonVectorStore(path.join(tmpDir, "rag-data"));
    const day = 86_400_000;
    const now = Date.now();
    const entries = store.addPreparedBatch(Array.from({ length: 6 }, (_, i) => ({
      text: i === 5 ? "alpha recent" : "alpha old",
      source: "chat_history", embedding: i === 5 ? [0.5, Math.sqrt(0.75)] : [1, 0],
    })));
    for (const entry of entries) entry.createdAt = now - 40 * day;
    entries[5].createdAt = now - day;
    await store.flush();
    await initVectorMemory();

    registerRecallHistoryTool();
    const tool = toolRegistry.getById("recall_history")!;
    const result = await tool.execute({ query: "alpha", days: 30 });
    expect(result).toContain("alpha recent");
    expect(result).not.toContain("alpha old");
  });
});

describe("user memory retrieval", () => {
  it("creates a distinct vector for every L2 even when contents are identical", async () => {
    const firstId = await addL2MemoryVector("用户喜欢香菇", "l2_first", { source: "test" });
    const secondId = await addL2MemoryVector("用户喜欢香菇", "l2_second", { source: "test" });

    expect(secondId).not.toBe(firstId);
    expect(getEntriesBySource("user_memory").map((entry) => ({ id: entry.id, l2Id: entry.metadata?.l2Id })))
      .toEqual([
        { id: firstId, l2Id: "l2_first" },
        { id: secondId, l2Id: "l2_second" },
      ]);
  });

  it("deletes only the requested user memory vectors", async () => {
    const firstId = await addL2MemoryVector("第一条", "l2_first");
    const secondId = await addL2MemoryVector("第二条", "l2_second");

    expect(deleteUserMemoryVectors([firstId])).toBe(1);
    expect(getEntriesBySource("user_memory").map((entry) => entry.id)).toEqual([secondId]);
  });

  it("returns only consistently mapped, recallable L2 vectors", async () => {
    const { memoryStore } = await import("../memory/memory-store");
    const active = await memoryStore.addL2Memory({
      content: "alpha active memory",
      triggerText: "active",
      sourceConversationId: "test",
      isPinned: false,
      syncStatus: "pending_sync",
    });
    const activeRagId = await addMemory(active.content, "user_memory", { l2Id: active.id });
    await memoryStore.markL2SyncStatus(active.id, "synced", activeRagId);

    const archived = await memoryStore.addL2Memory({
      content: "paragraph archived memory",
      triggerText: "archived",
      sourceConversationId: "test",
      isPinned: false,
      syncStatus: "pending_sync",
    });
    const archivedRagId = await addMemory(archived.content, "user_memory", { l2Id: archived.id });
    await memoryStore.markL2SyncStatus(archived.id, "synced", archivedRagId);
    await memoryStore.updateL2Status([archived.id], "archived");

    const results = await searchMemoryEntries("memory", "user_memory", 5);

    expect(results.map((entry) => entry.id)).toEqual([activeRagId]);
    expect(results.some((entry) => entry.id === archivedRagId)).toBe(false);
  });
});

describe("chat history deduplication", () => {
  it("preserves similar messages from different sessions, roles and turns", async () => {
    const meta = { sessionId: "A", role: "user", ts: 1 };
    const first = await addMemory("hello", "chat_history", meta);
    for (let i = 0; i < 20; i++) await searchMemoryEntries("hello", "chat_history", 1);

    const otherSession = await addMemory("hello", "chat_history", { ...meta, sessionId: "B" });
    const otherRole = await addMemory("hello", "chat_history", { ...meta, role: "assistant" });
    const laterTurn = await addMemory("hello", "chat_history", { ...meta, ts: 2 });
    const otherText = await addMemory("different", "chat_history", meta);
    expect(new Set([first, otherSession, otherRole, laterTurn, otherText]).size).toBe(5);
    expect(await addMemory("hello", "chat_history", meta)).toBe(first);
  });

  it("uses unweighted similarity for semantic duplicates in other sources", async () => {
    const embed = vi.spyOn(provider, "embed").mockImplementation(async (text) =>
      text === "different" ? [0.5, Math.sqrt(0.75)] : [1, 0]);
    try {
      const first = await addMemory("first", "example");
      for (let i = 0; i < 35; i++) await searchMemoryEntries("first", "example", 1);
      expect(await addMemory("different", "example")).not.toBe(first);
      expect(await addMemory("similar", "example")).toBe(first);
    } finally {
      embed.mockRestore();
    }
  });
});
