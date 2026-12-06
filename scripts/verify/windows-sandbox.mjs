// Windows 回归：验证 SRT 0.0.83 的安装升级、只读执行和工作区外写入边界。
// GitHub 托管 Windows runner 以 Administrators 成员运行且关闭 UAC，适合执行
// 需要一次提权的安装路径。该脚本会修改本机 SRT marker，必须显式启用。
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import * as srt from "@anthropic-ai/sandbox-runtime";

const execFileAsync = promisify(execFile);
const MARKER_KEY = "HKLM\\SOFTWARE\\sandbox-runtime";

function log(message) {
  console.log(`[windows-sandbox] ${message}`);
}

async function runSandboxed(command) {
  const { argv, env } = await srt.SandboxManager.wrapWithSandboxArgv(command);
  try {
    const result = await execFileAsync(argv[0], argv.slice(1), {
      env,
      timeout: 60_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    return { status: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    return {
      status: typeof error?.code === "number" ? error.code : null,
      stdout: typeof error?.stdout === "string" ? error.stdout : "",
      stderr: typeof error?.stderr === "string" ? error.stderr : String(error),
    };
  }
}

function setMarker(version) {
  execFileSync("reg.exe", [
    "add",
    MARKER_KEY,
    "/v",
    "MarkerVersion",
    "/t",
    "REG_DWORD",
    "/d",
    String(version),
    "/f",
    "/reg:64",
  ], { stdio: "ignore", windowsHide: true });
}

if (process.platform !== "win32") {
  throw new Error("Windows sandbox smoke must run on Windows");
}
if (process.env.CYRENE_WINDOWS_SANDBOX_SMOKE !== "1") {
  throw new Error("set CYRENE_WINDOWS_SANDBOX_SMOKE=1 to run this machine-mutating smoke");
}

const srtWin = srt.resolveSrtWin({ path: srt.VENDORED_SRT_WIN_EXE });
const installOptions = { srtWin, skipProfileGrant: true, timeoutMs: 180_000 };
let currentSetupVersion;
let markerWasMadeStale = false;
let managerInitialized = false;
let root;

try {
  const fresh = await srt.installWindowsSandboxAsync(installOptions);
  assert.notEqual(fresh.cancelled, true, "fresh sandbox install was cancelled");
  assert.equal(fresh.user.provisioned, true, "sandbox user was not provisioned");
  currentSetupVersion = fresh.user.setupVersion;
  assert.equal(typeof currentSetupVersion, "number", "srt-win did not report setup_version");
  assert.equal(fresh.user.markerVersion, currentSetupVersion, "fresh install marker mismatch");
  log(`fresh install ready (setup=${currentSetupVersion}, wfp=${fresh.wfp.state})`);

  // Simulate the persisted state left when an app upgrades from the preceding
  // package: the setup marker remains old while the shipped srt-win is 0.0.83.
  setMarker(currentSetupVersion - 1);
  markerWasMadeStale = true;
  const stale = await srt.checkWindowsSandboxStatusAsync({ srtWin });
  assert.equal(stale.user.provisioned, true);
  assert.equal(stale.user.markerVersion, currentSetupVersion - 1);
  assert.equal(stale.user.setupVersion, currentSetupVersion);
  log("previous setup marker detected");

  const upgraded = await srt.installWindowsSandboxAsync(installOptions);
  assert.notEqual(upgraded.cancelled, true, "in-place sandbox upgrade was cancelled");
  assert.equal(upgraded.user.markerVersion, currentSetupVersion);
  assert.equal(upgraded.user.setupVersion, currentSetupVersion);
  markerWasMadeStale = false;
  log("previous install upgraded in place");

  root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "cyrene-srt-smoke-")));
  const allowedRoot = path.join(root, "allowed");
  const deniedRoot = path.join(root, "denied");
  const seedPath = path.join(allowedRoot, "seed.txt");
  const deniedPath = path.join(deniedRoot, "blocked.txt");
  mkdirSync(allowedRoot, { recursive: true });
  mkdirSync(deniedRoot, { recursive: true });
  writeFileSync(seedPath, "CYRENE_SRT_READ_OK", "utf8");

  await srt.SandboxManager.initialize({
    network: { allowedDomains: [], deniedDomains: [] },
    filesystem: { denyRead: [], allowRead: [], allowWrite: [allowedRoot], denyWrite: [] },
    windows: { srtWin: { path: srt.VENDORED_SRT_WIN_EXE } },
  });
  managerInitialized = true;

  const read = await runSandboxed(`type "${seedPath}"`);
  assert.equal(read.status, 0, `read-only command failed: ${read.stderr}`);
  assert.match(read.stdout, /CYRENE_SRT_READ_OK/);
  log("read-only command succeeded");

  const writeDenied = await runSandboxed(`echo blocked> "${deniedPath}"`);
  assert.notEqual(writeDenied.status, 0, "workspace-outside redirect unexpectedly succeeded");
  assert.equal(existsSync(deniedPath), false, "workspace-outside file was created");
  log("workspace-outside write denied");
} finally {
  if (managerInitialized) await srt.SandboxManager.reset().catch(() => {});
  if (markerWasMadeStale && currentSetupVersion !== undefined) {
    setMarker(currentSetupVersion);
  }
  if (root) rmSync(root, { recursive: true, force: true });
}
