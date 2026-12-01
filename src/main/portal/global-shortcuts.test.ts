import { describe, expect, it } from "vitest";
import { decodeBoundShortcutIds, toPortalTrigger } from "./global-shortcuts";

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
