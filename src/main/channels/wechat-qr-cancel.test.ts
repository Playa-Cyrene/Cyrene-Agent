import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IPC } from "../../shared/ipc-channels";
import type { IpcScope } from "../application/ipc-scope";
import { initializeChannels, shutdownChannels, startChannels } from "./init";
import { ILinkBotAdapter, loadCredentials } from "./adapters/wechat/ilink-bot-adapter";
import { fetchQrCode, ILinkClient, pollQrStatus } from "./adapters/wechat/ilink-protocol-client";
import { saveChannelsSettings } from "./settings-store";
import { ChannelManager, channelManager } from "./manager";

const send = vi.hoisted(() => vi.fn());
let userData: string;
vi.mock("electron", () => ({
  app: { getPath: () => userData, isReady: () => false, getName: () => "test" },
  BrowserWindow: { getFocusedWindow: () => ({ webContents: { send } }), getAllWindows: () => [] },
}));
vi.mock("./adapters/wechat/ilink-protocol-client", async (original) => ({
  ...await original<typeof import("./adapters/wechat/ilink-protocol-client")>(),
  fetchQrCode: vi.fn(),
  pollQrStatus: vi.fn(),
}));
vi.mock("./adapters/wechat/qr", () => ({ createQrDataUrl: async (value: string) => value }));
vi.mock("./manager", async (original) => ({
  ...await original<typeof import("./manager")>(),
  channelManager: { setDispatcher: vi.fn(), register: vi.fn(), getAllStatus: vi.fn(() => ({})), startOne: vi.fn(), stopOne: vi.fn(), startAll: vi.fn(), stopAll: vi.fn() },
}));
vi.mock("./inbound-server", () => ({ startInboundServer: vi.fn().mockResolvedValue({ port: 0 }), stopInboundServer: vi.fn() }));

const polling = ILinkBotAdapter.prototype as unknown as { startPolling(): Promise<void>; stopPolling(): Promise<void> };
const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
const sender = Object.assign(new EventEmitter(), { id: 17, send, isDestroyed: () => false });
const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender }, ...args);
const confirmed = (bot: string) => ({ status: "confirmed" as const, bot_token: "fixture", ilink_bot_id: bot });

beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), "cyrene-wechat-qr-"));
  saveChannelsSettings({ wechat: { enabled: true } });
  send.mockClear();
  vi.mocked(channelManager.stopAll).mockClear();
  vi.mocked(fetchQrCode).mockReset().mockResolvedValue({ qrcode: "ticket", qrcode_img_content: "fixture" });
  vi.mocked(pollQrStatus).mockReset();
  vi.mocked(channelManager.register).mockClear();
  handlers.clear();
  const ipc = { handle: (name, handler) => handlers.set(name, async (...args) => handler(...args)) } satisfies Pick<IpcScope, "handle">;
  initializeChannels({ ipc: ipc as IpcScope, handleIncoming: vi.fn(), reloadDispatcherSettings: vi.fn() });
  vi.spyOn(ILinkClient.prototype, "getUpdates").mockImplementation((_buf, signal) =>
    new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason), { once: true })));
  vi.spyOn(polling, "stopPolling").mockResolvedValue();
  vi.spyOn(polling, "startPolling").mockResolvedValue();
});

afterEach(async () => {
  await shutdownChannels();
  vi.restoreAllMocks();
  rmSync(userData, { recursive: true, force: true });
});

it("取消或重新扫码后，晚到的确认都不能写入旧凭证、重启或通知成功", async () => {
  const login = vi.spyOn(ILinkBotAdapter.prototype, "login");
  for (const action of ["cancel", "replace"]) {
    const late = Promise.withResolvers<Awaited<ReturnType<typeof pollQrStatus>>>();
    vi.mocked(pollQrStatus).mockReturnValueOnce(late.promise);
    await invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
    const previous = login.mock.results.at(-1)!.value;
    if (action === "cancel") {
      await invoke(IPC.CHANNELS_WECHAT_LOGIN_CANCEL);
    } else {
      vi.mocked(pollQrStatus).mockResolvedValueOnce(confirmed("current"));
      await invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
      await vi.waitFor(() => expect(send).toHaveBeenCalledWith(IPC.CHANNELS_WECHAT_LOGIN_DONE, { ok: true, botId: "current" }));
    }
    late.resolve(confirmed("obsolete"));
    await Promise.allSettled([previous]);
    expect((await loadCredentials())?.ilinkBotId).toBe(action === "cancel" ? undefined : "current");
  }
  await vi.waitFor(() => expect(send.mock.calls.filter(([channel]) => channel === IPC.CHANNELS_WECHAT_LOGIN_DONE))
    .toEqual([[IPC.CHANNELS_WECHAT_LOGIN_DONE, { ok: true, botId: "current" }]]));
  expect(ILinkClient.prototype.getUpdates).toHaveBeenCalledTimes(1);
});

it("获取二维码期间取消，旧请求不会再显示二维码或开始登录轮询", async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof fetchQrCode>>>();
  const entered = Promise.withResolvers<void>();
  vi.mocked(fetchQrCode).mockImplementationOnce(() => { entered.resolve(); return pending.promise; });
  vi.mocked(pollQrStatus).mockResolvedValueOnce({ status: "expired" });
  const starting = invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
  await entered.promise;
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_CANCEL);
  pending.resolve({ qrcode: "old", qrcode_img_content: "old-qr" });
  await starting;
  expect(send).not.toHaveBeenCalled();
  expect(pollQrStatus).not.toHaveBeenCalled();
});

it.each(["cancel", "window-destroyed"])("连接切换期间放弃扫码，继续使用原账号（%s）", async (action) => {
  const previous = { botToken: "old-test", ilinkBotId: "old-account", baseUrl: "https://example.invalid", ilinkUserId: "user" };
  mkdirSync(path.join(userData, "weixin"));
  writeFileSync(path.join(userData, "weixin", "credentials.json"), JSON.stringify(previous));
  const adapter = vi.mocked(channelManager.register).mock.calls.map(([item]) => item).find(item => item.id === "wechat") as ILinkBotAdapter;
  vi.mocked(polling.startPolling).mockRestore();
  const active: string[] = [];
  vi.spyOn(ILinkClient.prototype, "getUpdates").mockImplementation((_buf, signal) => {
    active.push(adapter.currentCredentials!.ilinkBotId);
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason), { once: true }));
  });
  await adapter.start();
  const confirmation = vi.spyOn(adapter, "confirmLogin");
  const stopping = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vi.mocked(polling.stopPolling).mockRestore();
  const stop = polling.stopPolling;
  vi.spyOn(polling, "stopPolling").mockImplementationOnce(async function (this: typeof polling) {
    await stop.call(this);
    stopping.resolve();
    await release.promise;
  });
  vi.mocked(pollQrStatus).mockResolvedValueOnce(confirmed("unapproved"));
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_START, "candidate");
  await stopping.promise;
  try {
    if (action === "cancel") expect(await invoke(IPC.CHANNELS_WECHAT_LOGIN_CANCEL, "candidate")).toEqual({ ok: true });
    else sender.emit("destroyed");
  } finally {
    release.resolve();
  }
  await expect(confirmation.mock.results[0].value).rejects.toThrow();
  expect(adapter.getStatus().phase).toBe("running");
  expect(await loadCredentials()).toEqual(previous);
  expect(active).toEqual(["old-account", "old-account"]);
  expect(send.mock.calls.filter(([name]) => name === IPC.CHANNELS_WECHAT_LOGIN_DONE)).toEqual([]);
  await adapter.stop();
});

it("旧取消不能终止新扫码，提交完成后取消返回已连接的账号", async () => {
  const scan = Promise.withResolvers<Awaited<ReturnType<typeof pollQrStatus>>>();
  vi.mocked(pollQrStatus).mockReturnValueOnce(scan.promise);
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_START, "new");
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_CANCEL, "old");
  scan.resolve(confirmed("new-account"));
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(IPC.CHANNELS_WECHAT_LOGIN_DONE, { ok: true, botId: "new-account", attemptId: "new" }));
  expect(await invoke(IPC.CHANNELS_WECHAT_LOGIN_CANCEL, "new")).toEqual({ ok: false, connected: true, botId: "new-account" });
  expect((await loadCredentials())?.ilinkBotId).toBe("new-account");

  const next = Promise.withResolvers<Awaited<ReturnType<typeof pollQrStatus>>>();
  vi.mocked(pollQrStatus).mockReturnValueOnce(next.promise);
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_START, "next");
  expect(await invoke(IPC.CHANNELS_WECHAT_LOGIN_CANCEL, "new")).toEqual({ ok: false, connected: true, botId: "new-account" });
  next.resolve(confirmed("next-account"));
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(IPC.CHANNELS_WECHAT_LOGIN_DONE, { ok: true, botId: "next-account", attemptId: "next" }));
});

it("切换微信账号期间注销，最后一次连接操作为注销", async () => {
  const stopping = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  const changes: string[] = [];
  vi.mocked(polling.stopPolling).mockImplementationOnce(() => {
    stopping.resolve();
    return stopped.promise;
  });
  vi.mocked(polling.startPolling).mockImplementation(async () => { changes.push("start"); });
  vi.mocked(polling.stopPolling).mockImplementationOnce(async () => { changes.push("logout"); });
  vi.mocked(pollQrStatus).mockResolvedValueOnce(confirmed("accepted"));
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
  await stopping.promise;
  const logout = invoke(IPC.CHANNELS_WECHAT_LOGOUT);
  stopped.resolve();
  await logout;
  expect(changes).toEqual(["logout"]);
  expect(await loadCredentials()).toBeNull();
  expect(send.mock.calls.filter(([name]) => name === IPC.CHANNELS_WECHAT_LOGIN_DONE)).toEqual([]);
});

it("其他渠道仍在启动时，退出立即进入管理器的取消流程", async () => {
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const manager = new ChannelManager();
  const slow = vi.mocked(channelManager.register).mock.calls.map(([item]) => item)
    .find(item => item.id === "feishu")!;
  vi.spyOn(slow, "start").mockImplementationOnce(async () => {
    entered.resolve();
    await gate.promise;
  });
  const stop = vi.spyOn(slow, "stop").mockResolvedValue();
  manager.register(slow);
  vi.mocked(channelManager.startAll).mockImplementationOnce(() => manager.startAll());
  vi.mocked(channelManager.stopAll).mockImplementationOnce(() => manager.stopAll());
  const starting = startChannels();
  await entered.promise;
  const closing = shutdownChannels();
  await new Promise<void>(resolve => setImmediate(resolve));
  const cancelledWhileStarting = vi.mocked(channelManager.stopAll).mock.calls.length;
  gate.resolve();
  await Promise.all([starting, closing]);
  expect(cancelledWhileStarting).toBe(1);
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

it.each([false, true])("先扫码连接，再退出时能停止唯一一个轮询（全局启动过：%s）", async (startAll) => {
  vi.mocked(polling.startPolling).mockRestore();
  vi.mocked(polling.stopPolling).mockRestore();
  const connected = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  vi.spyOn(ILinkClient.prototype, "getUpdates").mockImplementation((_buf, signal) => {
    if (!signal) throw new Error("Expected a cancellable poll");
    signals.push(signal);
    connected.resolve();
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  const manager = new ChannelManager();
  const wechat = vi.mocked(channelManager.register).mock.calls.map(([item]) => item)
    .find(item => item.id === "wechat")!;
  manager.register(wechat);
  vi.mocked(channelManager.startOne).mockImplementationOnce((id) => manager.startOne(id));
  vi.mocked(pollQrStatus).mockResolvedValueOnce(confirmed("accepted"));
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
  await connected.promise;
  vi.mocked(channelManager.stopAll).mockImplementationOnce(() => manager.stopAll());
  if (startAll) {
    vi.mocked(channelManager.startAll).mockImplementationOnce(() => manager.startAll());
    await startChannels();
  }
  await shutdownChannels();
  expect(signals).toHaveLength(1);
  expect(signals[0].aborted).toBe(true);
});

it("已确认的扫码在等待管理器时注销，不会在注销后重开连接", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vi.mocked(channelManager.startOne).mockImplementationOnce(async () => {
    entered.resolve();
    await release.promise;
  });
  vi.mocked(pollQrStatus).mockResolvedValueOnce(confirmed("accepted"));
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
  await entered.promise;
  await invoke(IPC.CHANNELS_WECHAT_LOGOUT);
  expect(await loadCredentials()).toBeNull();
  const reconnect = vi.spyOn(ILinkBotAdapter.prototype, "confirmLogin");
  release.resolve();
  await new Promise<void>(resolve => setImmediate(resolve));
  await reconnect.mock.results[0]?.value;
  expect(polling.startPolling).not.toHaveBeenCalled();
});
