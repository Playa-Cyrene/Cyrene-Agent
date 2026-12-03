import { describe, expect, it } from "vitest";
import { parseClipboardFileUris } from "./clipboard";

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
});
