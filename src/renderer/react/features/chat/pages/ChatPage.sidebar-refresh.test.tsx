// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatSessionMeta } from "../../../../../shared/chat-types";
import type { SidebarOrganizationSnapshot } from "../../../../../shared/sidebar-organization";
import type { ChatPageNavigationProps } from "../components/ChatPageNavigation";
import type { ChatStoreApi } from "./chat-page-bridge";
import { LAST_MODE_STORAGE_KEY } from "./chat-page-normalizers";
import { ChatPage } from "./ChatPage";

const { navigation } = vi.hoisted(() => ({ navigation: vi.fn((_props: ChatPageNavigationProps) => null) }));
vi.mock("../components/ChatPageNavigation", () => ({ ChatPageNavigation: navigation }));
vi.mock("../components/ChatPagePanelHost", () => ({ ChatPagePanelHost: () => null }));
vi.mock("../components/ChatMessageList", () => ({ ChatMessageList: () => null }));
vi.mock("../components/ChatComposer", () => ({ ChatComposer: () => null, parseComposerMessage: vi.fn() }));
vi.mock("../../../components/feedback/FeedbackProvider", () => ({ useFeedback: () => ({ notice: vi.fn() }) }));

const organization: SidebarOrganizationSnapshot = {
  version: 1, revision: 1, projects: [], projectOrder: [], projectCategories: [],
  projectCategoryMembers: {}, groups: [], topLevelOrder: [], groupMembers: {},
};
const session: ChatSessionMeta = {
  id: "work-1", title: "旧标题", mode: "work", identityId: null, messageCount: 0, createdAt: 1, updatedAt: 1,
};

function makeStore() {
  return {
    list: vi.fn<ChatStoreApi["list"]>().mockResolvedValue([]),
    get: vi.fn<ChatStoreApi["get"]>().mockResolvedValue(null),
    getSidebarOrganization: vi.fn<ChatStoreApi["getSidebarOrganization"]>().mockResolvedValue(organization),
    applySidebarOrganization: vi.fn<ChatStoreApi["applySidebarOrganization"]>(),
    onChanged: vi.fn<ChatStoreApi["onChanged"]>(() => () => {}),
    onSidebarOrganizationChanged: vi.fn<ChatStoreApi["onSidebarOrganizationChanged"]>(() => () => {}),
    onReactSwitchSession: () => () => {},
    setActiveSession: vi.fn(),
  };
}

let root: Root;
let store: ReturnType<typeof makeStore>;
const sidebar = () => navigation.mock.lastCall![0];

beforeEach(async () => {
  store = makeStore();
  vi.stubGlobal("chatStore", store);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<ChatPage />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each(["初始加载", "会话变更"])("%s 只读取一次侧栏列表和组织快照", async (event) => {
  if (event === "会话变更") {
    store.list.mockClear();
    store.getSidebarOrganization.mockClear();
    await act(async () => store.onChanged.mock.calls[0][0]());
  }
  expect(store.list.mock.calls.filter(([options]) => !options?.mode)).toHaveLength(1);
  expect(store.getSidebarOrganization).toHaveBeenCalledTimes(1);
});

it("连续刷新时迟到的会话列表不能恢复旧标题", async () => {
  const oldList = Promise.withResolvers<ChatSessionMeta[]>();
  store.list.mockReturnValue(oldList.promise);
  const notify = store.onChanged.mock.calls[0][0];
  await act(async () => notify());
  store.list.mockResolvedValue([{ ...session, title: "新标题" }]);
  await act(async () => notify());
  await act(async () => oldList.resolve([session]));
  expect(sidebar().sessions.map((entry) => entry.title)).toEqual(["新标题"]);
  expect(sidebar().sidebarSessions.map((entry) => entry.title)).toEqual(["新标题"]);
});

it("忽略晚于跨窗口更新返回的读取和保存快照", async () => {
  const read = Promise.withResolvers<SidebarOrganizationSnapshot>();
  const save = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["applySidebarOrganization"]>>>();
  store.getSidebarOrganization.mockReturnValueOnce(read.promise);
  store.applySidebarOrganization.mockReturnValueOnce(save.promise);
  const notify = store.onSidebarOrganizationChanged.mock.calls[0][0];
  await act(async () => {
    notify();
    void sidebar().onSaveSidebarOrganization(organization);
  });
  store.getSidebarOrganization.mockResolvedValue({ ...organization, revision: 3 });
  await act(async () => notify());
  expect(sidebar().sidebarOrganization?.revision).toBe(3);
  await act(async () => read.resolve({ ...organization, revision: 1 }));
  expect(sidebar().sidebarOrganization?.revision).toBe(3);
  await act(async () => save.resolve({ ok: true, snapshot: { ...organization, revision: 2 } }));
  expect(sidebar().sidebarOrganization?.revision).toBe(3);
});
