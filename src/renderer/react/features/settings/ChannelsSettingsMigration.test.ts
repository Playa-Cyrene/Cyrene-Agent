// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceSettingsPage } from "./AppearanceSettingsPage";

vi.mock("./ModelSettingsPanel", () => ({ ModelSettingsPanel: () => null }));
vi.mock("./McpSettingsPanel", () => ({ McpSettingsPanel: () => null }));
vi.mock("@lobehub/icons", () => ({ MCP: () => null }));
// ChannelsSettingsPanel 的飞书品牌图标来自 @lobehub/ui/icons，
// 其入口会连带加载浏览器端图标资产（同 @lobehub/icons）；
// 桩组件保留 aria-label，图标标注类断言才能找到飞书条目
vi.mock("@lobehub/ui/icons", () => ({
  Lark: { Color: (props: { "aria-label"?: string }) => createElement("span", { role: "img", "aria-label": props["aria-label"] }) },
}));

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
});

const roots: Root[] = [];

async function renderSettings() {
  function Harness() {
    const [section, setSection] = useState("appearance");
    return createElement(AppearanceSettingsPage, {
      section: section as never,
      onSelectSection: setSection as never,
      onBackToWorkspace: () => {},
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => { root.render(createElement(Harness)); });
  return host;
}

function buttonByText(host: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim() === text);
}

async function openWechatSettings(cancel: (id?: string) => Promise<{ ok: boolean; connected?: boolean; botId?: string }>) {
  let emitQr = (_url: string, _id?: string) => {};
  let emitDone = (_result: { ok: boolean; botId?: string; attemptId?: string }) => {};
  const start = vi.fn(async (_id?: string) => ({ ok: true }));
  Object.assign(window, { settings: {
    getGeneral: async () => ({}),
    channelsGetConfig: async () => ({}),
    channelsGetStatus: async () => ({}),
    channelsLogGet: async () => [],
    channelsContextBindingsGet: async () => ({ externalChats: [], bindings: [], conversations: [] }),
    onChannelsStatusChanged: () => () => {},
    onChannelsWechatQrcode: (callback: typeof emitQr) => { emitQr = callback; return () => {}; },
    onChannelsWechatLoginDone: (callback: typeof emitDone) => { emitDone = callback; return () => {}; },
    channelsWechatLoginStart: start,
    channelsWechatLoginCancel: cancel,
  } });
  const host = await renderSettings();
  await act(async () => { buttonByText(host, "连接手机")!.click(); });
  const wechat = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes("微信"))!;
  await act(async () => { wechat.click(); });
  return {
    start,
    login: () => act(async () => { buttonByText(document, "扫码登录")!.click(); }),
    close: () => act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] .ant-modal-close')!.click(); }),
    qr: (url: string, id?: string) => act(async () => { emitQr(url, id); }),
    done: (ok: boolean, id?: string, botId?: string) => act(async () => { emitDone({ ok, attemptId: id, botId }); }),
  };
}

afterEach(async () => {
  await act(async () => { for (const root of roots) root.unmount(); });
  roots.length = 0;
  document.body.innerHTML = "";
  delete (window as Window & { settings?: unknown }).settings;
  vi.restoreAllMocks();
});

describe("external channel settings migration", () => {
  it("places phone connection in its own external channels sidebar group", async () => {
    Object.assign(window, { settings: { getGeneral: async () => ({}) } });
    const host = await renderSettings();

    expect(host.textContent).toContain("外部渠道");
    expect(buttonByText(host, "连接手机")).toBeDefined();
  });

  it("shows global context bindings before the reused channel message log, with logs collapsed by default", async () => {
    Object.assign(window, {
      settings: {
        getGeneral: async () => ({}),
        channelsGetConfig: async () => ({
          wechat: { enabled: true }, feishu: {}, qq: {}, qqbot: {},
          rateLimitPerUser: 10, rateLimitPerChannel: 100,
          ttsEnabled: true, stickerEnabled: true, mirrorToDesktop: true, toolSandbox: "all",
        }),
        channelsGetStatus: async () => ({ wechat: { phase: "running" } }),
        channelsLogGet: async () => [{ at: new Date().toISOString(), dir: "incoming", channel: "wechat", senderId: "u1", chatId: "c1", text: "你好" }],
        channelsContextBindingsGet: async () => ({ externalChats: [], bindings: [], conversations: [] }),
        onChannelsStatusChanged: () => () => {},
        onChannelsWechatQrcode: () => () => {},
        onChannelsWechatLoginDone: () => () => {},
      },
    });
    const host = await renderSettings();
    await act(async () => { buttonByText(host, "连接手机")!.click(); });

    const headings = Array.from(host.querySelectorAll("h1, h2")).map((heading) => heading.textContent?.trim());
    expect(headings.indexOf("上下文绑定")).toBeLessThan(headings.indexOf("最近收发记录"));
    const logsToggle = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim() === "展开");
    expect(logsToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(host.textContent).not.toContain("你好");
    await act(async () => { logsToggle!.click(); });
    expect(host.textContent).toContain("你好");
    expect(host.textContent).toContain("微信");

    const toolPermissionRow = Array.from(host.querySelectorAll(".cy-settings-row")).find((row) => row.textContent?.includes("手机端工具权限"));
    expect(toolPermissionRow?.querySelector(".cy-channels-global-select .cy-control-select")).not.toBeNull();
  });

  it("uses labeled provider icons instead of one generic phone icon", async () => {
    Object.assign(window, {
      settings: {
        getGeneral: async () => ({}),
        channelsGetConfig: async () => ({}),
        channelsGetStatus: async () => ({}),
        channelsLogGet: async () => [],
        channelsContextBindingsGet: async () => ({ externalChats: [], bindings: [], conversations: [] }),
        onChannelsStatusChanged: () => () => {},
        onChannelsWechatQrcode: () => () => {},
        onChannelsWechatLoginDone: () => () => {},
      },
    });
    const host = await renderSettings();
    await act(async () => { buttonByText(host, "连接手机")!.click(); });

    const iconLabels = Array.from(host.querySelectorAll(".cy-channels-provider__icon [role='img']"))
      .map((icon) => icon.getAttribute("aria-label"));
    expect(iconLabels).toEqual(["微信", "飞书", "QQ（NapCat）", "QQ 机器人"]);
  });

  it("取消扫码时通知后台并忽略晚到的二维码，关闭登录弹窗也会取消", async () => {
    const cancel = vi.fn(async () => ({ ok: true }));
    const ui = await openWechatSettings(cancel);
    await ui.login();
    await ui.qr("fixture");
    expect(document.querySelector('img[alt="微信登录二维码"]')).not.toBeNull();
    await act(async () => { document.querySelector<HTMLButtonElement>(".cy-channels-qr button")!.click(); });
    expect(cancel).toHaveBeenCalledTimes(1);
    await ui.qr("obsolete");
    expect(document.querySelector('img[alt="微信登录二维码"]')).toBeNull();
    await ui.login();
    await ui.close();
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it.each(["cancel-result", "done-event"])("keeps an already connected account visible when closing the QR dialog (%s)", async (completion) => {
    const pending = Promise.withResolvers<{ ok: boolean; connected: boolean; botId: string }>();
    const cancel = vi.fn(() => pending.promise);
    const ui = await openWechatSettings(cancel);
    await ui.login();
    const attempt = ui.start.mock.calls[0][0];
    await ui.qr("fixture", attempt);
    await ui.close();
    expect(document.querySelector('img[alt="微信登录二维码"]')).not.toBeNull();
    await ui.close();
    expect(cancel).toHaveBeenCalledExactlyOnceWith(attempt);
    if (completion === "done-event") await ui.done(true, attempt, "fixture");
    await act(async () => { pending.resolve({ ok: false, connected: true, botId: "fixture" }); });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("微信登录成功 · fixture");
    expect(document.querySelector('img[alt="微信登录二维码"]')).toBeNull();
  });

  it("ignores obsolete QR and completion events and cancels only the latest scan on unmount", async () => {
    const previousCancel = Promise.withResolvers<{ ok: boolean }>();
    const cancel = vi.fn(async (_id?: string) => ({ ok: true })).mockImplementationOnce(() => previousCancel.promise);
    const ui = await openWechatSettings(cancel);
    await ui.login();
    await ui.close();
    await ui.login();
    const [oldId, currentId] = ui.start.mock.calls.map(([id]) => id);
    expect(currentId).toEqual(expect.any(String));
    expect(oldId).not.toBe(currentId);
    await ui.qr("latest", currentId);
    await ui.qr("obsolete", oldId);
    await ui.done(true, oldId);
    await act(async () => { previousCancel.resolve({ ok: true }); });
    expect(document.querySelector('img[alt="微信登录二维码"]')?.getAttribute("src")).toBe("latest");
    await act(async () => { roots.pop()!.unmount(); });
    expect(cancel.mock.calls).toEqual([[oldId], [currentId]]);
  });

  it("does not send the saved Feishu secret back when saving the channel without replacing it", async () => {
    const saveConfig = vi.fn().mockResolvedValue({});
    const restartAll = vi.fn();
    Object.assign(window, {
      settings: {
        getGeneral: async () => ({}),
        channelsGetConfig: async () => ({ feishu: { enabled: false, appId: "cli_demo", appSecret: "must-not-be-echoed" } }),
        channelsGetStatus: async () => ({}),
        channelsLogGet: async () => [],
        channelsContextBindingsGet: async () => ({ externalChats: [], bindings: [], conversations: [] }),
        channelsSaveConfig: saveConfig,
        channelsRestart: restartAll,
        onChannelsStatusChanged: () => () => {},
        onChannelsWechatQrcode: () => () => {},
        onChannelsWechatLoginDone: () => () => {},
      },
    });
    const host = await renderSettings();
    await act(async () => { buttonByText(host, "连接手机")!.click(); });
    const feishuCard = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("飞书"));
    await act(async () => { feishuCard!.click(); });
    const saveButton = Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.trim() === "保存并连接");
    await act(async () => { saveButton!.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(saveConfig).toHaveBeenCalledWith({ feishu: { enabled: false, appId: "cli_demo" } }, true);
    expect(restartAll).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("must-not-be-echoed");
  });

  it.each([
    ["feishu", "飞书", "保存并连接"],
    ["qq", "QQ（NapCat）", "保存并启动监听"],
    ["qqbot", "QQ 机器人", "保存并连接"],
  ])("%s 未修改配置时仍传递显式连接意图，不调用全渠道重启", async (id, label, action) => {
    const saveConfig = vi.fn().mockResolvedValue({});
    const restartAll = vi.fn();
    Object.assign(window, { settings: {
      getGeneral: async () => ({}),
      channelsGetConfig: async () => ({ [id]: { enabled: true, appId: "synthetic", port: 6200 } }),
      channelsGetStatus: async () => ({ [id]: { phase: "error" } }),
      channelsLogGet: async () => [],
      channelsContextBindingsGet: async () => ({ externalChats: [], bindings: [], conversations: [] }),
      channelsQqResolveAuthRequirement: async () => ({ ok: true, requiresAccessToken: false }),
      channelsSaveConfig: saveConfig,
      channelsRestart: restartAll,
      onChannelsStatusChanged: () => () => {},
      onChannelsWechatQrcode: () => () => {},
      onChannelsWechatLoginDone: () => () => {},
    } });
    const host = await renderSettings();
    await act(async () => { buttonByText(host, "连接手机")!.click(); });
    const card = Array.from(host.querySelectorAll(".cy-channels-provider")).find((element) => element.textContent?.includes(label));
    await act(async () => { (card as HTMLButtonElement).click(); });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await act(async () => { buttonByText(document, action)!.click(); });
    }
    expect(saveConfig).toHaveBeenCalledTimes(2);
    expect(saveConfig).toHaveBeenLastCalledWith({ [id]: expect.objectContaining({ enabled: true }) }, true);
    expect(restartAll).not.toHaveBeenCalled();
  });
});

it("shows legacy QQ settings as saved but not applied when a protected restart skips them", async () => {
  const saveConfig = vi.fn().mockRejectedValue(new Error("QQ_LEGACY_RESTART_NOT_APPLIED"));
  const restart = vi.fn();
  Object.assign(window, { settings: {
    getGeneral: async () => ({}),
    channelsGetConfig: async () => ({ qq: { enabled: true, listenMode: "loopback", port: 6201 } }),
    channelsGetStatus: async () => ({}),
    channelsLogGet: async () => [],
    channelsContextBindingsGet: async () => ({ externalChats: [], bindings: [], conversations: [] }),
    channelsSaveConfig: saveConfig,
    channelsRestart: restart,
    channelsQqResolveAuthRequirement: async () => ({ ok: true, requiresAccessToken: false }),
    onChannelsStatusChanged: () => () => {},
    onChannelsWechatQrcode: () => () => {},
    onChannelsWechatLoginDone: () => () => {},
  } });
  const host = await renderSettings();
  await act(async () => { buttonByText(host, "连接手机")!.click(); });
  const qqCard = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes("QQ（NapCat）"))!;
  await act(async () => { qqCard.click(); });
  await act(async () => { buttonByText(document, "保存并启动监听")!.click(); });
  expect(restart).not.toHaveBeenCalled();
  expect(saveConfig).toHaveBeenCalledWith({ qq: expect.objectContaining({ port: 6201 }) }, true);
  expect(document.body.textContent).toContain("QQ 设置已保存，但未确认应用。请查看渠道状态后重试。");
});

it("leaves a legacy QQ switch unchanged when the settings write was rejected", async () => {
  const saveConfig = vi.fn().mockRejectedValue(new Error("Error invoking remote method: QQ_MODULE_SETTINGS_BUSY"));
  Object.assign(window, { settings: {
    getGeneral: async () => ({}),
    channelsGetConfig: async () => ({ qq: { enabled: true } }),
    channelsGetStatus: async () => ({}),
    channelsLogGet: async () => [],
    channelsContextBindingsGet: async () => ({ externalChats: [], bindings: [], conversations: [] }),
    channelsSaveConfig: saveConfig,
    onChannelsStatusChanged: () => () => {},
    onChannelsWechatQrcode: () => () => {},
    onChannelsWechatLoginDone: () => () => {},
  } });
  const host = await renderSettings();
  await act(async () => { buttonByText(host, "连接手机")!.click(); });
  const qqCard = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes("QQ（NapCat）"))!;
  await act(async () => { qqCard.click(); });
  const toggle = document.querySelector<HTMLButtonElement>('[role="dialog"] [role="switch"]')!;
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => { toggle.click(); });
  expect(saveConfig).toHaveBeenCalledExactlyOnceWith({ qq: { enabled: false } }, false);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(document.body.textContent).toContain("QQ 正在迁移，设置未保存");
});
