import { app, screen, type BrowserWindow } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withLinuxCursorFallback } from "./cursor-position";
import { attachHyprlandWindowPlacement } from "./window-placement";

/** 插件自建的顶层窗口默认平铺时，会被已经浮动的聊天窗口遮住。 */
export function watchPluginWindows(roots: string[]): () => void {
  if (process.platform !== "linux" || !process.env.HYPRLAND_INSTANCE_SIGNATURE) return () => {};
  let disposed = false;
  const created = (_event: Electron.Event, window: BrowserWindow) => {
    if (window.getParentWindow() || window.webContents.isOffscreen() || !window.isFocusable()) return;
    // 等页面加载后才能识别插件目录。尺寸要在合成器将窗口平铺前读取。
    const [width, height] = window.getSize();
    window.webContents.once("did-finish-load", () => {
      if (disposed || window.isDestroyed()) return;
      const url = window.webContents.getURL();
      if (!url.startsWith("file:")) return;
      let file: string;
      try { file = fileURLToPath(url); } catch { return; }
      if (!roots.some(root => {
        const relative = path.relative(root, file);
        return relative.includes(path.sep) && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
      })) return;

      const area = screen.getDisplayNearestPoint(withLinuxCursorFallback(() => screen.getCursorScreenPoint())).workArea;
      attachHyprlandWindowPlacement(window, "plugin", {
        x: area.x + Math.round((area.width - width) / 2),
        y: area.y + Math.round((area.height - height) / 2),
        width, height,
      }, false, { raiseOnShow: true });
    });
  };
  app.on("browser-window-created", created);
  return () => {
    disposed = true;
    app.off("browser-window-created", created);
  };
}
