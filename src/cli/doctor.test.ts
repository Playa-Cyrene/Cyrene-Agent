import { describe, expect, it } from "vitest";
import { runDoctor } from "./doctor";

describe("runDoctor", () => {
  it("reports a healthy Wayland environment", () => {
    const result = runDoctor({
      platform: "linux",
      env: { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-1", XDG_CURRENT_DESKTOP: "Hyprland", HOME: "/home/test" },
      cwd: "/repo",
      commandExists: (command) => command !== "socat",
      commandVersion: () => "Python 3.11.9",
      portalActive: () => true,
    });
    expect(result.lines.join("\n")).toContain("Wayland session detected");
    expect(result.lines.join("\n")).toContain("socat");
    expect(result.lines.join("\n")).toContain("wl-copy");
    expect(result.lines.join("\n")).toContain("wl-paste");
    expect(result.lines.join("\n")).toContain("mpv");
    expect(result.lines.join("\n")).toContain("ffprobe");
    expect(result.ok).toBe(false);
  });

  it("requires Python 3.11 or newer for packaged AppImage updates", () => {
    const result = runDoctor({
      platform: "linux",
      env: {
        XDG_SESSION_TYPE: "wayland",
        WAYLAND_DISPLAY: "wayland-1",
        HOME: "/home/test",
        APPIMAGE: "/tmp/Cyrene.AppImage",
      },
      cwd: "/nonexistent",
      commandExists: () => true,
      commandVersion: () => "Python 3.10.14",
    });
    expect(result.ok).toBe(false);
    expect(result.lines.join("\n")).toContain("python3: AppImage update worker (3.11+) (Python 3.10)");
  });

  it("fails when no host binary exists", () => {
    const result = runDoctor({
      platform: "linux",
      env: { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-1", HOME: "/home/test" },
      cwd: "/nonexistent",
      commandExists: () => true,
      commandVersion: () => "Python 3.12.0",
      portalActive: () => false,
    });
    expect(result.ok).toBe(false);
    expect(result.lines.join("\n")).toContain("overlay host binaries found");
  });
});
