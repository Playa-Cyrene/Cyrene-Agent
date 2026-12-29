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
  const handles = new Map<string, TestBind>();
  const shortcut = (binding: string) => {
    const parts = binding.split(" + ");
    const key = parts.pop()!;
    const modmask = parts.reduce((value, part) => value
      | ({ SHIFT: 1, CTRL: 4, ALT: 8, SUPER: 64 }[part] ?? 0), 0);
    return { key, modmask };
  };
  const run = vi.fn((command: string, args: string[]): string => {
    expect(command).toBe("hyprctl");
    if (args[0] === "-j") return JSON.stringify(binds);
    expect(args[0]).toBe("eval");
    const code = args[1];
    if (code.startsWith("hl.unbind(")) {
      const binding = JSON.parse(code.slice("hl.unbind(".length, -1)) as string;
      const { key, modmask } = shortcut(binding);
      for (let index = binds.length - 1; index >= 0; index -= 1) {
        if (binds[index].key === key && binds[index].modmask === modmask) binds.splice(index, 1);
      }
      return "ok";
    }
    if (code.includes(":remove()")) {
      const description = code.match(/_G\["([^"]+)"\]/)?.[1];
      if (!description) throw new Error("missing binding handle");
      const handle = handles.get(description);
      if (handle && binds.includes(handle)) binds.splice(binds.indexOf(handle), 1);
      handles.delete(description);
      return "ok";
    }
    if (code.includes("hl.bind(")) {
      const bindingMatch = code.match(/hl\.bind\(("(?:\\.|[^"\\])*"),/);
      const descriptionMatch = code.match(/description = ("(?:\\.|[^"\\])*")/);
      if (!bindingMatch || !descriptionMatch) throw new Error(`invalid bind command: ${code}`);
      const binding = JSON.parse(bindingMatch[1]) as string;
      const handle = { ...shortcut(binding), description: JSON.parse(descriptionMatch[1]) as string };
      binds.push(handle);
      handles.set(handle.description, handle);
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
      key: "S", modmask: 9, description: expect.stringMatching(/^Cyrene screenshot hotkey:.*ALT \+ SHIFT \+ S$/),
    }]);
    expect(readFileSync(path.join(directory, "screenshot-hotkey.sh"), "utf8"))
      .toContain('s.sendall(b"screenshot\\n")');

    binding?.uninstall();
    expect(binds).toEqual([]);
  });

  it("配置重载把同一组合键改绑给其他程序后，退出保留新绑定", () => {
    const userDataPath = mkdtempSync(path.join(os.tmpdir(), "cyrene-hyprland-hotkey-"));
    tempDirectories.push(userDataPath);
    const { binds, run } = hyprlandHarness();
    const hotkey = installHyprlandScreenshotHotkey("Alt+Shift+S", {
      env: { HYPRLAND_INSTANCE_SIGNATURE: "test" }, run, userDataPath,
    });
    expect(hotkey).not.toBeNull();
    const other = { key: "S", modmask: 9, description: "other screenshot app" };
    binds.splice(0, 1, other);
    hotkey!.uninstall();
    expect(binds).toEqual([other]);
  });

  it("旧注册的卸载回调不会移除同键的新注册或其他程序的绑定", () => {
    const userDataPath = mkdtempSync(path.join(os.tmpdir(), "cyrene-hyprland-hotkey-"));
    tempDirectories.push(userDataPath);
    const { binds, run } = hyprlandHarness();
    const options = { env: { HYPRLAND_INSTANCE_SIGNATURE: "test" }, run, userDataPath };
    const first = installHyprlandScreenshotHotkey("Alt+Shift+S", options);
    const second = installHyprlandScreenshotHotkey("Alt+Shift+S", options);
    expect(binds).toHaveLength(1);
    const replacement = binds[0];
    const other = { key: "S", modmask: 9, description: "other" };
    binds.push(other);
    first!.uninstall();
    expect(binds).toEqual([replacement, other]);
    second!.uninstall();
    expect(binds).toEqual([other]);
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

  it("注册后复查失败只清理本次创建的绑定", () => {
    const userDataPath = mkdtempSync(path.join(os.tmpdir(), "cyrene-hyprland-hotkey-"));
    tempDirectories.push(userDataPath);
    const { binds, run } = hyprlandHarness();
    const other = { key: "S", modmask: 9, description: "other" };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const hotkey = installHyprlandScreenshotHotkey("Alt+Shift+S", {
      env: { HYPRLAND_INSTANCE_SIGNATURE: "test" }, userDataPath,
      run(command, args) {
        const result = run(command, args);
        if (args[1].includes("hl.bind(")) binds.push(other);
        return result;
      },
    });
    expect(hotkey).toBeNull();
    expect(binds).toEqual([other]);
  });

  it("清理旧版绑定时不删除同键的其他程序，也不处理其他子映射", () => {
    const userDataPath = mkdtempSync(path.join(os.tmpdir(), "cyrene-hyprland-hotkey-"));
    tempDirectories.push(userDataPath);
    const initial = [
      { key: "F11", modmask: 9, description: "Cyrene screenshot hotkey:ALT + SHIFT + F11" },
      { key: "F11", modmask: 9, description: "other" },
      { key: "F12", modmask: 9, submap: "resize", description: "Cyrene screenshot hotkey:ALT + SHIFT + F12" },
    ];
    const { binds, run } = hyprlandHarness(initial);
    const hotkey = installHyprlandScreenshotHotkey("Alt+PageUp", {
      env: { HYPRLAND_INSTANCE_SIGNATURE: "test" }, run, userDataPath,
    });
    expect(hotkey).not.toBeNull();
    expect(hasHyprlandShortcutConflict("Alt+PageUp", hotkey!.bind, run)).toBe(false);
    hotkey!.uninstall();
    expect(binds).toEqual(initial);
  });
});

describe.skipIf(process.platform !== "linux")("Hyprland 组合键占用", () => {
  it("匹配大小写/修饰键，允许唯一自身绑定，重复仍判冲突", () => {
    const run = () => JSON.stringify([{ key: "s", modmask: 9 }]);
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", undefined, run)).toBe(true);
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", "ALT + SHIFT + S", run)).toBe(false);
    expect(hasHyprlandShortcutConflict("Alt+Shift+S", "ALT + SHIFT + S", () => JSON.stringify([
      { key: "S", modmask: 9, description: "other" },
    ]))).toBe(true);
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
