import { app, screen } from "electron";
import { existsSync } from "node:fs";
import path from "node:path";
import { PetOverlayController, type PetOverlayControllerOptions } from "./controller";
import { registerPetOverlay } from "./registry";
import { normalizeOutputLabel } from "./output-position";

export { getPetOverlay } from "./registry";

export type OverlayBackend = "layer" | "fullscreen";

export function resolveOverlayBackend(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  arch: NodeJS.Architecture = process.arch,
): OverlayBackend | null {
  const explicit = env.CYRENE_OVERLAY_BACKEND?.trim().toLowerCase();
  if (explicit === "fullscreen" || explicit === "layer") return explicit;
  if (platform !== "linux") return null;
  if (isVerifiedHyprlandDesktop(env, platform, arch)) return "layer";
  const mode = env.CYRENE_PET_OVERLAY?.trim().toLowerCase();
  const explicitlyEnabled = mode === "1" || mode === "true" || Boolean(env.CYRENE_OVERLAY_HOST_BIN?.trim());
  if (!explicitlyEnabled) return null;
  const desktop = (env.XDG_CURRENT_DESKTOP ?? "").toLowerCase();
  return desktop.includes("gnome") ? "fullscreen" : "layer";
}

/** Native overlay defaults are only approved on the Hyprland x64 test target. */
export function isVerifiedHyprlandDesktop(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  arch: NodeJS.Architecture = process.arch,
): boolean {
  if (platform !== "linux" || arch !== "x64") return false;
  if (env.HYPRLAND_INSTANCE_SIGNATURE?.trim()) return true;
  return (env.XDG_CURRENT_DESKTOP ?? "")
    .split(/[:;,]/)
    .some((desktop) => desktop.trim().toLowerCase() === "hyprland");
}

function backendBinaryName(backend: OverlayBackend): string {
  return backend === "fullscreen" ? "cyrene-overlay-fullscreen" : "cyrene-overlay-host";
}

export function resolveDmabufBridge(): string | null {
  if (process.platform !== "linux") return null;
  const explicit = process.env.CYRENE_DMABUF_BRIDGE_BIN;
  if (explicit) return existsSync(explicit) ? explicit : null;
  const name = "cyrene-fd-bridge.node";
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, "bin", name)]
    : [
        path.join(app.getAppPath(), "resources", "bin", "linux", name),
        path.join(app.getAppPath(), "native", "cyrene-overlay-host", "target", "release", name),
      ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export function shouldUseDmabuf(backend: OverlayBackend): boolean {
  if (backend !== "layer" || process.platform !== "linux") return false;
  const enabled = process.env.CYRENE_PET_DMABUF?.trim().toLowerCase();
  return (enabled === "1" || enabled === "true") && resolveDmabufBridge() !== null;
}

export function resolveOverlayHostBinary(backend: OverlayBackend | null = resolveOverlayBackend()): string | null {
  const override = process.env.CYRENE_OVERLAY_HOST_BIN;
  if (override) return existsSync(override) ? override : null;
  if (!backend) return null;

  const name = backendBinaryName(backend);
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, "bin", name)]
    : [
        path.join(app.getAppPath(), "native", "cyrene-overlay-host", "target", "release", name),
        path.join(app.getAppPath(), "native", "cyrene-overlay-host", "target", "debug", name),
      ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export function shouldUsePetOverlay(options: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  hostAvailable?: boolean;
} = {}): boolean {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  if (platform !== "linux") return false;
  const mode = env.CYRENE_PET_OVERLAY?.trim().toLowerCase();
  if (mode === "0" || mode === "false") return false;
  if (!env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== "wayland") return false;
  const backend = resolveOverlayBackend(env, platform, arch);
  if (!backend) return false;
  return options.hostAvailable ?? resolveOverlayHostBinary(backend) !== null;
}

export interface CreatePetOverlayOptions
  extends Omit<PetOverlayControllerOptions, "isDev" | "binaryPath" | "scale"> {
  isDev: boolean;
  backend?: OverlayBackend;
  scale?: number;
}

export function createPetOverlayWindow(options: CreatePetOverlayOptions): PetOverlayController | null {
  const backend = options.backend ?? resolveOverlayBackend();
  if (!backend) return null;
  const binaryPath = resolveOverlayHostBinary(backend);
  if (!binaryPath) return null;
  // The fullscreen fallback currently renders at 1x buffer scale; keep the
  // frame/coordinate contract simple until per-output buffer scale is added.
  const scale = backend === "fullscreen" ? 1 : (options.scale ?? 1);
  const dmabufBridgePath = shouldUseDmabuf(backend) ? resolveDmabufBridge() ?? undefined : undefined;
  const controller = new PetOverlayController({ ...options, binaryPath, scale,
    followOutputScale: backend === "layer" && !process.env.CYRENE_OVERLAY_SCALE,
    dmabufBridgePath });
  const reconcile = () => controller.reconcileOutputs(screen.getAllDisplays().flatMap((display) => {
    const name = normalizeOutputLabel(display.label);
    return name ? [{ name, origin: { x: display.bounds.x, y: display.bounds.y }, scale: display.scaleFactor }] : [];
  }));
  reconcile();
  screen.on("display-added", reconcile);
  screen.on("display-removed", reconcile);
  screen.on("display-metrics-changed", reconcile);
  controller.window.once("closed", () => {
    screen.off("display-added", reconcile);
    screen.off("display-removed", reconcile);
    screen.off("display-metrics-changed", reconcile);
  });
  registerPetOverlay(controller.window, controller);
  return controller;
}
