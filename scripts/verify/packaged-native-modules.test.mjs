import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { verifyPackagedNativeModules, verifyPackagedSrtWin } from "./packaged-native-modules.mjs";

async function makePackagedApp({ includeProbe = true, parentProbe = false, peerProbe = false, srtProbe = false } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "cyrene-native-smoke-"));
  const appPackage = path.join(root, "app.asar", "package.json");
  await mkdir(path.dirname(appPackage), { recursive: true });
  await writeFile(appPackage, JSON.stringify({ name: "packaged-native-smoke", version: "1.0.0" }));
  if (includeProbe) {
    const probeDir = path.join(root, "app.asar", "node_modules", "native-probe");
    await mkdir(probeDir, { recursive: true });
    await writeFile(path.join(probeDir, "package.json"), JSON.stringify({ name: "native-probe", version: "1.0.0", main: "index.js" }));
    await writeFile(path.join(probeDir, "index.js"), "module.exports = { loaded: true };\n");
  }
  if (peerProbe) {
    const viaDir = path.join(root, "app.asar", "node_modules", "via-probe");
    const peerDir = path.join(root, "app.asar", "node_modules", "peer-probe");
    await mkdir(viaDir, { recursive: true });
    await mkdir(peerDir, { recursive: true });
    await writeFile(path.join(viaDir, "package.json"), JSON.stringify({ name: "via-probe", version: "1.0.0", main: "index.js" }));
    await writeFile(path.join(viaDir, "index.js"), "module.exports = { loaded: true };\n");
    await writeFile(path.join(peerDir, "package.json"), JSON.stringify({ name: "peer-probe", version: "1.0.0", main: "index.js" }));
    await writeFile(path.join(peerDir, "index.js"), "module.exports = { loaded: true };\n");
  }
  if (parentProbe) {
    const probeDir = path.join(root, "node_modules", "parent-probe");
    await mkdir(probeDir, { recursive: true });
    await writeFile(path.join(probeDir, "package.json"), JSON.stringify({ name: "parent-probe", version: "1.0.0", main: "index.js" }));
    await writeFile(path.join(probeDir, "index.js"), "module.exports = { loaded: true };\n");
  }
  if (srtProbe) {
    const srtDir = path.join(root, "app.asar", "node_modules", "@anthropic-ai", "sandbox-runtime");
    await mkdir(srtDir, { recursive: true });
    await writeFile(path.join(srtDir, "package.json"), JSON.stringify({ name: "@anthropic-ai/sandbox-runtime", version: "0.0.83", main: "index.js" }));
    const vendoredSrt = path.join(path.parse(root).root, "packaged", "resources", "app.asar", "node_modules", "@anthropic-ai", "sandbox-runtime", "vendor", "srt-win", "x64", "srt-win.exe");
    await writeFile(path.join(srtDir, "index.js"), `
      module.exports = {
        VENDORED_SRT_WIN_EXE: ${JSON.stringify(vendoredSrt)},
        resolveSrtWin: ({ path }) => ({ exe: path, prependArgs: ["--srt-win"] }),
        checkWindowsSandboxStatusAsync: async () => ({
          user: { provisioned: false, markerVersion: 2, setupVersion: 3 },
          wfp: { state: "absent" },
        }),
      };
    `);
  }
  return { root, appPackage };
}

test("loads native modules through the packaged app's createRequire", async () => {
  const app = await makePackagedApp();
  try {
    const result = await verifyPackagedNativeModules({
      executable: process.execPath,
      appPackage: app.appPackage,
      modules: ["native-probe"],
      peerModules: [],
      timeout: 10_000,
    });
    assert.deepEqual(result.modules, [{ name: "native-probe", ok: true }]);
  } finally {
    await rm(app.root, { recursive: true, force: true });
  }
});

test("fails the artifact check when a packaged native module cannot load", async () => {
  const app = await makePackagedApp({ includeProbe: false });
  try {
    await assert.rejects(
      verifyPackagedNativeModules({
        executable: process.execPath,
        appPackage: app.appPackage,
        modules: ["missing-native-probe"],
        peerModules: [],
        timeout: 10_000,
      }),
      /failed to load missing-native-probe|not found/i,
    );
  } finally {
    await rm(app.root, { recursive: true, force: true });
  }
});

test("rejects a module that only resolves from the repository parent", async () => {
  const app = await makePackagedApp({ includeProbe: false, parentProbe: true });
  try {
    await assert.rejects(
      verifyPackagedNativeModules({
        executable: process.execPath,
        appPackage: app.appPackage,
        modules: ["parent-probe"],
        peerModules: [],
        timeout: 10_000,
      }),
      /resolved outside packaged app/,
    );
  } finally {
    await rm(app.root, { recursive: true, force: true });
  }
});

test("executes the packaged sandbox runtime Windows status API", async () => {
  const app = await makePackagedApp({ includeProbe: false, srtProbe: true });
  try {
    const result = await verifyPackagedSrtWin({
      executable: process.execPath,
      appPackage: app.appPackage,
      timeout: 10_000,
    });
    const vendoredSrt = path.join(path.parse(app.root).root, "packaged", "resources", "app.asar", "node_modules", "@anthropic-ai", "sandbox-runtime", "vendor", "srt-win", "x64", "srt-win.exe");
    assert.deepEqual(result, {
      exe: vendoredSrt.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`),
      provisioned: false,
      markerVersion: 2,
      setupVersion: 3,
      wfp: "absent",
    });
  } finally {
    await rm(app.root, { recursive: true, force: true });
  }
});

test("loads a peer native module through its packaged consumer", async () => {
  const app = await makePackagedApp({ includeProbe: false, peerProbe: true });
  try {
    const result = await verifyPackagedNativeModules({
      executable: process.execPath,
      appPackage: app.appPackage,
      modules: ["via-probe"],
      peerModules: [{ name: "peer-probe", via: "via-probe" }],
      timeout: 10_000,
    });
    assert.deepEqual(result.modules, [
      { name: "via-probe", ok: true },
      { name: "peer-probe", via: "via-probe", ok: true },
    ]);
  } finally {
    await rm(app.root, { recursive: true, force: true });
  }
});
