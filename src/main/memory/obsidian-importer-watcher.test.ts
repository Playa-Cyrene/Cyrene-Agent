// 独立文件：验证 fs.watch 监听 <vault>/记忆/ 目录，能在用户编辑 md 后回流到 PMRS。
//
// 单独隔离文件监听器，并在每个测试结束后关闭监听再删除目录。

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

// 用新文件替换，避免依赖文件系统的时间戳精度。
function replaceWithSameContent(file: string): void {
  const temp = file + ".tmp"
  fs.copyFileSync(file, temp)
  fs.renameSync(temp, file)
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

  it("同一记忆的副本回流后，原件在防抖期内撤销并重新保存仍以原件为准", async () => {
    const { memoryStore } = await import("./memory-store")
    const { saveObsidianVaultConfig } = await import("./obsidian-vault-config")
    const { exportMemoryToObsidianVault } = await import("./obsidian-exporter")
    const { startVaultWatcher } = await import("./obsidian-importer")
    const item = await memoryStore.addL2Memory({ content: "初稿", triggerText: "t", sourceConversationId: "c", isPinned: false })
    saveObsidianVaultConfig({ vaultPath: vaultDir, autoSync: false })
    expect((await exportMemoryToObsidianVault(vaultDir)).ok).toBe(true)
    const dir = path.join(vaultDir, "记忆")
    const file = path.join(dir, `${item.id}.md`)
    const original = fs.readFileSync(file, "utf8").replaceAll("初稿", "原件正文")
    const current = async () => (await memoryStore.getAllL2()).find((m) => m.id === item.id)?.content

    startVaultWatcher(vaultDir)
    fs.writeFileSync(file, original)
    await expect.poll(current, { timeout: 8000 }).toBe("原件正文")
    fs.writeFileSync(path.join(dir, "副本.md"), original.replaceAll("原件正文", "副本正文"))
    await expect.poll(current, { timeout: 8000 }).toBe("副本正文")

    fs.writeFileSync(file, original.replaceAll("原件正文", "临时编辑"))
    fs.writeFileSync(file, original)
    await expect.poll(current, { timeout: 8000 }).toBe("原件正文")
    const saved = JSON.parse(fs.readFileSync(path.join(electronMock.userDataDir, "memory.json"), "utf8"))
    expect(saved.l2).toContainEqual(expect.objectContaining({ id: item.id, content: "原件正文" }))
  }, 30000)

  it("读取后文件被同内容替换，迟到确认只去重当时读取的版本", async () => {
    const { watchVaultFiles, prepareVaultImport } = await import("./obsidian-vault-snapshot")
    const file = path.join(vaultDir, "原件.md")
    fs.writeFileSync(file, "A")
    watchVaultFiles(vaultDir)
    const accept = prepareVaultImport("原件.md", "A")!
    replaceWithSameContent(file)
    accept()

    const next = prepareVaultImport("原件.md", "A")
    expect(next).toBeDefined()
    next!()
    expect(prepareVaultImport("原件.md", "A")).toBeUndefined()
  })

  it.each(["未修改", "用户已重存", "恢复后版本暂不可读"])("恢复已确认的备份时区分程序回滚和用户重存（%s）", async (scenario) => {
    const { watchVaultFiles, prepareVaultImport, prepareVaultSnapshot } = await import("./obsidian-vault-snapshot")
    const dir = path.join(vaultDir, "记忆")
    fs.mkdirSync(dir)
    const file = path.join(dir, "原件.md")
    fs.writeFileSync(file, "A")
    watchVaultFiles(dir)
    prepareVaultImport("原件.md", "A")!()
    if (scenario === "用户已重存") replaceWithSameContent(file)

    const snapshot = prepareVaultSnapshot(dir, new Map([["记忆/原件.md", "B"]]))!
    const backup = path.join(vaultDir, "备份")
    snapshot.beforeReplace(file)
    fs.renameSync(file, backup)
    fs.copyFileSync(backup, file)
    const stub = scenario === "恢复后版本暂不可读"
      ? vi.spyOn(fs, "lstatSync").mockImplementation(() => { throw new Error("文件被占用") })
      : undefined
    try {
      snapshot.restored(file, backup)
    } finally {
      stub?.mockRestore()
    }
    expect(!!prepareVaultImport("原件.md", "A")).toBe(scenario === "用户已重存")
    replaceWithSameContent(file)
    expect(prepareVaultImport("原件.md", "A")).toBeDefined()
  })

  it("已读到用户修改的正文时，版本暂不可读不阻止回流", async () => {
    const { watchVaultFiles, prepareVaultImport } = await import("./obsidian-vault-snapshot")
    const file = path.join(vaultDir, "原件.md")
    fs.writeFileSync(file, "A")
    watchVaultFiles(vaultDir)
    prepareVaultImport("原件.md", "A")!()
    const stub = vi.spyOn(fs, "lstatSync").mockImplementation(() => { throw new Error("文件被占用") })
    try {
      expect(prepareVaultImport("原件.md", "A")).toBeUndefined()
      fs.writeFileSync(file, "B")
      expect(prepareVaultImport("原件.md", "B")).toBeDefined()
    } finally {
      stub.mockRestore()
    }
  })

  it("仅文件权限等元数据变化时不重新导入已确认的正文", async () => {
    const { watchVaultFiles, prepareVaultImport } = await import("./obsidian-vault-snapshot")
    const file = path.join(vaultDir, "原件.md")
    fs.writeFileSync(file, "A")
    watchVaultFiles(vaultDir)
    prepareVaultImport("原件.md", "A")!()
    // 模拟 POSIX chmod，只有 ctime 发生变化，正文和 mtime 不变。
    const stat = fs.lstatSync(file, { bigint: true })
    stat.ctimeNs += 1n
    const stub = vi.spyOn(fs, "lstatSync").mockReturnValueOnce(stat)
    try {
      expect(prepareVaultImport("原件.md", "A")).toBeUndefined()
    } finally {
      stub.mockRestore()
    }
  })

  it("清单提交后版本暂不可读，仍能过滤程序的延迟事件并接收同内容重存", async () => {
    const { memoryStore } = await import("./memory-store")
    const { exportMemoryToObsidianVault } = await import("./obsidian-exporter")
    const { watchVaultFiles, prepareVaultImport, MANIFEST_FILE } = await import("./obsidian-vault-snapshot")
    const item = await memoryStore.addL2Memory({ content: "原件正文", triggerText: "t", sourceConversationId: "c", isPinned: false })
    const dir = path.join(vaultDir, "记忆")
    const name = `${item.id}.md`
    const file = path.join(dir, name)
    fs.mkdirSync(dir)
    watchVaultFiles(dir)
    const stat = fs.lstatSync
    const stub = vi.spyOn(fs, "lstatSync").mockImplementation((target, options) => {
      if (target === file && fs.existsSync(path.join(vaultDir, MANIFEST_FILE))) throw new Error("文件被占用")
      return stat(target, options)
    })
    try {
      expect((await exportMemoryToObsidianVault(vaultDir)).ok).toBe(true)
    } finally {
      stub.mockRestore()
    }
    const text = fs.readFileSync(file, "utf8")
    expect(prepareVaultImport(name, text)).toBeUndefined()
    replaceWithSameContent(file)
    expect(prepareVaultImport(name, text)).toBeDefined()
  })

  it("失败的回流可重试，迟到确认不覆盖新的导出基准", async () => {
    const { watchVaultFiles, prepareVaultSnapshot, prepareVaultImport, forgetVaultFile } = await import("./obsidian-vault-snapshot")
    const dir = path.join(vaultDir, "记忆")
    fs.mkdirSync(dir)
    watchVaultFiles(dir)
    const file = path.join(dir, "React.md")
    fs.writeFileSync(file, "第一次编辑")
    const late = prepareVaultImport("React.md", "第一次编辑")
    expect(late).toBeDefined()
    expect(prepareVaultImport("React.md", "第一次编辑")).toBeDefined()
    const snapshot = prepareVaultSnapshot(dir, new Map([["记忆/React.md", "新导出"]]))!
    fs.writeFileSync(file, "新导出")
    const confirm = snapshot.capture()
    confirm()
    late!()
    expect(prepareVaultImport("React.md", "新导出")).toBeUndefined()
    if (process.platform === "win32" || process.platform === "darwin") {
      expect(prepareVaultImport("react.md", "新导出")).toBeUndefined()
    }
    forgetVaultFile("React.md")
    expect(prepareVaultImport("React.md", "新导出")).toBeDefined()
  })

  it("向量重建未完成时撤销正文，较早的向量结果不能覆盖撤销后的版本", async () => {
    const { memoryStore } = await import("./memory-store")
    const { exportMemoryToObsidianVault } = await import("./obsidian-exporter")
    const { startVaultWatcher } = await import("./obsidian-importer")
    const { addL2MemoryVector, deleteUserMemoryVectors } = await import("../rag/index")
    const item = await memoryStore.addL2Memory({ content: "原文", triggerText: "t", sourceConversationId: "c", isPinned: false })
    expect((await exportMemoryToObsidianVault(vaultDir)).ok).toBe(true)
    const file = path.join(vaultDir, "记忆", `${item.id}.md`)
    const original = fs.readFileSync(file, "utf8")
    const current = async () => (await memoryStore.getAllL2()).find((m) => m.id === item.id)
    let resolve!: (id: string) => void
    const pending = new Promise<string>((done) => { resolve = done })
    vi.mocked(addL2MemoryVector).mockReturnValueOnce(pending).mockResolvedValueOnce("undo-vector")
    startVaultWatcher(vaultDir)
    try {
      fs.writeFileSync(file, original.replaceAll("原文", "修改稿"))
      await expect.poll(() => vi.mocked(addL2MemoryVector).mock.calls.some(([text]) => text === "修改稿"), { timeout: 8000 }).toBe(true)
      expect((await current())?.content).toBe("修改稿")
      fs.writeFileSync(file, original)
      await expect.poll(async () => (await current())?.ragId, { timeout: 8000 }).toBe("undo-vector")
    } finally {
      resolve("late-vector")
    }
    await expect.poll(() => vi.mocked(deleteUserMemoryVectors).mock.calls.flat().flat().includes("late-vector")).toBe(true)
    expect(await current()).toMatchObject({ content: "原文", ragId: "undo-vector", syncStatus: "synced" })
    expect(fs.readFileSync(path.join(electronMock.userDataDir, "memory.json"), "utf8")).toContain("undo-vector")
  }, 24000)

  it.each([false, true])("恢复监听后再次保存离线编辑，防抖期间回滚也能回流（回滚=%s）", async (rollback) => {
    const { memoryStore } = await import("./memory-store")
    const { exportMemoryToObsidianVault } = await import("./obsidian-exporter")
    const { startVaultWatcher, stopVaultWatcher } = await import("./obsidian-importer")
    const item = await memoryStore.addL2Memory({ content: "关机前", triggerText: "t", sourceConversationId: "c", isPinned: false })
    expect((await exportMemoryToObsidianVault(vaultDir)).ok).toBe(true)
    startVaultWatcher(vaultDir)
    stopVaultWatcher()
    const file = path.join(vaultDir, "记忆", `${item.id}.md`)
    const edited = fs.readFileSync(file, "utf8").replaceAll("关机前", "离线编辑")
    fs.writeFileSync(file, edited)
    startVaultWatcher(vaultDir)
    fs.writeFileSync(file, edited)
    if (rollback) {
      // 先让真实保存进入监听器的防抖队列，再模拟清单提交失败。
      await wait(100)
      const rename = fs.renameSync
      const stub = vi.spyOn(fs, "renameSync").mockImplementation((source, target) => {
        if (target === path.join(vaultDir, ".cyrene-export-manifest.json")) throw new Error("清单被占用")
        rename(source, target)
      })
      try {
        expect(await exportMemoryToObsidianVault(vaultDir)).toMatchObject({ ok: false, error: "清单被占用" })
      } finally {
        stub.mockRestore()
      }
      expect(fs.readFileSync(file, "utf8")).toBe(edited)
    }
    await expect.poll(async () => (await memoryStore.getAllL2()).find((m) => m.id === item.id)?.content,
      { timeout: 8000 }).toBe("离线编辑")
    expect(fs.readFileSync(path.join(electronMock.userDataDir, "memory.json"), "utf8")).toContain("离线编辑")
  }, 15000)
})
