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
    ].join("\r\n"))).toEqual(["/tmp/image 1.png", "/home/user/note.txt"]);
  });

  it("ignores malformed entries", () => {
    expect(parseClipboardFileUris("not a uri\nfile:///tmp/%ZZ")).toEqual([]);
  });
});
