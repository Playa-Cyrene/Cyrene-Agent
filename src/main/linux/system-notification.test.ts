import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { createSystemNotifier, type SystemNotificationInput } from "./system-notification";

class FakeNotification extends EventEmitter {
  show = vi.fn();
  close = vi.fn();
}

describe.skipIf(process.platform !== "linux")("system notifications", () => {
  it("retains the notification and activates only once on click", () => {
    const notification = new FakeNotification();
    const create = vi.fn(() => notification);
    const onOpen = vi.fn();
    const notifier = createSystemNotifier({ isSupported: () => true, create });
    expect(notifier.show({ title: "Cyrene", body: "Waiting", urgency: "critical", onClick: onOpen })).not.toBeNull();
    expect(notification.show).toHaveBeenCalledOnce();
    notification.emit("click");
    notification.emit("click");
    expect(onOpen).toHaveBeenCalledOnce();
    expect(notification.close).toHaveBeenCalledOnce();
  });

  it("closes active notifications on disposal and respects unsupported desktops", () => {
    const notification = new FakeNotification();
    const supported = createSystemNotifier({ isSupported: () => true, create: () => notification });
    supported.show({ title: "Cyrene", body: "Waiting", onClick: vi.fn() });
    supported.dispose();
    expect(notification.close).toHaveBeenCalledOnce();
    const unsupported = createSystemNotifier({ isSupported: () => false, create: () => new FakeNotification() });
    const input: SystemNotificationInput = { title: "Cyrene", body: "Waiting", onClick: vi.fn() };
    expect(unsupported.show(input)).toBeNull();
  });
});
