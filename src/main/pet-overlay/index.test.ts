import { describe, expect, it } from "vitest";
import { isVerifiedHyprlandDesktop, resolveOverlayBackend, shouldUsePetOverlay } from "./index";

describe("原生桌宠启用范围", () => {
  it("只将 Hyprland x64 作为默认目标", () => {
    expect(isVerifiedHyprlandDesktop({ XDG_CURRENT_DESKTOP: "Hyprland" }, "linux", "x64")).toBe(true);
    expect(isVerifiedHyprlandDesktop({ HYPRLAND_INSTANCE_SIGNATURE: "instance" }, "linux", "x64")).toBe(true);
    expect(isVerifiedHyprlandDesktop({ XDG_CURRENT_DESKTOP: "GNOME" }, "linux", "x64")).toBe(false);
    expect(isVerifiedHyprlandDesktop({ XDG_CURRENT_DESKTOP: "KDE" }, "linux", "x64")).toBe(false);
    expect(isVerifiedHyprlandDesktop({ XDG_CURRENT_DESKTOP: "Hyprland" }, "linux", "arm64")).toBe(false);
  });

  it("其他桌面默认选择普通窗口，只有显式设置才启用原生后端", () => {
    expect(resolveOverlayBackend({ XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "GNOME" }, "linux", "x64")).toBeNull();
    expect(resolveOverlayBackend({ XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "KDE" }, "linux", "x64")).toBeNull();
    const common = { platform: "linux" as const, arch: "x64" as const, hostAvailable: true };
    expect(shouldUsePetOverlay({ ...common, env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "GNOME" } })).toBe(false);
    expect(shouldUsePetOverlay({ ...common, env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "KDE" } })).toBe(false);
    expect(shouldUsePetOverlay({ ...common, env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "GNOME", CYRENE_PET_OVERLAY: "1" } })).toBe(true);
    expect(shouldUsePetOverlay({ ...common, env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "KDE", CYRENE_OVERLAY_BACKEND: "layer" } })).toBe(true);
    expect(resolveOverlayBackend({ XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "Hyprland" }, "linux", "x64")).toBe("layer");
  });

  it("Hyprland 默认启用仍要求 Wayland 和宿主二进制", () => {
    const env = { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "Hyprland" };
    expect(shouldUsePetOverlay({ env, platform: "linux", arch: "x64", hostAvailable: true })).toBe(true);
    expect(shouldUsePetOverlay({ env, platform: "linux", arch: "x64", hostAvailable: false })).toBe(false);
    expect(shouldUsePetOverlay({ env: { XDG_CURRENT_DESKTOP: "Hyprland" }, platform: "linux", arch: "x64", hostAvailable: true })).toBe(false);
  });
});
