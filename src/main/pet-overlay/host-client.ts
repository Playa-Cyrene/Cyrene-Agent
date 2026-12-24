import { spawn, type ChildProcess } from "node:child_process";
import { chmod, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  encodeControl,
  encodeDmabufFrameHeader,
  encodeFrameHeader,
  OVERLAY_HOST_VERSION,
  parseHostEvent,
  PROTOCOL_VERSION,
  type ControlMessage,
  type DmabufFrameHeader,
  type HostEvent,
  type InitMessage,
  type InteractiveMessage,
  type LayerMessage,
  type CursorMessage,
} from "./protocol";
import { openDmabufFdChannel, type DmabufFdChannel } from "./dmabuf-channel";

export interface OverlayHostCallbacks {
  onEvent(event: HostEvent): void;
  onFailure(error: Error): void;
  onLog(message: string): void;
}

export type DmabufSendResult = "sent" | "backpressure" | "fatal";

interface StartWaiter {
  resolve(): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

/**
 * Owns the native `cyrene-overlay-host` process and its Unix socket.
 *
 * Electron is the server: it creates a per-process socket in the temp
 * directory, spawns the host with that path, and the host connects back. This
 * makes process startup ordering explicit and keeps stale sockets bounded to
 * one process.
 */
export class PetOverlayHostClient {
  private readonly socketPath: string;
  private server: net.Server | null = null;
  private socket: net.Socket | null = null;
  private child: ChildProcess | null = null;
  private lineBuffer = "";
  private ready = false;
  private stopped = false;
  private waiter: StartWaiter | null = null;
  private cancelStart: ((error: Error) => void) | null = null;
  private dmabufChannel: DmabufFdChannel | null = null;
  private dmabufReady = false;
  private bitmapFallbackActive = false;
  private pendingDmabufControls: Buffer[] = [];
  private latestInit: InitMessage | null = null;
  private latestLayer: LayerMessage | null = null;
  private latestCursor: CursorMessage | null = null;
  private latestInteractive: InteractiveMessage | null = null;
  private latestVisibility: "show" | "hide" | null = null;
  private readonly callbacks: OverlayHostCallbacks;

  constructor(
    private readonly binaryPath: string,
    callbacks: OverlayHostCallbacks,
    private readonly extraArgs: string[] = [],
    private readonly dmabufAddonPath?: string,
  ) {
    this.socketPath = path.join(
      os.tmpdir(),
      `cyrene-overlay-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.sock`,
    );
    this.callbacks = callbacks;
  }

  get socketFilePath(): string {
    return this.socketPath;
  }

  hasDmabufChannel(): boolean {
    return this.dmabufChannel !== null;
  }

  async start(timeoutMs = 8000): Promise<void> {
    let server: net.Server | null = null;
    let rejectStart!: (error: Error) => void;
    const cancelled = new Promise<never>((_, reject) => {
      rejectStart = reject;
    });
    this.cancelStart = rejectStart;
    try {
      this.assertRunning();
      await Promise.race([rm(this.socketPath, { force: true }), cancelled]);
      this.assertRunning();

      server = net.createServer((socket) => this.attachSocket(socket));
      this.server = server;
      const listening = new Promise<void>((resolve, reject) => {
        server!.once("error", reject);
        server!.listen(this.socketPath, () => {
          server!.off("error", reject);
          resolve();
        });
      });
      await Promise.race([listening, cancelled]);
      this.assertRunning();
      // The socket only serves this app's host process; keep other local users
      // from injecting frames or pointer events.
      await Promise.race([chmod(this.socketPath, 0o600), cancelled]);
      this.assertRunning();

      const readyPromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`overlay host did not become ready within ${timeoutMs}ms`));
        }, timeoutMs);
        this.waiter = { resolve, reject, timer };
      });

      let dmabufChannel: DmabufFdChannel | null = null;
      if (this.dmabufAddonPath) {
        try {
          dmabufChannel = openDmabufFdChannel(this.dmabufAddonPath);
        } catch (error) {
          this.callbacks.onLog(
            `DMA-BUF bridge unavailable; using bitmap fallback: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      this.dmabufChannel = dmabufChannel;
      const childArgs = [
        "--socket",
        this.socketPath,
        ...this.extraArgs,
        // Node remaps the stdio array entry at index 3 to child fd 3. The
        // parent-side receiver descriptor number is unrelated in the child.
        ...(dmabufChannel ? ["--dmabuf-fd", "3"] : []),
      ];
      const child = spawn(this.binaryPath, childArgs, {
        stdio: dmabufChannel
          ? ["ignore", "ignore", "pipe", dmabufChannel.receiverFd]
          : ["ignore", "ignore", "pipe"],
        env: process.env,
      });
      dmabufChannel?.closeReceiverAfterSpawn();
      this.child = child;

      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        for (const line of chunk.split(/\r?\n/)) {
          if (line.trim()) this.callbacks.onLog(line);
        }
      });
      child.once("error", (error) => {
        this.fail(new Error(`failed to spawn overlay host: ${error.message}`));
      });
      child.once("exit", (code, signal) => {
        if (this.stopped) return;
        this.fail(
          new Error(`overlay host exited (code=${code}, signal=${signal})`),
        );
      });

      await Promise.race([readyPromise, cancelled]);
      this.assertRunning();
    } catch (error) {
      if (this.stopped) {
        await this.cleanupCancelledStart(server);
        throw new Error("overlay host stopped", { cause: error });
      }
      this.stop();
      throw error;
    } finally {
      if (this.cancelStart === rejectStart) this.cancelStart = null;
    }
  }

  sendControl(message: ControlMessage): void {
    this.recordControl(message);
    const encoded = encodeControl(message);
    if (this.dmabufChannel && !this.bitmapFallbackActive) {
      // Once ordered controls are queued, later controls must use the same
      // channel until the queue drains. Otherwise a new size/show could
      // overtake an older one on the ordinary stream.
      this.pendingDmabufControls.push(encoded);
      this.flushDmabufControls();
      return;
    }
    const socket = this.socket;
    if (!socket || socket.destroyed) return;
    socket.write(encoded);
  }

  private recordControl(message: ControlMessage): void {
    switch (message.type) {
      case "init":
        this.latestInit = { ...message };
        break;
      case "size":
        if (this.latestInit) {
          this.latestInit = { ...this.latestInit, width: message.width, height: message.height };
        }
        break;
      case "move":
        if (this.latestInit) this.latestInit = { ...this.latestInit, x: message.x, y: message.y };
        break;
      case "layer":
        this.latestLayer = { ...message };
        break;
      case "cursor":
        this.latestCursor = { ...message };
        break;
      case "interactive":
        this.latestInteractive = { ...message };
        break;
      case "show":
      case "hide":
        this.latestVisibility = message.type;
        break;
      case "quit":
        break;
    }
  }

  private writeBitmapBootstrap(): void {
    const socket = this.socket;
    if (!socket || socket.destroyed || !this.latestInit) return;
    const messages: ControlMessage[] = [
      { ...this.latestInit, dmabuf: false },
      ...(this.latestLayer ? [this.latestLayer] : []),
      ...(this.latestCursor ? [this.latestCursor] : []),
      ...(this.latestInteractive ? [this.latestInteractive] : []),
      ...(this.latestVisibility ? [{ type: this.latestVisibility }] : []),
    ];
    for (const message of messages) socket.write(encodeControl(message));
  }

  private sendFailure(error: unknown): "backpressure" | "fatal" {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return code === "EAGAIN" || code === "ENOBUFS" ? "backpressure" : "fatal";
  }

  private flushDmabufControls(): "flushed" | "backpressure" | "fatal" {
    const channel = this.dmabufChannel;
    if (!channel) return "fatal";
    while (this.pendingDmabufControls.length > 0) {
      const encoded = this.pendingDmabufControls[0];
      try {
        if (!channel.send(encoded)) return "fatal";
      } catch (error) {
        const result = this.sendFailure(error);
        if (result === "fatal") {
          this.callbacks.onLog(
            `DMA-BUF control send failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
        return result;
      }
      this.pendingDmabufControls.shift();
    }
    return "flushed";
  }

  /**
   * Returns false when the frame should be dropped (host not ready or the
   * socket is falling behind). Frames are disposable; stale frames are worse
   * than a dropped frame.
   */
  sendFrame(seq: number, bitmap: Buffer, width: number, height: number): boolean {
    if (this.dmabufChannel && !this.bitmapFallbackActive) return false;
    const socket = this.socket;
    if (!this.ready || !socket || socket.destroyed) return false;
    if (socket.writableLength > bitmap.length * 2) return false;

    const stride = bitmap.length / height;
    socket.write(encodeFrameHeader(seq, width, height, stride));
    socket.write(bitmap);
    return true;
  }

  setDmabufReady(ready: boolean): void {
    // Output switches temporarily invalidate surface feedback. Keep controls
    // on the ordered channel and resume DMA-BUF if capability returns.
    this.dmabufReady = ready && this.dmabufChannel !== null && !this.bitmapFallbackActive;
  }

  enterBitmapFallback(): void {
    if (this.bitmapFallbackActive) return;
    this.bitmapFallbackActive = true;
    this.dmabufReady = false;
    // The ordinary stream has not seen controls while DMA-BUF mode was
    // active. Rebuild its decoder/surface state from the latest snapshot,
    // then subsequent bitmap frames share that stream and stay ordered.
    this.pendingDmabufControls.length = 0;
    this.writeBitmapBootstrap();
  }

  sendDmabufFrame(header: DmabufFrameHeader, fd: number): DmabufSendResult {
    const channel = this.dmabufChannel;
    if (!this.ready || !this.dmabufReady || !channel) return "fatal";
    const controlResult = this.flushDmabufControls();
    if (controlResult !== "flushed") return controlResult;
    try {
      return channel.send(encodeDmabufFrameHeader(header), fd) ? "sent" : "fatal";
    } catch (error) {
      const result = this.sendFailure(error);
      if (result === "fatal") {
        this.callbacks.onLog(
          `DMA-BUF send failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return result;
    }
  }

  stop(onStopped?: () => void): void {
    if (this.stopped) {
      onStopped?.();
      return;
    }
    this.stopped = true;
    this.ready = false;
    this.dmabufReady = false;
    this.cancelStart?.(new Error("overlay host stopped"));
    this.cancelStart = null;
    this.rejectWaiter(new Error("overlay host stopped"));

    this.sendControl({ type: "quit" });
    this.socket?.end();
    this.socket?.destroy();
    this.socket = null;
    this.pendingDmabufControls.length = 0;
    this.dmabufChannel?.close();
    this.dmabufChannel = null;

    const child = this.child;
    this.child = null;
    const childRunning = child !== null && child.exitCode === null && child.signalCode === null;
    if (onStopped) {
      if (childRunning) child.once("exit", onStopped);
      else queueMicrotask(onStopped);
    }
    if (child && childRunning) {
      child.kill("SIGTERM");
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }, 750).unref();
    }

    const server = this.server;
    this.server = null;
    if (server) {
      try { server.close(); } catch { /* not listening yet */ }
    }
    void rm(this.socketPath, { force: true }).catch(() => {});
  }

  private assertRunning(): void {
    if (this.stopped) throw new Error("overlay host stopped");
  }

  private async cleanupCancelledStart(server: net.Server | null): Promise<void> {
    this.ready = false;
    this.rejectWaiter(new Error("overlay host stopped"));
    if (server) {
      try { server.close(); } catch { /* not listening yet */ }
    }
    if (this.server === server) this.server = null;
    await rm(this.socketPath, { force: true }).catch(() => {});
  }

  private attachSocket(socket: net.Socket): void {
    if (this.stopped) {
      socket.destroy();
      return;
    }
    if (this.socket) {
      socket.destroy();
      return;
    }
    this.socket = socket;
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => this.handleChunk(chunk));
    socket.on("error", (error) => this.fail(error));
    socket.on("close", () => {
      if (this.socket === socket) this.socket = null;
    });
  }

  private handleChunk(chunk: string): void {
    this.lineBuffer += chunk;
    let newline = this.lineBuffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.lineBuffer.slice(0, newline);
      this.lineBuffer = this.lineBuffer.slice(newline + 1);
      const event = parseHostEvent(line);
      if (event) this.handleEvent(event);
      newline = this.lineBuffer.indexOf("\n");
    }
  }

  private handleEvent(event: HostEvent): void {
    if (event.type === "position" && this.latestInit) {
      this.latestInit = {
        ...this.latestInit,
        x: event.x,
        y: event.y,
        output: event.output ?? undefined,
      };
    }
    if (event.type === "ready") {
      if (event.version !== OVERLAY_HOST_VERSION) {
        this.fail(new Error(
          `HOST_VERSION_MISMATCH: host ${event.version ?? "missing"}, expected ${OVERLAY_HOST_VERSION}`,
        ));
        return;
      }
      if (event.protocol !== PROTOCOL_VERSION) {
        this.fail(new Error(
          `PROTOCOL_MISMATCH: host ${event.protocol}, Electron ${PROTOCOL_VERSION}`,
        ));
        return;
      }
      if (this.latestInit) {
        this.latestInit = {
          ...this.latestInit,
          width: event.width,
          height: event.height,
          output: event.output ?? undefined,
          scale: event.scale,
        };
      }
      this.setDmabufReady(event.dmabuf);
      this.ready = true;
      this.waiter?.resolve();
      this.clearWaiter();
    } else if (event.type === "error") {
      this.fail(new Error(`${event.code}: ${event.message}`));
    }
    this.callbacks.onEvent(event);
  }

  private fail(error: Error): void {
    if (this.stopped) return;
    this.ready = false;
    this.rejectWaiter(error);
    this.callbacks.onFailure(error);
  }

  private rejectWaiter(error: Error): void {
    if (!this.waiter) return;
    this.waiter.reject(error);
    this.clearWaiter();
  }

  private clearWaiter(): void {
    if (!this.waiter) return;
    clearTimeout(this.waiter.timer);
    this.waiter = null;
  }
}
