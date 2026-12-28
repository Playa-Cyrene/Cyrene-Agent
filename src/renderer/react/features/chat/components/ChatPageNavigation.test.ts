// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../components/ui/SidebarToggle", () => ({
  SidebarToggle: () => createElement("span", null, "sidebar-toggle"),
}));
vi.mock("../../../components/ui/ModeSwitch", () => ({
  ModeSwitch: () => createElement("span", null, "mode-switch"),
}));
vi.mock("../../../components/ui/MomentsModeButton", () => ({
  MomentsModeButton: () => createElement("span", null, "moments-button"),
}));
vi.mock("../../../components/ui/ScheduledTasksModeButton", () => ({
  ScheduledTasksModeButton: () => createElement("span", null, "scheduled-tasks-button"),
}));
vi.mock("../../../components/ui/WindowControls", () => ({
  WindowControls: () => createElement("span", null, "window-controls"),
}));
vi.mock("../../../components/ui/SettingsButton", () => ({
  SettingsButton: () => createElement("span", null, "settings-button"),
}));
vi.mock("../../../components/ui/UserAvatar", () => ({ UserAvatar: () => createElement("span", null, "user-avatar") }));
vi.mock("../../../components/ui/NewTaskButton", () => ({
  NewTaskButton: () => createElement("span", null, "new-task-button"),
}));
vi.mock("../../character/CharacterInfoPopover", () => ({ CharacterInfoPopover: () => null }));
vi.mock("./ConversationSidebar", () => ({
  ConversationSidebar: () => createElement("span", null, "conversation-sidebar"),
}));

import { ChatPageNavigation } from "./ChatPageNavigation";

describe("ChatPageNavigation", () => {
  it("Ctrl+K 能按标题找到 Learn 会话，选择它不会意外取消同路径项目的隐藏", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const onSelectSession = vi.fn();
    const onSaveSidebarOrganization = vi.fn(async () => true);
    const entry = { identityId: null, messageCount: 1, createdAt: 1, updatedAt: 1 };
    const work = { ...entry, mode: "work" as const, id: "a", title: "工作", workspaceRoot: "/books" };
    const learn = { ...entry, mode: "learn" as const, id: "b", title: "数学复习", workspaceRoot: "/books" };
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    try {
      await act(async () => root.render(createElement(ChatPageNavigation, {
        activePanel: null, mode: "chat", sessions: [], sidebarSessions: [work], searchSessions: [work, learn],
        sidebarOrganization: {
          version: 1, revision: 0, projects: [{ id: "p", workspaceRoot: "/books", hidden: true }],
          projectOrder: ["p"], projectCategories: [], projectCategoryMembers: {},
          groups: [], topLevelOrder: [], groupMembers: {},
        },
        unreadSessionIds: new Set<string>(), onSaveSidebarOrganization, onSelectSession,
        onToggleCollapsed: vi.fn(), onModeChange: vi.fn(), onNewTask: vi.fn(), onTogglePanel: vi.fn(),
        onOpenProject: vi.fn(), onRenameSession: vi.fn(), onDeleteSession: vi.fn(), onTogglePinSession: vi.fn(),
        onMinimize: vi.fn(), onMaximize: vi.fn(), onCloseWindow: vi.fn(), onOpenSettings: vi.fn(),
      })));
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true })); });
      const input = document.querySelector<HTMLInputElement>(".cy-sidebar-search-dialog input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "数学");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const results = document.querySelectorAll<HTMLButtonElement>(".cy-sidebar-search-dialog [role=option]");
      expect(results).toHaveLength(1);
      await act(async () => results[0].click());
      expect(onSelectSession).toHaveBeenCalledWith("b", "learn");
      expect(onSaveSidebarOrganization).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("hides the mode switch while a panel is open", () => {
    const html = renderToStaticMarkup(createElement(ChatPageNavigation, {
      activePanel: "moments",
      mode: "chat",
      sessions: [],
      sidebarSessions: [],
      searchSessions: [],
      activeSessionId: undefined,
      onToggleCollapsed: () => undefined,
      onModeChange: () => undefined,
      onNewTask: () => undefined,
      onTogglePanel: () => undefined,
      onSelectSession: () => undefined,
      onOpenProject: () => undefined,
      onRenameSession: () => undefined,
      onDeleteSession: () => undefined,
      onTogglePinSession: () => undefined,
      onMinimize: () => undefined,
      onMaximize: () => undefined,
      onCloseWindow: () => undefined,
      onOpenSettings: () => undefined,
    }));

    expect(html).not.toContain("mode-switch");
    expect(html).toContain("moments-button");
    expect(html).toContain("scheduled-tasks-button");
    expect(html.indexOf("new-task-button")).toBeLessThan(html.indexOf("scheduled-tasks-button"));
    expect(html.indexOf("scheduled-tasks-button")).toBeLessThan(html.indexOf("moments-button"));
    expect(html).toContain("conversation-sidebar");
  });

  it("does not expose model management in the chat sidebar", () => {
    const html = renderToStaticMarkup(createElement(ChatPageNavigation, {
      activePanel: null,
      mode: "chat",
      sessions: [],
      sidebarSessions: [],
      searchSessions: [],
      activeSessionId: undefined,
      onToggleCollapsed: () => undefined,
      onModeChange: () => undefined,
      onNewTask: () => undefined,
      onTogglePanel: () => undefined,
      onSelectSession: () => undefined,
      onOpenProject: () => undefined,
      onRenameSession: () => undefined,
      onDeleteSession: () => undefined,
      onTogglePinSession: () => undefined,
      onMinimize: () => undefined,
      onMaximize: () => undefined,
      onCloseWindow: () => undefined,
      onOpenSettings: () => undefined,
    }));

    expect(html).not.toContain("model-button");
    expect(html).toContain("moments-button");
    expect(html).toContain("mode-switch");
  });
});
