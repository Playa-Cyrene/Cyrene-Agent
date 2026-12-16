import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { expect, it, vi } from "vitest";
import { IPC } from "../../shared/ipc-channels";
import { registerMemoryUserToolIpc } from "./memory-user-ipc";
import { loadObsidianVaultConfig, saveObsidianVaultConfig } from "./obsidian-vault-config";

const state = vi.hoisted(() => ({ root: "", choose: vi.fn(), watch: vi.fn() }));
vi.mock("electron", () => ({
  app: { getPath: () => state.root },
  dialog: { showOpenDialog: state.choose },
}));
vi.mock("./obsidian-importer", () => ({ startVaultWatcher: state.watch }));
// 保留真实导出和配置读写，隔离其他 IPC 用到的窗口、工具和后台服务。
vi.mock("../orchestrator/sticker-settings", () => ({}));
vi.mock("../sticker-storage", () => ({}));
vi.mock("../settings-store", () => ({}));
vi.mock("./panel", () => ({}));
vi.mock("../orchestrator/mcp-manager", () => ({}));
vi.mock("../orchestrator/tools/registry/tool-registry", () => ({}));
vi.mock("../settings/settings-facade", () => ({}));
vi.mock("../skills", () => ({}));
vi.mock("../windows/window-state", () => ({}));
vi.mock("../chats/active-conversation-registry", () => ({}));
vi.mock("../chats/chats-store", () => ({}));
vi.mock("./summary-memory-context", () => ({}));
vi.mock("./memory-mode", () => ({}));

it("首次同步遇到同名笔记时保留原绑定和监听，重试成功后才切换", async () => {
  state.root = fs.mkdtempSync(path.join(os.tmpdir(), "cyrene-vault-bind-"));
  try {
    const old = saveObsidianVaultConfig({ vaultPath: "previous", autoSync: true, lastSyncAt: 123 });
    const target = path.join(state.root, "new");
    fs.mkdirSync(target);
    const note = path.join(target, "近况.md");
    fs.writeFileSync(note, "已有笔记");
    state.choose.mockResolvedValue({ canceled: false, filePaths: [target] });
    const handlers = new Map<string, () => unknown>();
    registerMemoryUserToolIpc({
      windowManager: null,
      ipc: { handle: (name, handler) => handlers.set(name, handler), on() {}, removeHandler() {}, dispose() {} },
    });
    const bind = handlers.get(IPC.OBSIDIAN_VAULT_BIND)!;
    expect(await bind()).toMatchObject({ ok: false, error: expect.stringContaining("近况.md") });
    expect(loadObsidianVaultConfig()).toEqual(old);
    expect(state.watch.mock.calls).toEqual([[old.vaultPath]]);
    expect(fs.readFileSync(note, "utf8")).toBe("已有笔记");

    fs.renameSync(note, path.join(target, "独立笔记.md"));
    expect(await bind()).toMatchObject({ ok: true, vaultPath: target, fileCount: 2 });
    expect(loadObsidianVaultConfig()).toMatchObject({ vaultPath: target, autoSync: true });
    expect(loadObsidianVaultConfig().lastSyncAt).toBeGreaterThan(old.lastSyncAt);
    expect(state.watch.mock.calls).toEqual([[old.vaultPath], [target]]);
  } finally {
    fs.rmSync(state.root, { recursive: true, force: true });
  }
});
