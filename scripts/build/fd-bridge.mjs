import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(scriptDir, "../..");

function nodeIncludeDirectory() {
  const candidates = [
    process.env.NODE_INCLUDE_DIR,
    path.resolve(path.dirname(process.execPath), "..", "include", "node"),
    "/usr/include/node",
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(path.join(candidate, "node_api.h")));
  if (!found) throw new Error("node_api.h not found; set NODE_INCLUDE_DIR");
  return found;
}

export function buildFdBridge(outputPath = path.join(repoRoot, "resources/bin/linux/cyrene-fd-bridge.node")) {
  if (process.platform !== "linux") throw new Error("the fd bridge addon is Linux-only");
  const sourcePath = path.join(repoRoot, "native/cyrene-overlay-host/fd-bridge/fd_bridge.cc");
  const result = spawnSync(process.env.CXX || "g++", [
    "-std=c++17",
    "-O2",
    "-fPIC",
    "-shared",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-DNAPI_VERSION=8",
    `-I${nodeIncludeDirectory()}`,
    sourcePath,
    "-o",
    outputPath,
  ], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`fd bridge compiler exited with ${result.status}`);
  return outputPath;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const outputPath = path.join(repoRoot, "resources/bin/linux/cyrene-fd-bridge.node");
  await mkdir(path.dirname(outputPath), { recursive: true });
  console.log(`[fd-bridge] built ${buildFdBridge(outputPath)}`);
}
