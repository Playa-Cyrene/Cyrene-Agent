import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IPC } from "../../shared/ipc-channels";
import type { IpcScope } from "../application/ipc-scope";
import { initializeChannels, shutdownChannels } from "./init";
import { ILinkBotAdapter, loadCredentials } from "./adapters/wechat/ilink-bot-adapter";
import { fetchQrCode, pollQrStatus } from "./adapters/wechat/ilink-protocol-client";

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
vi.mock("./manager", () => ({
  channelManager: { setDispatcher: vi.fn(), register: vi.fn(), stopAll: vi.fn() },
}));
vi.mock("./inbound-server", () => ({ stopInboundServer: vi.fn() }));

const handlers = new Map<string, () => Promise<unknown>>();
const invoke = (channel: string) => handlers.get(channel)!();
const confirmed = (bot: string) => ({ status: "confirmed" as const, bot_token: "fixture", ilink_bot_id: bot });

beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), "cyrene-wechat-qr-"));
  send.mockClear();
  vi.mocked(fetchQrCode).mockReset().mockResolvedValue({ qrcode: "ticket", qrcode_img_content: "fixture" });
  vi.mocked(pollQrStatus).mockReset();
  handlers.clear();
  const ipc = { handle: (name, handler) => handlers.set(name, async () => handler(null)) } satisfies Pick<IpcScope, "handle">;
  initializeChannels({ ipc: ipc as IpcScope, handleIncoming: vi.fn(), reloadDispatcherSettings: vi.fn() });
  vi.spyOn(ILinkBotAdapter.prototype, "stop").mockResolvedValue();
  vi.spyOn(ILinkBotAdapter.prototype, "start").mockResolvedValue();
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
      await login.mock.results.at(-1)!.value;
    }
    late.resolve(confirmed("obsolete"));
    await Promise.allSettled([previous]);
    expect((await loadCredentials())?.ilinkBotId).toBe(action === "cancel" ? undefined : "current");
  }
  expect(ILinkBotAdapter.prototype.start).toHaveBeenCalledTimes(1);
  expect(send.mock.calls.filter(([channel]) => channel === IPC.CHANNELS_WECHAT_LOGIN_DONE))
    .toEqual([[IPC.CHANNELS_WECHAT_LOGIN_DONE, { ok: true, botId: "current" }]]);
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

it("已确认扫码正在切换连接时取消，仍完成切换并抑制已关闭弹窗的成功通知", async () => {
  const stopping = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  vi.mocked(ILinkBotAdapter.prototype.stop).mockImplementationOnce(() => {
    stopping.resolve();
    return stopped.promise;
  });
  vi.mocked(pollQrStatus).mockResolvedValueOnce(confirmed("accepted"));
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
  await stopping.promise;
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_CANCEL);
  stopped.resolve();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(ILinkBotAdapter.prototype.start).toHaveBeenCalledTimes(1);
  expect(send.mock.calls.filter(([name]) => name === IPC.CHANNELS_WECHAT_LOGIN_DONE)).toEqual([]);
});

it("切换微信账号期间注销，最后一次连接操作为注销", async () => {
  const stopping = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  const changes: string[] = [];
  vi.mocked(ILinkBotAdapter.prototype.stop).mockImplementationOnce(() => {
    stopping.resolve();
    return stopped.promise;
  });
  vi.mocked(ILinkBotAdapter.prototype.start).mockImplementation(async () => { changes.push("start"); });
  vi.spyOn(ILinkBotAdapter.prototype, "logout").mockImplementation(async () => { changes.push("logout"); });
  vi.mocked(pollQrStatus).mockResolvedValueOnce(confirmed("accepted"));
  await invoke(IPC.CHANNELS_WECHAT_LOGIN_START);
  await stopping.promise;
  const logout = invoke(IPC.CHANNELS_WECHAT_LOGOUT);
  stopped.resolve();
  await logout;
  expect(changes).toEqual(["start", "logout"]);
  expect(send.mock.calls.filter(([name]) => name === IPC.CHANNELS_WECHAT_LOGIN_DONE)).toEqual([]);
});
