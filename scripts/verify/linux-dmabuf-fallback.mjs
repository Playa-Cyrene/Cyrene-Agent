#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (!process.env.WAYLAND_DISPLAY || !process.env.HYPRLAND_INSTANCE_SIGNATURE) {
  throw new Error("A running Hyprland/Wayland host session is required");
}
const hostPath = path.join(repoRoot, "resources/bin/linux/cyrene-overlay-host");
const addonPath = path.join(repoRoot, "resources/bin/linux/cyrene-fd-bridge.node");
const require = createRequire(import.meta.url);
const { PetOverlayHostClient } = require(
  path.join(repoRoot, "dist/main/main/pet-overlay/host-client.js"),
);
const wait = async (condition, label) => {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const result = await condition();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timeout: ${label}`);
};

const started = Math.floor(Date.now() / 1000);
async function verifyFrameBeforeInit() {
  const failures = [];
  const events = [];
  const client = new PetOverlayHostClient(hostPath, {
    onEvent: (event) => events.push(event),
    onFailure: (error) => failures.push(error),
    onLog: () => {},
  }, ["--layer", "overlay"], addonPath);
  let fd = -1;
  try {
    await client.start(8000);
    await wait(() => events.some((event) => event.type === "ready" && event.dmabuf), "DMA-BUF ready");
    fd = openSync("/dev/zero", "r");
    assert.equal(client.sendDmabufFrame({
      type: "frame_dmabuf", seq: 0, width: 80, height: 100,
      pixelFormat: "argb8888", modifier: "0",
      planes: [{ offset: 0, stride: 320, size: 32_000 }],
      timestampUs: 0,
      dirtyRect: { x: 0, y: 0, width: 80, height: 100 },
    }, fd), "sent");
    closeSync(fd);
    fd = -1;
    await wait(
      () => failures.some((error) => /DMABUF_CHANNEL_FAILED/.test(error.message))
        || events.some((event) => event.type === "error" && event.code === "DMABUF_CHANNEL_FAILED"),
      "DMA-BUF frame-before-init rejection",
    );
  } finally {
    if (fd >= 0) closeSync(fd);
    client.stop();
  }
}

await verifyFrameBeforeInit();
const events = [];
const failures = [];
const logs = [];
const client = new PetOverlayHostClient(hostPath, {
  onEvent: (event) => events.push(event),
  onFailure: (error) => failures.push(error),
  onLog: (message) => logs.push(message),
}, ["--layer", "overlay"], addonPath);

let sourceFd = -1;
try {
  await client.start(8000);
  client.sendControl({
    type: "init", protocol: 2, width: 80, height: 100, x: 50, y: 50,
    scale: 1, dmabuf: true,
  });
  client.sendControl({ type: "layer", layer: "overlay" });
  client.sendControl({ type: "interactive", interactive: false });
  client.sendControl({ type: "show" });
  await wait(() => events.some((event) => event.type === "ready" && event.dmabuf), "DMA-BUF ready");

  sourceFd = openSync("/dev/zero", "r");
  const rejected = client.sendDmabufFrame({
    type: "frame_dmabuf", seq: 0, width: 80, height: 100,
    pixelFormat: "argb8888", modifier: "2",
    planes: [{ offset: 0, stride: 320, size: 32_000 }],
    timestampUs: 0,
    dirtyRect: { x: 0, y: 0, width: 80, height: 100 },
  }, sourceFd);
  assert.equal(rejected, "sent");
  closeSync(sourceFd);
  sourceFd = -1;

  const dmabufReject = await wait(() => events.find((event) =>
    event.type === "frame_ack"
    && event.mode === "dmabuf"
    && event.seq === 0
    && event.accepted === false), "DMA-BUF rejection ack");
  assert.equal(dmabufReject.reason, "unsupported_modifier");

  client.enterBitmapFallback();
  const pixels = Buffer.alloc(80 * 100 * 4);
  for (let index = 3; index < pixels.length; index += 4) pixels[index] = 255;
  assert.equal(client.sendFrame(1, pixels, 80, 100), true);
  await wait(() => events.find((event) =>
    event.type === "frame_ack"
    && event.mode === "shm"
    && event.seq === 1
    && event.accepted === true), "bitmap fallback ack");
  assert.deepEqual(failures, []);

  const coredump = await exec(
    "coredumpctl",
    ["--no-pager", "--since", `@${started}`, "list"],
    { env: { ...process.env, LC_ALL: "C.UTF-8" }, timeout: 4000 },
  ).catch((error) => error);
  if (/(?:^|\s)(?:cyrene|qs|quickshell)(?:\s|$)/im.test(coredump.stdout ?? "")) {
    throw new Error(`new DMA-BUF fallback coredump: ${coredump.stdout}`);
  }
  console.log("[dmabuf-fallback] unsupported DMA-BUF frame rejected, ordered normal-stream bootstrap and bitmap fallback passed");
} catch (error) {
  console.error("[dmabuf-fallback] failed:", error instanceof Error ? error.message : error);
  console.error("events:", JSON.stringify(events.slice(-20)));
  console.error("failures:", failures.map((failure) => failure.message));
  console.error("host logs:", logs.slice(-30).join("\n"));
  process.exitCode = 1;
} finally {
  if (sourceFd >= 0) closeSync(sourceFd);
  client.stop();
}
