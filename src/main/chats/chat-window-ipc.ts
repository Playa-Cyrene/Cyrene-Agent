import { BrowserWindow } from "electron";
import { IPC } from "../../shared/ipc-channels";
import { isWindowMaximized, toggleWindowMaximized } from "../linux/window-display-mode";
import type { IpcScope } from "../application/ipc-scope";
import { reactChatSession, reactChatWindow } from "../windows/window-state";

export function registerChatWindowIpc(ipc: IpcScope, onChatReady?: () => void): void {
  ipc.on(IPC.CHAT_MINIMIZE, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });

  ipc.on(IPC.CHAT_CLOSE, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  ipc.on(IPC.CHAT_TOGGLE_MAXIMIZE, (event) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (!senderWindow) return;
    void toggleWindowMaximized(senderWindow).catch((error) => console.warn("[Window] maximize failed:", error));
  });

  ipc.handle(IPC.CHAT_IS_MAXIMIZED, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    return window ? isWindowMaximized(window).catch(() => false) : false;
  });

  // reactChatWindow → main：声明 ChatPage 已挂好 IPC 监听
  ipc.on(IPC.CHATS_REACT_READY, (event) => {
    const win = reactChatWindow;
    if (!win || win.isDestroyed()) return;
    if (event.sender !== win.webContents) return;
    const pending = reactChatSession.markReady();
    onChatReady?.();
    if (pending) {
      win.webContents.send(IPC.CHATS_REACT_SWITCH_SESSION, pending);
    }
  });
}
