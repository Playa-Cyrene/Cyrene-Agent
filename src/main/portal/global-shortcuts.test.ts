import { describe, expect, it, vi } from "vitest";
import { decodeBoundShortcutIds, decodePortalActivation, GlobalShortcutsPortal, matchesBoundActivation, toPortalTrigger } from "./global-shortcuts";

describe("toPortalTrigger", () => {
  it("maps Electron accelerators to portal triggers", () => {
    expect(toPortalTrigger("Alt+Shift+S")).toBe("ALT+SHIFT+S");
    expect(toPortalTrigger("Control+Shift+F12")).toBe("CTRL+SHIFT+F12");
    expect(toPortalTrigger("Super+Print")).toBe("LOGO+Print");
  });

  it("rejects unusable accelerators", () => {
    expect(toPortalTrigger("S")).toBeNull();
    expect(toPortalTrigger("Alt+")).toBeNull();
  });
});

describe("decodeBoundShortcutIds", () => {
  it("decodes dbus-next tuple and variant result shapes", () => {
    expect([...decodeBoundShortcutIds({
      shortcuts: { value: [
        [{ value: "screenshot" }, {}],
        { value: [{ value: "show-settings" }, {}] },
      ] },
    })]).toEqual(["screenshot", "show-settings"]);
  });

  it("returns no IDs when the portal omits or leaves the result empty", () => {
    expect(decodeBoundShortcutIds({})).toEqual(new Set());
    expect(decodeBoundShortcutIds({ shortcuts: [] })).toEqual(new Set());
  });
});

describe("Activated filtering", () => {
  it("accepts both dbus-next tuple shapes", () => {
    const expected = { sessionHandle: "/session/1", shortcutId: "screenshot", timestamp: 42 };
    expect(decodePortalActivation([expected.sessionHandle, expected.shortcutId, expected.timestamp, {}])).toEqual(expected);
    expect(decodePortalActivation([[expected.sessionHandle, expected.shortcutId, expected.timestamp, {}]])).toEqual(expected);
  });

  it("accepts the uint64 bigint shape produced by dbus-next", () => {
    expect(decodePortalActivation(["/session/1", "screenshot", 1234n, {}])).toEqual({
      sessionHandle: "/session/1", shortcutId: "screenshot", timestamp: 1234n,
    });
  });

  it("dispatches an Activated signal whose uint64 timestamp is a bigint", () => {
    const portal = new GlobalShortcutsPortal() as any;
    portal.dbus = { MessageType: { SIGNAL: 4 } };
    portal.sessionHandle = "/session/1";
    portal.boundShortcutIds = new Set(["screenshot"]);
    const listener = vi.fn();
    portal.onActivated(listener);
    portal.onMessage({
      type: 4,
      interface: "org.freedesktop.portal.GlobalShortcuts",
      member: "Activated",
      body: ["/session/1", "screenshot", 1234n, {}],
    });
    expect(listener).toHaveBeenCalledWith({ shortcutId: "screenshot", timestamp: 1234n });
  });

  it("only dispatches the expected session and bound shortcut", () => {
    const activation = { sessionHandle: "/session/1", shortcutId: "screenshot", timestamp: 42 };
    const bound = new Set(["screenshot"]);
    expect(matchesBoundActivation(activation, "/session/1", bound)).toBe(true);
    expect(matchesBoundActivation(activation, "/session/2", bound)).toBe(false);
    expect(matchesBoundActivation({ ...activation, shortcutId: "other-app" }, "/session/1", bound)).toBe(false);
  });

  it("rejects malformed activation payloads", () => {
    expect(decodePortalActivation([])).toBeNull();
    expect(decodePortalActivation(["/session/1", "screenshot"])).toBeNull();
    expect(decodePortalActivation(["/session/1", "", 1])).toBeNull();
  });
});
