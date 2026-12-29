import { describe, expect, it, vi } from "vitest";
import { configureSecretStorage } from "./secret-storage";

function commandLine(explicit = false) {
  return {
    hasSwitch: vi.fn(() => explicit),
    appendSwitch: vi.fn(),
  };
}

describe.skipIf(process.platform !== "linux")("Linux Secret Service backend", () => {
  it("uses gnome-libsecret for Hyprland when no backend was requested", () => {
    const cli = commandLine();
    expect(configureSecretStorage({ platform: "linux", env: { XDG_CURRENT_DESKTOP: "Hyprland" }, commandLine: cli })).toBe(true);
    expect(cli.appendSwitch).toHaveBeenCalledWith("password-store", "gnome-libsecret");
  });

  it("keeps an explicit password-store choice", () => {
    const cli = commandLine(true);
    expect(configureSecretStorage({ platform: "linux", env: { XDG_CURRENT_DESKTOP: "Hyprland" }, commandLine: cli })).toBe(false);
    expect(cli.appendSwitch).not.toHaveBeenCalled();
  });

  it("does not change desktops outside the supported Linux scope", () => {
    const cli = commandLine();
    expect(configureSecretStorage({ platform: "linux", env: { XDG_CURRENT_DESKTOP: "KDE" }, commandLine: cli })).toBe(false);
    expect(configureSecretStorage({ platform: "win32", env: { XDG_CURRENT_DESKTOP: "Hyprland" }, commandLine: cli })).toBe(false);
    expect(cli.appendSwitch).not.toHaveBeenCalled();
  });
});
