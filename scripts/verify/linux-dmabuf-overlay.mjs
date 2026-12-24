#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (!process.env.WAYLAND_DISPLAY || !process.env.HYPRLAND_INSTANCE_SIGNATURE) {
  throw new Error("A running Hyprland/Wayland host session is required");
}
const addonPath = path.join(repoRoot, "resources/bin/linux/cyrene-fd-bridge.node");
const hostPath = path.join(repoRoot, "resources/bin/linux/cyrene-overlay-host");
const electronPath = path.join(repoRoot, "node_modules/electron/dist/electron");
const fixturePath = path.join(repoRoot, "scripts/verify/fixtures/linux-window-input.cjs");
const root = await mkdtemp(path.join(os.tmpdir(), "cyrene-dmabuf-overlay-"));
const started = Math.floor(Date.now() / 1000);
let output = "";
let succeeded = false;

try {
  const child = spawn(electronPath, ["--ozone-platform=wayland", fixturePath], {
    env: {
      ...process.env,
      CYRENE_TEST_ROOT: root,
      CYRENE_TEST_REPO: repoRoot,
      CYRENE_TEST_DMABUF_BRIDGE: addonPath,
      CYRENE_OVERLAY_TEST_HOST: hostPath,
      RUST_LOG: "cyrene_overlay_host=debug",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`DMA-BUF fixture timed out:\n${output.slice(-5000)}`));
    }, 45_000);
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
  assert.deepEqual(result, { code: 0, signal: null }, output.slice(-5000));
  assert.match(output, /DMA-BUF visible renderer click changed output pixels/);
  assert.match(output, /DMA-BUF and CPU renderer fallback passed/);
  assert.match(output, /DMA-BUF imported seq=\d+ and attached/);
  assert.match(output, /DMA-BUF ack seq=\d+ accepted=true/);
  assert.doesNotMatch(output, /DMA-BUF unavailable|DMA-BUF map failed|GPU process crashed/i);
  const reshown = /DMA-BUF reshown in (\d+)ms/.exec(output);
  assert.ok(reshown, "DMA-BUF reshown latency was not reported");
  assert.ok(Number(reshown[1]) < 3000, `DMA-BUF reshown took ${reshown[1]}ms`);
  console.log(`[dmabuf-overlay] reshown latency ${reshown[1]}ms`);

  const coredump = await exec(
    "coredumpctl",
    ["--no-pager", "--since", `@${started}`, "list"],
    { env: { ...process.env, LC_ALL: "C.UTF-8" }, timeout: 4000 },
  ).catch((error) => error);
  if (/(?:^|\s)(?:cyrene|qs|quickshell)(?:\s|$)/im.test(coredump.stdout ?? "")) {
    throw new Error(`new DMA-BUF/desktop coredump: ${coredump.stdout}`);
  }
  console.log("[dmabuf-overlay] visible texture, fd transfer, compositor import, release ack and cleanup passed");
  succeeded = true;
} catch (error) {
  console.error("[dmabuf-overlay] failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (!succeeded) {
    await writeFile(path.join(root, "fixture.log"), output).catch(() => {});
    console.error(`[dmabuf-overlay] diagnostics retained at ${root}`);
  } else {
    await rm(root, { recursive: true, force: true });
  }
}
