// 在打包后的 Electron 中实际加载关键原生模块。
// Windows 安装包目前关闭 electron-builder 的原生模块重建，因此必须用
// win-unpacked 内的 Electron 与 app.asar 解析路径验证，而不能依赖开发目录。
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const NATIVE_RESULT_MARKER = "CYRENE_PACKAGED_NATIVE_MODULES=";
const SRT_RESULT_MARKER = "CYRENE_PACKAGED_SRT_WIN=";

export const REQUIRED_PACKAGED_NATIVE_MODULES = Object.freeze([
  "sharp",
  "@nut-tree-fork/nut-js",
  "onnxruntime-node",
  "llamaindex",
]);

// pnpm exposes this peer through the consumer's virtual-store link rather than
// the application root, so resolve it from the package that actually uses it.
export const REQUIRED_PACKAGED_NATIVE_PEERS = Object.freeze([
  Object.freeze({ name: "tree-sitter", via: "llamaindex" }),
  Object.freeze({ name: "web-tree-sitter", via: "llamaindex" }),
]);

const APP_REQUIRE_BOOTSTRAP = String.raw`
const { createRequire } = require("node:module");
const nodePath = require("node:path");
const appPackage = process.env.CYRENE_PACKAGED_APP_PACKAGE;
const appRoot = nodePath.dirname(appPackage);
const unpackedRoot = appRoot + ".unpacked";
const appRequire = createRequire(appPackage);

function isWithin(root, candidate) {
  const rel = nodePath.relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + nodePath.sep) && !nodePath.isAbsolute(rel));
}

function requireFromApp(name) {
  const resolved = appRequire.resolve(name);
  if (!isWithin(appRoot, resolved) && !isWithin(unpackedRoot, resolved)) {
    throw new Error(name + " resolved outside packaged app: " + resolved);
  }
  return appRequire(name);
}
`;

const NATIVE_PROBE_SOURCE = APP_REQUIRE_BOOTSTRAP + String.raw`
const modules = JSON.parse(process.env.CYRENE_PACKAGED_NATIVE_MODULES || "[]");
const peers = JSON.parse(process.env.CYRENE_PACKAGED_NATIVE_PEERS || "[]");
const results = [];

for (const name of modules) {
  try {
    requireFromApp(name);
    results.push({ name, ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[packaged-native] failed to load " + name + ": " + message);
    results.push({ name, ok: false, error: message });
    process.exitCode = 1;
  }
}

for (const entry of peers) {
  try {
    const viaResolved = appRequire.resolve(entry.via);
    if (!isWithin(appRoot, viaResolved) && !isWithin(unpackedRoot, viaResolved)) {
      throw new Error(entry.via + " resolved outside packaged app: " + viaResolved);
    }
    const viaRequire = createRequire(viaResolved);
    const resolved = viaRequire.resolve(entry.name);
    if (!isWithin(appRoot, resolved) && !isWithin(unpackedRoot, resolved)) {
      throw new Error(entry.name + " resolved outside packaged app: " + resolved);
    }
    viaRequire(entry.name);
    results.push({ name: entry.name, via: entry.via, ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[packaged-native] failed to load " + entry.name + " via " + entry.via + ": " + message);
    results.push({ name: entry.name, via: entry.via, ok: false, error: message });
    process.exitCode = 1;
  }
}

console.log(${JSON.stringify(NATIVE_RESULT_MARKER)} + JSON.stringify(results));
`;

const SRT_PROBE_SOURCE = APP_REQUIRE_BOOTSTRAP + String.raw`
(async () => {
  const srt = requireFromApp("@anthropic-ai/sandbox-runtime");
  if (typeof srt.resolveSrtWin !== "function" || typeof srt.checkWindowsSandboxStatusAsync !== "function") {
    throw new Error("packaged sandbox runtime is missing its Windows status API");
  }
  const asarSep = nodePath.sep + "app.asar" + nodePath.sep;
  const unpackedSep = nodePath.sep + "app.asar.unpacked" + nodePath.sep;
  const srtExecutable = srt.VENDORED_SRT_WIN_EXE.includes(asarSep)
    ? srt.VENDORED_SRT_WIN_EXE.replace(asarSep, unpackedSep)
    : srt.VENDORED_SRT_WIN_EXE;
  const srtWin = srt.resolveSrtWin({ path: srtExecutable });
  const status = await srt.checkWindowsSandboxStatusAsync({ srtWin });
  if (!status || typeof status.user?.provisioned !== "boolean") {
    throw new Error("packaged srt-win returned no user status");
  }
  console.log(${JSON.stringify(SRT_RESULT_MARKER)} + JSON.stringify({
    exe: srtWin.exe,
    provisioned: status.user.provisioned,
    markerVersion: status.user.markerVersion,
    setupVersion: status.user.setupVersion,
    wfp: status.wfp?.state,
  }));
})().catch((error) => {
  console.error("[packaged-srt-win] " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
`;

function failureDetail(error) {
  if (!error || typeof error !== "object") return String(error);
  const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr.trim() : "";
  const stdout = "stdout" in error && typeof error.stdout === "string" ? error.stdout.trim() : "";
  return [error instanceof Error ? error.message : String(error), stderr, stdout]
    .filter(Boolean)
    .join("\n");
}

function packagedEnv(appPackage, extra = {}) {
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    CYRENE_PACKAGED_APP_PACKAGE: appPackage,
    ...extra,
  };
  // NODE_PATH can otherwise mask a package that was not shipped in app.asar.
  delete env.NODE_PATH;
  return env;
}

async function runPackagedProbe({ executable, appPackage, source, marker, label, timeout, extraEnv = {} }) {
  if (!executable) throw new Error(`${label} requires an Electron executable`);
  if (!appPackage) throw new Error(`${label} requires app.asar/package.json`);

  let stdout;
  try {
    ({ stdout } = await execFileAsync(executable, ["-e", source], {
      windowsHide: true,
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      env: packagedEnv(appPackage, extraEnv),
    }));
  } catch (error) {
    throw new Error(`${label} failed:\n${failureDetail(error)}`, { cause: error });
  }

  const resultLine = stdout
    .split(/\r?\n/)
    .find((line) => line.startsWith(marker));
  if (!resultLine) throw new Error(`${label} returned no result payload`);
  try {
    return JSON.parse(resultLine.slice(marker.length));
  } catch (error) {
    throw new Error(`${label} returned malformed results`, { cause: error });
  }
}

export async function verifyPackagedNativeModules({
  executable,
  appPackage,
  modules = REQUIRED_PACKAGED_NATIVE_MODULES,
  peerModules = REQUIRED_PACKAGED_NATIVE_PEERS,
  timeout = 60_000,
} = {}) {
  if (!Array.isArray(modules) || modules.length === 0 || modules.some((name) => typeof name !== "string" || !name)) {
    throw new Error("packaged native module smoke requires a non-empty module name list");
  }
  if (!Array.isArray(peerModules) || peerModules.some((entry) => !entry || typeof entry.name !== "string" || !entry.name || typeof entry.via !== "string" || !entry.via)) {
    throw new Error("packaged native peer smoke requires valid name/via entries");
  }

  const results = await runPackagedProbe({
    executable,
    appPackage,
    source: NATIVE_PROBE_SOURCE,
    marker: NATIVE_RESULT_MARKER,
    label: "packaged Electron native module smoke",
    timeout,
    extraEnv: {
      CYRENE_PACKAGED_NATIVE_MODULES: JSON.stringify(modules),
      CYRENE_PACKAGED_NATIVE_PEERS: JSON.stringify(peerModules),
    },
  });
  if (!Array.isArray(results) || results.length !== modules.length + peerModules.length || results.some((row) => !row || row.ok !== true)) {
    throw new Error(`packaged Electron native module smoke did not load every module: ${JSON.stringify(results)}`);
  }

  return { modules: results };
}

export async function verifyPackagedSrtWin({
  executable,
  appPackage,
  timeout = 60_000,
} = {}) {
  const result = await runPackagedProbe({
    executable,
    appPackage,
    source: SRT_PROBE_SOURCE,
    marker: SRT_RESULT_MARKER,
    label: "packaged srt-win status smoke",
    timeout,
  });
  if (!result || typeof result.exe !== "string" || typeof result.provisioned !== "boolean") {
    throw new Error(`packaged srt-win status smoke returned an invalid payload: ${JSON.stringify(result)}`);
  }
  return result;
}
