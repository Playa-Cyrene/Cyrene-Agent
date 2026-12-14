import { Notification, type NotificationConstructorOptions } from "electron";

interface NotificationPort {
  show(): void;
  close(): void;
  on(event: string, listener: (...args: any[]) => void): unknown;
}

export interface SystemNotificationInput {
  title: string;
  body: string;
  urgency?: "low" | "normal" | "critical";
  silent?: boolean;
  timeoutType?: "default" | "never";
  onClick(): void;
}

export interface SystemNotificationHandle {
  close(): void;
}

export interface SystemNotifier {
  show(input: SystemNotificationInput): SystemNotificationHandle | null;
  dispose(): void;
}

export interface SystemNotifierOptions {
  isSupported?: () => boolean;
  create?: (options: NotificationConstructorOptions) => NotificationPort;
}

/** Create native notifications while retaining instances until click/close. */
export function createSystemNotifier(options: SystemNotifierOptions = {}): SystemNotifier {
  const isSupported = options.isSupported ?? (() => Notification.isSupported());
  const create = options.create ?? ((settings) => new Notification(settings));
  const active = new Set<NotificationPort>();
  let disposed = false;

  return {
    show(input) {
      if (disposed || !isSupported()) return null;
      const notification = create({
        title: input.title,
        body: input.body,
        urgency: input.urgency ?? "normal",
        silent: input.silent ?? false,
        timeoutType: input.timeoutType ?? "default",
      });
      active.add(notification);
      let settled = false;
      const finish = () => { if (!settled) { settled = true; active.delete(notification); } };
      const close = () => {
        finish();
        try { notification.close(); } catch { /* already dismissed */ }
      };
      const handle: SystemNotificationHandle = { close };
      notification.on("click", () => {
        if (settled) return;
        close();
        try { input.onClick(); } catch (error) { console.warn("[SystemNotification] click handler failed:", error); }
      });
      notification.on("close", finish);
      notification.on("failed", finish);
      try { notification.show(); }
      catch (error) { finish(); console.warn("[SystemNotification] show failed:", error); return null; }
      return handle;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const notification of active) {
        try { notification.close(); } catch { /* already dismissed */ }
      }
      active.clear();
    },
  };
}
