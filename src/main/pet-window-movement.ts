import type { Rectangle, Size } from "electron";
import { normalizeWindowCoordinate, normalizeWindowPosition, type WindowPosition } from "./window-position";

export interface PetWindowLike {
  isDestroyed(): boolean;
  getPosition(): number[];
  setBounds(bounds: Rectangle, animate?: boolean): void;
}

type PositionLogger = (message: string, error: unknown) => void;
type WindowMover = (window: PetWindowLike, bounds: Rectangle) => void | Promise<void>;

export class PetWindowMoveController {
  private pendingPosition: WindowPosition | null = null;
  private moveTimer: ReturnType<typeof setTimeout> | null = null;
  private lastWindow: PetWindowLike | null = null;
  private lastPosition: WindowPosition | null = null;
  private moving = false;
  private queuedMove: { window: PetWindowLike; bounds: Rectangle } | null = null;

  constructor(
    private readonly getWindow: () => PetWindowLike | null,
    private readonly getWindowSize: () => Size,
    private readonly persistPosition: (position: WindowPosition) => void,
    private readonly logWarning: PositionLogger = (message, error) => console.warn(message, error),
    private readonly moveWindow: WindowMover = (window, bounds) => window.setBounds(bounds, false),
  ) {}

  moveRelative(dx: unknown, dy: unknown): void {
    const normalizedDx = normalizeWindowCoordinate(dx);
    const normalizedDy = normalizeWindowCoordinate(dy);
    if (normalizedDx === null || normalizedDy === null) return;

    const window = this.getUsableWindow();
    if (!window) return;
    try {
      const current = this.currentPosition(window);
      if (!current) return;
      const { x, y } = current;
      const position = normalizeWindowPosition(x + normalizedDx, y + normalizedDy);
      if (!position) return;
      this.applyPosition(window, position);
    } catch (error) {
      this.logWarning("[Cyrene] Failed to move pet window relatively:", error);
    }
  }

  queueAbsolute(x: unknown, y: unknown): void {
    const position = normalizeWindowPosition(x, y);
    if (!position) return;
    this.pendingPosition = position;
    if (this.moveTimer !== null) return;
    this.moveTimer = setTimeout(() => {
      this.moveTimer = null;
      this.flushPending();
    }, 16);
  }

  finishDragging(): void {
    if (this.moveTimer !== null) {
      clearTimeout(this.moveTimer);
      this.moveTimer = null;
    }
    this.flushPending();

    const window = this.getUsableWindow();
    if (!window) return;
    try {
      const position = this.currentPosition(window);
      if (position) this.persistPosition(position);
    } catch (error) {
      this.logWarning("[Cyrene] Failed to persist the pet window position:", error);
    }
  }

  dispose(): void {
    if (this.moveTimer !== null) clearTimeout(this.moveTimer);
    this.moveTimer = null;
    this.pendingPosition = null;
    this.queuedMove = null;
    this.lastWindow = null;
    this.lastPosition = null;
  }

  private flushPending(): void {
    const position = this.pendingPosition;
    this.pendingPosition = null;
    if (!position) return;

    const window = this.getUsableWindow();
    if (!window) return;
    try {
      this.applyPosition(window, position);
    } catch (error) {
      this.logWarning("[Cyrene] Failed to move pet window:", error);
    }
  }

  private applyPosition(window: PetWindowLike, position: WindowPosition): void {
    const current = this.currentPosition(window);
    if (current?.x === position.x && current.y === position.y) return;
    this.lastWindow = window;
    this.lastPosition = position;
    // 固定配置中的逻辑尺寸，避免分数缩放下连续移动时累积像素取整误差。
    this.queueWindowMove(window, { ...position, ...this.getWindowSize() });
  }

  private currentPosition(window: PetWindowLike): WindowPosition | null {
    // 仅在异步 compositor move 在途时使用目标位置；否则窗口可能已被系统或用户外部移动，
    // 必须重新读取实际坐标，避免相对移动和拖动结束持久化跳回旧位置。
    if (this.moving && window === this.lastWindow && this.lastPosition) return this.lastPosition;
    const [x, y] = window.getPosition();
    return normalizeWindowPosition(x, y);
  }

  private queueWindowMove(window: PetWindowLike, bounds: Rectangle): void {
    if (this.moving) {
      this.queuedMove = { window, bounds };
      return;
    }
    const result = this.moveWindow(window, bounds);
    if (!(result instanceof Promise)) return;
    this.moving = true;
    void result.catch((error) => {
      this.logWarning("[Cyrene] Failed to move pet window:", error);
    }).finally(() => {
      this.moving = false;
      const next = this.queuedMove;
      this.queuedMove = null;
      if (next) this.queueWindowMove(next.window, next.bounds);
    });
  }

  private getUsableWindow(): PetWindowLike | null {
    const window = this.getWindow();
    return window && !window.isDestroyed() ? window : null;
  }
}
