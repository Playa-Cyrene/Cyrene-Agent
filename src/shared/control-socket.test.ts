import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolveControlSocketDirectory,
  resolveControlSocketPath,
  isWindowsNamedPipePath,
} from "./control-socket";

describe("control socket path", () => {
  it("uses XDG_RUNTIME_DIR when it is available", () => {
    const runtimeDir = path.join(path.sep, "run", "user", "1234");
    expect(resolveControlSocketDirectory({ XDG_RUNTIME_DIR: runtimeDir })).toBe(runtimeDir);
    expect(resolveControlSocketPath({ XDG_RUNTIME_DIR: runtimeDir }, "linux")).toBe(
      path.join(runtimeDir, "cyrene-control.sock"),
    );
  });

  it("uses a user-specific private fallback instead of the shared temp root", () => {
    const socketPath = resolveControlSocketPath({ XDG_RUNTIME_DIR: "  " }, "linux");
    const uid = process.getuid?.();
    const expectedDirectory = uid === undefined
      ? path.join(os.tmpdir(), "cyrene-control-user-")
      : path.join(os.tmpdir(), `cyrene-control-uid-${uid}`);

    if (uid === undefined) {
      expect(path.dirname(socketPath).startsWith(expectedDirectory)).toBe(true);
    } else {
      expect(path.dirname(socketPath)).toBe(expectedDirectory);
    }
    expect(socketPath).not.toBe(path.join(os.tmpdir(), "cyrene-control.sock"));
    expect(path.basename(socketPath)).toBe("cyrene-control.sock");
  });

  it("uses a Windows named-pipe path outside the temp filesystem", () => {
    const socketPath = resolveControlSocketPath({}, "win32");
    expect(isWindowsNamedPipePath(socketPath)).toBe(true);
    expect(socketPath).toMatch(/^\\\\\.\\pipe\\cyrene-control-(?:uid-\d+|user-[a-f0-9]{16})$/);
  });
});
