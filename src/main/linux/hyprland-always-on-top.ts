import type { BrowserWindow } from "electron";
import { execFile } from "node:child_process";
import { readHyprlandWindowClient } from "./window-placement";

const execute = (args: string[]) => new Promise<string>((resolve, reject) => {
  execFile("hyprctl", args, { encoding: "utf8", timeout: 2500 }, (error, stdout) => {
    if (error) reject(error);
    else resolve(stdout);
  });
});

interface TopState {
  enabled: boolean;
  generation: number;
  closed: boolean;
  pending: Promise<void>;
}

const states = new WeakMap<BrowserWindow, TopState>();
const hyprland = () => process.platform === "linux" && Boolean(process.env.HYPRLAND_INSTANCE_SIGNATURE);
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function stateFor(window: BrowserWindow, enabled: boolean): TopState {
  const current = states.get(window);
  if (current) return current;
  const state: TopState = { enabled, generation: 0, closed: false, pending: Promise.resolve() };
  states.set(window, state);
  window.on("show", () => {
    if (!state.closed) void applySafely(state, window);
  });
  window.once("closed", () => { state.closed = true; });
  return state;
}

async function findVisibleClient(window: BrowserWindow, state: TopState, generation: number) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (state.closed || window.isDestroyed() || generation !== state.generation) return;
    const client = await readHyprlandWindowClient(window);
    if (client) return client;
    await delay(50);
  }
}

async function apply(state: TopState, window: BrowserWindow): Promise<void> {
  if (!window.isVisible()) return;
  const generation = state.generation;
  const client = await findVisibleClient(window, state, generation);
  if (!client || state.closed || window.isDestroyed() || generation !== state.generation) return;
  const target = JSON.stringify(`address:${client.address}`);
  if (state.enabled) {
    await execute(["dispatch", `hl.dsp.window.float({window=${target},action="enable"})`]);
    if (generation !== state.generation || state.closed) return;
    await execute(["dispatch", `hl.dsp.window.pin({window=${target},action="enable"})`]);
  } else {
    await execute(["dispatch", `hl.dsp.window.pin({window=${target},action="disable"})`]);
  }
}

function applySafely(state: TopState, window: BrowserWindow): Promise<void> {
  state.pending = apply(state, window).catch((error) => {
    console.warn("[Hyprland] always-on-top state failed:", error);
  });
  return state.pending;
}

/**
 * Apply Hyprland's persistent pinned-floating state. Pinned windows render
 * above ordinary windows and remain visible across workspaces. The show hook
 * reapplies the compositor state after an xdg_toplevel remap.
 */
export function setHyprlandWindowAlwaysOnTop(window: BrowserWindow, enabled: boolean): Promise<void> {
  if (!hyprland()) {
    window.setAlwaysOnTop(enabled, enabled ? "screen-saver" : "normal");
    return Promise.resolve();
  }
  const state = stateFor(window, enabled);
  state.enabled = enabled;
  state.generation += 1;
  return applySafely(state, window);
}
