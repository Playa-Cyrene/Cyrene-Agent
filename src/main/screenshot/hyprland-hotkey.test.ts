import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasHyprlandShortcutConflict, installHyprlandScreenshotHotkey, toHyprlandBind } from "./hyprland-hotkey";

interface TestBind { key: string; modmask: number; submap?: string; description?: string }

const tempDirectories: string[] = [];
afterEach(() => {
  for (const directory of tempDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function hyprlandHarness(initial: TestBind[] = []) {
  const binds = initial.map((item) => ({ ...item }));
  const run = vi.fn((command: string, args: string[]): string => {
    expect(command).toBe("hyprctl");
    if (args[0] === "-j") return JSON.stringify(binds);
    expect(args[0]).toBe("eval");
    const code = args[1];
    if (code.startsWith("hl.unbind(")) {
      const binding = JSON.parse(code.slice("hl.unbind(".length, -1)) as string;
      for (let index = binds.length - 1; index >= 0; index -= 1) {
        const description = binds[index].description;
        if (description?.endsWith(`:${binding}`)) binds.splice(index, 1);
      }
      return "ok";
    }
    if (code.startsWith("hl.bind(")) {
      const bindingMatch = code.match(/^hl\.bind\(("(?:\\.|[^"\\])*"),/);
      const descriptionMatch = code.match(/description = ("(?:\\.|[^"\\])*")/);
      if (!bindingMatch || !descriptionMatch) throw new Error(`invalid bind command: ${code}`);
      const binding = JSON.parse(bindingMatch[1]) as string;
      const parts = binding.split(" + ");
      const key = parts.pop()!;
      const modmask = parts.reduce((value, part) => value
        | ({ SHIFT: 1, CTRL: 4, ALT: 8, SUPER: 64 }[part] ?? 0), 0);
      binds.push({ key, modmask, description: JSON.parse(descriptionMatch[1]) as string });
      return "ok";
    }
    throw new Error(`unexpected hyprctl eval: ${code}`);
  });
  return { binds, run };
}

describe.skipIf(process.platform !== "linux")("toHyprlandBind", () => {
  it("maps Electron accelerators", () => {
    expect(toHyprlandBind("Alt+Shift+S")).toBe("ALT + SHIFT + S");
    expect(toHyprlandBind("Control+Shift+F12")).toBe("CTRL + SHIFT + F12");
    expect(toHyprlandBind("Super+Print")).toBe("SUPER + Print");
    expect(toHyprlandBind("Alt+Enter")).toBe("ALT + Return");
    expect(toHyprlandBind("Alt+Backspace")).toBe("ALT + BackSpace");
    expect(toHyprlandBind("Alt+PageUp")).toBe("ALT + Page_Up");
    expect(toHyprlandBind("Alt+PageDown")).toBe("ALT + Page_Down");
  });

  it("rejects bindings without a modifier or key", () => {
    expect(toHyprlandBind("S")).toBeNull();
    expect(toHyprlandBind("Alt")).toBeNull();
    expect(toHyprlandBind("Alt+")).toBeNull();
  });
});


describe.skipIf(process.platform !== "linux")("installHyprlandScreenshotHotkey", () => {
  it("can be disabled while keeping HYPRLAND_INSTANCE_SIGNATURE for grim", () => {
    expect(installHyprlandScreenshotHotkey("Alt+Shift+S", {
      env: { HYPRLAND_INSTANCE_SIGNATURE: "test", CYRENE_HYPRLAND_HOTKEY: "0" },
    })).toBeNull();
  });

  it("replaces only stale owned binds and verifies the registered key", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "cyrene-hyprland-hotkey-"));
    tempDirectories.push(directory);
    const { binds, run } = hyprlandHarness([{
      key: "F11", modmask: 9, description: "Cyrene screenshot hotkey:ALT + SHIFT + F11",
    }]);

    const binding = installHyprlandScreenshotHotkey("Alt+Shift+S", {
      env: { HYPRLAND_INSTANCE_SIGNATURE: "test" }, run, userDataPath: directory,
    });

    expect(binding?.bind).toBe("ALT + SHIFT + S");
    expect(binds).toEqual([{
      key: "S", modmask: 9, description: "Cyrene screenshot hotkey:ALT + SHIFT + S",
    }]);
    expect(readFileSync(path.join(directory, "screenshot-hotkey.sh"), "utf8"))
      .toContain('s.sendall(b"screenshot\\n")');

    binding?.uninstall();
    expect(binds).toEqual([]);
  });

  it("does not overwrite a foreign binding", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "cyrene-hyprland-hotkey-"));
    tempDirectories.push(directory);
    const { binds, run } = hyprlandHarness([{ key: "S", modmask: 9 }]);

    expect(installHyprlandScreenshotHotkey("Alt+Shift+S", {
      env: { HYPRLAND_INSTANCE_SIGNATURE: "test" }, run, userDataPath: directory,
    })).toBeNull();
    expect(binds).toEqual([{ key: "S", modmask: 9 }]);
  });
});

describe.skipIf(process.platform !== "linux")("Hyprland 组合键占用", () => {
  it("匹配大小写/修饰键，允许唯一自身绑定，重复仍判冲突", () => {
    const run = () => JSON.stringify([{ key: "s", modmask: 9 }]);
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", undefined, run)).toBe(true);
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", "ALT + SHIFT + S", run)).toBe(false);
    expect(hasHyprlandShortcutConflict("Control+Shift+S", undefined, run)).toBe(false);
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", "ALT + SHIFT + S", () => JSON.stringify([
      { key: "S", modmask: 9 }, { key: "s", modmask: 9 },
    ]))).toBe(true);
  });

  it("ignores Cyrene-owned and inactive-submap binds", () => {
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", undefined, () => JSON.stringify([{
      key: "S", modmask: 9, description: "Cyrene screenshot hotkey:ALT + SHIFT + S",
    }]))).toBe(false);
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", undefined, () => JSON.stringify([{
      key: "S", modmask: 9, submap: "resize",
    }]))).toBe(false);
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", undefined, () => JSON.stringify([
      { key: "S", modmask: 9, description: "Cyrene screenshot hotkey:ALT + SHIFT + S" },
      { key: "S", modmask: 9 },
    ]))).toBe(true);
  });
});
