import { mkdtemp, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { transformSync } from "esbuild";
import { expect, it, vi } from "vitest";
import { KnowledgeBaseService } from "./knowledge-base-service";

// 源码测试中仅替换工作线程的编译入口，真实执行索引、SQLite 查询与来源哈希校验。
vi.mock("node:worker_threads", async (original) => {
  const threads = await original<typeof import("node:worker_threads")>();
  return { ...threads, Worker: class extends threads.Worker {
    constructor(file: string, options: import("node:worker_threads").WorkerOptions) {
      const ts = readFileSync(file.replace(/\.js$/, ".ts"), "utf8");
      super(transformSync(ts, { loader: "ts", format: "cjs", target: "node22" }).code,
        { ...options, eval: true });
    }
  } };
});

it("a manual refresh reindexes same-size edits with unchanged mtime, even behind a running scan", async () => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "knowledge-refresh-"));
  const store = new KnowledgeBaseService(root);
  try {
    const file = path.join(root, "notes.txt");
    const timestamp = new Date("2025-01-14T00:00:00Z");
    await writeFile(file, "alpha");
    await utimes(file, timestamp, timestamp);
    const { collections: [collection] } = await store.createCollection({ name: "notes", scope: { kind: "global" } });
    await store.addPaths(collection.id, [{ path: file, kind: "file" }]);
    const waitForScan = () => vi.waitFor(() => expect(store.state().collections[0].scanning).toBe(false), { timeout: 5000 });
    await waitForScan();
    const [old] = await store.search("alpha");
    expect(old.excerpt).toContain("alpha");
    await writeFile(file, "bravo");
    await utimes(file, timestamp, timestamp);
    await store.refreshCollection(collection.id);
    await store.refreshCollection(collection.id, { verifyContent: true });
    await store.refreshCollection(collection.id);
    await waitForScan();
    const [hit] = await store.search("bravo");
    expect(hit?.contentHash).toBeDefined();
    expect(hit.contentHash).not.toBe(old.contentHash);
    expect(await store.search("alpha")).toEqual([]);
    expect((await store.read(hit.documentId, { expectedHash: hit.contentHash })).content).toContain("bravo");
  } finally {
    await store.close();
    await rm(root, { recursive: true, force: true });
  }
});
