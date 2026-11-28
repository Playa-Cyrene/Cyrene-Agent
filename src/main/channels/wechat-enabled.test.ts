import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { IPC } from "../../shared/ipc-channels";
import { initializeChannels, startChannels, shutdownChannels } from "./init";
import { ILinkClient, type WeixinMessage } from "./adapters/wechat/ilink-protocol-client";
import type { IpcScope } from "../application/ipc-scope";

let userData: string;
const notifyWindow = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  app: { getPath: () => userData, isReady: () => false, getName: () => "test" },
  BrowserWindow: { getFocusedWindow: () => ({ webContents: { send: notifyWindow } }), getAllWindows: () => [] },
}));
vi.mock("./adapters/wechat/ilink-protocol-client", async (original) => ({
  ...await original<typeof import("./adapters/wechat/ilink-protocol-client")>(),
  fetchQrCode: async () => ({ qrcode: "ticket", qrcode_img_content: "fixture" }),
  pollQrStatus: async () => ({ status: "confirmed", bot_token: "new-fixture", ilink_bot_id: "new-bot" }),
}));
vi.mock("./inbound-server", () => ({ startInboundServer: async () => ({ port: 0 }), stopInboundServer: vi.fn() }));
vi.mock("./adapters/feishu", () => ({ FeishuAdapter: class { id = "feishu"; start() {} stop() {} getStatus() { return {}; } } }));
vi.mock("./adapters/qq/napcat-adapter", () => ({ NapCatAdapter: class { id = "qq"; start() {} stop() {} getStatus() { return {}; } } }));
vi.mock("./adapters/qqbot/qqbot-adapter", () => ({ QqBotAdapter: class { id = "qqbot"; start() {} stop() {} getStatus() { return {}; } } }));

it("已登录的微信仅在启用后轮询，关闭再开启时丢弃旧轮询的回包", async () => {
  userData = mkdtempSync(path.join(tmpdir(), "cyrene-wechat-enabled-"));
  mkdirSync(path.join(userData, "weixin"));
  writeFileSync(path.join(userData, "weixin", "credentials.json"), JSON.stringify({ botToken: "fixture", ilinkBotId: "bot" }));
  const handlers = new Map<string, (...args: any[]) => any>();
  const ipc = { handle: (name, handler) => handlers.set(name, handler) } as Pick<IpcScope, "handle">;
  const invoke = (name: string, patch?: unknown) => handlers.get(name)!(null, patch);
  const incoming = vi.fn(async () => null);
  type Batch = Awaited<ReturnType<ILinkClient["getUpdates"]>>;
  const polls: { signal?: AbortSignal; finish: (batch: Batch) => void }[] = [];
  let closing = false;
  const poll = vi.spyOn(ILinkClient.prototype, "getUpdates").mockImplementation((_buf, signal) =>
    new Promise((finish) => {
      polls.push({ signal, finish });
      signal?.addEventListener("abort", () => { if (closing) finish({ messages: [], buf: "" }); }, { once: true });
    }));
  const msg: WeixinMessage = { msgId: "late", fromUserId: "user", toUserId: "bot", msgType: 1, content: "late", items: [], contextToken: "ctx", raw: {} };
  try {
    initializeChannels({ ipc: ipc as IpcScope, handleIncoming: incoming, reloadDispatcherSettings: vi.fn() });
    await startChannels();
    expect(poll).not.toHaveBeenCalled();
    expect(await invoke(IPC.CHANNELS_WECHAT_LOGIN_RESULT)).toMatchObject({ loggedIn: true, connected: false });
    await invoke(IPC.CHANNELS_RESTART);
    await invoke(IPC.CHANNELS_WECHAT_INSTALL);
    await invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
    await vi.waitFor(() => expect(notifyWindow).toHaveBeenCalledWith(
      IPC.CHANNELS_WECHAT_LOGIN_DONE, { ok: true, botId: "new-bot" },
    ));
    expect(poll).not.toHaveBeenCalled();

    await invoke(IPC.CHANNELS_SAVE_CONFIG, { wechat: { enabled: true } });
    expect(polls).toHaveLength(1);
    const stopping = invoke(IPC.CHANNELS_SAVE_CONFIG, { wechat: { enabled: false } });
    expect(polls[0].signal?.aborted).toBe(true);
    await invoke(IPC.CHANNELS_SAVE_CONFIG, { wechat: { enabled: true } });
    expect(polls).toHaveLength(2);
    polls[0].finish({ messages: [msg], buf: "" });
    await stopping;
    expect(incoming).not.toHaveBeenCalled();
    expect(await invoke(IPC.CHANNELS_WECHAT_LOGIN_RESULT)).toMatchObject({ loggedIn: true, connected: true });
    polls[1].finish({ messages: [{ ...msg, msgId: "current" }], buf: "" });
    await vi.waitFor(() => expect(incoming).toHaveBeenCalledWith(expect.objectContaining({ messageId: "current" })));
    expect(incoming).toHaveBeenCalledTimes(1);
  } finally {
    closing = true;
    await shutdownChannels();
    poll.mockRestore();
    rmSync(userData, { recursive: true, force: true });
  }
});
