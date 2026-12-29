#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const env = { ...process.env, WAYLAND_DEBUG: "1" };
const signature = env.HYPRLAND_INSTANCE_SIGNATURE;
if (!env.WAYLAND_DISPLAY || !signature) throw new Error("A running Hyprland/Wayland host session is required");

const root = await mkdtemp(path.join(os.tmpdir(), "cyrene-fullscreen-"));
const hostPath = path.resolve(env.CYRENE_OVERLAY_TEST_HOST ?? path.join(repoRoot, "resources/bin/linux/cyrene-overlay-fullscreen"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ctl = async (...args) => (await exec("hyprctl", ["-i", signature, ...args], { env, timeout: 4000 })).stdout;
const clients = async () => JSON.parse(await ctl("-j", "clients"));
const activeAddress = async () => JSON.parse(await ctl("-j", "activewindow"))?.address;
const started = Math.floor(Date.now() / 1000);
const originalAddress = await activeAddress();
let server, socket, host;
let hostLog = "";
let succeeded = false;
let captureSerial = 0;

const wait = async (condition, label, timeout = 12_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (host && host.exitCode !== null) throw new Error(`host exited: ${hostLog.slice(-1200)}`);
    const result = await condition();
    if (result) return result;
    await sleep(80);
  }
  throw new Error(`timeout: ${label}`);
};

const decodePpm = async (file) => {
  const bytes = await readFile(file);
  const tokens = [];
  let cursor = 0;
  while (tokens.length < 4) {
    while (cursor < bytes.length && /\s/.test(String.fromCharCode(bytes[cursor]))) cursor++;
    if (bytes[cursor] === 35) {
      while (cursor < bytes.length && bytes[cursor] !== 10) cursor++;
      continue;
    }
    const start = cursor;
    while (cursor < bytes.length && !/\s/.test(String.fromCharCode(bytes[cursor]))) cursor++;
    tokens.push(bytes.subarray(start, cursor).toString());
  }
  if (bytes[cursor] === 13 && bytes[cursor + 1] === 10) cursor += 2;
  else if (cursor < bytes.length && /\s/.test(String.fromCharCode(bytes[cursor]))) cursor++;
  assert.equal(tokens[0], "P6");
  const width = Number(tokens[1]);
  const height = Number(tokens[2]);
  assert.equal(Number(tokens[3]), 255);
  assert.ok(cursor + width * height * 3 <= bytes.length);
  return {
    width,
    height,
    pixel(x, y) {
      const offset = cursor + (y * width + x) * 3;
      return [bytes[offset], bytes[offset + 1], bytes[offset + 2]];
    },
  };
};

const capture = async (name, x, y, width, height) => {
  const file = path.join(root, `${name}-${captureSerial++}.ppm`);
  await exec("grim", ["-t", "ppm", "-g", `${x},${y} ${width}x${height}`, file], { env, timeout: 4000 });
  return decodePpm(file);
};
const colorNear = (actual, expected, tolerance = 24) => {
  for (let channel = 0; channel < 3; channel++) {
    if (Math.abs(actual[channel] - expected[channel]) > tolerance) return false;
  }
  return true;
};
const assertColorNear = (actual, expected, label, tolerance = 24) => {
  assert.ok(colorNear(actual, expected, tolerance), `${label}: ${actual.join(",")} != ${expected.join(",")}`);
};
const waitForColor = async (name, x, y, width, height, expected) => wait(async () => {
  const image = await capture(name, x, y, width, height);
  return colorNear(image.pixel(30, 30), expected) ? image : false;
}, `${name} color`, 15000);
const contrastingColor = (background) => {
  const rgb = background.map((value) => value < 128 ? 255 : 0);
  return { rgb, bgra: [rgb[2], rgb[1], rgb[0], 255] };
};
const countMatches = (text, expression) => [...text.matchAll(expression)].length;

const send = (message) => socket.write(`${JSON.stringify(message)}\n`);
const sendMaskedFrame = (seq, width, height, bgra) => {
  const pixels = Buffer.alloc(width * height * 4);
  for (let row = 20; row < Math.min(80, height); row++) {
    for (let column = 20; column < Math.min(60, width); column++) Buffer.from(bgra).copy(pixels, (row * width + column) * 4);
  }
  send({ type: "frame", seq, width, height, stride: width * 4 });
  socket.write(pixels);
};

try {
  const output = JSON.parse(await ctl("-j", "monitors")).find((item) => item.focused);
  assert.ok(output, "focused output");
  const screenWidth = Math.round(output.width / output.scale);
  const screenHeight = Math.round(output.height / output.scale);

  const socketPath = path.join(root, "host.sock");
  server = net.createServer((connection) => { socket = connection; });
  await new Promise((resolve) => server.listen(socketPath, resolve));
  host = spawn(hostPath, ["--socket", socketPath], { env, stdio: ["ignore", "pipe", "pipe"] });
  host.stdout.on("data", (bytes) => { hostLog += bytes; });
  host.stderr.on("data", (bytes) => { hostLog += bytes; });
  await wait(() => socket, "socket connection");

  send({ type: "init", protocol: 2, width: 80, height: 100, x: 500, y: 300, scale: 1, output: output.name });
  send({ type: "show" });
  const client = await wait(async () => (await clients()).find((item) => item.pid === host.pid && item.size?.[0] === screenWidth && item.size?.[1] === screenHeight && item.fullscreen === 2), "fullscreen client");

  await sleep(300);
  const backgroundOrigin = await capture("background-origin", 500, 300, 80, 100);
  const backgroundMoved = await capture("background-moved", 600, 400, 80, 100);
  const originBackground = backgroundOrigin.pixel(30, 30);
  const movedBackground = backgroundMoved.pixel(30, 30);
  const firstColor = contrastingColor(originBackground);
  const secondColor = contrastingColor(movedBackground);
  sendMaskedFrame(1, 80, 100, firstColor.bgra);
  await waitForColor("visible", 500, 300, 80, 100, firstColor.rgb);
  send({ type: "hide" });
  await waitForColor("transparent-origin", 500, 300, 80, 100, originBackground);
  send({ type: "show" });
  await waitForColor("reshown", 500, 300, 80, 100, firstColor.rgb);
  sendMaskedFrame(2, 80, 100, secondColor.bgra);
  await waitForColor("redraw", 500, 300, 80, 100, secondColor.rgb);

  send({ type: "move", x: 600, y: 400 });
  await waitForColor("moved", 600, 400, 80, 100, secondColor.rgb);
  assertColorNear((await capture("old", 500, 300, 80, 100)).pixel(30, 30), originBackground, "old position restored background");

  send({ type: "hide" });
  await waitForColor("hidden", 600, 400, 80, 100, movedBackground);
  send({ type: "show" });
  await waitForColor("shown", 600, 400, 80, 100, secondColor.rgb);

  send({ type: "size", width: 60, height: 70 });
  send({ type: "frame", seq: 3, width: 60, height: 70, stride: 240 });
  const resizedPixels = Buffer.alloc(60 * 70 * 4);
  for (let row = 10; row < 60; row++) {
    for (let column = 10; column < 50; column++) Buffer.from(secondColor.bgra).copy(resizedPixels, (row * 60 + column) * 4);
  }
  socket.write(resizedPixels);
  await waitForColor("resized", 600, 400, 60, 70, secondColor.rgb);

  await ctl("dispatch", `hl.dsp.window.fullscreen({window="address:${client.address}",mode="fullscreen",action="unset"})`);
  await wait(async () => (await clients()).find((item) => item.pid === host.pid && item.fullscreen !== 2), "fullscreen exit");
  send({ type: "init", protocol: 2, width: 60, height: 70, x: 600, y: 400, scale: 1, output: output.name });
  send({ type: "show" });
  await wait(async () => (await clients()).find((item) => item.pid === host.pid && item.size?.[0] === screenWidth && item.size?.[1] === screenHeight && item.fullscreen === 2), "fullscreen re-entry");
  await waitForColor("reconfigured", 600, 400, 60, 70, secondColor.rgb);

  assert.match(hostLog, /wl_subcompositor@\d+\.get_subsurface\(/);
  assert.match(hostLog, /create_buffer\(wl_buffer@\d+, 0, 80, 100, 320, 0\)/);
  assert.match(hostLog, /create_buffer\(wl_buffer@\d+, 0, 60, 70, 240, 0\)/);
  const aligned = (bytes) => Math.ceil(bytes / 64) * 64;
  const parentPoolBytes = aligned(screenWidth * screenHeight * 4);
  const smallPetPoolBytes = aligned(80 * 100 * 4) * 2;
  const resizedPetPoolBytes = aligned(60 * 70 * 4) * 2;
  const parentPools = countMatches(hostLog, new RegExp(`create_pool\\(wl_shm_pool@\\d+, \\d+, ${parentPoolBytes}\\)`, "g"));
  const parentBuffers = countMatches(hostLog, new RegExp(`create_buffer\\(wl_buffer@\\d+, 0, ${screenWidth}, ${screenHeight}, ${screenWidth * 4}, 0\\)`, "g"));
  assert.ok(parentPools >= 1, "transparent parent pool was not created");
  assert.equal(parentBuffers, parentPools, "each parent pool must contain exactly one fullscreen buffer");
  assert.equal(countMatches(hostLog, new RegExp(`create_pool\\(wl_shm_pool@\\d+, \\d+, ${smallPetPoolBytes}\\)`, "g")), 1, "one small pet pool");
  assert.equal(countMatches(hostLog, /create_buffer\(wl_buffer@\d+, \d+, 80, 100, 320, 0\)/g), 2, "two small pet buffers");
  assert.equal(countMatches(hostLog, new RegExp(`create_pool\\(wl_shm_pool@\\d+, \\d+, ${resizedPetPoolBytes}\\)`, "g")), 1, "one resized pet pool");
  assert.equal(countMatches(hostLog, /create_buffer\(wl_buffer@\d+, \d+, 60, 70, 240, 0\)/g), 2, "two resized pet buffers");

  const coredump = await exec("coredumpctl", ["--no-pager", "--since", `@${started}`, "list"], { env: { ...env, LC_ALL: "C.UTF-8" } }).catch((error) => error);
  if (/(?:^|\s)(?:qs|quickshell)(?:\s|$)/im.test(coredump.stdout ?? "")) throw new Error(`new Quickshell coredump: ${coredump.stdout}`);
  console.log(`[fullscreen-overlay] passed: local buffers, move/hide/show/resize/reconfigure on ${output.name}`);
  succeeded = true;
} catch (error) {
  await writeFile(path.join(root, "host.log"), hostLog).catch(() => {});
  throw error;
} finally {
  socket?.destroy();
  server?.close();
  if (originalAddress?.startsWith("0x")) {
    await ctl("dispatch", `hl.dsp.focus({window=${JSON.stringify(`address:${originalAddress}`)}})`).catch(() => {});
  }
  if (host?.exitCode === null) host.kill("SIGTERM");
  await sleep(200);
  if (host?.exitCode === null) host.kill("SIGKILL");
  if (succeeded) await rm(root, { recursive: true, force: true });
  else console.error(`[fullscreen-overlay] diagnostics retained at ${root}`);
}
