import { existsSync, readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";

export interface DoctorOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  cwd?: string;
  commandExists?(command: string): boolean;
  commandVersion?(command: string, args: string[]): string | null;
  portalActive?(): boolean | null;
}

export interface DoctorResult {
  ok: boolean;
  lines: string[];
}

function pathCommandExists(command: string): boolean {
  const pathValue = process.env.PATH ?? "";
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue;
    try {
      const candidate = path.join(dir, command);
      if (existsSync(candidate) && statSync(candidate).isFile()) return true;
    } catch { /* ignore */ }
  }
  return false;
}

function pathCommandVersion(command: string, args: string[]): string | null {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim() || null;
  } catch (error) {
    const value = error as { stdout?: unknown; stderr?: unknown };
    return String(value.stdout ?? value.stderr ?? "").trim() || null;
  }
}

function configRoot(env: NodeJS.ProcessEnv): string {
  return env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), ".config");
}

/**
 * Local Linux/Wayland diagnostics for `cyrene doctor`.
 *
 * Keep this module free of Electron imports: it is bundled into the CLI and
 * must run even when the desktop app cannot start.
 */
export function runDoctor(options: DoctorOptions = {}): DoctorResult {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const cwd = options.cwd ?? process.cwd();
  const commandExists = options.commandExists ?? pathCommandExists;
  const commandVersion = options.commandVersion ?? pathCommandVersion;
  const lines: string[] = [];
  let ok = true;

  lines.push(`Cyrene doctor`);
  lines.push(`  platform: ${platform} ${arch}`);
  lines.push(`  node: ${process.versions.node}  electron: ${process.versions.electron ?? "(cli)"}`);

  if (platform !== "linux") {
    lines.push(`  ✓ desktop platform is ${platform}; Linux checks skipped`);
  } else {
    const session = env.XDG_SESSION_TYPE ?? "(unset)";
    const wayland = env.WAYLAND_DISPLAY ?? "(unset)";
    const desktop = env.XDG_CURRENT_DESKTOP ?? "(unset)";
    lines.push(`  session: ${session}  WAYLAND_DISPLAY: ${wayland}`);
    lines.push(`  desktop: ${desktop}`);
    if (session !== "wayland" && !env.WAYLAND_DISPLAY) {
      ok = false;
      lines.push(`  ✗ no Wayland session detected; the overlay host requires Wayland`);
    } else {
      lines.push(`  ✓ Wayland session detected`);
    }
    if (env.HYPRLAND_INSTANCE_SIGNATURE) lines.push(`  ✓ Hyprland detected; screenshot hotkey uses hyprctl`);
    if (env.APPIMAGE) lines.push(`  ✓ AppImage runtime: ${env.APPIMAGE}`);
    else lines.push(`  ⚠ APPIMAGE unset; in-app update disabled for packaged installs`);
  }

  const binaries: Array<[string, string, boolean]> = [
    ["bwrap", "bubblewrap sandbox", true],
    ["socat", "sandbox network bridge", true],
    ["python3", "AppImage update worker (3.11+)", Boolean(env.APPIMAGE)],
    ["rg", "ripgrep sandbox helper", false],
    ["grim", "Hyprland/wlroots screenshot", false],
    ["slurp", "region selection", false],
    ["hyprctl", "Hyprland hotkeys", false],
    ["gdbus", "portal/DBus diagnostics", false],
    ["wl-copy", "Wayland text clipboard", false],
    ["wl-paste", "Wayland file clipboard", false],
    ["mpv", "music playback", false],
    ["ffmpeg", "audio conversion", false],
    ["ffprobe", "audio metadata", false],
  ];
  for (const [command, label, required] of binaries) {
    const present = commandExists(command);
    if (!present) {
      lines.push(`  ${required ? "✗" : "⚠"} ${command}: ${label}`);
      if (required) ok = false;
      continue;
    }
    if (command === "python3") {
      const version = commandVersion(command, ["--version"]);
      const match = /Python\s+(\d+)\.(\d+)/i.exec(version ?? "");
      const compatible = !!match && (Number(match[1]) > 3 || (Number(match[1]) === 3 && Number(match[2]) >= 11));
      lines.push(`  ${compatible ? "✓" : required ? "✗" : "⚠"} ${command}: ${label}${match ? ` (${match[0]})` : " (version unknown)"}`);
      if (!compatible && required) ok = false;
      continue;
    }
    lines.push(`  ✓ ${command}: ${label}`);
  }

  const binaryCandidates = [
    path.join(cwd, "resources", "bin", "linux", "cyrene-overlay-host"),
    path.join(cwd, "resources", "bin", "linux", "cyrene-overlay-fullscreen"),
    path.join(cwd, "native", "cyrene-overlay-host", "target", "release", "cyrene-overlay-host"),
    path.join(cwd, "native", "cyrene-overlay-host", "target", "release", "cyrene-overlay-fullscreen"),
  ];
  const hasHost = binaryCandidates.some((candidate) => existsSync(candidate));
  lines.push(`  ${hasHost ? "✓" : "✗"} overlay host binaries found`);
  if (!hasHost) ok = false;

  try {
    const value = existsSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns")
      ? readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim()
      : "0";
    lines.push(value === "1"
      ? "  ⚠ AppArmor restricts unprivileged user namespaces; bwrap may fail"
      : "  ✓ AppArmor unprivileged userns restriction absent");
  } catch {
    lines.push("  ⚠ could not read AppArmor userns restriction");
  }

  const screenshots = path.join(configRoot(env), "Cyrene", "screenshots");
  lines.push(`  ${existsSync(screenshots) ? "✓" : "⚠"} screenshots dir: ${screenshots}`);
  if (options.portalActive) {
    const portal = options.portalActive();
    lines.push(`  ${portal === false ? "⚠" : "✓"} xdg-desktop-portal: ${portal === null ? "unknown" : portal ? "available" : "not detected"}`);
  }
  lines.push(`  tip: run with \`CYRENE_OVERLAY_BACKEND=fullscreen\` for GNOME-compatible overlay`);
  return { ok, lines };
}
