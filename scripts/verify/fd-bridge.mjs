#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "linux") throw new Error("fd bridge verification is Linux-only");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const addonPath = path.join(repoRoot, "resources/bin/linux/cyrene-fd-bridge.node");
assert.ok(existsSync(addonPath), `missing ${addonPath}; run pnpm run build:fd-bridge`);
const native = createRequire(import.meta.url)(addonPath);
const pair = native.createSocketPair();
const root = await mkdtemp(path.join(os.tmpdir(), "cyrene-fd-bridge-"));
const sourcePath = path.join(root, "payload.txt");
writeFileSync(sourcePath, "fd payload\n", { mode: 0o600 });

const childCode = String.raw`
const fs = require('node:fs');
const native = require(process.argv[1]);
const control = native.receiveFd(3, 4096);
if (!control || control.fds.length !== 0) throw new Error('control unexpectedly carried an fd');
const message = native.receiveFd(3, 4096);
if (!message || message.fds.length !== 1) throw new Error('missing fd');
const payload = fs.readFileSync(message.fds[0], 'utf8');
fs.closeSync(message.fds[0]);
fs.writeSync(1, JSON.stringify({
  control: control.header.toString('utf8'),
  header: message.header.toString('utf8'),
  payload,
}));
`;

let child;
let sourceFd = -1;
try {
  const electronPath = path.join(repoRoot, "node_modules/electron/dist/electron");
  const launchElectron = existsSync(electronPath);
  child = spawn(
    launchElectron ? electronPath : process.execPath,
    ["-e", childCode, addonPath],
    {
      env: launchElectron ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env,
      stdio: ["ignore", "pipe", "pipe", pair.remoteFd],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  closeSync(pair.remoteFd);
  pair.remoteFd = -1;

  const controlSent = native.sendFd(pair.localFd, Buffer.from("control-header"));
  assert.equal(controlSent, Buffer.byteLength("control-header"));
  sourceFd = openSync(sourcePath, "r");
  const sent = native.sendFd(pair.localFd, Buffer.from("frame-header"), sourceFd);
  assert.equal(sent, Buffer.byteLength("frame-header"));
  closeSync(sourceFd);
  sourceFd = -1;

  const exitCode = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  assert.equal(exitCode, 0, stderr);
  assert.deepEqual(JSON.parse(stdout), {
    control: "control-header",
    header: "frame-header",
    payload: "fd payload\n",
  });
  assert.throws(
    () => native.sendFd(-1, Buffer.from("bad"), 0),
    (error) => error?.code === "EBADF",
  );
  console.log("[fd-bridge] SCM_RIGHTS crossed a Node/Electron process boundary and the receiver read the fd");
} finally {
  closeSync(pair.localFd);
  if (pair.remoteFd >= 0) closeSync(pair.remoteFd);
  if (sourceFd >= 0) closeSync(sourceFd);
  if (child?.exitCode === null) child.kill("SIGKILL");
  await rm(root, { recursive: true, force: true });
}
