import { describe, expect, it, vi } from "vitest";
import { MAX_CLIPBOARD_TEXT_LENGTH, registerClipboardIpc } from "./clipboard-ipc";
import { IPC } from "../../shared/ipc-channels";

function setup() {
  let handler: ((...args: any[]) => unknown) | undefined;
  const ipc = { handle: vi.fn((channel: string, next: (...args: any[]) => unknown) => {
    expect(channel).toBe(IPC.CLIPBOARD_WRITE_TEXT);
    handler = next;
  }) };
  const writeText = vi.fn();
  registerClipboardIpc({ ipc, writeText });
  return { handler: handler!, writeText };
}

describe("clipboard IPC", () => {
  it("writes validated renderer text to the main clipboard", async () => {
    const { handler, writeText } = setup();
    await expect(Promise.resolve(handler({}, "copy me"))).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("copy me");
  });

  it("rejects non-strings and oversized text", async () => {
    const { handler, writeText } = setup();
    await expect(Promise.resolve(handler({}, 42))).resolves.toBe(false);
    await expect(Promise.resolve(handler({}, "x".repeat(MAX_CLIPBOARD_TEXT_LENGTH + 1)))).resolves.toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });
});
