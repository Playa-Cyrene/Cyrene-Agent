import net from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cmdControl } from "./control";
import { resolveControlSocketPath } from "../../shared/control-socket";
import { errLine } from "../util/log";

vi.mock("../util/log", () => ({ outLine: vi.fn(), errLine: vi.fn() }));

describe.skipIf(process.platform === "win32")("桌面控制命令", () => {
  let dir: string;
  let server: net.Server;
  beforeEach(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "ctrl-"));
    vi.stubEnv("XDG_RUNTIME_DIR", dir);
    server = net.createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(resolveControlSocketPath(), resolve);
    });
  });
  afterEach(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("等待用户标注超过三秒后仍接收保存结果", async () => {
    server.on("connection", (peer) => {
      peer.once("data", () => setTimeout(() => peer.end('{"ok":true}\n'), 3200));
    });
    expect(await cmdControl("screenshot-window")).toBe(0);
    expect(errLine).not.toHaveBeenCalled();
  }, 10_000);

  it("保留用户取消的结果", async () => {
    server.on("connection", (peer) => peer.once("data", () => peer.end('{"ok":false,"error":"SCREENSHOT_CANCELLED"}\n')));
    expect(await cmdControl("screenshot-window")).toBe(1);
    expect(errLine).toHaveBeenCalledWith(expect.stringContaining("SCREENSHOT_CANCELLED"));
  });

  it("标注期间应用退出时结束等待", async () => {
    server.on("connection", (peer) => peer.once("data", () => peer.end()));
    expect(await cmdControl("screenshot-window")).toBe(1);
    expect(errLine).toHaveBeenCalledOnce();
  }, 1500);
});
