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
    delete: vi.fn<ChatStoreApi["delete"]>().mockResolvedValue(true),
    setPinned: vi.fn<ChatStoreApi["setPinned"]>().mockResolvedValue(null),
    pendingList: vi.fn<ChatStoreApi["pendingList"]>().mockResolvedValue([]),
    pendingClaim: vi.fn<ChatStoreApi["pendingClaim"]>().mockResolvedValue({ ok: true, claimed: false }),
  };
}

let root: Root;
let store: ReturnType<typeof makeStore>;
const sidebar = () => navigation.mock.lastCall![0];
const mount = () => act(async () => root.render(<ChatPage />));

beforeEach(() => {
  store = makeStore();
  vi.stubGlobal("chatStore", store);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each(["初始加载", "会话变更"])("%s 只读取一次侧栏列表和组织快照", async (event) => {
  await mount();
  if (event === "会话变更") {
    store.list.mockClear();
    store.getSidebarOrganization.mockClear();
    await act(async () => store.onChanged.mock.calls[0][0]());
  }
  expect(store.list.mock.calls.filter(([options]) => !options?.mode)).toHaveLength(1);
  expect(store.getSidebarOrganization).toHaveBeenCalledTimes(1);
});

it("连续刷新时迟到的会话列表不能恢复旧标题", async () => {
  await mount();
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
  await mount();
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

it.each(["本窗口删除", "其他窗口删除"])("%s后置顶另一会话，最新列表仍会校正活动会话", async (source) => {
  const first = { ...session, messages: [], schemaVersion: 1 as const };
  const remaining = { ...first, id: "work-2" };
  store.list.mockResolvedValue([first, remaining]);
  store.get.mockImplementation(async (id) => id === first.id ? first : remaining);
  await mount();
  expect(sidebar().activeSessionId).toBe(first.id);

  const deleting = Promise.withResolvers<ChatSessionMeta[]>();
  const pinning = Promise.withResolvers<ChatSessionMeta[]>();
  const pending = [deleting, pinning];
  store.list.mockImplementation(async (options) => options?.mode ? pending.shift()!.promise : [remaining]);
  await act(async () => {
    if (source === "本窗口删除") sidebar().onDeleteSession(first.id);
    else store.onChanged.mock.calls[0][0]();
  });
  await act(async () => sidebar().onTogglePinSession(remaining.id, true));
  // 两种回复顺序都必须由最新列表完成重选。
  const replies = source === "本窗口删除" ? [deleting, pinning] : [pinning, deleting];
  for (const reply of replies) await act(async () => reply.resolve([remaining]));
  expect(sidebar().sessions.map((entry) => entry.id)).toEqual([remaining.id]);
  expect(sidebar().activeSessionId).toBe(remaining.id);
  expect(store.setActiveSession).toHaveBeenLastCalledWith(remaining.id, "work");
});

it("等待校正时用户新建草稿，置顶刷新不再重选已有会话", async () => {
  const current = { ...session, messages: [], schemaVersion: 1 as const };
  store.list.mockResolvedValue([current]);
  store.get.mockResolvedValue(current);
  await mount();
  const oldList = Promise.withResolvers<ChatSessionMeta[]>();
  store.list.mockImplementation((options) => options?.mode ? oldList.promise : Promise.resolve([current]));
  await act(async () => store.onChanged.mock.calls[0][0]());
  await act(async () => sidebar().onNewTask());
  store.list.mockResolvedValue([current]);
  await act(async () => sidebar().onTogglePinSession(current.id, true));
  await act(async () => oldList.resolve([current]));
  expect(sidebar().activeSessionId).toBeUndefined();
});

it.each(["首次进入", "原会话已删除"])("后台 Work 列表先返回时，Code 仍选中可用会话（%s）", async (scenario) => {
  const work = { ...session, messages: [], schemaVersion: 1 as const };
  const deleted = { ...work, id: "code-1", mode: "code" as const };
  const remaining = { ...deleted, id: "code-2" };
  let sessions = [work, deleted, remaining];
  store.list.mockImplementation(async (options) => sessions.filter((entry) => !options?.mode || entry.mode === options.mode));
  store.get.mockImplementation(async (id) => sessions.find((entry) => entry.id === id) ?? null);
  await mount();
  if (scenario === "原会话已删除") {
    await act(async () => sidebar().onModeChange("code"));
    expect(sidebar().activeSessionId).toBe(deleted.id);
    await act(async () => sidebar().onModeChange("work"));
  }

  sessions = [work, remaining];
  const workList = Promise.withResolvers<ChatSessionMeta[]>();
  const codeList = Promise.withResolvers<ChatSessionMeta[]>();
  store.list.mockImplementation(async (options) => {
    if (options?.mode === "work") return workList.promise;
    if (options?.mode === "code") return codeList.promise;
    return sessions;
  });
  await act(async () => store.onChanged.mock.calls[0][0]());
  await act(async () => sidebar().onModeChange("code"));
  store.get.mockClear();
  await act(async () => workList.resolve([work]));
  expect(store.get).not.toHaveBeenCalledWith(work.id);
  await act(async () => codeList.resolve([remaining]));
  expect(sidebar().sessions.map((entry) => entry.id)).toEqual([remaining.id]);
  expect(sidebar().activeSessionId).toBe(remaining.id);
  expect(store.setActiveSession).toHaveBeenLastCalledWith(remaining.id, "code");
});

it.each([true, false])("后发的置顶刷新失败时仍采用成功的删除结果（删除先返回=%s）", async (deleteReturnsFirst) => {
  const deleted = { ...session, messages: [], schemaVersion: 1 as const };
  const remaining = { ...deleted, id: "work-2" };
  store.list.mockResolvedValue([deleted, remaining]);
  store.get.mockImplementation(async (id) => id === deleted.id ? deleted : remaining);
  await mount();

  const deleting = Promise.withResolvers<ChatSessionMeta[]>();
  const pinning = Promise.withResolvers<ChatSessionMeta[]>();
  const requests = [deleting, pinning];
  const sidebarRequests = [deleting, pinning];
  store.list.mockImplementation(async (options) => (options?.mode ? requests : sidebarRequests).shift()!.promise);
  await act(async () => sidebar().onDeleteSession(deleted.id));
  await act(async () => sidebar().onTogglePinSession(remaining.id, true));
  if (deleteReturnsFirst) await act(async () => deleting.resolve([remaining]));
  await act(async () => pinning.reject(new Error("置顶后的会话列表读取失败")));
  if (!deleteReturnsFirst) await act(async () => deleting.resolve([remaining]));
  expect(sidebar().sessions.map((entry) => entry.id)).toEqual([remaining.id]);
  expect(sidebar().sidebarSessions.map((entry) => entry.id)).toEqual([remaining.id]);
  expect(sidebar().activeSessionId).toBe(remaining.id);
  expect(store.setActiveSession).toHaveBeenLastCalledWith(remaining.id, "work");
});

it("带会话链接启动时先显示侧栏，历史返回后不重复加载", async () => {
  const target = { ...session, messages: [], schemaVersion: 1 as const };
  window.history.replaceState(null, "", `?sessionId=${target.id}`);
  const history = Promise.withResolvers<typeof target>();
  store.list.mockResolvedValue([target]);
  store.get.mockReturnValueOnce(history.promise).mockResolvedValue(target);
  await mount();
  try {
    expect(store.get).toHaveBeenCalledWith(target.id);
    expect(sidebar().sidebarSessions.map((entry) => entry.id)).toEqual([target.id]);
    expect(sidebar().sidebarOrganization?.revision).toBe(organization.revision);
  } finally {
    await act(async () => history.resolve(target));
  }
  expect(sidebar().activeSessionId).toBe(target.id);
  expect(store.list.mock.calls.filter(([options]) => !options?.mode)).toHaveLength(1);
  expect(store.getSidebarOrganization).toHaveBeenCalledTimes(1);
});
