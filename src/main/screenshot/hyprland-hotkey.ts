import { app } from "electron";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { normalizeScreenshotShortcut } from "../../shared/screenshot-shortcut";
import { resolveControlSocketPath } from "../../shared/control-socket";

export interface HyprlandHotkeyBinding {
  bind: string;
  uninstall(): void;
}

interface HyprlandBindEntry {
  key?: string;
  modmask?: number;
  submap?: string;
  description?: string;
}

type HyprlandRun = (command: string, args: string[]) => string;

const SCREENSHOT_BIND_DESCRIPTION_PREFIX = "Cyrene screenshot hotkey:";
const MODIFIER_MASKS = { SHIFT: 1, CTRL: 4, ALT: 8, SUPER: 64 } as const;
const HYPRLAND_KEYSYM_ALIASES: Record<string, string> = {
  PrintScreen: "Print",
  Enter: "Return",
  Backspace: "BackSpace",
  PageUp: "Page_Up",
  PageDown: "Page_Down",
};

function parseHyprlandBind(binding: string): { key: string; modmask: number } {
  const parts = binding.split(" + ");
  const key = parts.pop()!;
  const modmask = parts.reduce(
    (value, part) => value | (MODIFIER_MASKS[part as keyof typeof MODIFIER_MASKS] ?? 0),
    0,
  );
  return { key, modmask };
}

function matchingBinds(binding: string, binds: HyprlandBindEntry[]): HyprlandBindEntry[] {
  const expected = parseHyprlandBind(binding);
  return binds.filter((item) =>
    !item.submap
    && item.key?.toLowerCase() === expected.key.toLowerCase()
    && item.modmask === expected.modmask,
  );
}

function ownedBinding(item: HyprlandBindEntry): string | null {
  if (item.submap || !item.description?.startsWith(SCREENSHOT_BIND_DESCRIPTION_PREFIX)) return null;
  const value = item.description.slice(SCREENSHOT_BIND_DESCRIPTION_PREFIX.length);
  const binding = value.replace(/^[a-f0-9]{24}:/, "");
  const accelerator = binding.replace(/Page_(Up|Down)$/, "Page$1");
  return toHyprlandBind(accelerator) === binding && matchingBinds(binding, [item]).length === 1 ? binding : null;
}

function readBinds(run: HyprlandRun): HyprlandBindEntry[] {
  return JSON.parse(run("hyprctl", ["-j", "binds"])) as HyprlandBindEntry[];
}

function evaluate(run: HyprlandRun, code: string): void {
  const result = run("hyprctl", ["eval", code]).trim();
  if (result !== "ok") throw new Error(`hyprctl eval failed: ${result}`);
}

function removeHandle(run: HyprlandRun, description: string): void {
  // 组合键在配置热重载后可能属于其他程序。只移除这次 hl.bind 返回的对象。
  const id = JSON.stringify(description);
  evaluate(run, `local b = _G[${id}]; _G[${id}] = nil; if b and b.description == ${id} then b:remove() end`);
}

/** Convert an Electron accelerator to Hyprland's bind syntax. */
export function toHyprlandBind(accelerator: string): string | null {
  const normalized = normalizeScreenshotShortcut(accelerator);
  if (!normalized) return null;
  const parts = normalized.split("+");
  const key = parts.pop()!;
  return [...parts.map((part) => part === "Control" ? "CTRL" : part === "Super" ? "SUPER" : part.toUpperCase()),
    HYPRLAND_KEYSYM_ALIASES[key] ?? key].join(" + ");
}

/**
 * Hyprland fallback for global screenshot hotkeys.
 *
 * Electron's globalShortcut is backed by the GlobalShortcuts portal, which
 * needs an installed desktop app id. On Hyprland we can bind the accelerator
 * directly and execute a tiny script that posts `screenshot` to our control
 * socket, so the hotkey works even in dev/unpackaged builds.
 */
export function installHyprlandScreenshotHotkey(
  accelerator: string,
  options: {
    env?: NodeJS.ProcessEnv;
    run?: HyprlandRun;
    userDataPath?: string;
  } = {},
): HyprlandHotkeyBinding | null {
  const env = options.env ?? process.env;
  if (!env.HYPRLAND_INSTANCE_SIGNATURE) return null;
  if (env.CYRENE_HYPRLAND_HOTKEY === "0") return null;
  const binding = toHyprlandBind(accelerator);
  if (!binding) return null;

  const scriptPath = path.join(options.userDataPath ?? app.getPath("userData"), "screenshot-hotkey.sh");
  const socketPath = resolveControlSocketPath(env);
  const script = `#!/bin/sh
python3 - "$1" <<'PY'
import socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(5)
s.connect(sys.argv[1])
s.sendall(b"screenshot\\n")
print(s.recv(4096).decode("utf-8", "replace"), end="")
PY
`;
  try {
    writeFileSync(scriptPath, script, { mode: 0o700 });
    const run = options.run ?? ((command, args) => execFileSync(command, args, {
      encoding: "utf8",
      timeout: 3000,
    }));
    const existingBinds = readBinds(run);
    const existing = matchingBinds(binding, existingBinds);
    if (existing.some((item) => !ownedBinding(item))) return null;

    // A dynamic Hyprland bind survives an abnormal application exit. Remove
    // only bindings carrying our marker before recreating the current one.
    for (const item of existingBinds) {
      const previous = ownedBinding(item);
      if (!previous) continue;
      if (item.description !== SCREENSHOT_BIND_DESCRIPTION_PREFIX + previous) {
        removeHandle(run, item.description!);
      } else {
        // 旧版没有保留对象。若同键还有别的绑定，不能按组合键批量删除。
        const current = matchingBinds(previous, readBinds(run));
        if (current.length === 1 && current[0].description === item.description) {
          evaluate(run, `hl.unbind(${JSON.stringify(previous)})`);
        }
      }
    }
    if (existing.length && matchingBinds(binding, readBinds(run)).length) return null;

    const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
    const command = `${shellQuote(scriptPath)} ${shellQuote(socketPath)}`;
    const description = `${SCREENSHOT_BIND_DESCRIPTION_PREFIX}${randomBytes(12).toString("hex")}:${binding}`;
    const id = JSON.stringify(description);
    const uninstall = () => {
      try { removeHandle(run, description); } catch { /* hyprctl may be gone on logout */ }
    };
    try {
      evaluate(run, `_G[${id}] = hl.bind(${JSON.stringify(binding)}, hl.dsp.exec_cmd(${JSON.stringify(command)}), {description = ${id}})`);
      const current = matchingBinds(binding, readBinds(run));
      if (current.length !== 1 || current[0].description !== description) {
        throw new Error("Hyprland did not expose the screenshot bind after registration");
      }
    } catch (error) {
      uninstall();
      throw error;
    }
    return { bind: binding, uninstall };
  } catch (error) {
    console.warn("[Screenshot] failed to register Hyprland hotkey:", error);
    return null;
  }
}

/** Inspect compositor bindings before modifying them; an occupied bind is never overwritten. */
export function hasHyprlandShortcutConflict(
  accelerator: string, ownBinding?: string,
  run: (command: string, args: string[]) => string = (command, args) => execFileSync(command, args, { encoding: "utf8", timeout: 3000 }),
): boolean {
  const binding = toHyprlandBind(accelerator);
  if (!binding) return true;
  const matches = matchingBinds(binding, readBinds(run));
  const foreign = matches.filter((item) => !ownedBinding(item));
  if (ownBinding === binding && foreign.length === matches.length && foreign.every(item => !item.description)) {
    // Preserve compatibility with bindings registered by releases that did
    // not attach an ownership description. Match only the current one.
    return matches.length > 1;
  }
  return foreign.length > 0;
}
