import { spawn } from "node:child_process";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { clipboard } from "electron";

const exec = promisify(execFile);
const MAX_URI_LIST_BYTES = 16 * 1024 * 1024;
const WAYLAND_ERROR_CODES = new Set(["ENOENT", "EACCES", "EPERM"]);

function usesWayland(env: NodeJS.ProcessEnv = process.env): boolean {
  return process.platform === "linux" && Boolean(env.WAYLAND_DISPLAY && env.XDG_RUNTIME_DIR);
}

function canFallback(error: unknown): boolean {
  return error instanceof Error && WAYLAND_ERROR_CODES.has((error as NodeJS.ErrnoException).code ?? "");
}

async function writeWithWlCopy(text: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("wl-copy", ["--type", "text/plain;charset=utf-8"], {
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      child.stderr.destroy();
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `wl-copy exited with ${signal ?? code}`));
    });
    // wl-copy 可能在读完输入前退出；写入错误只会从 stdin 发出。
    child.stdin.once("error", reject);
    child.stdin.end(text);
  });
}

/** Write text through the native Wayland clipboard before using Electron's fallback. */
export async function writeSystemClipboardText(text: string): Promise<void> {
  if (usesWayland()) {
    try {
      await writeWithWlCopy(text);
      return;
    } catch (error) {
      if (!canFallback(error)) console.warn("[Clipboard] wl-copy failed; falling back to Electron:", error);
    }
  }
  clipboard.writeText(text);
}

export function parseClipboardFileUris(
  text: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim();
    if (!value || value.startsWith("#")) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== "file:") continue;
      // POSIX must not turn an authority into a same-named local path. Windows
      // uses a non-empty authority for UNC paths, so preserve it there.
      if ((platform !== "win32" && url.hostname) || url.username || url.password) continue;
      const filePath = fileURLToPath(url, { windows: platform === "win32" });
      if (!filePath || seen.has(filePath)) continue;
      seen.add(filePath);
      paths.push(filePath);
    } catch {
      // Ignore malformed or non-local URI entries.
    }
  }
  return paths;
}

async function readElectronClipboardFiles(): Promise<string[]> {
  const paths: string[] = [];
  for (const item of await clipboard.read()) {
    if (!item.types.includes("text/uri-list")) continue;
    const data = await item.getType("text/uri-list");
    if ("text" in data && typeof data.text === "function") paths.push(...parseClipboardFileUris(await data.text()));
  }
  return [...new Set(paths)];
}

/** Read file URIs from the native Wayland clipboard with an Electron fallback. */
export async function readClipboardFileUris(): Promise<string[]> {
  if (usesWayland()) {
    try {
      const { stdout: types } = await exec("wl-paste", ["--list-types"], { timeout: 1500, maxBuffer: MAX_URI_LIST_BYTES });
      if (!types.split(/\r?\n/).includes("text/uri-list")) return [];
      const { stdout } = await exec("wl-paste", ["--type", "text/uri-list"], { timeout: 1500, maxBuffer: MAX_URI_LIST_BYTES });
      return parseClipboardFileUris(stdout);
    } catch (error) {
      if (!canFallback(error)) console.warn("[Clipboard] wl-paste failed; falling back to Electron:", error);
    }
  }
  return readElectronClipboardFiles();
}
