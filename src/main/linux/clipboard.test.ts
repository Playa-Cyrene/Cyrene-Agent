import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseClipboardFileUris, writeSystemClipboardText } from "./clipboard";

const electronMock = vi.hoisted(() => ({ writeText: vi.fn() }));
vi.mock("electron", () => ({
  clipboard: { writeText: electronMock.writeText },
}));

const temporaryRoots: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  electronMock.writeText.mockReset();
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("Wayland clipboard URI parsing", () => {
  it("keeps unique local file URIs and ignores comments or remote targets", () => {
    expect(parseClipboardFileUris([
      "# copied files",
      "file:///tmp/image%201.png",
      "file:///tmp/image%201.png",
      "https://example.com/a.png",
      "file:///home/user/note.txt",
    ].join("\r\n"), "linux")).toEqual(["/tmp/image 1.png", "/home/user/note.txt"]);
  });

  it("ignores malformed entries", () => {
    expect(parseClipboardFileUris("not a uri\nfile:///tmp/%ZZ", "linux")).toEqual([]);
  });

  it("decodes Windows drive paths instead of treating the drive as a root folder", () => {
    expect(parseClipboardFileUris("file:///C:/Users/Example/My%20File.txt", "win32"))
      .toEqual(["C:\\Users\\Example\\My File.txt"]);
  });

  it("preserves Windows UNC paths", () => {
    expect(parseClipboardFileUris("file://server/share/My%20File.txt", "win32"))
      .toEqual(["\\\\server\\share\\My File.txt"]);
  });

  it("ignores remote file URI authorities", () => {
    expect(parseClipboardFileUris("file://remote.example/etc/passwd", "linux")).toEqual([]);
  });

  it.skipIf(process.platform !== "linux")("falls back once when wl-copy closes stdin before reading", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cyrene-wl-copy-"));
    temporaryRoots.push(root);
    const script = path.join(root, "wl-copy");
    fs.writeFileSync(script, "#!/usr/bin/env node\nprocess.exit(1);\n", { mode: 0o755 });
    vi.stubEnv("WAYLAND_DISPLAY", "wayland-test");
    vi.stubEnv("XDG_RUNTIME_DIR", root);
    vi.stubEnv("PATH", `${root}${path.delimiter}${process.env.PATH ?? ""}`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const text = "x".repeat(4 * 1024 * 1024);

    try {
      await expect(writeSystemClipboardText(text)).resolves.toBeUndefined();
      // 让子进程退出后可能迟到的 stdin EPIPE 有机会触发；未监听 error 时这里会失败。
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(electronMock.writeText).toHaveBeenCalledOnce();
      expect(electronMock.writeText).toHaveBeenCalledWith(text);
    } finally {
      warn.mockRestore();
    }
  });
});
