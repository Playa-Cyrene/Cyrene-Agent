import * as path from "node:path";
import { pathToFileURL } from "node:url";
import type { ScreenshotInsertPayload } from "../../shared/ipc-channels";
import type { ScreenshotHelperClient } from "./helper-client";

export type ScreenshotInsertData = ScreenshotInsertPayload;
export type ScreenshotInsertCandidate =
  Omit<ScreenshotInsertPayload, "previewUrl">
  & { previewUrl?: string };

export interface ScreenshotService {
  init(initialHotkey: string): void;
  prewarm(): Promise<void>;
  startFromHotkey(): Promise<{ ok: boolean; reason?: string }>;
  startFromChatButton(
    sendInsert?: (data: ScreenshotInsertData) => void,
    target?: "region" | "window",
  ): Promise<{ ok: boolean; reason?: string }>;
  replaceHotkey(next: string): { ok: boolean; activeHotkey: string | null };
  setHotkeyEnabled?(enabled: boolean): void;
  suspendHotkey(): void;
  resumeHotkey(): void;
  shutdown(): Promise<void>;
}

export interface ScreenshotServiceDeps {
  client: ScreenshotHelperClient;
  sendInsert(data: ScreenshotInsertData): void;
  /** Wayland/Linux native capture backend; mutually exclusive with the Windows helper. */
  capture?(interactive: boolean, target?: "region" | "window"): Promise<{ filePath: string; width: number; height: number }>;
  copyToClipboard?(filePath: string): void | Promise<void>;
  /** Optional annotation editor; return null when the user cancels. */
  annotate?(filePath: string): Promise<string | null>;
  cleanupFile?(filePath: string): void;
  registerShortcut(accelerator: string, callback: () => void): boolean;
  unregisterShortcut(accelerator: string): void;
  /** 原生 helper 是否可用；缺省视为可用（保持既有行为）。 */
  isAvailable?(): boolean;
}

export interface ScreenshotImageProbe {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
}

function pathApiFor(value: string): typeof path.posix {
  return /^(?:[A-Za-z]:[\\/]|\\\\)/.test(value) ? path.win32 : path;
}

function fileUrlFor(filePath: string): string {
  return pathToFileURL(filePath, { windows: pathApiFor(filePath) === path.win32 }).toString();
}

export function validateScreenshotInsert(
  data: ScreenshotInsertCandidate,
  screenshotDirectory: string,
  loadImage: (filePath: string) => ScreenshotImageProbe,
): ScreenshotInsertData | null {
  const pathApi = pathApiFor(screenshotDirectory);
  const root = pathApi.resolve(screenshotDirectory);
  const filePath = pathApi.resolve(data.filePath);
  const relative = pathApi.relative(root, filePath);
  if (
    relative.length === 0
    || relative === ".."
    || relative.startsWith(`..${pathApi.sep}`)
    || pathApi.isAbsolute(relative)
    || pathApi.extname(filePath).toLowerCase() !== ".png"
  ) {
    return null;
  }

  const image = loadImage(filePath);
  if (image.isEmpty()) return null;
  const size = image.getSize();
  if (
    size.width <= 0
    || size.height <= 0
    || size.width !== data.width
    || size.height !== data.height
  ) {
    return null;
  }
  return {
    ...data,
    filePath,
    previewUrl: fileUrlFor(filePath),
  };
}

function reasonFrom(error: unknown): string {
  return error instanceof Error ? error.message : "SCREENSHOT_FAILED";
}

export function createScreenshotService(deps: ScreenshotServiceDeps): ScreenshotService {
  let activeHotkey: string | null = null;
  let suspendedHotkey: string | null = null;
  let desiredHotkey: string | null = null;
  let hotkeyEnabled = true;
  const isAvailable = () => deps.isAvailable?.() ?? true;

  const startFromHotkey = async (): Promise<{ ok: boolean; reason?: string }> => {
    if (!isAvailable()) return { ok: false, reason: "SCREENSHOT_HELPER_UNAVAILABLE" };
    if (deps.capture) {
      try {
        const result = await deps.capture(false);
        await deps.copyToClipboard?.(result.filePath);
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: reasonFrom(error) };
      }
    }
    try {
      await deps.client.start("clipboard-only", "hotkey");
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: reasonFrom(error) };
    }
  };

  const startFromChatButton = async (
    sendInsert: (data: ScreenshotInsertData) => void = deps.sendInsert,
    target: "region" | "window" = "region",
  ): Promise<{ ok: boolean; reason?: string }> => {
    if (!isAvailable()) return { ok: false, reason: "SCREENSHOT_HELPER_UNAVAILABLE" };
    if (deps.capture) {
      try {
        const result = await deps.capture(true, target);
        let filePath = result.filePath;
        let hasAnnotations = false;
        if (deps.annotate) {
          const annotated = await deps.annotate(filePath);
          if (!annotated) {
            deps.cleanupFile?.(filePath);
            return { ok: false, reason: "SCREENSHOT_CANCELLED" };
          }
          filePath = annotated;
          hasAnnotations = true;
        }
        sendInsert({
          filePath,
          width: result.width,
          height: result.height,
          mime: "image/png",
          previewUrl: fileUrlFor(filePath),
          hasAnnotations,
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: reasonFrom(error) };
      }
    }
    try {
      const result = await deps.client.start("clipboard-and-file", "chat-button");
      if (!result.filePath) {
        return { ok: false, reason: "SCREENSHOT_FILE_PATH_REQUIRED" };
      }
      sendInsert({
        filePath: result.filePath,
        width: result.width,
        height: result.height,
        mime: result.mime,
        previewUrl: fileUrlFor(result.filePath),
        hasAnnotations: result.hasAnnotations,
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: reasonFrom(error) };
    }
  };

  const register = (accelerator: string): boolean => {
    try {
      return deps.registerShortcut(accelerator, () => {
        void startFromHotkey();
      });
    } catch {
      return false;
    }
  };

  const replaceHotkey = (
    next: string,
  ): { ok: boolean; activeHotkey: string | null } => {
    if (!isAvailable()) return { ok: true, activeHotkey: null };
    desiredHotkey = next;
    if (!hotkeyEnabled) return { ok: true, activeHotkey: null };
    if (suspendedHotkey) {
      suspendedHotkey = next;
      return { ok: true, activeHotkey: null };
    }
    const previous = activeHotkey;
    if (previous === next) {
      return { ok: true, activeHotkey: previous };
    }
    if (previous) {
      deps.unregisterShortcut(previous);
      activeHotkey = null;
    }
    if (register(next)) {
      activeHotkey = next;
      return { ok: true, activeHotkey };
    }
    if (previous && register(previous)) {
      activeHotkey = previous;
    }
    return { ok: false, activeHotkey };
  };

  return {
    init(initialHotkey) {
      if (!isAvailable()) return;
      replaceHotkey(initialHotkey);
    },
    async prewarm() {
      if (!isAvailable() || deps.capture) return;
      try {
        await deps.client.ensureStarted();
      } catch (error) {
        // Helper availability is optional at app startup. A later screenshot
        // request will retry through ScreenshotHelperClient.start().
        console.warn("[Screenshot] native helper prewarm failed:", error);
      }
    },
    startFromHotkey,
    startFromChatButton,
    replaceHotkey,
    setHotkeyEnabled(enabled) {
      hotkeyEnabled = enabled;
      if (!enabled) {
        if (activeHotkey) deps.unregisterShortcut(activeHotkey);
        activeHotkey = null;
      } else if (!suspendedHotkey && desiredHotkey) {
        replaceHotkey(desiredHotkey);
      }
    },
    suspendHotkey() {
      if (!activeHotkey || suspendedHotkey) return;
      suspendedHotkey = activeHotkey;
      deps.unregisterShortcut(activeHotkey);
      activeHotkey = null;
    },
    resumeHotkey() {
      if (!suspendedHotkey) return;
      if (!hotkeyEnabled) { suspendedHotkey = null; return; }
      if (register(suspendedHotkey)) {
        activeHotkey = suspendedHotkey;
        suspendedHotkey = null;
      }
    },
    async shutdown() {
      if (activeHotkey) {
        deps.unregisterShortcut(activeHotkey);
      }
      activeHotkey = null;
      suspendedHotkey = null;
      await deps.client.shutdown();
    },
  };
}
