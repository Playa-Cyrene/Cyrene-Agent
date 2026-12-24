import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  clients: [] as Array<{
    callbacks: { onFailure(error: Error): void };
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    sendControl: ReturnType<typeof vi.fn>;
    sendFrame: ReturnType<typeof vi.fn>;
    resolveStart(): void;
    rejectStart(error: Error): void;
  }>,
  windows: [] as Array<{
    destroyed: boolean;
    webContents: {
      id: number;
      setFrameRate: ReturnType<typeof vi.fn>;
      on: ReturnType<typeof vi.fn>;
      sendInputEvent: ReturnType<typeof vi.fn>;
      invalidate: ReturnType<typeof vi.fn>;
    };
    setTitle: ReturnType<typeof vi.fn>;
    setBounds: ReturnType<typeof vi.fn>;
    loadFile: ReturnType<typeof vi.fn>;
    loadURL: ReturnType<typeof vi.fn>;
    isDestroyed(): boolean;
    destroy(): void;
  }>,
}));

vi.mock("electron", () => ({
  app: { getAppPath: () => "/app" },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      label: "TEST-1",
    }),
  },
  BrowserWindow: class {
    destroyed = false;
    webContents = {
      id: mocks.windows.length + 1,
      setFrameRate: vi.fn(),
      on: vi.fn(),
      sendInputEvent: vi.fn(),
      invalidate: vi.fn(),
    };
    setTitle = vi.fn();
    setBounds = vi.fn();
    loadFile = vi.fn(() => Promise.resolve());
    loadURL = vi.fn(() => Promise.resolve());

    constructor() {
      mocks.windows.push(this);
    }

    on(): void {}
    isDestroyed(): boolean { return this.destroyed; }
    destroy(): void { this.destroyed = true; }
  },
}));

vi.mock("../pet-overlay", () => ({
  resolveOverlayHostBinary: () => "/mock/cyrene-overlay-host",
}));

vi.mock("../pet-overlay/host-client", () => ({
  PetOverlayHostClient: class {
    callbacks: { onFailure(error: Error): void };
    start = vi.fn(() => new Promise<void>((resolve, reject) => {
      this.resolveStart = resolve;
      this.rejectStart = reject;
    }));
    stop = vi.fn();
    sendControl = vi.fn();
    sendFrame = vi.fn(() => true);
    resolveStart = () => {};
    rejectStart = (_error: Error) => {};

    constructor(_binary: string, callbacks: { onFailure(error: Error): void }) {
      this.callbacks = callbacks;
      mocks.clients.push(this);
    }
  },
}));

import { createToastOverlayController } from "./toast-overlay";
import { TOAST_WINDOW_WIDTH } from "./types";

const flushPromises = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

function createController() {
  return createToastOverlayController({
    isDev: false,
    resolveDisplay: () => ({
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      label: "TEST-1",
    }),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.clients.length = 0;
  mocks.windows.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("createToastOverlayController · host reconnect", () => {
  it("将全局工作区偏移转换为输出局部坐标", async () => {
    const controller = createToastOverlayController({
      isDev: false,
      resolveDisplay: () => ({
        bounds: { x: 100, y: 50, width: 1920, height: 1080 },
        workArea: { x: 116, y: 122, width: 1888, height: 992 },
        label: "TEST-1",
      }),
    });
    controller.updateHeight(100);
    controller.syncVisibility(true);
    mocks.clients[0].resolveStart();
    await flushPromises();
    expect(mocks.clients[0].sendControl).toHaveBeenCalledWith(expect.objectContaining({
      type: "init",
      x: 116 - 100 + 1888 - TOAST_WINDOW_WIDTH,
      y: 122 - 50 + 992 - 100,
    }));
    controller.dispose();
  });

  it("目标输出变化时让宿主迁移提醒窗口", async () => {
    let display = {
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      label: "TEST-1",
    };
    const controller = createToastOverlayController({
      isDev: false,
      resolveDisplay: () => display,
    });
    controller.updateHeight(100);
    controller.preload();
    mocks.clients[0].resolveStart();
    await flushPromises();

    display = {
      bounds: { x: 1920, y: 0, width: 1280, height: 720 },
      workArea: { x: 1920, y: 0, width: 1280, height: 720 },
      label: "TEST-2",
    };
    controller.syncVisibility(true);

    expect(mocks.clients).toHaveLength(1);
    expect(mocks.clients[0].sendControl).toHaveBeenCalledWith({
      type: "move",
      x: 1280 - TOAST_WINDOW_WIDTH,
      y: 720 - 100,
      output: "TEST-2",
    });
    controller.dispose();
  });

  it("宿主退出后清空失效 client，并只按退避时间重建一次", async () => {
    const controller = createController();
    controller.syncVisibility(true);
    expect(mocks.clients).toHaveLength(1);

    mocks.clients[0].resolveStart();
    await flushPromises();
    mocks.clients[0].callbacks.onFailure(new Error("overlay host exited (code=1, signal=null)"));
    expect(mocks.clients[0].stop).toHaveBeenCalledOnce();

    // 多次可见性刷新不得绕过退避期形成启动风暴。
    controller.syncVisibility(true);
    controller.syncVisibility(true);
    expect(mocks.clients).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(499);
    expect(mocks.clients).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.clients).toHaveLength(2);

    mocks.clients[1].resolveStart();
    await flushPromises();
    expect(mocks.clients[1].sendControl).toHaveBeenCalledWith(expect.objectContaining({ type: "show" }));
    controller.dispose();
  });

  it("预加载启动失败后清除 client，下一次显示可立即重连", async () => {
    const controller = createController();
    controller.preload();
    expect(mocks.clients).toHaveLength(1);

    mocks.clients[0].rejectStart(new Error("failed to spawn overlay host"));
    await flushPromises();
    expect(mocks.clients[0].stop).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.clients).toHaveLength(1);

    controller.syncVisibility(true);
    expect(mocks.clients).toHaveLength(2);
    controller.dispose();
  });

  it("连续失败采用有界退避，重试耗尽后不再被可见性刷新触发", async () => {
    const controller = createController();
    controller.syncVisibility(true);

    for (const delay of [500, 1500, 3000]) {
      mocks.clients.at(-1)!.rejectStart(new Error("overlay host exited"));
      await flushPromises();
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(mocks.clients).toHaveLength(delay === 500 ? 1 : delay === 1500 ? 2 : 3);
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(mocks.clients).toHaveLength(4);

    mocks.clients[3].rejectStart(new Error("overlay host exited"));
    await flushPromises();
    controller.syncVisibility(true);
    controller.syncVisibility(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.clients).toHaveLength(4);

    controller.syncVisibility(false);
    controller.syncVisibility(true);
    expect(mocks.clients).toHaveLength(5);
    mocks.clients[4].resolveStart();
    await flushPromises();
    expect(mocks.clients[4].sendControl).toHaveBeenCalledWith(expect.objectContaining({ type: "show" }));
    controller.dispose();
  });
});
