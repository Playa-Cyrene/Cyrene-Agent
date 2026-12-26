import { describe, expect, it, vi } from "vitest";
import { ChannelManager } from "./manager";
import type { ChannelAdapter } from "./adapters/base";
import type { ChannelStatus } from "./types";
import type { IncomingMessage } from "./types";

vi.mock("../logger", () => ({ logger: { info: vi.fn() }, LogTag: { Channels: "Channels" } }));

function fakeAdapter(id: string): ChannelAdapter {
  let started = false;
  return {
    id: id as never,
    displayName: id,
    capability: {} as never,
    onMessage: null,
    start: async () => {
      started = true;
    },
    stop: async () => {
      started = false;
    },
    send: async () => ({ ok: true }),
    getStatus: () => ({ enabled: started, phase: started ? "running" : "offline" }),
  };
}

describe("ChannelManager", () => {
  const incoming = { channel: "qq" as const, chatId: "chat", senderId: "user", text: "hello", at: new Date(0) };

  it("停止立即撤销当前轮次，重启后旧回调仍无效且其他渠道不受影响", async () => {
    const mgr = new ChannelManager();
    const qq = fakeAdapter("qq");
    const feishu = fakeAdapter("feishu");
    const dispatch = vi.fn(async () => null);
    mgr.register(qq);
    mgr.register(feishu);
    mgr.setDispatcher(dispatch);
    await mgr.startAll();
    const oldHandler = qq.onMessage!;
    await oldHandler(incoming);
    const signal = (dispatch.mock.calls[0] as unknown as [{ signal: AbortSignal }])[0].signal;
    const stopping = mgr.stopOne("qq");
    expect(signal.aborted).toBe(true);
    expect(mgr.getActivitySignal("feishu")?.aborted).toBe(false);
    await stopping;
    await mgr.startOne("qq");
    await oldHandler(incoming);
    expect(dispatch).toHaveBeenCalledTimes(1);
    await qq.onMessage!(incoming);
    await feishu.onMessage!({ ...incoming, channel: "feishu" });
    expect(dispatch).toHaveBeenCalledTimes(3);
    await mgr.stopAll();
  });

  it("拒绝适配器冒用其他渠道及已撤销的连接消息", async () => {
    const mgr = new ChannelManager();
    const qq = fakeAdapter("qq");
    const dispatch = vi.fn(async () => null);
    mgr.register(qq);
    mgr.setDispatcher(dispatch);
    await mgr.startOne("qq");
    await qq.onMessage!({ ...incoming, channel: "wechat" });
    await qq.onMessage!({ ...incoming, signal: AbortSignal.abort() });
    expect(dispatch).not.toHaveBeenCalled();
    await mgr.stopAll();
  });

  it("启动尚未完成时停止，不会被迟到启动重新启用", async () => {
    const mgr = new ChannelManager();
    const qq = fakeAdapter("qq");
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    qq.start = async () => { started.resolve(); await release.promise; };
    const stop = vi.spyOn(qq, "stop");
    mgr.register(qq);
    const starting = mgr.startOne("qq");
    await started.promise;
    const oldSignal = mgr.getActivitySignal("qq")!;
    const stopping = mgr.stopOne("qq");
    expect(oldSignal.aborted).toBe(true);
    release.resolve();
    await Promise.all([starting, stopping]);
    expect(stop).toHaveBeenCalledOnce();
    expect(qq.onMessage).toBeNull();
    expect(mgr.getActivitySignal("qq")).toBeUndefined();
  });

  it("启动失败也撤销回调并释放部分初始化资源", async () => {
    const mgr = new ChannelManager();
    const qq = fakeAdapter("qq");
    qq.start = async () => { throw new Error("connect failed"); };
    const stop = vi.spyOn(qq, "stop");
    mgr.register(qq);
    await expect(mgr.startOne("qq")).rejects.toThrow("connect failed");
    expect(mgr.getActivitySignal("qq")?.aborted).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
    await mgr.stopAll();
  });

  it("启动失败清理资源后仍显示原始诊断，重试或显式停止清除错误", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("qq");
    let status: ChannelStatus = { enabled: true, phase: "starting" };
    adapter.getStatus = () => status;
    adapter.start = vi.fn(async () => { status = { enabled: true, phase: "error", message: "EADDRINUSE", detail: { port: 6200 } }; throw new Error("EADDRINUSE"); });
    adapter.stop = vi.fn(async () => { status = { enabled: false, phase: "offline", message: "已停止" }; });
    mgr.register(adapter);
    await mgr.startAll();
    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(mgr.getActivitySignal("qq")?.aborted).toBe(true);
    expect(mgr.getAllStatus().qq).toMatchObject({ enabled: true, phase: "error", message: "EADDRINUSE", detail: { port: 6200 } });
    adapter.start = async () => { status = { enabled: true, phase: "running" }; };
    await mgr.startOne("qq");
    expect(mgr.getAllStatus().qq.phase).toBe("running");
    await mgr.stopOne("qq");
    expect(mgr.getAllStatus().qq.phase).toBe("offline");
  });

  it("用户在启动期间停用时不把取消记录为启动错误", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("qq");
    const entered = Promise.withResolvers<void>();
    const failure = Promise.withResolvers<void>();
    adapter.start = async () => { entered.resolve(); return failure.promise; };
    mgr.register(adapter);
    const starting = mgr.startOne("qq");
    const rejected = expect(starting).rejects.toThrow("channel_stopped");
    await entered.promise;
    const stopping = mgr.stopOne("qq");
    failure.reject(new Error("channel_stopped"));
    await rejected;
    await stopping;
    expect(mgr.getAllStatus().qq.phase).toBe("offline");
  });

  it("unregister releases bulk startup before a hung adapter resolves", async () => {
    const manager = new ChannelManager();
    const port = manager.createPluginPort();
    const slow = fakeAdapter("slow");
    const next = fakeAdapter("next");
    let release!: () => void;
    slow.start = () => new Promise<void>(resolve => { release = resolve; });
    slow.stop = vi.fn(async () => {});
    next.start = vi.fn(async () => {});
    port.register(slow);
    manager.register(next);
    const one = port.startOne(slow.id).catch(() => {});
    const all = manager.startAll();
    await Promise.resolve();
    await port.unregister(slow.id);
    await all;
    await one;
    expect(next.start).toHaveBeenCalledOnce();
    expect(slow.stop).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(slow.stop).toHaveBeenCalledOnce());
    await manager.stopAll();
  });
  it.each([true, false])("shares startup between plugin and background (plugin first=%s)", async (pluginFirst) => {
    const manager = new ChannelManager();
    const port = manager.createPluginPort();
    const adapter = fakeAdapter("plugin-test");
    let release!: () => void;
    adapter.start = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    port.register(adapter);
    const first = pluginFirst ? port.startOne(adapter.id) : manager.startAll();
    const second = pluginFirst ? manager.startAll() : port.startOne(adapter.id);
    await Promise.resolve();
    expect(adapter.start).toHaveBeenCalledOnce();
    release();
    await Promise.all([first, second]);
    await manager.stopAll();
  });

  it.each(["unregister", "stopAll"] as const)("stops a late startup after %s without marking it running", async (action) => {
    const manager = new ChannelManager();
    const port = manager.createPluginPort();
    const adapter = fakeAdapter("plugin-test");
    let release!: () => void;
    adapter.start = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    adapter.stop = vi.fn(async () => {});
    port.register(adapter);
    const starting = port.startOne(adapter.id);
    const rejected = expect(starting).rejects.toThrow(/cancelled/);
    await Promise.resolve();
    if (action === "unregister") await port.unregister(adapter.id);
    else await manager.stopAll();
    release();
    await rejected;
    expect(adapter.stop).toHaveBeenCalledOnce();
    if (action === "unregister") expect(manager.has(adapter.id)).toBe(false);
    else {
      adapter.start = vi.fn(async () => {});
      await port.startOne(adapter.id);
      expect(adapter.start).toHaveBeenCalledOnce();
      await manager.stopAll();
    }
  });

  it("does not continue starting further adapters after stopAll", async () => {
    const manager = new ChannelManager();
    const first = fakeAdapter("first");
    const second = fakeAdapter("second");
    let release!: () => void;
    first.start = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    first.stop = vi.fn(async () => {});
    second.start = vi.fn(async () => {});
    manager.register(first);
    manager.register(second);
    const starting = manager.startAll();
    await Promise.resolve();
    await manager.stopAll();
    release();
    await starting;
    expect(first.stop).toHaveBeenCalledOnce();
    expect(second.start).not.toHaveBeenCalled();
  });

  it("shares a failed startup and allows a later retry", async () => {
    const manager = new ChannelManager();
    const adapter = fakeAdapter("plugin-test");
    let reject!: (error: Error) => void;
    adapter.start = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    manager.register(adapter);
    const first = manager.startOne(adapter.id);
    const second = manager.startAll();
    const rejected = expect(first).rejects.toThrow("offline");
    await Promise.resolve();
    reject(new Error("offline"));
    await Promise.all([rejected, second]);
    expect(adapter.start).toHaveBeenCalledOnce();
    adapter.start = vi.fn(async () => {});
    await manager.startOne(adapter.id);
    expect(adapter.start).toHaveBeenCalledOnce();
    await manager.stopAll();
  });

  it("startOne 启动单个 adapter；unregister 先 stop 再移除", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("qq");
    mgr.register(adapter);
    await mgr.startOne("qq" as never);
    expect(mgr.getAdapter("qq" as never)).toBeDefined();
    expect(adapter.getStatus().phase).toBe("running");

    const removed = await mgr.unregister("qq" as never);
    expect(removed).toBe(true);
    expect(mgr.getAdapter("qq" as never)).toBeUndefined();
    expect(adapter.getStatus().phase).toBe("offline");
  });

  it("unregister 不存在的 id 返回 false", async () => {
    const mgr = new ChannelManager();
    expect(await mgr.unregister("nope" as never)).toBe(false);
  });

  it("注销与启动竞争时不会留下已经脱离注册表的连接", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("qq");
    const start = vi.spyOn(adapter, "start");
    mgr.register(adapter);
    await mgr.startOne("qq");
    await Promise.all([mgr.unregister("qq"), mgr.startOne("qq")]);
    expect(start).toHaveBeenCalledOnce();
    expect(mgr.has("qq")).toBe(false);
    expect(mgr.getActivitySignal("qq")).toBeUndefined();
    expect(adapter.getStatus().phase).toBe("offline");
  });

  it("适配器停止抛错仍完成注销，允许插件重新注册", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("qq");
    mgr.register(adapter);
    await mgr.startOne("qq");
    const signal = mgr.getActivitySignal("qq")!;
    adapter.stop = async () => { throw new Error("broken transport"); };
    expect(await mgr.unregister("qq")).toBe(true);
    expect(signal.aborted).toBe(true);
    expect(adapter.onMessage).toBeNull();
    expect(mgr.has("qq")).toBe(false);
    expect(() => mgr.register(fakeAdapter("qq"))).not.toThrow();
  });

  it("并发注销的迟到清理不能删除同 id 的新适配器", async () => {
    const mgr = new ChannelManager();
    mgr.register(fakeAdapter("qq"));
    await mgr.startOne("qq");
    const first = mgr.unregister("qq");
    const second = mgr.unregister("qq");
    await first;
    const replacement = fakeAdapter("qq");
    mgr.register(replacement);
    await second;
    await mgr.startOne("qq");
    expect(mgr.getAdapter("qq")).toBe(replacement);
    expect(replacement.getStatus().phase).toBe("running");
    await mgr.stopAll();
  });

  it("startAll 跳过已启动的 adapter（避免渠道插件双启动）", async () => {
    const mgr = new ChannelManager();
    let startCount = 0;
    const adapter = fakeAdapter("qq");
    const origStart = adapter.start;
    adapter.start = async () => {
      startCount += 1;
      await origStart();
    };
    mgr.register(adapter);
    await mgr.startOne("qq" as never);
    await mgr.startAll();
    expect(startCount).toBe(1);
  });

  it("拒绝重复 id，避免覆盖已启动 adapter 后留下错误状态", async () => {
    const mgr = new ChannelManager();
    const first = fakeAdapter("feishu");
    const second = fakeAdapter("feishu");
    mgr.register(first);
    await mgr.startOne("feishu" as never);
    expect(() => mgr.register(second)).toThrow(/禁止覆盖/);
    expect(mgr.getAdapter("feishu" as never)).toBe(first);
    expect(second.getStatus().phase).toBe("offline");
  });

  it("startOne 对已启动 adapter 幂等", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("qq");
    let starts = 0;
    const original = adapter.start;
    adapter.start = async () => { starts += 1; await original(); };
    mgr.register(adapter);
    await mgr.startOne("qq" as never);
    await mgr.startOne("qq" as never);
    expect(starts).toBe(1);
  });

  it("只委托入站处理，不重复发送 dispatcher 返回的消息", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("qq");
    const send = vi.spyOn(adapter, "send");
    mgr.register(adapter);
    mgr.setDispatcher(async () => ({
      channel: "qq",
      targetId: "chat-1",
      parts: [{ kind: "text", text: "已由 dispatcher 发送" }],
    }));
    await mgr.startOne("qq" as never);

    await adapter.onMessage?.({
      channel: "qq",
      chatId: "chat-1",
      senderId: "user-1",
      text: "你好",
      at: new Date(0),
    });

    expect(send).not.toHaveBeenCalled();
  });
});

describe("ChannelManager 宿主身份边界", () => {
  it.each(["qq", "qqbot"])("即使空槽也拒绝普通插件管理保留身份 %s", async (id) => {
    const mgr = new ChannelManager();
    const plugins = mgr.createPluginPort();
    const adapter = fakeAdapter(id);
    expect(() => plugins.register(adapter)).toThrow(/宿主保留身份/);
    await expect(plugins.startOne(adapter.id)).rejects.toThrow(/宿主保留身份/);
    await expect(plugins.unregister(adapter.id)).rejects.toThrow(/宿主保留身份/);
    expect(mgr.has(adapter.id)).toBe(false);

    // 宿主仍能正常注册、启动、停止既有普通 QQ/官方 QQ。
    mgr.register(adapter);
    await mgr.startOne(adapter.id);
    await expect(plugins.unregister(adapter.id)).rejects.toThrow(/宿主保留身份/);
    expect(mgr.getAdapter(adapter.id)).toBe(adapter);
    expect(adapter.getStatus().phase).toBe("running");
    expect(await mgr.unregister(adapter.id)).toBe(true);
  });

  it("注册归属由端口持有，另一端口或宿主单项操作不能注销它", async () => {
    const mgr = new ChannelManager();
    const first = mgr.createPluginPort();
    const other = mgr.createPluginPort();
    const adapter = fakeAdapter("custom-plugin");
    first.register(adapter);
    await first.startOne(adapter.id);
    await expect(other.startOne(adapter.id)).rejects.toThrow(/不属于/);
    await expect(other.unregister(adapter.id)).rejects.toThrow(/不属于/);
    await expect(mgr.unregister(adapter.id)).rejects.toThrow(/不属于/);
    expect(mgr.getAdapter(adapter.id)).toBe(adapter);
    // 全局启停仍覆盖插件渠道，且不改变归属。
    await mgr.stopAll();
    await mgr.startAll();
    expect(adapter.getStatus().phase).toBe("running");
    expect(await first.unregister(adapter.id)).toBe(true);
    expect(await first.unregister(adapter.id)).toBe(false);
  });

  it("普通插件不能注销由宿主注册的非 QQ 渠道", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("feishu");
    mgr.register(adapter);
    await expect(mgr.createPluginPort().unregister(adapter.id)).rejects.toThrow(/不属于/);
    expect(mgr.getAdapter(adapter.id)).toBe(adapter);
  });

  it("拒绝入站渠道冒充，但保留合法消息中的 mentions/reply", async () => {
    const mgr = new ChannelManager();
    const plugins = mgr.createPluginPort();
    const adapter = fakeAdapter("custom-plugin");
    const dispatch = vi.fn(async () => null);
    plugins.register(adapter);
    mgr.setDispatcher(dispatch);
    await plugins.startOne(adapter.id);
    const message = {
      channel: adapter.id,
      chatType: "group" as const,
      chatId: "group-1",
      senderId: "sender-1",
      text: "你好",
      mentions: [{ userId: "bot-1", isBot: true }],
      reply: { messageId: "message-0", text: "原消息" },
      at: new Date(0),
    };
    await adapter.onMessage?.({ ...message, channel: "qq" });
    expect(dispatch).not.toHaveBeenCalled();
    await adapter.onMessage?.(message);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ ...message, signal: expect.any(AbortSignal) });
  });

  it("注销后保存的旧回调不能向同 ID 的新实例注入消息", async () => {
    const mgr = new ChannelManager();
    const adapter = fakeAdapter("qq");
    const dispatch = vi.fn(async () => null);
    mgr.register(adapter);
    mgr.setDispatcher(dispatch);
    await mgr.startOne(adapter.id);
    const oldHandler = adapter.onMessage!;
    await mgr.unregister(adapter.id);
    expect(adapter.onMessage).toBeNull();
    mgr.register(fakeAdapter("qq"));
    await oldHandler({ channel: "qq", chatId: "1", senderId: "1", text: "late", at: new Date(0) });
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe("ordinary restart preservation", () => {
  it("keeps an active managed route running while restarting other channels, then fully stops at shutdown", async () => {
    const mgr = new ChannelManager();
    const qq = fakeAdapter("qq"), wechat = fakeAdapter("wechat");
    const qqStart = vi.spyOn(qq, "start"), qqStop = vi.spyOn(qq, "stop");
    const wxStart = vi.spyOn(wechat, "start"), wxStop = vi.spyOn(wechat, "stop");
    mgr.register(wechat); mgr.register(qq); await mgr.startAll();
    await mgr.restartAll(id => id === "qq");
    expect(qqStart).toHaveBeenCalledTimes(1); expect(qqStop).not.toHaveBeenCalled();
    expect(qq.getStatus().phase).toBe("running");
    expect(wxStart).toHaveBeenCalledTimes(2); expect(wxStop).toHaveBeenCalledTimes(1);
    await mgr.stopAll();
    expect(qqStop).toHaveBeenCalledTimes(1); expect(wxStop).toHaveBeenCalledTimes(2);
  });

  it("keeps the live QQ handler while revoking restarted and fully stopped handler leases", async () => {
    const mgr = new ChannelManager();
    const qq = fakeAdapter("qq"), wechat = fakeAdapter("wechat");
    const dispatch = vi.fn(async () => null);
    const inbound = (channel: typeof qq.id, text: string): IncomingMessage => ({
      channel, chatId: "1", senderId: "1", text, at: new Date(0),
    });
    mgr.register(qq); mgr.register(wechat); mgr.setDispatcher(dispatch);
    await mgr.startAll();
    const currentQq = qq.onMessage!, oldWechat = wechat.onMessage!;
    await mgr.restartAll(id => id === "qq");
    expect(qq.onMessage).toBe(currentQq);
    expect(wechat.onMessage).not.toBe(oldWechat);
    await oldWechat(inbound("wechat", "retired callback"));
    await currentQq(inbound("qq", "preserved callback"));
    const currentWechat = wechat.onMessage!;
    await currentWechat(inbound("wechat", "new callback"));
    expect(dispatch.mock.calls).toEqual([
      [{ ...inbound("qq", "preserved callback"), signal: expect.any(AbortSignal) }],
      [{ ...inbound("wechat", "new callback"), signal: expect.any(AbortSignal) }],
    ]);
    await mgr.stopAll();
    await currentQq(inbound("qq", "after shutdown"));
    await currentWechat(inbound("wechat", "after shutdown"));
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it("does not silently start a preserved route that has not started", async () => {
    const mgr = new ChannelManager(); const qq = fakeAdapter("qq"), wechat = fakeAdapter("wechat");
    const start = vi.spyOn(qq, "start"), stop = vi.spyOn(qq, "stop");
    mgr.register(qq); mgr.register(wechat);
    await mgr.restartAll(id => id === "qq");
    expect(start).not.toHaveBeenCalled(); expect(stop).not.toHaveBeenCalled();
    expect(wechat.getStatus().phase).toBe("running");
  });

  it("retains legacy all-stop-then-all-start ordering", async () => {
    const mgr = new ChannelManager(); const events: string[] = [];
    for (const id of ["wechat", "qq", "qqbot"]) {
      const adapter = fakeAdapter(id);
      adapter.start = async () => { events.push(`start:${id}`); };
      adapter.stop = async () => { events.push(`stop:${id}`); };
      mgr.register(adapter);
    }
    await mgr.startAll(); events.length = 0; await mgr.restartAll();
    expect(events).toEqual(["stop:wechat", "stop:qq", "stop:qqbot", "start:wechat", "start:qq", "start:qqbot"]);
  });

  it("rechecks preservation after another stop yields and uses a fresh lease only when still owned", async () => {
    const mgr = new ChannelManager(); const qq = fakeAdapter("qq"), wechat = fakeAdapter("wechat");
    let managed = false;
    wechat.stop = async () => { managed = true; };
    wechat.start = async () => { managed = false; };
    const qqStart = vi.spyOn(qq, "start"), qqStop = vi.spyOn(qq, "stop");
    const dispatch = vi.fn(async () => null);
    mgr.setDispatcher(dispatch); mgr.register(wechat); mgr.register(qq); await mgr.startAll();
    const old = qq.onMessage;
    const restarting = mgr.restartAll(id => id === "qq" && managed);
    expect(mgr.hasLiveDispatcher(qq)).toBe(false);
    await restarting;
    expect(qqStop).not.toHaveBeenCalled(); expect(qqStart).toHaveBeenCalledTimes(1);
    expect(mgr.hasLiveDispatcher(qq)).toBe(true);
    expect(qq.onMessage).not.toBe(old);
    await mgr.stopAll();
  });

  it("revokes later ordinary channels before the first asynchronous stop without detaching a preserved route", async () => {
    const mgr = new ChannelManager();
    const first = fakeAdapter("wechat"), later = fakeAdapter("qqbot"), managed = fakeAdapter("qq");
    mgr.setDispatcher(async () => null);
    for (const a of [first, later, managed]) mgr.register(a);
    await mgr.startAll();
    const initial = managed.onMessage;
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    vi.spyOn(first, "stop").mockImplementationOnce(async () => { entered.resolve(); await release.promise; });
    const laterStop = vi.spyOn(later, "stop");
    const restarting = mgr.restartAll(id => id === "qq");
    try {
      await entered.promise;
      expect(laterStop).not.toHaveBeenCalled();
      expect(mgr.hasLiveDispatcher(first)).toBe(false);
      expect(mgr.hasLiveDispatcher(later)).toBe(false);
      expect(mgr.hasLiveDispatcher(managed)).toBe(true);
      expect(managed.onMessage).toBe(initial);
    } finally { release.resolve(); await restarting; }
    expect(laterStop).toHaveBeenCalledOnce();
    expect(mgr.hasLiveDispatcher(later)).toBe(true); // normal restart acquired a new connection lease
    await mgr.stopAll();
  });
});
