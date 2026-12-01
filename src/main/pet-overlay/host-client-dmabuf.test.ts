import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const channelState = vi.hoisted(() => ({ headers: [] as string[] }));
vi.mock("./dmabuf-channel", () => ({
  openDmabufFdChannel: () => ({
    receiverFd: 0,
    send(header: Buffer): boolean {
      channelState.headers.push(header.toString("utf8"));
      return true;
    },
    close(): void {},
    closeReceiverAfterSpawn(): void {},
  }),
}));

import { PetOverlayHostClient } from "./host-client";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  channelState.headers.length = 0;
});

describe.skipIf(process.platform !== "linux")("PetOverlayHostClient DMA-BUF fallback", () => {
  it("replays the current ordered state before the first bitmap frame", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyrene-dmabuf-fallback-"));
    tempDirs.push(dir);
    const hostPath = path.join(dir, "fake-host.mjs");
    const capturePath = path.join(dir, "controls.json");
    fs.writeFileSync(hostPath, `#!/usr/bin/env node
import fs from "node:fs";
import net from "node:net";
const index = process.argv.indexOf("--socket");
const socket = net.createConnection(process.argv[index + 1]);
const messages = [];
let buffer = "";
socket.setEncoding("utf8");
socket.write(${JSON.stringify(JSON.stringify({ type: "ready", protocol: 2, version: "0.2.0", width: 400, height: 500, output: "TEST-1", scale: 1, dmabuf: true }) + "\n")});
socket.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    messages.push(message);
    if (message.type === "frame") {
      fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(messages));
      process.exit(0);
    }
  }
});
socket.on("error", () => process.exit(1));
`, { mode: 0o755 });

    const client = new PetOverlayHostClient(hostPath, {
      onEvent: () => {},
      onFailure: () => {},
      onLog: () => {},
    }, [], path.join(dir, "mock-addon.node"));
    await client.start(3000);
    client.sendControl({
      type: "init", protocol: 2, width: 400, height: 500, x: 10, y: 20,
      scale: 1, output: "TEST-1", dmabuf: true,
    });
    client.sendControl({ type: "size", width: 300, height: 200 });
    client.sendControl({ type: "move", x: 50, y: 60 });
    client.sendControl({ type: "layer", layer: "overlay" });
    client.sendControl({ type: "cursor", cursor: "hand" });
    client.sendControl({ type: "interactive", interactive: true });
    client.sendControl({ type: "show" });
    expect(channelState.headers).toHaveLength(7);

    client.setDmabufReady(false);
    client.sendControl({ type: "move", x: 70, y: 80 });
    expect(channelState.headers).toHaveLength(8);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fs.existsSync(capturePath)).toBe(false);
    client.enterBitmapFallback();
    expect(client.sendFrame(9, Buffer.alloc(300 * 200 * 4), 300, 200)).toBe(true);

    await vi.waitFor(() => expect(fs.existsSync(capturePath)).toBe(true));
    const messages = JSON.parse(fs.readFileSync(capturePath, "utf8")) as Array<Record<string, unknown>>;
    expect(messages.map((message) => message.type)).toEqual([
      "init", "layer", "cursor", "interactive", "show", "frame",
    ]);
    expect(messages[0]).toMatchObject({
      protocol: 2, width: 300, height: 200, x: 70, y: 80, dmabuf: false,
    });
    client.stop();
  });
});
