import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { KnowledgeBaseService } from "./knowledge-base-service";

async function readFixture(text: string, check: (store: KnowledgeBaseService) => Promise<void>) {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "knowledge-window-"));
  try {
    const file = path.join(root, "source.txt");
    const contentHash = createHash("sha256").update(text).digest("hex");
    await writeFile(file, text);
    await mkdir(path.join(root, "knowledge"));
    await writeFile(path.join(root, "knowledge", "collections.json"), JSON.stringify({
      version: 1, enabled: true, collections: [{ id: "c", enabled: true, scope: { kind: "global" },
        paths: [{ kind: "file", path: file }] }],
    }));
    const store = new KnowledgeBaseService(root);
    vi.spyOn(store as unknown as { request(): Promise<unknown> }, "request").mockResolvedValue({
      id: "doc", status: "ready", collectionId: "c", path: file, contentHash,
    });
    try { await check(store); } finally { await store.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
}

it("returns only complete lines that fit and resumes at the first omitted line", async () => {
  const lines = Array.from({ length: 60 }, (_, i) => String(i).padEnd(450, "x"));
  await readFixture(lines.join("\r\n"), async (store) => {
    const first = await store.read("doc");
    expect(first.totalLines).toBe(60);
    expect(first.endLine).toBe(43);
    const rest = await store.read("doc", { startLine: first.endLine + 1 });
    expect(rest.endLine).toBe(60);
    const printed = [first, rest].flatMap(page => page.content.split("\n").map(line => line.slice(8)));
    expect(printed).toEqual(lines);
  });
});

it("rounds an offset inside a surrogate pair back to the character boundary", async () => {
  await readFixture("🌸alpha", async (store) => {
    const read = async (startOffset: number) => (await store.read("doc", { startLine: 1, startOffset })).content.slice(8);
    expect(await read(0)).toBe("🌸alpha");
    expect(await read(1)).toBe("🌸alpha");
    expect(await read(2)).toBe("alpha");
  });
});

it("resumes inside a long line without splitting a surrogate pair and retains the last empty line", async () => {
  const source = "x".repeat(19_991) + "🌸" + "字".repeat(21_000);
  await readFixture(source + "\n", async (store) => {
    let page = await store.read("doc", { maxLines: 1 });
    let restored = page.content.slice(8);
    expect(page.next).toEqual({ startLine: 1, startOffset: 19_991 });
    while (page.next?.startLine === 1) {
      page = await store.read("doc", { ...page.next, maxLines: 1 });
      expect(page.content.length).toBeLessThanOrEqual(20_000);
      restored += page.content.slice(8);
    }
    expect(restored).toBe(source);
    expect(page.next).toEqual({ startLine: 2, startOffset: 0 });
    const end = await store.read("doc", page.next);
    expect(end).toMatchObject({ startLine: 2, endLine: 2, totalLines: 2, content: "    2 | " });
    expect(end.next).toBeUndefined();
  });
});
