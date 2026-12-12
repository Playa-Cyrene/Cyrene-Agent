import { chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { buildFdBridge } from "./fd-bridge.mjs";

if (process.platform !== "linux") {
  console.error("[overlay-host] the native Wayland overlay host is Linux-only");
  process.exit(1);
}

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDirectory, "..", "..");
const manifestPath = path.join(repoRoot, "native", "cyrene-overlay-host", "Cargo.toml");
const binaries = [
  { name: "cyrene-overlay-host", executable: true },
  { name: "cyrene-overlay-fullscreen", executable: true },
  { name: "cyrene-fd-bridge.node", executable: false },
];

const result = spawnSync(
  "cargo",
  ["build", "--release", "--locked", "--manifest-path", manifestPath],
  { cwd: repoRoot, shell: false, stdio: "inherit" },
);

if (result.error) {
  console.error(`[overlay-host] failed to launch Cargo: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

for (const binary of binaries.slice(0, 2)) {
  const builtPath = path.join(
    repoRoot,
    "native",
    "cyrene-overlay-host",
    "target",
    "release",
    binary.name,
  );
  const stagedPath = path.join(repoRoot, "resources", "bin", "linux", binary.name);
  await mkdir(path.dirname(stagedPath), { recursive: true });
  await copyFile(builtPath, stagedPath);
  await chmod(stagedPath, binary.executable ? 0o755 : 0o644);
  console.log(`[overlay-host] staged ${stagedPath}`);
}

const fdBridgePath = path.join(repoRoot, "resources", "bin", "linux", "cyrene-fd-bridge.node");
await mkdir(path.dirname(fdBridgePath), { recursive: true });
buildFdBridge(fdBridgePath);
await chmod(fdBridgePath, 0o644);
console.log(`[overlay-host] built ${fdBridgePath}`);

// Record checksums next to the staged binaries so CI and packaging can verify
// the exact host bytes before upload.
const checksumLines = [];
for (const binary of binaries) {
  const stagedPath = path.join(repoRoot, "resources", "bin", "linux", binary.name);
  const digest = createHash("sha256").update(await readFile(stagedPath)).digest("hex");
  checksumLines.push(`${digest}  ${binary.name}`);
}
const checksumPath = path.join(repoRoot, "resources", "bin", "linux", "SHA256SUMS");
await writeFile(checksumPath, checksumLines.join("\n") + "\n", "utf8");
console.log(`[overlay-host] wrote ${checksumPath}`);
