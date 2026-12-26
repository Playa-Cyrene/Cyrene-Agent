import { app, BrowserWindow, screen, type NativeImage } from "electron";
import { withLinuxCursorFallback } from "../linux/cursor-position";
import { moveHyprlandWindow } from "../linux/window-placement";
import { IPC } from "../../shared/ipc-channels";
import { createPetWindow, getPetWindowSize, type PetWindowSettingsSlice } from "../startup/create-pet-window";
import {
  createCallWindow,
  createReactChatWindowShell,
  createStickerManagerWindow,
  loadReactChatWindowPage,
  loadOnboardingWindowPage,
  createOnboardingBrowserWindow,
  type ReactChatWindowHandle,
  showReactChatWindow,
} from "./create-aux-windows";
import { CHAT_READY_TIMEOUT_MS, loadWindowForStartup } from "./startup-window-load";
import { createMusicPlayerWindow } from "./create-music-player-window";
import { broadcastToAllWindows } from "./broadcast";
import { PetWindowMoveController } from "../pet-window-movement";
import { normalizeOutputLabel } from "../pet-overlay/output-position";
import { getPetOverlay } from "../pet-overlay";
import { hasCurrentDisclaimerConsent as isCurrentDisclaimerConsent } from "../../shared/disclaimer";
import { setHyprlandWindowAlwaysOnTop } from "../linux/hyprland-always-on-top";

const PET_WINDOW_RESOURCE_RELEASE_DELAY_MS = 30_000;

export interface WindowManagerOptions {
  /** 远程条款由主进程服务统一判定；未注入时兼容内置版本。 */
  hasCurrentDisclaimerConsent?: () => boolean;
  getCurrentAppIconPath: () => string;
  isDev: boolean;
  loadPetWindowSettingsSlice: () => PetWindowSettingsSlice;
  persistPetWindowPosition: (position: { x: number; y: number }, output?: string) => void;
}

export interface WindowManager {
  hasCurrentDisclaimerConsent?(): boolean;
  createOnboardingWindow?(): Promise<BrowserWindow>;
  showOnboardingWindow?(): void;
  closeOnboardingWindow?(): void;
  createPetWindow(showOnReady?: boolean): BrowserWindow;
  /** 创建（或复用）未加载页面的聊天窗口壳；页面加载由显式 load() 驱动。 */
  createReactChatWindowShell(): ReactChatWindowHandle;
  /** 打开聊天窗口：必要时创建壳并加载页面，然后显示并分发会话。 */
  openReactChatWindow(sessionId?: string): Promise<BrowserWindow>;
  openSettings(section?: string): Promise<void>;
  openScheduledTasks(): Promise<void>;
  createStickerManagerWindow(): void;
  createCallWindow(): void;
  createMusicPlayerWindow(): void;

  showPetWindow(): void;
  hidePetWindow(): void;
  togglePetWindow(): void;
  minimizePetWindow(): void;
  setPetWindowAlwaysOnTop(alwaysOnTop: boolean): void;
  setPetWindowInteractive(interactive: boolean): void;
  setPetWindowDragging(isDragging: boolean): void;
  movePetWindowRelative(dx: number, dy: number): void;
  movePetWindowTo(x: number, y: number): void;
  applyPetWindowZoom(zoom: number): void;
  capturePetWindowFrame(): Promise<string | null>;
  capturePetWindow(): Promise<Electron.NativeImage | null>;
  getCursorScreenPosition(): { x: number; y: number };
  setIconForAllWindows(icon: NativeImage): void;
  sendToPetWindow(channel: string, payload?: unknown): void;
  broadcast(channel: string, payload: unknown): void;

  onPetWindowReady(handler: (win: BrowserWindow) => void): void;
  onPetWindowClosed(handler: () => void): void;
  onPetWindowMoved(handler: (position: { x: number; y: number }) => void): void;

  dispose(): void;
}

export function createWindowManager(options: WindowManagerOptions): WindowManager {
  let petWindow: BrowserWindow | null = null;
  let onboardingWindow: BrowserWindow | null = null;
  let chatShell: ReactChatWindowHandle | null = null;
  let chatLoadPromise: Promise<void> | null = null;
  let petWindowReleaseTimer: ReturnType<typeof setTimeout> | null = null;
  const readyHandlers: Array<(win: BrowserWindow) => void> = [];
  const closedHandlers: Array<() => void> = [];
  const movedHandlers: Array<(position: { x: number; y: number }) => void> = [];

  const petWindowMoveController = new PetWindowMoveController(
    () => petWindow,
    () => getPetWindowSize(options.loadPetWindowSettingsSlice().petZoom),
    (position) => {
      const display = screen.getDisplayMatching({
        ...position,
        ...getPetWindowSize(options.loadPetWindowSettingsSlice().petZoom),
      });
      options.persistPetWindowPosition(position, normalizeOutputLabel(display.label));
    },
    undefined,
    (window, bounds) => {
      if (process.platform !== "linux" || !process.env.HYPRLAND_INSTANCE_SIGNATURE) {
        window.setBounds(bounds, false);
        return;
      }
      return moveHyprlandWindow(window as BrowserWindow, bounds).then((moved) => {
        if (!moved) window.setBounds(bounds, false);
      }).catch((error) => {
        console.warn("[WindowManager] Hyprland pet move failed, falling back:", error);
        window.setBounds(bounds, false);
      });
    },
  );

  function getUsablePetWindow(): BrowserWindow | null {
    if (!petWindow || petWindow.isDestroyed()) return null;
    return petWindow;
  }

  function cancelPetWindowResourceRelease(): void {
    if (petWindowReleaseTimer === null) return;
    clearTimeout(petWindowReleaseTimer);
    petWindowReleaseTimer = null;
  }

  function schedulePetWindowResourceRelease(window: BrowserWindow): void {
    // The native overlay is a hidden offscreen window; its visibility is
    // owned by the host process, not BrowserWindow. Keep it alive so the
    // layer surface can be shown again instantly.
    if (getPetOverlay(window)) return;
    cancelPetWindowResourceRelease();
    if (window.isDestroyed() || window.isVisible()) return;
    petWindowReleaseTimer = setTimeout(() => {
      petWindowReleaseTimer = null;
      if (petWindow !== window || window.isDestroyed() || window.isVisible()) return;
      window.destroy();
    }, PET_WINDOW_RESOURCE_RELEASE_DELAY_MS);
  }

  function hasCurrentDisclaimerConsent(): boolean {
    if (options.hasCurrentDisclaimerConsent) return options.hasCurrentDisclaimerConsent();
    const version = options.loadPetWindowSettingsSlice().disclaimerAcceptedVersion;
    return isCurrentDisclaimerConsent(version);
  }

  async function createOnboardingWindow(): Promise<BrowserWindow> {
    if (onboardingWindow && !onboardingWindow.isDestroyed()) return onboardingWindow;
    const window = createOnboardingBrowserWindow();
    onboardingWindow = window;
    let appIsQuitting = false;
    app.once("before-quit", () => { appIsQuitting = true; });
    window.on("close", (event) => {
      if (!hasCurrentDisclaimerConsent() && !appIsQuitting) {
        event.preventDefault();
        app.quit();
      }
    });
    window.on("closed", () => {
      if (onboardingWindow === window) onboardingWindow = null;
    });
    try {
      await loadOnboardingWindowPage(window);
      return window;
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
  }

  function showOnboardingWindow(): void {
    const existing = onboardingWindow;
    if (existing && !existing.isDestroyed()) {
      existing.show();
      existing.focus();
      return;
    }
    void createOnboardingWindow()
      .then((window) => { window.show(); window.focus(); })
      .catch((error) => {
        console.error("[WindowManager] onboarding window failed to load:", error);
        app.quit();
      });
  }

  function setPetWindow(window: BrowserWindow, showOnReady = true): void {
    petWindow = window;
    window.once("ready-to-show", () => {
      if (petWindow !== window || window.isDestroyed()) return;
      const overlay = getPetOverlay(window);
      if (showOnReady) {
        if (overlay) overlay.show(); else window.show();
      } else {
        schedulePetWindowResourceRelease(window);
      }
      for (const handler of readyHandlers) {
        try { handler(window); } catch (err) { console.error("[WindowManager] ready handler failed:", err); }
      }
    });
    window.on("hide", () => schedulePetWindowResourceRelease(window));
    window.on("show", cancelPetWindowResourceRelease);
    window.on("closed", () => {
      cancelPetWindowResourceRelease();
      petWindowMoveController.dispose();
      const wasCurrentPetWindow = petWindow === window;
      if (wasCurrentPetWindow) petWindow = null;
      if (!wasCurrentPetWindow) return;
      for (const handler of closedHandlers) {
        try { handler(); } catch (err) { console.error("[WindowManager] closed handler failed:", err); }
      }
    });
    window.on("moved", () => {
      const win = petWindow;
      if (!win || win.isDestroyed()) return;
      const overlay = getPetOverlay(win);
      try {
        const position = overlay ? overlay.getPosition() : (() => {
          const [x, y] = win.getPosition();
          return { x, y };
        })();
        if (overlay) {
          options.persistPetWindowPosition(position, overlay.getOutput());
        }
        for (const handler of movedHandlers) {
          try { handler(position); } catch (err) { console.error("[WindowManager] moved handler failed:", err); }
        }
      } catch {
        // ignore
      }
    });
    (window as unknown as { on(event: string, listener: (error: Error) => void): void }).on(
      "pet-overlay-failed",
      (error) => {
        if (petWindow !== window) return;
        console.error("[WindowManager] native pet overlay failed, falling back:", error);
        window.destroy();
        petWindow = null;
        try {
          const fallback = createPetWindowInstance(showOnReady, true);
          const settings = options.loadPetWindowSettingsSlice();
          const alwaysOnTop = settings.petAlwaysOnTop ?? true;
          void setHyprlandWindowAlwaysOnTop(fallback, alwaysOnTop);
          if (showOnReady) fallback.show();
        } catch (fallbackError) {
          console.error("[WindowManager] pet fallback failed:", fallbackError);
        }
      },
    );
  }

  function createPetWindowInstance(showOnReady = true, forceNormal = false): BrowserWindow {
    if (petWindow && !petWindow.isDestroyed()) return petWindow;
    const shouldShowOnReady = showOnReady && hasCurrentDisclaimerConsent();
    const win = createPetWindow(
      {
        getCurrentAppIconPath: options.getCurrentAppIconPath,
        isDev: options.isDev,
        loadGeneralSettings: options.loadPetWindowSettingsSlice,
      },
      { showOnReady: shouldShowOnReady, forceNormal },
    );
    setPetWindow(win, shouldShowOnReady);
    const settings = options.loadPetWindowSettingsSlice();
    const alwaysOnTop = settings.petAlwaysOnTop ?? true;
    const overlay = getPetOverlay(win);
    if (overlay) overlay.setAlwaysOnTop(alwaysOnTop);
    else void setHyprlandWindowAlwaysOnTop(win, alwaysOnTop);
    return win;
  }

  return {
    hasCurrentDisclaimerConsent,
    createOnboardingWindow,
    showOnboardingWindow,
    closeOnboardingWindow(): void {
      onboardingWindow?.close();
    },
    createPetWindow(showOnReady = true): BrowserWindow {
      return createPetWindowInstance(showOnReady, false);
    },

    createReactChatWindowShell(): ReactChatWindowHandle {
      if (chatShell && !chatShell.window.isDestroyed()) return chatShell;
      const window = createReactChatWindowShell();
      const handle: ReactChatWindowHandle = {
        window,
        load(sessionId?: string): Promise<void> {
          // load() 缓存同一个 Promise：重复调用不会二次加载；
          // sessionId 通过 show() 分发，而非重新加载页面。
          if (!chatLoadPromise || window.isDestroyed()) {
            chatLoadPromise = loadWindowForStartup({
              window,
              load: () => loadReactChatWindowPage(window, sessionId),
              timeoutMs: CHAT_READY_TIMEOUT_MS,
            }).catch((error) => {
              console.error("[WindowManager] chat page load failed:", error);
              throw error;
            });
          }
          return chatLoadPromise;
        },
        show(sessionId?: string): void {
          if (!hasCurrentDisclaimerConsent()) {
            showOnboardingWindow();
            return;
          }
          showReactChatWindow(sessionId);
        },
      };
      chatShell = handle;
      chatLoadPromise = null;
      return handle;
    },

    async openReactChatWindow(sessionId?: string): Promise<BrowserWindow> {
      const handle = this.createReactChatWindowShell();
      if (!hasCurrentDisclaimerConsent()) {
        showOnboardingWindow();
        return handle.window;
      }
      await handle.load(sessionId);
      handle.show(sessionId);
      return handle.window;
    },

    async openSettings(section = "appearance"): Promise<void> {
      const window = await this.openReactChatWindow();
      window.webContents.send(IPC.SETTINGS_SWITCH_SECTION, section);
    },
    async openScheduledTasks(): Promise<void> {
      const window = await this.openReactChatWindow();
      window.webContents.send(IPC.SETTINGS_SWITCH_SECTION, "tasks");
    },
    createStickerManagerWindow,
    createCallWindow,
    createMusicPlayerWindow,

    showPetWindow(): void {
      if (!hasCurrentDisclaimerConsent()) {
        this.hidePetWindow();
        return;
      }
      const win = getUsablePetWindow();
      if (win) {
        const overlay = getPetOverlay(win);
        if (overlay) overlay.show(); else win.show();
        return;
      }
      // 窗口不存在（如被意外销毁）时兜底重建，保证托盘/设置永远能救回桌宠
      this.createPetWindow(true);
    },
    hidePetWindow(): void {
      const win = getUsablePetWindow();
      if (!win) return;
      const overlay = getPetOverlay(win);
      if (overlay) overlay.hide(); else win.hide();
    },
    togglePetWindow(): void {
      if (!hasCurrentDisclaimerConsent()) {
        this.hidePetWindow();
        return;
      }
      const win = getUsablePetWindow();
      if (!win) {
        this.createPetWindow(true);
        return;
      }
      const overlay = getPetOverlay(win);
      const visible = overlay ? overlay.isVisible() : win.isVisible();
      if (visible) {
        if (overlay) overlay.hide(); else win.hide();
      } else if (overlay) {
        overlay.show();
      } else {
        win.show();
      }
    },
    minimizePetWindow(): void {
      const win = getUsablePetWindow();
      if (!win) return;
      const overlay = getPetOverlay(win);
      if (overlay) overlay.hide(); else win.minimize();
    },
    setPetWindowAlwaysOnTop(alwaysOnTop: boolean): void {
      const win = getUsablePetWindow();
      if (!win) return;
      const overlay = getPetOverlay(win);
      if (overlay) {
        overlay.setAlwaysOnTop(alwaysOnTop);
        return;
      }
      void setHyprlandWindowAlwaysOnTop(win, alwaysOnTop);
    },
    setPetWindowInteractive(interactive: boolean): void {
      const win = getUsablePetWindow();
      if (!win) return;
      const overlay = getPetOverlay(win);
      if (overlay) {
        overlay.setInteractive(interactive);
        return;
      }
      // Linux/其它平台没有鼠标事件转发：忽略后无法通过 pointermove 再恢复交互，
      // 因此保持整窗可交互（透明边角会拦截点击，作为已知限制）。
      if (process.platform !== "win32" && process.platform !== "darwin") return;
      win.setIgnoreMouseEvents(!interactive, { forward: true });
    },
    setPetWindowDragging(isDragging: boolean): void {
      const win = getUsablePetWindow();
      if (!win) return;
      if (getPetOverlay(win)) return;
      if (!isDragging) petWindowMoveController.finishDragging();
      try {
        win.setOpacity(isDragging ? 0.99 : 1.0);
      } catch (error) {
        console.warn("[WindowManager] Failed to update pet window dragging opacity:", error);
      }
    },
    movePetWindowRelative(dx: number, dy: number): void {
      const win = getUsablePetWindow();
      const overlay = getPetOverlay(win);
      if (overlay) {
        overlay.moveBy(dx, dy);
        return;
      }
      petWindowMoveController.moveRelative(dx, dy);
    },
    movePetWindowTo(x: number, y: number): void {
      const win = getUsablePetWindow();
      const overlay = getPetOverlay(win);
      if (overlay) {
        overlay.moveTo(x, y);
        return;
      }
      petWindowMoveController.queueAbsolute(x, y);
    },
    applyPetWindowZoom(zoom: number): void {
      const win = getUsablePetWindow();
      if (!win) return;
      const overlay = getPetOverlay(win);
      if (overlay) {
        overlay.setZoom(zoom);
        return;
      }
      const [x, y] = win.getPosition();
      win.setBounds({ x, y, ...getPetWindowSize(zoom) }, false);
      if (!win.isDestroyed()) {
        win.webContents.send(IPC.PET_ZOOM, zoom);
      }
    },
    async capturePetWindowFrame(): Promise<string | null> {
      const image = await this.capturePetWindow();
      return image ? image.toDataURL() : null;
    },
    async capturePetWindow(): Promise<Electron.NativeImage | null> {
      const win = getUsablePetWindow();
      if (!win) return null;
      const overlay = getPetOverlay(win);
      if (overlay) {
        try {
          return await overlay.capturePage();
        } catch (err) {
          console.error("[WindowManager] capturePetWindow failed:", err);
          return null;
        }
      }
      try {
        return await win.webContents.capturePage();
      } catch (err) {
        console.error("[WindowManager] capturePetWindow failed:", err);
        return null;
      }
    },
    getCursorScreenPosition(): { x: number; y: number } {
      return withLinuxCursorFallback(() => screen.getCursorScreenPoint());
    },
    setIconForAllWindows(icon: NativeImage): void {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.setIcon(icon);
      }
    },
    sendToPetWindow(channel: string, payload?: unknown): void {
      const win = getUsablePetWindow();
      if (!win) return;
      const overlay = getPetOverlay(win);
      if (overlay) {
        overlay.send(channel, payload);
        return;
      }
      if (payload === undefined) win.webContents.send(channel);
      else win.webContents.send(channel, payload);
    },
    broadcast(channel: string, payload: unknown): void {
      broadcastToAllWindows(channel, payload);
    },

    onPetWindowReady(handler: (win: BrowserWindow) => void): void {
      readyHandlers.push(handler);
      if (!petWindow || petWindow.isDestroyed()) return;
      const overlay = getPetOverlay(petWindow);
      const visible = overlay ? overlay.isVisible() : petWindow.isVisible();
      if (visible) {
        try { handler(petWindow); } catch (err) { console.error("[WindowManager] ready handler failed:", err); }
      }
    },
    onPetWindowClosed(handler: () => void): void {
      closedHandlers.push(handler);
    },
    onPetWindowMoved(handler: (position: { x: number; y: number }) => void): void {
      movedHandlers.push(handler);
    },

    dispose(): void {
      cancelPetWindowResourceRelease();
      petWindowMoveController.dispose();
    },
  };
}
