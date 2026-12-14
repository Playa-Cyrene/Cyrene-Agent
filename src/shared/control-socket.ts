import { createHash } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";

const CONTROL_SOCKET_FILENAME = "cyrene-control.sock";

export const CONTROL_COMMANDS = [
  "show-chat",
  "show-settings",
  "toggle-pet",
  "screenshot",
  "screenshot-window",
  "toast-test",
  "show-notifications",
  "show-pet-menu",
  "quit",
  "ping",
] as const;

export type ControlCommand = typeof CONTROL_COMMANDS[number];

function resolveFallbackUserScope(): string {
  const uid = process.getuid?.();
  if (uid !== undefined) return `uid-${uid}`;

  // Windows does not expose POSIX UIDs. Keep the fallback path stable for the
  // current account without embedding the username or home path directly.
  const account = createHash("sha256").update(os.homedir()).digest("hex").slice(0, 16);
  return `user-${account}`;
}

export function resolveControlSocketDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const runtimeDir = env.XDG_RUNTIME_DIR?.trim();
  if (runtimeDir) return runtimeDir;
  return path.join(os.tmpdir(), `cyrene-control-${resolveFallbackUserScope()}`);
}

export function isWindowsNamedPipePath(value: string): boolean {
  return value.startsWith("\\\\.\\pipe\\") || value.startsWith("\\\\?\\pipe\\");
}

export function resolveControlSocketPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") {
    return `\\\\.\\pipe\\cyrene-control-${resolveFallbackUserScope()}`;
  }
  return path.join(resolveControlSocketDirectory(env), CONTROL_SOCKET_FILENAME);
}

export function isControlCommand(value: string): value is ControlCommand {
  return (CONTROL_COMMANDS as readonly string[]).includes(value);
}
