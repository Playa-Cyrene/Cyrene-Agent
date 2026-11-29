// @vitest-environment jsdom

import { act, createElement, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("antd", async () => {
  const React = await import("react");
  return {
    Popover: ({ children, content, open }: { children: React.ReactNode; content: React.ReactNode; open: boolean }) =>
      React.createElement(React.Fragment, null, children, open ? content : null),
    Segmented: () => null,
  };
});
vi.mock("./ReasoningEffortSlider", () => ({ ReasoningEffortSlider: () => null }));

import { ReasoningControl } from "./ReasoningControl";
import { GEMINI_LEGACY_FLASH_CUTOVER_UTC, resolveReasoningModel } from "../../../../../shared/reasoning";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let currentModel = "MiniMax-M2.7";
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let getReasoningState: ReturnType<typeof vi.fn>;

async function renderControl(model: string) {
  currentModel = model;
  if (!host) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  const Control = ReasoningControl as unknown as ComponentType<Record<string, unknown>>;
  await act(async () => {
    root!.render(createElement(Control, {
      sessionId: "session-1",
      modelProfileId: "profile-1",
      model,
    }));
  });
  await act(async () => {});
  return host;
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  host?.remove();
  host = undefined;
  delete (window as Window & { chat?: unknown }).chat;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ReasoningControl 模型切换", () => {
  it("官方旧 Flash 转发后 UI 用有效能力显示最低档，不覆盖保存的 off", async () => {
    const preference = { mode: "off" as const };
    const setReasoning = vi.fn();
    Object.assign(window, {
      chat: {
        getReasoningState: vi.fn(async () => ({
          providerKey: "Gemini（Google）",
          providerId: "gemini",
          model: "gemini-2.5-flash",
          reasoningModel: "gemini-3.5-flash-lite",
          preference,
          transport: "openai",
        })),
        setReasoning,
      },
    });
    const rendered = await renderControl("gemini-2.5-flash");
    expect(rendered.querySelector(".cy-reasoning-control")?.textContent).toContain("minimal");
    expect(preference).toEqual({ mode: "off" });
    expect(setReasoning).not.toHaveBeenCalled();
  });

  function flashState(baseUrl = "https://generativelanguage.googleapis.com/v1beta/openai") {
    const model = "gemini-2.5-flash";
    const reasoningModel = resolveReasoningModel(model, baseUrl, "openai");
    return {
      providerKey: "Gemini（Google）",
      providerId: "gemini",
      model,
      ...(reasoningModel !== model ? { reasoningModel } : {}),
      preference: { mode: "off" as const },
      transport: "openai" as const,
    };
  }

  function installFlashApi(baseUrl?: string) {
    const getReasoningState = vi.fn(async () => flashState(baseUrl));
    const setReasoning = vi.fn();
    Object.assign(window, { chat: { getReasoningState, setReasoning } });
    return { getReasoningState, setReasoning };
  }

  it("会话持续打开到 UTC 切换点时，自动显示最低档且不改写 off", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC - 1_000);
    const api = installFlashApi();
    const rendered = await renderControl("gemini-2.5-flash");
    const button = rendered.querySelector(".cy-reasoning-control")!;
    expect(button.textContent).toContain("off");

    await act(async () => { await vi.advanceTimersByTimeAsync(999); });
    expect(api.getReasoningState).toHaveBeenCalledTimes(1);
    expect(button.textContent).toContain("off");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(api.getReasoningState).toHaveBeenCalledTimes(2);
    expect(button.textContent).toContain("minimal");
    expect(api.setReasoning).not.toHaveBeenCalled();
  });

  it.each(["focus", "visibilitychange"])("跨过切换点尚未执行定时器时，%s 可同步视图", async (event) => {
    vi.useFakeTimers();
    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC - 60_000);
    const api = installFlashApi();
    const rendered = await renderControl("gemini-2.5-flash");
    const button = rendered.querySelector(".cy-reasoning-control")!;
    expect(button.textContent).toContain("off");

    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC + 300_000);
    const target = event === "focus" ? window : document;
    await act(async () => { target.dispatchEvent(new Event(event)); });
    expect(button.textContent).toContain("minimal");
    expect(api.getReasoningState).toHaveBeenCalledTimes(2);
    await act(async () => { target.dispatchEvent(new Event(event)); });
    expect(api.getReasoningState).toHaveBeenCalledTimes(2);
    expect(api.setReasoning).not.toHaveBeenCalled();
  });

  it("系统休眠或时钟跳变后没有焦点事件，也会在下一次定时检查时刷新", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC - 3_600_000);
    const api = installFlashApi();
    const rendered = await renderControl("gemini-2.5-flash");
    const button = rendered.querySelector(".cy-reasoning-control")!;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(api.getReasoningState).toHaveBeenCalledTimes(1);

    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC + 3_600_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(button.textContent).toContain("minimal");
    expect(api.getReasoningState).toHaveBeenCalledTimes(2);
    expect(api.setReasoning).not.toHaveBeenCalled();
  });

  it("中转站的旧 Flash 仍可关闭思考", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC - 1);
    const api = installFlashApi("https://relay.example/v1");
    const rendered = await renderControl("gemini-2.5-flash");
    const button = rendered.querySelector(".cy-reasoning-control")!;
    expect(button.textContent).toContain("off");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(button.textContent).toContain("off");
    expect(api.setReasoning).not.toHaveBeenCalled();
  });

  it("切换前发出但迟到的 IPC 响应不能覆盖新视图", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC - 1);
    const stale = flashState();
    let resolveStale!: (state: ReturnType<typeof flashState>) => void;
    const api = installFlashApi();
    api.getReasoningState.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStale = resolve;
    }));
    const rendered = await renderControl("gemini-2.5-flash");
    const button = rendered.querySelector(".cy-reasoning-control")!;
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(button.textContent).toContain("minimal");
    await act(async () => { resolveStale(stale); });
    expect(button.textContent).toContain("minimal");
  });

  it("切换时暂时 IPC 失败，恢复焦点后重试且不保存偏好", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC - 1);
    const api = installFlashApi();
    const rendered = await renderControl("gemini-2.5-flash");
    const button = rendered.querySelector(".cy-reasoning-control")!;
    api.getReasoningState.mockRejectedValueOnce(new Error("IPC unavailable"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(button.textContent).not.toContain("off");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(button.textContent).toContain("minimal");
    expect(api.setReasoning).not.toHaveBeenCalled();
  });

  it("切换型号后丢弃旧请求，卸载时释放切换定时器与事件", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(GEMINI_LEGACY_FLASH_CUTOVER_UTC - 1_000);
    let resolveStale!: (state: ReturnType<typeof flashState>) => void;
    const api = installFlashApi();
    api.getReasoningState.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStale = resolve;
    }));
    const oldState = flashState();
    api.getReasoningState.mockResolvedValueOnce({
      ...oldState,
      model: "gemini-3.5-flash-lite",
      reasoningModel: "gemini-3.5-flash-lite",
    });
    const rendered = await renderControl("gemini-2.5-flash");
    await renderControl("gemini-3.5-flash-lite");
    const button = rendered.querySelector(".cy-reasoning-control")!;
    expect(button.textContent).toContain("minimal");
    await act(async () => { resolveStale(oldState); });
    expect(button.textContent).toContain("minimal");
    expect(api.getReasoningState).toHaveBeenCalledTimes(2);
    await act(async () => root!.unmount());
    root = undefined;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(api.getReasoningState).toHaveBeenCalledTimes(2);
  });

  it("同一会话和档案内从 M2.7 切到 M3 后重新启用 thinking", async () => {
    getReasoningState = vi.fn(async () => ({
      providerKey: "MiniMax",
      providerId: "minimax",
      model: currentModel,
      preference: { mode: "auto" as const },
      modelProfileId: "profile-1",
    }));
    Object.assign(window, {
      chat: { getReasoningState, setReasoning: vi.fn(async () => {}) },
    });

    const rendered = await renderControl("MiniMax-M2.7");
    const button = rendered.querySelector<HTMLButtonElement>(".cy-reasoning-control")!;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain("始终开启");

    await renderControl("MiniMax-M3");

    expect(getReasoningState).toHaveBeenCalledTimes(2);
    expect(button.disabled).toBe(false);
    expect(button.textContent).toContain("off");
  });
});
