import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostEvent, ControlMessage } from "./protocol";
const state = vi.hoisted(() => ({
  events: [] as Array<{
    callbacks: { onEvent(event: HostEvent): void; onFailure(error: Error): void };
    controls: ControlMessage[];
    args: string[];
    frames: Array<{ seq: number; width: number; height: number }>;
    dmabufFrames: Array<Record<string, unknown>>;
    dmabufReadyChanges: boolean[];
    bitmapFallbacks: number;
  }>,
  version: "0.2.1" as string,
  dmabufReady: false,
  dmabufSendResult: "sent" as "sent" | "backpressure" | "fatal",
  windowOptions: [] as Array<{ webPreferences?: { offscreen?: unknown } }>,
  pendingStops: [] as Array<() => void>,
}));
vi.mock("electron", () => ({
  app: { getAppPath: () => "/test" },
  BrowserWindow: class extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { setFrameRate: vi.fn(), focus: vi.fn(), send: vi.fn(), sendInputEvent: vi.fn(), invalidate: vi.fn(), reloadIgnoringCache: vi.fn() });
    constructor(options: { webPreferences?: { offscreen?: unknown } }) { super(); state.windowOptions.push(options); }
    setTitle() {} loadFile() {} loadURL() {} isDestroyed() { return false; } destroy() { this.emit("closed"); } setSize = vi.fn();
  },
}));
vi.mock("./host-client", () => ({
  PetOverlayHostClient: class {
    record: typeof state.events[number];
    constructor(_binary: string, callbacks: typeof state.events[number]["callbacks"], args: string[]) {
      this.record = {
        callbacks, controls: [], args, frames: [], dmabufFrames: [],
        dmabufReadyChanges: [], bitmapFallbacks: 0,
      };
      state.events.push(this.record);
    }
    async start() {
      this.record.callbacks.onEvent({ type: "ready", protocol: 2, version: state.version,
        width: 400, height: 500, output: "PRIMARY", scale: 1, dmabuf: state.dmabufReady });
      this.record.callbacks.onEvent({ type: "position", x: 100, y: 100 });
    }
    sendControl(message: ControlMessage) { this.record.controls.push(message); }
    sendFrame(seq: number, _bitmap: Buffer, width: number, height: number) { this.record.frames.push({ seq, width, height }); return true; }
    sendDmabufFrame(header: Record<string, unknown>) {
      this.record.dmabufFrames.push(header);
      return state.dmabufSendResult;
    }
    setDmabufReady(ready: boolean) { this.record.dmabufReadyChanges.push(ready); }
    hasDmabufChannel() { return true; }
    enterBitmapFallback() { this.record.bitmapFallbacks += 1; }
    stop(onStopped?: () => void) { if (onStopped) state.pendingStops.push(onStopped); }
  },
}));
import { PetOverlayController } from "./controller";
const controllers: PetOverlayController[] = [];
function create(x = 2500, originX = 2238) {
  const controller = new PetOverlayController({ isDev: false, binaryPath: "host", width: 400, height: 500,
    x, y: 100, output: "SECONDARY", outputOrigin: { x: originX, y: 0 }, zoom: 1,
    alwaysOnTop: false, showOnReady: false });
  controllers.push(controller); return controller;
}
beforeEach(() => {
  vi.useFakeTimers();
  state.events = [];
  state.version = "0.2.1";
  state.dmabufReady = false;
  state.dmabufSendResult = "sent";
  state.windowOptions = [];
  state.pendingStops = [];
});
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); vi.useRealTimers(); });

describe("桌宠主进程与宿主契约", () => {
  it("发送渲染页光标变化并在宿主重启后恢复", async () => {
    const c = create(); await Promise.resolve();
    c.window.webContents.emit("cursor-changed", {}, "hand");
    expect(state.events[0].controls.at(-1)).toEqual({type:"cursor",cursor:"hand"});
    state.events[0].callbacks.onFailure(new Error("host exited"));
    c.window.webContents.emit("cursor-changed", {}, "grab");
    await vi.advanceTimersByTimeAsync(500);
    expect(state.events[1].controls).toContainEqual({type:"cursor",cursor:"grab"});
  });
  it("触点取消释放到页面外，不合成点击；宿主失败也释放按键", async () => {
    const c = create(); await Promise.resolve();
    const emit = (event: "down" | "up" | "cancel") => state.events[0].callbacks.onEvent({type:"pointer",event,x:10,y:20,button:0x110});
    emit("down"); emit("cancel");
    expect(c.window.webContents.sendInputEvent).toHaveBeenLastCalledWith({type:"mouseLeave",x:-1,y:-1});
    expect(c.window.webContents.sendInputEvent).toHaveBeenNthCalledWith(2,{type:"mouseUp",x:-1,y:-1,button:"left",clickCount:1});
    emit("down");
    expect(c.window.webContents.sendInputEvent).toHaveBeenLastCalledWith({type:"mouseDown",x:10,y:20,button:"left",clickCount:1});
    state.events[0].callbacks.onFailure(new Error("host exited"));
    expect(c.window.webContents.sendInputEvent).toHaveBeenNthCalledWith(5,{type:"mouseUp",x:-1,y:-1,button:"left",clickCount:1});
  });
  it.each([[2500, 2238], [-1600, -1920]])("副屏 %i 在发送/回传时转换坐标并保留拖拽结果", async (x, origin) => {
    const c = create(x, origin);
    await Promise.resolve();
    expect(state.events[0].controls[0]).toMatchObject({ type: "init", x: x - origin, y: 100, output: "SECONDARY" });
    expect(c.getPosition()).toEqual({ x, y: 100 }); // 忽略初始化之前的默认输出位置。
    state.events[0].callbacks.onEvent({ type: "position", x: 300, y: 120, output: "SECONDARY", output_x: origin, output_y: 0 });
    expect(c.getPosition()).toEqual({ x: origin + 300, y: 120 });
    state.events[0].callbacks.onEvent({ type: "drag", phase: "end", x: 350, y: 125 });
    expect(c.getPosition()).toEqual({ x: origin + 350, y: 125 });
    c.moveBy(10, 5);
    expect(state.events[0].controls.at(-1)).toEqual({ type: "move", x: 360, y: 130 });
  });
  it("输出移除后回传新输出，宿主重启沿用新位置与 bottom 层级", async () => {
    const c = create(); await Promise.resolve();
    state.events[0].callbacks.onEvent({ type: "position", x: 90, y: 110, output: "PRIMARY", output_x: 0, output_y: 0 });
    expect(c.getOutput()).toBe("PRIMARY");
    c.setAlwaysOnTop(true); c.setAlwaysOnTop(false);
    expect(state.events[0].controls.at(-1)).toEqual({ type: "layer", layer: "bottom" });
    state.events[0].callbacks.onFailure(new Error("host exited"));
    await vi.advanceTimersByTimeAsync(500);
    expect(state.events[1].args).toEqual(["--layer", "bottom"]);
    expect(state.events[1].controls[0]).toMatchObject({ type: "init", x: 90, y: 110, output: "PRIMARY" });
    expect(state.events[1].controls[1]).toEqual({ type: "layer", layer: "bottom" });
  });
  it.each([undefined, "0.1.5", "0.1.9"])("拒绝缺少或不匹配的宿主版本 %s", async (version) => {
    state.version = version as string;
    create();
    await Promise.resolve();
    expect(state.events[0].controls).toHaveLength(0);
    expect(state.events).toHaveLength(1); // fixed version mismatch must not schedule retries
    await vi.advanceTimersByTimeAsync(4000);
    expect(state.events).toHaveLength(1);
  });
});

describe("跨输出与重连", () => {
  it("跨屏松手转换原点和缩放，旧绘制帧不会送入新宿主", async () => {
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", width: 400, height: 500,
      x: 100, y: 100, output: "PRIMARY", outputOrigin: { x: 0, y: 0 }, zoom: 1,
      alwaysOnTop: true, showOnReady: false, followOutputScale: true });
    controllers.push(c);
    c.reconcileOutputs([{ name: "PRIMARY", origin: { x: 0, y: 0 }, scale: 1 },
      { name: "SECONDARY", origin: { x: 1920, y: 0 }, scale: 2 }]);
    await Promise.resolve();
    const host = state.events[0];
    expect(host.args).toEqual(["--layer", "overlay"]);
    host.callbacks.onEvent({ type: "drag", phase: "start", x: 100, y: 100 });
    host.callbacks.onEvent({ type: "position", x: 20, y: 40, output: "SECONDARY", output_x: 1920, output_y: 0, scale: 2 });
    host.callbacks.onEvent({ type: "drag", phase: "end", x: 20, y: 40 });
    expect(c.getPosition()).toEqual({ x: 1940, y: 40 });
    expect(c.window.setSize).toHaveBeenCalledWith(800, 1000);
    expect(host.controls.at(-1)).toMatchObject({ type: "init", output: "SECONDARY", scale: 2, x: 20 });
    host.callbacks.onEvent({ type: "position", x: 200, y: 40, output: "PRIMARY", output_x: 0, output_y: 0, scale: 1 });
    expect(c.getPosition()).toEqual({ x: 200, y: 40 });
    expect(c.window.setSize).toHaveBeenCalledTimes(1); // keep 2x sampling when returning to 1x output

  });
  it("输出离线后同名重连恢复原位置，期间手动移动取消恢复", async () => {
    const c = create(); await Promise.resolve();
    const main = { name: "PRIMARY", origin: { x: 0, y: 0 }, scale: 1 };
    const secondary = { name: "SECONDARY", origin: { x: 2238, y: 0 }, scale: 2 };
    c.reconcileOutputs([main, secondary]);
    c.reconcileOutputs([main]);
    state.events[0].callbacks.onEvent({ type: "position", output: "PRIMARY", x: 50, y: 80, output_x: 0, output_y: 0 });
    c.reconcileOutputs([main, secondary]);
    expect(c.getOutput()).toBe("SECONDARY"); expect(c.getPosition()).toEqual({ x: 2500, y: 100 });
    expect(state.events[0].controls.at(-1)).toMatchObject({ type: "init", output: "SECONDARY", x: 262, y: 100 });
    c.reconcileOutputs([main]);
    state.events[0].callbacks.onEvent({ type: "position", output: "PRIMARY", x: 50, y: 80, output_x: 0, output_y: 0 });
    c.moveTo(200, 250); c.reconcileOutputs([main, secondary]);
    expect(c.getOutput()).toBe("PRIMARY"); expect(c.getPosition()).toEqual({ x: 200, y: 250 });
  });
});

describe("DMA-BUF 生命周期", () => {
  function textureFor(fd = 41) {
    return {
      release: vi.fn(),
      textureInfo: {
        widgetType: "frame" as const,
        pixelFormat: "bgra" as const,
        codedSize: { width: 400, height: 500 },
        visibleRect: { x: 0, y: 0, width: 400, height: 500 },
        contentRect: { x: 0, y: 0, width: 400, height: 500 },
        timestamp: 123,
        metadata: { captureUpdateRect: { x: 1, y: 2, width: 30, height: 40 } },
        handle: { nativePixmap: { modifier: "0", supportsZeroCopyWebGpuImport: false,
          planes: [{ fd, offset: 0, stride: 1600, size: 800_000 }] } },
        colorSpace: {},
      },
    };
  }

  it("输入和主进程 IPC 路由到当前可见 renderer", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const dmabufContents = c.dmabufWindow!.webContents;
    const cpuContents = c.window.webContents;
    c.send("voice-state", { mouth: 1 });
    c.handleHostEvent({ type: "pointer", event: "down", x: 20, y: 30, button: 0x110 });
    expect(dmabufContents.send).toHaveBeenCalledWith("voice-state", { mouth: 1 });
    expect(dmabufContents.sendInputEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "mouseDown" }));
    expect(cpuContents.send).not.toHaveBeenCalledWith("voice-state", { mouth: 1 });
    expect(cpuContents.sendInputEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: "mouseDown" }));

    (c as unknown as { buildDmabufFrame: () => null }).buildDmabufFrame = () => null;
    c.dmabufWindow!.webContents.emit("paint", { texture: textureFor() },
      { x: 0, y: 0, width: 400, height: 500 }, undefined);
    c.send("voice-state", { mouth: 2 });
    c.handleHostEvent({ type: "pointer", event: "down", x: 20, y: 30, button: 0x110 });
    expect(c.getRenderMode()).toBe("bitmap");
    expect(cpuContents.send).toHaveBeenCalledWith("voice-state", { mouth: 2 });
    expect(cpuContents.sendInputEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "mouseDown" }));
  });

  it("宿主未 ready 且纹理无法构造时仍释放 texture", () => {
    state.dmabufReady = false;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    const texture = textureFor();
    texture.textureInfo.pixelFormat = "rgba" as "bgra";
    c.dmabufWindow!.webContents.emit("paint", { texture },
      { x: 0, y: 0, width: 400, height: 500 }, undefined);
    expect(texture.release).toHaveBeenCalledTimes(1);
  });

  it("仅活动 renderer 的 cursor-changed 更新宿主光标", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const controls = () => state.events[0].controls.filter((control) => control.type === "cursor");
    const before = controls().length;
    c.window.webContents.emit("cursor-changed", {}, "grab");
    expect(controls()).toHaveLength(before);
    c.dmabufWindow!.webContents.emit("cursor-changed", {}, "hand");
    expect(controls().at(-1)).toEqual({ type: "cursor", cursor: "hand" });
  });

  it("宿主断连时等子进程停止后再释放 DMA-BUF texture", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const texture = textureFor();
    c.dmabufWindow!.webContents.emit("paint", { texture },
      { x: 0, y: 0, width: 400, height: 500 }, undefined);
    expect(state.events[0].dmabufFrames).toHaveLength(1);
    expect(texture.release).not.toHaveBeenCalled();

    state.events[0].callbacks.onFailure(new Error("host disconnected"));
    expect(texture.release).not.toHaveBeenCalled();
    expect(state.pendingStops.length).toBeGreaterThan(0);
    state.pendingStops.shift()!();
    expect(texture.release).toHaveBeenCalledTimes(1);
  });

  it("发送纹理后等宿主 release ack 才释放 Chromium 帧", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const texture = textureFor();
    c.dmabufWindow!.webContents.emit("paint", { texture },
      { x: 0, y: 0, width: 400, height: 500 }, { isEmpty: () => true });
    expect(state.events[0].dmabufFrames).toHaveLength(1);
    expect(state.events[0].dmabufFrames[0]).toMatchObject({ seq: 0, width: 400, height: 500,
      pixelFormat: "argb8888", modifier: "0", planes: [{ offset: 0, stride: 1600, size: 800_000 }] });
    expect(texture.release).not.toHaveBeenCalled();
    state.events[0].callbacks.onEvent({ type: "frame_ack", seq: 0, mode: "dmabuf", accepted: true });
    expect(texture.release).toHaveBeenCalledTimes(1);
  });

  it("持续 import 失败时关闭 DMA-BUF 并立即回到 bitmap", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    const texture = textureFor();
    c.dmabufWindow!.webContents.emit("paint", { texture },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(state.events[0].dmabufFrames).toHaveLength(1);
    state.events[0].callbacks.onEvent({
      type: "frame_ack", seq: 0, mode: "dmabuf", accepted: false, reason: "import_failed",
    });
    expect(texture.release).toHaveBeenCalledTimes(1);
    expect(c.getRenderMode()).toBe("bitmap");

    c.window.webContents.emit("paint", {},
      { x: 0, y: 0, width: 400, height: 500 }, image);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.events.at(-1)!.frames).toHaveLength(1);
  });

  it("dmabuf_unavailable 的旧帧 ack 不会永久关闭能力", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    const first = textureFor();
    c.dmabufWindow!.webContents.emit("paint", { texture: first },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    state.events[0].callbacks.onEvent({
      type: "frame_ack", seq: 0, mode: "dmabuf", accepted: false, reason: "dmabuf_unavailable",
    });
    expect(state.events[0].bitmapFallbacks).toBe(0);

    state.events[0].callbacks.onEvent({
      type: "ready", protocol: 2, version: "0.2.1", width: 400, height: 500,
      output: "PRIMARY", scale: 1, dmabuf: true,
    });
    const next = textureFor(42);
    c.dmabufWindow!.webContents.emit("paint", { texture: next },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(state.events[0].dmabufFrames).toHaveLength(2);
  });

  it("surface feedback 短暂暂停后恢复时不触发 bitmap fallback", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const ready = (dmabuf: boolean) => state.events[0].callbacks.onEvent({
      type: "ready", protocol: 2, version: "0.2.1", width: 400, height: 500,
      output: "PRIMARY", scale: 1, dmabuf,
    });
    ready(false);
    await vi.advanceTimersByTimeAsync(2500);
    expect(state.events[0].bitmapFallbacks).toBe(0);
    ready(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(state.events[0].bitmapFallbacks).toBe(0);
  });

  it("surface feedback 超过宽限期才回退 bitmap", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    state.events[0].callbacks.onEvent({
      type: "ready", protocol: 2, version: "0.2.1", width: 400, height: 500,
      output: "PRIMARY", scale: 1, dmabuf: false,
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(state.events[0].bitmapFallbacks).toBe(1);
  });

  it("通道暂时背压只丢弃当前帧，下一帧继续 DMA-BUF", async () => {
    state.dmabufReady = true;
    state.dmabufSendResult = "backpressure";
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    const first = textureFor();
    c.dmabufWindow!.webContents.emit("paint", { texture: first },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(first.release).toHaveBeenCalledTimes(1);
    state.dmabufSendResult = "sent";
    const next = textureFor(42);
    c.dmabufWindow!.webContents.emit("paint", { texture: next },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(state.events[0].dmabufFrames).toHaveLength(2);
    expect(state.events[0].frames).toHaveLength(0);
    expect(next.release).not.toHaveBeenCalled();
  });

  it("成功发送会清零连续背压计数", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    state.dmabufSendResult = "backpressure";
    for (let index = 0; index < 7; index += 1) {
      c.dmabufWindow!.webContents.emit("paint", { texture: textureFor(60 + index) },
        { x: 0, y: 0, width: 400, height: 500 }, image);
    }
    state.dmabufSendResult = "sent";
    c.dmabufWindow!.webContents.emit("paint", { texture: textureFor(70) },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    state.dmabufSendResult = "backpressure";
    c.dmabufWindow!.webContents.emit("paint", { texture: textureFor(71) },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(state.events[0].bitmapFallbacks).toBe(0);
    expect(state.events[0].dmabufFrames).toHaveLength(9);
  });

  it("in-flight 槽位长期无 ack 时触发 bitmap 看门狗", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    for (let index = 0; index < 4; index += 1) {
      c.dmabufWindow!.webContents.emit("paint", { texture: textureFor(80 + index) },
        { x: 0, y: 0, width: 400, height: 500 }, image);
    }
    expect(state.events[0].dmabufFrames).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(3000);
    expect(c.getRenderMode()).toBe("bitmap");

    c.window.webContents.emit("paint", {},
      { x: 0, y: 0, width: 400, height: 500 }, image);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.events.at(-1)!.frames).toHaveLength(1);
  });

  it("连续通道背压达到上限后回到 bitmap", async () => {
    state.dmabufReady = true;
    state.dmabufSendResult = "backpressure";
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    for (let index = 0; index < 8; index += 1) {
      c.dmabufWindow!.webContents.emit("paint", { texture: textureFor(41 + index) },
        { x: 0, y: 0, width: 400, height: 500 }, image);
    }
    expect(c.getRenderMode()).toBe("bitmap");

    c.window.webContents.emit("paint", {},
      { x: 0, y: 0, width: 400, height: 500 }, image);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.events.at(-1)!.frames).toHaveLength(1);
  });

  it("有序通道致命发送失败时关闭 DMA-BUF 并回到 bitmap", async () => {
    state.dmabufReady = true;
    state.dmabufSendResult = "fatal";
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    const texture = textureFor();
    c.dmabufWindow!.webContents.emit("paint", { texture },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(texture.release).toHaveBeenCalledTimes(1);
    expect(c.getRenderMode()).toBe("bitmap");

    c.window.webContents.emit("paint", {},
      { x: 0, y: 0, width: 400, height: 500 }, image);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.events.at(-1)!.frames).toHaveLength(1);
  });

  it("重显时表面尚未 configure 的拒绝不会永久关闭 DMA-BUF", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    const first = textureFor();
    c.dmabufWindow!.webContents.emit("paint", { texture: first },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    state.events[0].callbacks.onEvent({
      type: "frame_ack", seq: 0, mode: "dmabuf", accepted: false, reason: "surface_not_configured",
    });
    const next = textureFor(42);
    c.dmabufWindow!.webContents.emit("paint", { texture: next },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(state.events[0].dmabufFrames).toHaveLength(2);
    expect(state.events[0].frames).toHaveLength(0);
    expect(next.release).not.toHaveBeenCalled();
  });

  it("缩放时释放尚未发送的缓存 DMA-BUF 纹理", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: false });
    controllers.push(c);
    await Promise.resolve();
    const texture = textureFor();
    c.dmabufWindow!.webContents.emit("paint", { texture },
      { x: 0, y: 0, width: 400, height: 500 }, { isEmpty: () => true });
    expect(state.events[0].dmabufFrames).toHaveLength(0);
    c.setZoom(2);
    expect(texture.release).toHaveBeenCalledTimes(1);
  });

  it("宿主不支持的 modifier 直接使用 bitmap 回退", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const stableWindow = c.window;
    const texture = textureFor();
    texture.textureInfo.handle.nativePixmap.modifier = "2";
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    c.dmabufWindow!.webContents.emit("paint", { texture },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(texture.release).toHaveBeenCalledTimes(1);
    expect(state.events[0].frames).toHaveLength(0);
    expect(state.events[0].dmabufFrames).toHaveLength(0);
    expect(state.events[0].bitmapFallbacks).toBe(1);
    expect(state.windowOptions).toHaveLength(2);
    expect(state.windowOptions[0].webPreferences?.offscreen).toBe(true);
    expect(state.windowOptions[1].webPreferences?.offscreen).toMatchObject({ useSharedTexture: true });
    expect(c.window).toBe(stableWindow);
    expect(c.getRenderMode()).toBe("bitmap");
    c.window.webContents.emit("paint", {},
      { x: 0, y: 0, width: 400, height: 500 }, image);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.events.at(-1)!.frames).toHaveLength(1);
  });

  it("格式无效时立即释放纹理并回到 bitmap 帧", async () => {
    state.dmabufReady = true;
    const c = new PetOverlayController({ isDev: false, binaryPath: "host", dmabufBridgePath: "bridge",
      width: 400, height: 500, x: 0, y: 0, zoom: 1, alwaysOnTop: true, showOnReady: true });
    controllers.push(c);
    await Promise.resolve();
    const texture = textureFor();
    texture.textureInfo.pixelFormat = "rgba" as "bgra";
    const image = { isEmpty: () => false, getSize: () => ({ width: 400, height: 500 }),
      toBitmap: () => Buffer.alloc(400 * 500 * 4) };
    c.dmabufWindow!.webContents.emit("paint", { texture },
      { x: 0, y: 0, width: 400, height: 500 }, image);
    expect(texture.release).toHaveBeenCalledTimes(1);
    expect(state.events[0].frames).toHaveLength(0);
    expect(state.events[0].dmabufFrames).toHaveLength(0);
    expect(state.events[0].bitmapFallbacks).toBe(1);
    c.window.webContents.emit("paint", {},
      { x: 0, y: 0, width: 400, height: 500 }, image);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.events.at(-1)!.frames).toHaveLength(1);
  });
});
