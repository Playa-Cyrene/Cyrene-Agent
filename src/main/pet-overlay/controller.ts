import {
  app,
  BrowserWindow,
  type NativeImage,
  type OffscreenSharedTexture,
  type Rectangle,
} from "electron";
import path from "node:path";
import { IPC } from "../../shared/ipc-channels";
import { PetOverlayHostClient, type DmabufSendResult } from "./host-client";
import { resolvePointerClickCount, type PointerClickState } from "./click-count";
import {
  OVERLAY_HOST_VERSION,
  PROTOCOL_VERSION,
  frameStride,
  pointerButtonName,
  type ControlMessage,
  type DmabufFrameHeader,
  type DmabufRejectReason,
  type DragEvent,
  type HostEvent,
  type PointerEvent,
} from "./protocol";

export interface PetOverlayControllerOptions {
  isDev: boolean;
  binaryPath: string;
  width: number;
  height: number;
  x: number;
  y: number;
  zoom: number;
  alwaysOnTop: boolean;
  showOnReady: boolean;
  /** Integer render scale (physical pixels per logical pixel). */
  scale?: number;
  /** Output name (e.g. HDMI-A-1) selected by Electron; empty/undefined = compositor default. */
  output?: string;
  /** Global logical origin of the selected output; wire positions are output-local. */
  outputOrigin?: { x: number; y: number };
  outputPositions?: Record<string, { x: number; y: number }>;
  followOutputScale?: boolean;
  /** Optional SCM_RIGHTS addon; enables the feature-gated DMA-BUF path. */
  dmabufBridgePath?: string;
}

export interface PetOverlayOutput {
  name: string;
  origin: { x: number; y: number };
  scale: number;
}

type LatestFrame =
  | { kind: "bitmap"; bitmap: Buffer; width: number; height: number }
  | {
      kind: "dmabuf";
      texture: OffscreenSharedTexture;
      fd: number;
      header: Omit<DmabufFrameHeader, "seq">;
    };

interface InFlightDmabufFrame {
  texture: OffscreenSharedTexture;
  sentAt: number;
  generation: number;
}

const MAX_HOST_RESTARTS = 3;
const HOST_RESTART_DELAYS_MS = [500, 1500, 3000];
const MAX_DMABUF_IN_FLIGHT = 4;
const MAX_DMABUF_BACKPRESSURE_ATTEMPTS = 8;
const DMABUF_FEEDBACK_GRACE_MS = 3000;
const DMABUF_ACK_STALL_TIMEOUT_MS = 3000;
const DMABUF_ACK_STALL_CHECK_MS = 1000;
const FALLBACK_DMABUF_REASONS = new Set<DmabufRejectReason>([
  "invalid_modifier",
  "unsupported_modifier",
  "invalid_plane",
  "map_failed",
  "params_failed",
  "import_failed",
  "acquire_sync_unavailable",
  "acquire_sync_timeout",
]);

/**
 * Linux/Wayland pet backend.
 *
 * The renderer is a normal, hidden offscreen BrowserWindow running the exact
 * same Live2D page as the Windows pet. Each painted frame is streamed to a
 * small native Wayland process which owns the real layer-shell surface,
 * computes the alpha input region and handles dragging. Electron never needs
 * to position or hit-test a real Wayland window.
 */
export class PetOverlayController {
  readonly window: BrowserWindow;
  private dmabufRendererWindow: BrowserWindow | null = null;
  private cpuPageLoaded = false;
  private dmabufPageLoaded = false;
  private bitmapFallbackFrame: Extract<LatestFrame, { kind: "bitmap" }> | null = null;
  private readonly options: PetOverlayControllerOptions;
  private renderScale: number;
  private x: number;
  private y: number;
  private output: string | undefined;
  private outputOrigin: { x: number; y: number };
  private outputs: PetOverlayOutput[] = [];
  private outputPositions: Record<string, { x: number; y: number }>;
  private restoreOutput: string | undefined;
  private dragging = false;
  private width: number;
  private height: number;
  private zoom: number;
  private visible: boolean;
  private alwaysOnTop: boolean;
  private host: PetOverlayHostClient | null = null;
  private hostReady = false;
  private hostGeneration = 0;
  private restartAttempts = 0;
  private restartScheduled = false;
  private restartTimer: NodeJS.Timeout | null = null;
  private stableTimer: NodeJS.Timeout | null = null;
  private failed = false;
  private disposed = false;
  private latest: LatestFrame | null = null;
  private lastPointerClick: PointerClickState | null = null;
  private cursor = "default";
  private lastPointerPosition: { x: number; y: number } | null = null;
  private pressedButtons = new Set<"left" | "middle" | "right">();
  private frameSeq = 0;
  private framesSent = 0;
  private framesDropped = 0;
  private lastSentSeq = -1;
  private lastSentAt = 0;
  private lastLatencyMs: number | null = null;
  private lastStatsAt = Date.now();
  private readyEmitted = false;
  private pageLoaded = false;
  private readonly dmabufEnabled: boolean;
  private dmabufReady = false;
  private dmabufFallbackLogged = false;
  private dmabufFallbackActive = false;
  private dmabufCapabilityTimer: NodeJS.Timeout | null = null;
  private dmabufAckWatchdog: NodeJS.Timeout | null = null;
  private dmabufBackpressureAttempts = 0;
  private readonly dmabufInFlight = new Map<number, InFlightDmabufFrame>();

  constructor(options: PetOverlayControllerOptions) {
    this.options = options;
    this.renderScale = Math.max(1, Math.round(options.scale ?? 1));
    this.width = options.width;
    this.height = options.height;
    this.x = options.x;
    this.y = options.y;
    this.output = options.output;
    this.outputOrigin = options.outputOrigin ?? { x: 0, y: 0 };
    this.outputPositions = { ...options.outputPositions };
    this.zoom = options.zoom;
    this.visible = options.showOnReady;
    this.alwaysOnTop = options.alwaysOnTop;
    this.dmabufEnabled = !!options.dmabufBridgePath;

    this.window = this.createRendererWindow(false, "bitmap");
    if (this.dmabufEnabled) {
      this.dmabufRendererWindow = this.createRendererWindow(true, "dmabuf");
    }
    this.updatePageLoaded();
    void this.startHost();
  }

  private createRendererWindow(
    useSharedTexture: boolean,
    role: "bitmap" | "dmabuf",
  ): BrowserWindow {
    const window = new BrowserWindow({
      width: Math.round(this.width * this.renderScale),
      height: Math.round(this.height * this.renderScale),
      show: false,
      frame: false,
      transparent: true,
      skipTaskbar: true,
      resizable: false,
      hasShadow: false,
      focusable: false,
      webPreferences: {
        preload: path.join(app.getAppPath(), "dist", "preload", "preload", "index.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        offscreen: useSharedTexture
          ? { useSharedTexture: true, sharedTexturePixelFormat: "argb" }
          : true,
        backgroundThrottling: false,
        additionalArguments: ["--cyrene-pet-overlay=1"],
      },
    });

    window.setTitle(role === "dmabuf" ? "Cyrene DMA-BUF Renderer" : "Cyrene Pet Overlay");
    const warmFallback = role === "bitmap" && this.dmabufEnabled && !this.dmabufFallbackActive;
    window.webContents.setFrameRate(this.visible ? (warmFallback ? 10 : 60) : 2);
    window.webContents.on("paint", (event, dirty, image) => {
      if (role === "dmabuf") {
        if (this.dmabufRendererWindow === window) {
          this.handleDmabufPaint(event.texture, dirty);
        }
        return;
      }
      if (this.window === window) this.handleBitmapPaint(dirty, image);
    });
    window.webContents.on("cursor-changed", (_event, cursor) => {
      if (this.disposed || this.failed || this.activeRenderer() !== window) return;
      this.cursor = cursor;
      if (this.hostReady) this.host?.sendControl({ type: "cursor", cursor });
    });
    window.webContents.on("console-message", (_event, _level, message) => {
      console.log("[PetOverlayRenderer]", message);
    });

    window.on("closed", () => {
      if (role === "dmabuf") {
        if (this.dmabufRendererWindow === window) this.dmabufRendererWindow = null;
        if (!this.disposed && !this.dmabufFallbackActive) {
          this.disableDmabuf("renderer_failed");
        }
        return;
      }
      if (this.window === window && !this.disposed) this.dispose();
    });
    window.webContents.on("render-process-gone", (_event, details) => {
      if (this.disposed) return;
      if (role === "dmabuf") {
        if (this.dmabufRendererWindow === window) this.disableDmabuf("renderer_failed");
        return;
      }
      if (this.window !== window) return;
      this.fail(new Error(`pet overlay renderer gone: ${details.reason}`));
    });
    window.webContents.on("did-finish-load", () => {
      if (this.disposed) return;
      if (role === "dmabuf") {
        this.dmabufPageLoaded = true;
        window.webContents.send(IPC.PET_VISIBILITY_CHANGED, this.visible);
      } else if (this.window === window) {
        this.cpuPageLoaded = true;
        this.primeRendererWindow(window);
      }
      this.updatePageLoaded();
      this.emitReady();
    });

    if (this.options.isDev) {
      void window.loadURL("http://localhost:5173");
    } else {
      void window.loadFile(path.join(app.getAppPath(), "dist", "renderer", "index.html"));
    }
    return window;
  }

  private setRendererRates(): void {
    const warmFallback = this.dmabufEnabled && !this.dmabufFallbackActive;
    this.window.webContents.setFrameRate(this.visible ? (warmFallback ? 10 : 60) : 2);
    this.dmabufRendererWindow?.webContents.setFrameRate(this.visible ? 60 : 2);
  }

  private primeRendererWindow(window: BrowserWindow): void {
    window.webContents.focus();
    if (this.lastPointerPosition) {
      window.webContents.sendInputEvent({ type: "mouseEnter", ...this.lastPointerPosition });
      window.webContents.sendInputEvent({ type: "mouseMove", ...this.lastPointerPosition });
    }
    window.webContents.send(IPC.PET_VISIBILITY_CHANGED, this.visible);
  }

  private updatePageLoaded(): void {
    this.pageLoaded = this.cpuPageLoaded
      && (!this.dmabufEnabled || this.dmabufFallbackActive || this.dmabufPageLoaded);
  }

  private activeRenderer(): BrowserWindow {
    if (this.dmabufRendererWindow && !this.dmabufFallbackActive) {
      return this.dmabufRendererWindow;
    }
    return this.window;
  }

  private invalidateActiveRenderer(): void {
    const window = this.activeRenderer();
    if (!window.isDestroyed()) window.webContents.invalidate();
  }

  private sendToRenderers(channel: string, payload?: unknown): void {
    const window = this.activeRenderer();
    if (window.isDestroyed()) return;
    if (payload === undefined) window.webContents.send(channel);
    else window.webContents.send(channel, payload);
  }

  private sendInputToRenderers(
    input: Parameters<Electron.WebContents["sendInputEvent"]>[0],
  ): void {
    const window = this.activeRenderer();
    if (!window.isDestroyed()) window.webContents.sendInputEvent(input);
  }

  getRenderMode(): "dmabuf" | "bitmap" {
    return this.dmabufEnabled && !this.dmabufFallbackActive ? "dmabuf" : "bitmap";
  }

  get dmabufWindow(): BrowserWindow | null {
    return this.dmabufRendererWindow;
  }

  private switchToBitmapRenderer(): void {
    if (!this.dmabufEnabled) return;
    const previous = this.dmabufRendererWindow;
    this.dmabufRendererWindow = null;
    this.dmabufPageLoaded = false;
    this.cpuPageLoaded = false;
    this.setRendererRates();
    if (this.bitmapFallbackFrame) {
      this.latest = this.bitmapFallbackFrame;
      this.bitmapFallbackFrame = null;
    }
    this.updatePageLoaded();
    if (!this.window.isDestroyed()) this.window.webContents.reloadIgnoringCache();
    if (previous && !previous.isDestroyed()) previous.destroy();
  }

  getFrameStats(): { sent: number; dropped: number; restarts: number } {
    return { sent: this.framesSent, dropped: this.framesDropped, restarts: this.restartAttempts };
  }

  getPosition(): { x: number; y: number } {
    return { x: this.x, y: this.y };
  }

  getOutput(): string | undefined {
    return this.output;
  }

  reconcileOutputs(outputs: PetOverlayOutput[]): void {
    this.outputs = outputs;
    if (this.output && !outputs.some((item) => item.name === this.output)) {
      this.outputPositions[this.output] = { x: this.x - this.outputOrigin.x, y: this.y - this.outputOrigin.y };
      this.restoreOutput ??= this.output;
    }
    const restore = outputs.find((item) => item.name === this.restoreOutput);
    const position = restore && this.outputPositions[restore.name];
    if (restore && position && !this.dragging) {
      this.restoreOutput = undefined;
      this.output = restore.name;
      this.outputOrigin = restore.origin;
      this.x = restore.origin.x + position.x;
      this.y = restore.origin.y + position.y;
      this.setRenderScale(restore.scale);
      if (this.hostReady) this.sendInit();
    }
  }

  private setRenderScale(scale: number): void {
    if (!this.options.followOutputScale) return;
    // Native Wayland offscreen windows do not reliably shrink after setSize.
    // Keep the highest required sampling scale for this renderer's lifetime.
    const next = Math.max(this.renderScale, Math.min(8, Math.ceil(scale)));
    if (!Number.isFinite(next) || next === this.renderScale) return;
    this.renderScale = next;
    this.clearCachedFrame();
    this.bitmapFallbackFrame = null;
    const pixelWidth = this.width * next;
    const pixelHeight = this.height * next;
    this.window.setSize(pixelWidth, pixelHeight);
    this.dmabufRendererWindow?.setSize(pixelWidth, pixelHeight);
    if (this.hostReady) this.sendInit();
  }

  private sendInit(): void {
    this.host?.sendControl({ type: "init", protocol: PROTOCOL_VERSION,
      width: this.width, height: this.height, x: this.x - this.outputOrigin.x, y: this.y - this.outputOrigin.y,
      scale: this.renderScale, output: this.output,
      dmabuf: this.dmabufEnabled && !this.dmabufFallbackActive });
  }

  isVisible(): boolean {
    return this.visible;
  }

  show(): void {
    if (this.failed || this.disposed) return;
    this.visible = true;
    if (!this.window.isDestroyed()) {
      // Hidden windows render at 2 fps; restore the interactive rate and send
      // the latest frame before asking the compositor to show the surface.
      this.setRendererRates();
      this.sendToRenderers(IPC.PET_VISIBILITY_CHANGED, true);
    }
    if (this.hostReady) {
      this.host?.sendControl({ type: "show" });
      this.flushLatestFrame();
    }
    if (this.dmabufEnabled && !this.latest) this.invalidateActiveRenderer();
  }

  hide(): void {
    if (this.failed || this.disposed) return;
    this.visible = false;
    if (!this.window.isDestroyed()) {
      this.setRendererRates();
      this.sendToRenderers(IPC.PET_VISIBILITY_CHANGED, false);
    }
    if (this.hostReady) this.host?.sendControl({ type: "hide" });
  }

  moveTo(x: number, y: number): void {
    if (this.failed || this.disposed) return;
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.restoreOutput = undefined;
    if (this.hostReady) this.host?.sendControl({
      type: "move", x: this.x - this.outputOrigin.x, y: this.y - this.outputOrigin.y,
    });
    this.emitMoved();
  }

  moveBy(dx: number, dy: number): void {
    this.moveTo(this.x + dx, this.y + dy);
  }

  setZoom(zoom: number): void {
    if (this.failed || this.disposed) return;
    if (!Number.isFinite(zoom) || zoom <= 0) return;
    this.zoom = zoom;
    const width = Math.round(this.options.width / this.options.zoom * zoom);
    const height = Math.round(this.options.height / this.options.zoom * zoom);
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    const pixelWidth = Math.round(width * this.renderScale);
    const pixelHeight = Math.round(height * this.renderScale);
    this.window.setSize(pixelWidth, pixelHeight);
    this.dmabufRendererWindow?.setSize(pixelWidth, pixelHeight);
    this.clearCachedFrame();
    this.bitmapFallbackFrame = null;
    if (this.hostReady) {
      this.host?.sendControl({ type: "size", width, height });
    }
    if (!this.window.isDestroyed()) {
      this.sendToRenderers(IPC.PET_ZOOM, zoom);
    }
  }

  setAlwaysOnTop(alwaysOnTop: boolean): void {
    this.alwaysOnTop = alwaysOnTop;
    if (this.hostReady) {
      this.host?.sendControl({ type: "layer", layer: alwaysOnTop ? "overlay" : "bottom" });
    }
  }

  setInteractive(interactive: boolean): void {
    if (!this.hostReady) return;
    this.host?.sendControl({ type: "interactive", interactive });
  }

  async capturePage(): Promise<NativeImage> {
    const target = this.dmabufRendererWindow && !this.dmabufFallbackActive
      ? this.dmabufRendererWindow
      : this.window;
    return target.webContents.capturePage();
  }

  send(channel: string, payload?: unknown): void {
    this.sendToRenderers(channel, payload);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearRestartTimers();
    this.clearDmabufCapabilityTimer();
    this.clearDmabufAckWatchdog();
    const disposedGeneration = this.hostGeneration;
    this.host?.stop(() => this.releaseAllDmabufFrames(disposedGeneration));
    this.host = null;
    this.hostReady = false;
    this.dmabufReady = false;
    this.clearCachedFrame();
    if (this.dmabufRendererWindow && !this.dmabufRendererWindow.isDestroyed()) {
      this.dmabufRendererWindow.destroy();
      this.dmabufRendererWindow = null;
    }
  }

  private async startHost(): Promise<void> {
    if (this.failed || this.disposed) return;
    this.restartScheduled = false;
    this.clearDmabufCapabilityTimer();
    this.clearDmabufAckWatchdog();
    this.dmabufFallbackLogged = false;
    const generation = ++this.hostGeneration;
    const host = new PetOverlayHostClient(this.options.binaryPath, {
      onEvent: (event) => {
        if (generation === this.hostGeneration) this.handleHostEvent(event);
      },
      onFailure: (error) => {
        if (generation === this.hostGeneration) this.handleHostFailure(error);
      },
      onLog: (message) => console.log("[PetOverlayHost]", message),
    }, ["--layer", this.alwaysOnTop ? "overlay" : "bottom"],
    this.dmabufFallbackActive ? undefined : this.options.dmabufBridgePath);
    this.host = host;

    try {
      await host.start();
    } catch (error) {
      if (this.host !== host || this.disposed) return;
      this.handleHostFailure(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    if (this.disposed || this.failed || this.host !== host) {
      host.stop();
      return;
    }

    this.hostReady = true;
    this.sendInit();
    host.sendControl({
      type: "layer",
      layer: this.alwaysOnTop ? "overlay" : "bottom",
    });
    host.sendControl({ type: "cursor", cursor: this.cursor });
    host.sendControl({ type: this.visible ? "show" : "hide" });
    this.flushLatestFrame();
    if (
      this.dmabufEnabled
      && !this.dmabufFallbackActive
      && this.visible
      && !this.dmabufReady
      && !this.dmabufFallbackLogged
    ) {
      this.dmabufFallbackLogged = true;
      console.warn("[PetOverlay] waiting for DMA-BUF surface feedback");
    }
    if (this.dmabufEnabled && this.visible && !this.latest) this.invalidateActiveRenderer();
    if (!this.dmabufEnabled || this.dmabufFallbackActive || this.dmabufReady) {
      this.emitReady();
    }
    this.scheduleStableReset(generation);
  }

  private scheduleStableReset(generation: number): void {
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.stableTimer = setTimeout(() => {
      this.stableTimer = null;
      if (generation === this.hostGeneration && this.hostReady) {
        this.restartAttempts = 0;
      }
    }, 10_000);
    this.stableTimer.unref?.();
  }

  private handleHostFailure(error: Error): void {
    if (this.failed || this.disposed || this.restartScheduled) return;
    this.hostReady = false;
    this.dmabufReady = false;
    this.clearDmabufCapabilityTimer();
    this.clearDmabufAckWatchdog();
    this.dmabufBackpressureAttempts = 0;
    const failedGeneration = this.hostGeneration;
    this.clearCachedFrame();
    this.cancelPointerButtons();
    if (this.dragging) {
      this.dragging = false;
      this.sendToRenderers(IPC.PET_OVERLAY_DRAG, { phase: "end" });
    }
    const host = this.host;
    this.host = null;
    host?.stop(() => this.releaseAllDmabufFrames(failedGeneration));

    if (this.isUnrecoverable(error) || this.restartAttempts >= MAX_HOST_RESTARTS) {
      this.fail(error);
      return;
    }

    this.restartScheduled = true;
    const delay = HOST_RESTART_DELAYS_MS[
      Math.min(this.restartAttempts, HOST_RESTART_DELAYS_MS.length - 1)
    ];
    this.restartAttempts += 1;
    console.warn(
      `[PetOverlay] host failed (attempt ${this.restartAttempts}/${MAX_HOST_RESTARTS}); retrying in ${delay}ms:`,
      error,
    );
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.restartScheduled = false;
      void this.startHost();
    }, delay);
    this.restartTimer.unref?.();
  }

  private isUnrecoverable(error: Error): boolean {
    return error.message.includes("LAYER_SHELL_UNAVAILABLE")
      || error.message.includes("PROTOCOL_MISMATCH")
      || error.message.includes("HOST_VERSION_MISMATCH");
  }

  private clearRestartTimers(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.stableTimer) {
      clearTimeout(this.stableTimer);
      this.stableTimer = null;
    }
    this.restartScheduled = false;
  }

  private handleDmabufPaint(
    texture: OffscreenSharedTexture | undefined,
    dirtyRect: Rectangle,
  ): void {
    if (this.failed || this.disposed) {
      this.releaseTexture(texture);
      return;
    }

    const size = texture?.textureInfo.codedSize;
    if (!size) {
      this.releaseTexture(texture);
      return;
    }
    if (
      size.width !== this.width * this.renderScale
      || size.height !== this.height * this.renderScale
    ) {
      if (this.dmabufEnabled) this.releaseTexture(texture);
      return;
    }

    if (!this.dmabufEnabled || this.dmabufFallbackActive || !texture) {
      this.releaseTexture(texture);
      return;
    }
    if (this.dmabufReady || !this.hostReady) {
      const frame = this.buildDmabufFrame(texture, dirtyRect);
      if (frame) {
        if (this.dmabufInFlight.size >= MAX_DMABUF_IN_FLIGHT) {
          this.framesDropped += 1;
          this.releaseTexture(texture);
          return;
        }
        this.replaceCachedFrame(frame);
        if (this.hostReady) this.flushLatestFrame();
        return;
      }
    }
    if (this.dmabufReady) {
      this.disableDmabuf("local_incompatible");
      this.releaseTexture(texture);
      return;
    }
    this.framesDropped += 1;
    this.releaseTexture(texture);
  }

  private handleBitmapPaint(_dirtyRect: Rectangle, image: NativeImage | undefined): void {
    if (this.failed || this.disposed) return;
    if (!image || image.isEmpty()) {
      this.framesDropped += 1;
      return;
    }
    const size = image.getSize();
    if (
      size.width !== this.width * this.renderScale
      || size.height !== this.height * this.renderScale
    ) {
      return;
    }
    const bitmap = image.toBitmap();
    const stride = frameStride(bitmap.length, size.width, size.height);
    if (stride === null) {
      console.warn("[PetOverlay] ignored malformed frame", size, bitmap.length);
      return;
    }
    const frame = {
      kind: "bitmap" as const,
      bitmap,
      width: size.width,
      height: size.height,
    };
    if (this.dmabufEnabled && !this.dmabufFallbackActive) {
      if (this.bitmapFallbackFrame?.kind === "bitmap") {
        // Bitmap buffers are ordinary JS buffers; replacing one is safe.
      }
      this.bitmapFallbackFrame = frame;
      return;
    }
    this.replaceCachedFrame(frame);
    if (this.hostReady) this.flushLatestFrame();
  }

  private flushLatestFrame(): void {
    const frame = this.latest;
    const host = this.host;
    if (!frame || !host || !this.hostReady || !this.visible) return;
    const seq = this.frameSeq;
    let result: DmabufSendResult;
    if (frame.kind === "dmabuf") {
      if (!this.dmabufReady) return;
      this.dmabufInFlight.set(seq, {
        texture: frame.texture,
        sentAt: Date.now(),
        generation: this.hostGeneration,
      });
      this.armDmabufAckWatchdog();
      result = host.sendDmabufFrame({ ...frame.header, seq }, frame.fd);
      if (result !== "sent") {
        this.dmabufInFlight.delete(seq);
        if (this.dmabufInFlight.size < MAX_DMABUF_IN_FLIGHT) {
          this.clearDmabufAckWatchdog();
        }
      }
    } else {
      result = host.sendFrame(seq, frame.bitmap, frame.width, frame.height)
        ? "sent"
        : "backpressure";
    }
    if (result === "sent") {
      if (frame.kind === "dmabuf") this.dmabufBackpressureAttempts = 0;
      this.frameSeq += 1;
      this.framesSent += 1;
      this.lastSentSeq = seq;
      this.lastSentAt = Date.now();
      this.latest = null;
    } else {
      this.framesDropped += 1;
      if (frame.kind === "dmabuf") {
        this.releaseTexture(frame.texture);
        this.latest = null;
        this.dmabufBackpressureAttempts += 1;
        if (
          result === "fatal"
          || this.dmabufBackpressureAttempts >= MAX_DMABUF_BACKPRESSURE_ATTEMPTS
        ) {
          this.disableDmabuf("channel_failed");
        }
      }
    }
    if (Date.now() - this.lastStatsAt >= 10_000) {
      this.lastStatsAt = Date.now();
      console.info(
        `[PetOverlay] frames sent=${this.framesSent} dropped=${this.framesDropped} restarts=${this.restartAttempts} latency=${this.lastLatencyMs ?? "?"}ms`,
      );
    }
  }

  private buildDmabufFrame(
    texture: OffscreenSharedTexture,
    dirtyRect: Rectangle,
  ): LatestFrame | null {
    const info = texture.textureInfo;
    const pixmap = info.handle.nativePixmap;
    if (info.pixelFormat !== "bgra" || !pixmap || pixmap.planes.length !== 1) {
      return null;
    }
    const plane = pixmap.planes[0];
    const requiredPlaneBytes = plane.offset
      + plane.stride * info.codedSize.height;
    if (
      !Number.isInteger(plane.fd)
      || plane.fd < 0
      || !Number.isInteger(plane.offset)
      || plane.offset < 0
      || !Number.isInteger(plane.stride)
      || plane.stride < info.codedSize.width * 4
      || !Number.isInteger(plane.size)
      || !Number.isSafeInteger(requiredPlaneBytes)
      || plane.size < requiredPlaneBytes
      || plane.size > 128 * 1024 * 1024
      || !/^(?:0x)?0+$/i.test(pixmap.modifier)
    ) {
      return null;
    }

    const captureUpdate = info.metadata.captureUpdateRect;
    return {
      kind: "dmabuf",
      texture,
      fd: plane.fd,
      header: {
        type: "frame_dmabuf",
        width: info.codedSize.width,
        height: info.codedSize.height,
        pixelFormat: "argb8888",
        modifier: pixmap.modifier,
        planes: [{ offset: plane.offset, stride: plane.stride, size: plane.size }],
        timestampUs: Number.isFinite(info.timestamp) ? info.timestamp : 0,
        dirtyRect: this.clampRect(dirtyRect, info.codedSize.width, info.codedSize.height),
        ...(captureUpdate
          ? { captureUpdateRect: this.clampRect(captureUpdate, info.codedSize.width, info.codedSize.height) }
          : {}),
      },
    };
  }

  private clampRect(rect: Rectangle | undefined, width: number, height: number): Rectangle {
    const x = Math.max(0, Math.min(width, Math.trunc(rect?.x ?? 0)));
    const y = Math.max(0, Math.min(height, Math.trunc(rect?.y ?? 0)));
    return {
      x,
      y,
      width: Math.max(0, Math.min(width - x, Math.trunc(rect?.width ?? width))),
      height: Math.max(0, Math.min(height - y, Math.trunc(rect?.height ?? height))),
    };
  }

  private replaceCachedFrame(frame: LatestFrame): void {
    this.clearCachedFrame();
    this.latest = frame;
  }

  private clearCachedFrame(): void {
    if (this.latest?.kind === "dmabuf") this.releaseTexture(this.latest.texture);
    this.latest = null;
  }

  private releaseAllDmabufFrames(generation?: number): void {
    for (const [seq, frame] of this.dmabufInFlight) {
      if (generation !== undefined && frame.generation !== generation) continue;
      this.dmabufInFlight.delete(seq);
      this.releaseTexture(frame.texture);
    }
    if (this.dmabufInFlight.size < MAX_DMABUF_IN_FLIGHT) {
      this.clearDmabufAckWatchdog();
    }
  }

  private clearDmabufAckWatchdog(): void {
    if (!this.dmabufAckWatchdog) return;
    clearInterval(this.dmabufAckWatchdog);
    this.dmabufAckWatchdog = null;
  }

  private armDmabufAckWatchdog(): void {
    if (this.dmabufInFlight.size < MAX_DMABUF_IN_FLIGHT || this.dmabufAckWatchdog) return;
    this.dmabufAckWatchdog = setInterval(() => {
      if (this.dmabufInFlight.size < MAX_DMABUF_IN_FLIGHT) {
        this.clearDmabufAckWatchdog();
        return;
      }
      const oldest = Math.min(...[...this.dmabufInFlight.values()].map((frame) => frame.sentAt));
      if (Date.now() - oldest >= DMABUF_ACK_STALL_TIMEOUT_MS) {
        this.disableDmabuf("ack_timeout");
      }
    }, DMABUF_ACK_STALL_CHECK_MS);
    this.dmabufAckWatchdog.unref?.();
  }

  private clearDmabufCapabilityTimer(): void {
    if (!this.dmabufCapabilityTimer) return;
    clearTimeout(this.dmabufCapabilityTimer);
    this.dmabufCapabilityTimer = null;
  }

  private scheduleDmabufFallback(): void {
    this.clearDmabufCapabilityTimer();
    this.dmabufCapabilityTimer = setTimeout(() => {
      this.dmabufCapabilityTimer = null;
      if (!this.dmabufReady && !this.dmabufFallbackActive && this.dmabufEnabled) {
        this.disableDmabuf("feedback_timeout");
      }
    }, DMABUF_FEEDBACK_GRACE_MS);
    this.dmabufCapabilityTimer.unref?.();
  }

  private disableDmabuf(reason: DmabufRejectReason): void {
    if (this.dmabufFallbackActive) return;
    this.clearDmabufCapabilityTimer();
    this.clearDmabufAckWatchdog();
    this.dmabufFallbackActive = true;
    this.dmabufReady = false;
    this.dmabufBackpressureAttempts = 0;
    if (reason === "ack_timeout" || reason === "channel_failed") {
      const generation = this.hostGeneration;
      const host = this.host;
      this.host = null;
      this.hostReady = false;
      host?.stop(() => this.releaseAllDmabufFrames(generation));
      void this.startHost();
    } else {
      this.host?.enterBitmapFallback();
    }
    this.clearCachedFrame();
    this.switchToBitmapRenderer();
    if (!this.dmabufFallbackLogged) {
      this.dmabufFallbackLogged = true;
      console.warn(`[PetOverlay] DMA-BUF rejected (${reason}); using bitmap fallback`);
    }
    if (!this.window.isDestroyed()) this.window.webContents.invalidate();
  }

  private releaseTexture(texture: OffscreenSharedTexture | undefined): void {
    if (!texture) return;
    try {
      texture.release();
    } catch (error) {
      console.warn("[PetOverlay] failed to release DMA-BUF texture", error);
    }
  }

  private emitReady(): void {
    if (this.readyEmitted || !this.hostReady || !this.pageLoaded) return;
    this.readyEmitted = true;
    this.window.emit("ready-to-show");
  }

  private emitMoved(): void {
    if (this.window.isDestroyed()) return;
    this.window.emit("moved");
  }

  private handleHostEvent(event: HostEvent): void {
    switch (event.type) {
      case "frame_ack": {
        if (event.seq === this.lastSentSeq && this.lastSentAt > 0) {
          this.lastLatencyMs = Date.now() - this.lastSentAt;
        }
        if (event.mode === "dmabuf") {
          const pending = this.dmabufInFlight.get(event.seq);
          if (pending) {
            this.dmabufInFlight.delete(event.seq);
            if (this.dmabufInFlight.size < MAX_DMABUF_IN_FLIGHT) {
              this.clearDmabufAckWatchdog();
            }
            this.releaseTexture(pending.texture);
            if (event.accepted) {
              this.dmabufBackpressureAttempts = 0;
            }
            if (event.accepted && event.seq === this.lastSentSeq) {
              this.lastLatencyMs = Date.now() - pending.sentAt;
            } else if (!event.accepted) {
              this.framesDropped += 1;
              if (this.visible && event.reason && FALLBACK_DMABUF_REASONS.has(event.reason)) {
                this.disableDmabuf(event.reason);
              }
            }
          }
        }
        break;
      }
      case "ready":
        if (event.version !== OVERLAY_HOST_VERSION) {
          this.fail(new Error(
            `HOST_VERSION_MISMATCH: host ${event.version}, expected ${OVERLAY_HOST_VERSION}`,
          ));
          return;
        }
        if (event.protocol !== PROTOCOL_VERSION) {
          this.fail(new Error(
            `PROTOCOL_MISMATCH: host ${event.protocol}, Electron ${PROTOCOL_VERSION}`,
          ));
          return;
        }
        const hasDmabufChannel = this.host?.hasDmabufChannel() ?? false;
        if (this.dmabufEnabled && !hasDmabufChannel && !this.dmabufFallbackActive) {
          this.disableDmabuf("dmabuf_unavailable");
        }
        const capable = this.dmabufEnabled
          && !!event.dmabuf
          && hasDmabufChannel
          && !this.dmabufFallbackActive;
        this.dmabufReady = capable;
        this.host?.setDmabufReady(capable);
        if (capable) {
          this.clearDmabufCapabilityTimer();
          this.dmabufFallbackLogged = false;
          if (this.visible && !this.latest) this.invalidateActiveRenderer();
          this.emitReady();
        } else {
          if (this.dmabufEnabled && !this.dmabufFallbackActive) {
            this.scheduleDmabufFallback();
          }
          if (this.latest?.kind === "dmabuf") this.clearCachedFrame();
        }
        break;
      case "pointer":
        this.forwardPointer(event);
        break;
      case "drag":
        this.handleDrag(event);
        break;
      case "position":
        if (!this.hostReady) break;
        if (event.output && event.output !== this.output && this.output && !this.dragging
          && !this.outputs.some((item) => item.name === this.output)) {
          this.restoreOutput ??= this.output;
          this.outputPositions[this.output] = { x: this.x - this.outputOrigin.x, y: this.y - this.outputOrigin.y };
        }
        if (event.output !== undefined) this.output = event.output ?? undefined;
        if (Number.isFinite(event.output_x) && Number.isFinite(event.output_y)) {
          this.outputOrigin = { x: event.output_x!, y: event.output_y! };
        }
        this.x = event.x + this.outputOrigin.x;
        this.y = event.y + this.outputOrigin.y;
        if (this.output) this.outputPositions[this.output] = { x: event.x, y: event.y };
        if (event.scale) this.setRenderScale(event.scale);
        this.emitMoved();
        break;
      case "log":
        console.log("[PetOverlayHost]", event.message);
        break;
      case "error":
        this.handleHostFailure(new Error(`${event.code}: ${event.message}`));
        break;
    }
  }

  private forwardPointer(event: PointerEvent): void {
    if (this.window.isDestroyed() && !this.dmabufRendererWindow) return;
    // Host pointer coordinates are logical; the offscreen page is rendered at
    // physical pixels so a 2x buffer stays sharp.
    const x = Math.round(event.x * this.renderScale);
    const y = Math.round(event.y * this.renderScale);
    if (event.event !== "leave") this.lastPointerPosition = { x, y };
    switch (event.event) {
      case "enter":
        this.sendInputToRenderers({ type: "mouseEnter", x, y });
        break;
      case "leave":
        this.lastPointerPosition = null;
        this.sendInputToRenderers({ type: "mouseLeave", x, y });
        break;
      case "motion":
        this.sendInputToRenderers({ type: "mouseMove", x, y });
        break;
      case "down":
      case "up": {
        const button = pointerButtonName(event.button);
        if (!button) return;
        if (event.event === "down") this.pressedButtons.add(button);
        else this.pressedButtons.delete(button);
        const clickCount = event.event === "down"
          ? this.resolveClickCount(button, x, y)
          : this.lastPointerClick?.count ?? 1;
        this.sendInputToRenderers({
          type: event.event === "down" ? "mouseDown" : "mouseUp",
          x,
          y,
          button,
          clickCount,
        });
        break;
      }
      case "cancel":
        this.cancelPointerButtons(pointerButtonName(event.button) ?? undefined);
        break;
      case "axis": {
        const deltaX = event.delta_x ?? 0;
        const deltaY = event.delta_y ?? 0;
        if (deltaX === 0 && deltaY === 0) return;
        this.sendInputToRenderers({
          type: "mouseWheel",
          x,
          y,
          deltaX,
          deltaY,
          canScroll: true,
        });
        break;
      }
    }
  }

  private cancelPointerButtons(button?: "left" | "middle" | "right"): void {
    if (this.window.isDestroyed() && !this.dmabufRendererWindow) {
      this.pressedButtons.clear();
      return;
    }
    for (const pressed of this.pressedButtons) {
      if (button && pressed !== button) continue;
      // Release outside the page so wl_touch.cancel does not click the pressed menu item.
      this.sendInputToRenderers({ type: "mouseUp", x: -1, y: -1, button: pressed, clickCount: 1 });
      this.pressedButtons.delete(pressed);
    }
    this.sendInputToRenderers({ type: "mouseLeave", x: -1, y: -1 });
    this.lastPointerClick = null;
  }

  private resolveClickCount(
    button: "left" | "middle" | "right",
    x: number,
    y: number,
  ): number {
    const result = resolvePointerClickCount(this.lastPointerClick, button, x, y, Date.now());
    this.lastPointerClick = result.state;
    return result.count;
  }

  private handleDrag(event: DragEvent): void {
    if (event.phase === "start") {
      this.dragging = true;
      this.restoreOutput = undefined;
      this.sendToRenderers(IPC.PET_OVERLAY_DRAG, { phase: "start" });
    } else if (event.phase === "end") {
      this.dragging = false;
      this.x = event.x + this.outputOrigin.x;
      this.y = event.y + this.outputOrigin.y;
      this.sendToRenderers(IPC.PET_OVERLAY_DRAG, { phase: "end" });
      this.emitMoved();
    } else {
      this.x = event.x + this.outputOrigin.x;
      this.y = event.y + this.outputOrigin.y;
    }
  }

  private fail(error: Error): void {
    if (this.failed || this.disposed) return;
    this.failed = true;
    console.error("[PetOverlay] failed:", error);
    this.clearRestartTimers();
    this.clearDmabufAckWatchdog();
    const failedGeneration = this.hostGeneration;
    this.host?.stop(() => this.releaseAllDmabufFrames(failedGeneration));
    this.host = null;
    this.hostReady = false;
    this.dmabufReady = false;
    this.clearCachedFrame();
    if (!this.window.isDestroyed()) {
      this.window.emit("pet-overlay-failed", error);
    }
  }
}
