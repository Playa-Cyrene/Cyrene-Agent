// 独立文件：验证 fs.watch 监听 <vault>/记忆/ 目录，能在用户编辑 md 后回流到 PMRS。
//
// 单独成文件的原因同 obsidian-importer-loop.test.ts：避免与多个 describe 共用
// vi.resetModules() 累计后偶发的模块命名空间未初始化现象。此处仅一次 reset + 单个测试。

import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const electronMock = vi.hoisted(() => ({
  userDataDir: "",
}))

vi.mock("fs", async (importOriginal) => ({ ...await importOriginal<typeof fs>() }))
vi.mock("../rag/index", () => ({
  addL2MemoryVector: vi.fn(async (_text: string, id: string) => `rag_${id}`),
  deleteUserMemoryVectors: vi.fn(),
}))
vi.mock("electron", () => ({
  app: {
    getPath: () => electronMock.userDataDir,
  },
}))

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe("vault watcher", () => {
  let vaultDir: string

  beforeEach(() => {
    electronMock.userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "obsidian-watcher-"))
    // 解析为规范长路径，避免 Windows 短路径导致 fs.watch 内部断言失败
    vaultDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vault-")))
    vi.resetModules()
  })

  afterEach(async () => {
    const { _resetForTest } = await import("./obsidian-importer")
    _resetForTest()
    try {
      fs.rmSync(electronMock.userDataDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
    try {
      fs.rmSync(vaultDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  it("starts watcher, picks up vault edits, and stops cleanly", async () => {
    const { memoryStore } = await import("./memory-store")
    const { exportMemoryToObsidianVault } = await import("./obsidian-exporter")
    const { startVaultWatcher, stopVaultWatcher, isVaultWatcherActive } = await import("./obsidian-importer")

    const l2 = await memoryStore.addL2Memory({
      content: "原始内容",
      triggerText: "t",
      sourceConversationId: "c",
      isPinned: false,
    })
    await exportMemoryToObsidianVault(vaultDir)
    const mdPath = path.join(vaultDir, "记忆", `${l2.id}.md`)

    startVaultWatcher(vaultDir)
    try {
      expect(isVaultWatcherActive()).toBe(true)

      // 在 Obsidian 里改写正文（保留 frontmatter id）
      const editedMd = [
        "---",
        `id: ${l2.id}`,
        "type: 片段",
        "---",
        "",
        "# 标题",
        "",
        "通过 watcher 回流的新内容",
        "",
      ].join("\n")
      fs.writeFileSync(mdPath, editedMd, "utf8")

      // 轮询等待 watcher + 2s debounce 处理完毕
      const deadline = Date.now() + 6000
      let ok = false
      while (Date.now() < deadline) {
        const all = await memoryStore.getAllL2()
        const cur = all.find((m) => m.id === l2.id)
        if (cur?.content === "通过 watcher 回流的新内容") {
          ok = true
          break
        }
        await wait(200)
      }
      expect(ok).toBe(true)
    } finally {
      stopVaultWatcher()
    }
    expect(isVaultWatcherActive()).toBe(false)
  }, 20000)

  it.each([true, false])("忽略自身写入产生的延迟事件，后续真实编辑仍可回流（回滚=%s）", async (rollback) => {
    const { memoryStore } = await import("./memory-store")
    const { exportMemoryToObsidianVault } = await import("./obsidian-exporter")
    const { startVaultWatcher, isVaultWatcherActive, importL2File } = await import("./obsidian-importer")
    const input = { triggerText: "t", sourceConversationId: "c", isPinned: false }
    const item = await memoryStore.addL2Memory({ ...input, content: "原始内容" })
    const other = await memoryStore.addL2Memory({ ...input, content: "另一条记忆" })
    const queued = await memoryStore.addL2Memory({ ...input, content: "待修改" })
    expect((await exportMemoryToObsidianVault(vaultDir)).ok).toBe(true)
    const dir = path.join(vaultDir, "记忆")
    const file = path.join(dir, `${item.id}.md`)
    const original = fs.readFileSync(file, "utf8")
    const copy = path.join(dir, "副本.md")
    fs.writeFileSync(copy, original.replaceAll("原始内容", "副本新正文"))
    expect((await importL2File(copy)).changed).toBe(true)

    startVaultWatcher(vaultDir)
    expect(isVaultWatcherActive()).toBe(true)
    // 失败恢复的备份里也可能有用户刚编辑、尚未完成防抖回流的内容。
    const queuedPath = path.join(dir, `${queued.id}.md`)
    if (rollback) fs.writeFileSync(queuedPath, fs.readFileSync(queuedPath, "utf8").replaceAll("待修改", "排队中的编辑"))
    const rename = fs.renameSync
    const stub = vi.spyOn(fs, "renameSync").mockImplementation((source, target) => {
      if (rollback && target === path.join(vaultDir, ".cyrene-export-manifest.json")) throw new Error("清单被占用")
      rename(source, target)
    })
    try {
      const result = await exportMemoryToObsidianVault(vaultDir)
      expect(result.ok).toBe(!rollback)
      if (rollback) expect(result.error).toBe("清单被占用")
    } finally {
      stub.mockRestore()
    }
    const written = fs.readFileSync(file, "utf8")
    expect(written).toContain(rollback ? "原始内容" : "副本新正文")
    if (!rollback) await memoryStore.updateL2Content(item.id, "导出后新正文")
    const expected = rollback ? "副本新正文" : "导出后新正文"
    const content = async (id: string) => (await memoryStore.getAllL2()).find((m) => m.id === id)?.content

    // 用同一监听目录里的另一条编辑确认防抖队列已经执行，避免仅靠等待断言没有事件。
    const marker = path.join(dir, `${other.id}.md`)
    fs.writeFileSync(marker, fs.readFileSync(marker, "utf8").replaceAll("另一条记忆", "标记已更新"))
    await expect.poll(() => content(other.id), { timeout: 8000 }).toBe("标记已更新")
    if (rollback) await expect.poll(() => content(queued.id), { timeout: 8000 }).toBe("排队中的编辑")
    expect(await content(item.id)).toBe(expected)
    expect(fs.readFileSync(path.join(electronMock.userDataDir, "memory.json"), "utf8")).toContain(expected)

    fs.writeFileSync(file, written.replaceAll(rollback ? "原始内容" : "副本新正文", "用户后续编辑"))
    await expect.poll(() => content(item.id), { timeout: 8000 }).toBe("用户后续编辑")
  }, 24000)

  it("失败的回流可重试，迟到确认不覆盖新的导出基准", async () => {
    const { watchVaultFiles, prepareVaultSnapshot, prepareVaultImport, forgetVaultFile } = await import("./obsidian-vault-snapshot")
    const dir = path.join(vaultDir, "记忆")
    fs.mkdirSync(dir)
    watchVaultFiles(dir)
    const late = prepareVaultImport("React.md", "第一次编辑")
    expect(late).toBeDefined()
    expect(prepareVaultImport("React.md", "第一次编辑")).toBeDefined()
    prepareVaultSnapshot(dir, new Map([["记忆/React.md", "新导出"]]))!()
    late!()
    expect(prepareVaultImport("React.md", "新导出")).toBeUndefined()
    if (process.platform === "win32" || process.platform === "darwin") {
      expect(prepareVaultImport("react.md", "新导出")).toBeUndefined()
    }
    forgetVaultFile("React.md")
    expect(prepareVaultImport("React.md", "新导出")).toBeDefined()
  })
})
