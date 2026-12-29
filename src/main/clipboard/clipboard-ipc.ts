import type { IpcScope } from "../application/ipc-scope";
import { IPC } from "../../shared/ipc-channels";
import { writeSystemClipboardText } from "../linux/clipboard";

export const MAX_CLIPBOARD_TEXT_LENGTH = 16 * 1024 * 1024;

export interface RegisterClipboardIpcOptions {
  ipc: Pick<IpcScope, "handle">;
  writeText?: (text: string) => void | Promise<void>;
}

/** Renderer text copy goes through Electron's main clipboard on Wayland. */
export function registerClipboardIpc(options: RegisterClipboardIpcOptions): void {
  const writeText = options.writeText ?? writeSystemClipboardText;
  options.ipc.handle(IPC.CLIPBOARD_WRITE_TEXT, async (_event, text: unknown) => {
    if (typeof text !== "string" || text.length > MAX_CLIPBOARD_TEXT_LENGTH) return false;
    await writeText(text);
    return true;
  });
}
