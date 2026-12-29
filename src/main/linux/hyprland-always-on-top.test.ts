import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  calls: [] as string[][],
  client: { address: "0xabc", pid: process.pid, title: "Cyrene", at: [0, 0], size: [400, 500], floating: false },
}));

vi.mock("node:child_process", () => ({
  execFile: (_command: string, args: string[], _options: unknown, done: (error: Error | null, stdout: string, stderr: string) => void) => {
    state.calls.push(args);
    done(null, "ok", "");
  },
}));

vi.mock("./window-placement", () => ({ readHyprlandWindowClient: vi.fn(async () => state.client) }));
import { setHyprlandWindowAlwaysOnTop } from "./hyprland-always-on-top";

function windowStub(visible = true) {
  let destroyed = false;
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    setAlwaysOnTop: vi.fn(),
    emitShow() { visible = true; this.emit("show"); },
    destroy() { destroyed = true; this.emit("closed"); },
  });
}

beforeEach(() => {
  state.calls = [];
  vi.stubEnv("HYPRLAND_INSTANCE_SIGNATURE", "test-session");
});

afterEach(() => vi.unstubAllEnvs());

describe.skipIf(process.platform !== "linux")("Hyprland persistent ordinary-window top", () => {
  it("uses Electron's native state when Hyprland is unavailable", async () => {
    vi.stubEnv("HYPRLAND_INSTANCE_SIGNATURE", "");
    const window = windowStub();
    await setHyprlandWindowAlwaysOnTop(window as never, true);
    expect(window.setAlwaysOnTop).toHaveBeenCalledWith(true, "screen-saver");
    expect(state.calls).toEqual([]);
  });

  it("pins a floating window, reapplies after remap, and unpins when disabled", async () => {
    const window = windowStub();
    await setHyprlandWindowAlwaysOnTop(window as never, true);
    expect(state.calls.slice(0, 2)).toEqual([
      ["dispatch", 'hl.dsp.window.float({window="address:0xabc",action="enable"})'],
      ["dispatch", 'hl.dsp.window.pin({window="address:0xabc",action="enable"})'],
    ]);
    expect(window.setAlwaysOnTop).not.toHaveBeenCalled();

    window.emitShow();
    await vi.waitFor(() => expect(state.calls.filter((args) => args[1]?.includes(".pin(")).length).toBe(2));

    await setHyprlandWindowAlwaysOnTop(window as never, false);
    expect(state.calls.at(-1)).toEqual(["dispatch", 'hl.dsp.window.pin({window="address:0xabc",action="disable"})']);
  });

  it("reapplies after show without issuing a focus command", async () => {
    state.calls = [];
    const window = windowStub(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await setHyprlandWindowAlwaysOnTop(window as never, true);
    window.emitShow();
    await vi.waitFor(() => expect(state.calls.length).toBe(2));
    expect(state.calls.some((args) => args[1]?.includes("focus"))).toBe(false);
    window.destroy();
    warn.mockRestore();
  });

  it("clears a stale pin after a hidden window remaps while disabled", async () => {
    const window = windowStub(false);
    await setHyprlandWindowAlwaysOnTop(window as never, false);
    window.emitShow();
    await vi.waitFor(() => expect(state.calls.at(-1)).toEqual([
      "dispatch",
      'hl.dsp.window.pin({window="address:0xabc",action="disable"})',
    ]));
  });
});
