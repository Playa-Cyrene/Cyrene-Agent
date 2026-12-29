import { describe, expect, it } from "vitest";
import { appImageRestartArguments } from "./appimage-restart-args";

describe("AppImage restart arguments", () => {
  it("retains profile, credential, Wayland, and autostart options", () => {
    expect(appImageRestartArguments([
      "/tmp/Cyrene.AppImage",
      "--autostart",
      "--password-store=gnome-libsecret",
      "--user-data-dir",
      "/tmp/Cyrene Profile",
      "--ozone-platform",
      "wayland",
      "--enable-features",
      "UseOzonePlatform,WaylandWindowDecorations",
      "--disable-gpu",
    ])).toEqual([
      "--autostart",
      "--password-store=gnome-libsecret",
      "--user-data-dir",
      "/tmp/Cyrene Profile",
      "--ozone-platform",
      "wayland",
      "--enable-features",
      "UseOzonePlatform,WaylandWindowDecorations",
      "--disable-gpu",
    ]);
  });

  it("supports equals-valued switches and skips incomplete values", () => {
    expect(appImageRestartArguments([
      "cyrene",
      "--user-data-dir=/tmp/profile",
      "--password-store",
      "--autostart",
      "--ozone-platform=",
    ])).toEqual(["--user-data-dir=/tmp/profile", "--autostart"]);
  });

  it("drops positional, debugging, and unknown arguments", () => {
    expect(appImageRestartArguments([
      "cyrene",
      "/tmp/file",
      "--inspect=0.0.0.0:9229",
      "--js-flags=--expose-gc",
      "--remote-debugging-port=9222",
      "--user-data-dir",
      "/tmp/profile",
    ])).toEqual(["--user-data-dir", "/tmp/profile"]);
  });

  it("never emits a value switch when only one of 32 slots remains", () => {
    const result = appImageRestartArguments([
      "cyrene",
      ...Array<string>(31).fill("--disable-gpu"),
      "--user-data-dir",
      "/tmp/profile",
    ]);
    expect(result).toHaveLength(31);
    expect(result).not.toContain("--user-data-dir");
  });
});
