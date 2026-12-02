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

const { navigation, composer, panel } = vi.hoisted(() => ({
  panel: vi.fn((_props: { onOpenSession: (id: string) => void }) => null),
  navigation: vi.fn((_props: ChatPageNavigationProps) => null),
  composer: vi.fn((_props: Pick<React.ComponentProps<typeof import("../components/ChatComposer").ChatComposer>,
    "onSubmit" | "onChange" | "value" | "restoringSession" | "activeSessionModel">) => null),
}));
vi.mock("../components/ChatPageNavigation", () => ({ ChatPageNavigation: navigation }));
vi.mock("../components/ChatPagePanelHost", () => ({ ChatPagePanelHost: panel }));
vi.mock("../components/ChatMessageList", () => ({ ChatMessageList: () => null }));
vi.mock("../components/ChatComposer", async (load) => ({
  ...await load<typeof import("../components/ChatComposer")>(), ChatComposer: composer,
}));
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
    create: vi.fn<ChatStoreApi["create"]>(),
    getSidebarOrganization: vi.fn<ChatStoreApi["getSidebarOrganization"]>().mockResolvedValue(organization),
    applySidebarOrganization: vi.fn<ChatStoreApi["applySidebarOrganization"]>(),
    onChanged: vi.fn<ChatStoreApi["onChanged"]>(() => () => {}),
    onSidebarOrganizationChanged: vi.fn<ChatStoreApi["onSidebarOrganizationChanged"]>(() => () => {}),
    onReactSwitchSession: () => () => {},
    setActiveSession: vi.fn(),
    delete: vi.fn<ChatStoreApi["delete"]>().mockResolvedValue(true),
    rename: vi.fn<ChatStoreApi["rename"]>().mockResolvedValue(null),
    setPinned: vi.fn<ChatStoreApi["setPinned"]>().mockResolvedValue(null),
    pendingList: vi.fn<ChatStoreApi["pendingList"]>().mockResolvedValue([]),
    pendingEnqueue: vi.fn<ChatStoreApi["pendingEnqueue"]>().mockResolvedValue({ ok: true, queue: [] }),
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

it.each([true, false])("点击尚未移除的已删除会话后，消息发往剩余会话（点选先返回=%s）", async (clickFirst) => {
  const deleted = { ...session, messages: [], schemaVersion: 1 as const };
  const remaining = { ...deleted, id: "work-2" };
  store.list.mockResolvedValue([deleted, remaining]);
  store.get.mockImplementation(async (id) => id === deleted.id ? deleted : remaining);
  await mount();
  expect(sidebar().activeSessionId).toBe(deleted.id);

  const list = Promise.withResolvers<ChatSessionMeta[]>();
  const click = Promise.withResolvers<null>();
  store.list.mockClear().mockReturnValue(list.promise);
  await act(async () => store.onChanged.mock.calls[0][0]());
  store.get.mockReturnValueOnce(click.promise).mockImplementation(async (id) => id === remaining.id ? remaining : null);
  store.setActiveSession.mockClear();
  await act(async () => sidebar().onSelectSession(deleted.id, "work"));
  store.list.mockResolvedValue([remaining]);
  if (clickFirst) await act(async () => click.resolve(null));
  await act(async () => list.resolve([remaining]));
  if (!clickFirst) await act(async () => click.resolve(null));

  expect(sidebar().activeSessionId).toBe(remaining.id);
  expect(store.list.mock.calls.filter(([options]) => !options?.mode)).toHaveLength(1);
  expect(store.setActiveSession).not.toHaveBeenCalledWith(deleted.id, "work");
  await act(async () => composer.mock.lastCall![0].onSubmit("切换后发送"));
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(remaining.id, expect.anything());
});

it.each(["切换会话", "新建草稿"])("失效点选晚于用户%s返回时保留新选择", async (action) => {
  const first = { ...session, messages: [], schemaVersion: 1 as const };
  const second = { ...first, id: "work-2" };
  store.list.mockResolvedValue([first, second]);
  store.get.mockResolvedValue(first);
  await mount();
  const click = Promise.withResolvers<null>();
  store.get.mockReturnValueOnce(click.promise).mockImplementation(async (id) => id === second.id ? second : null);
  await act(async () => sidebar().onSelectSession(first.id, "work"));
  store.list.mockResolvedValue([second]);
  await act(async () => {
    if (action === "新建草稿") sidebar().onNewTask();
    else sidebar().onSelectSession(second.id, "work");
  });
  store.list.mockClear();
  await act(async () => click.resolve(null));
  expect(store.list).not.toHaveBeenCalled();
  expect(sidebar().activeSessionId).toBe(action === "新建草稿" ? undefined : second.id);
});

it.each(["分组", "列表"])("单次变更通知中%s读取失败，另一项成功后立即显示", async (failure) => {
  store.list.mockResolvedValue([session]);
  await mount();
  const list = Promise.withResolvers<ChatSessionMeta[]>();
  const groups = Promise.withResolvers<SidebarOrganizationSnapshot>();
  store.list.mockImplementation(async (options) => options?.mode ? [] : list.promise);
  store.getSidebarOrganization.mockClear().mockReturnValue(groups.promise);
  await act(async () => store.onChanged.mock.calls[0][0]());
  if (failure === "分组") {
    await act(async () => list.resolve([]));
    expect(sidebar().sidebarSessions).toEqual([]);
    await act(async () => groups.reject(new Error("分组读取失败")));
    expect(sidebar().sidebarOrganization?.revision).toBe(organization.revision);
  } else {
    await act(async () => groups.resolve({ ...organization, revision: 2 }));
    expect(sidebar().sidebarOrganization?.revision).toBe(2);
    await act(async () => list.reject(new Error("列表读取失败")));
    expect(sidebar().sidebarSessions.map((entry) => entry.id)).toEqual([session.id]);
  }
  expect(store.getSidebarOrganization).toHaveBeenCalledTimes(1);
});

it("在 Work 打开 Code 计划任务历史时，删除通知仍会校正 Work 的发送目标", async () => {
  const first = { ...session, messages: [], schemaVersion: 1 as const };
  const remaining = { ...first, id: "work-2" };
  const history = { ...first, id: "code-history", mode: "code" as const };
  let entries = [first, remaining, history];
  store.list.mockImplementation(async (options) => entries.filter((entry) => !options?.mode || entry.mode === options.mode));
  store.get.mockImplementation(async (id) => entries.find((entry) => entry.id === id) ?? null);
  await mount();
  await act(async () => sidebar().onTogglePanel("scheduledTasks"));

  entries = [remaining, history];
  const workList = Promise.withResolvers<ChatSessionMeta[]>();
  store.list.mockImplementation(async (options) => options?.mode === "work" ? workList.promise : entries);
  await act(async () => store.onChanged.mock.calls[0][0]());
  await act(async () => panel.mock.lastCall![0].onOpenSession(history.id));
  expect(new URL(window.location.href).searchParams.get("sessionId")).toBe(history.id);
  // 外部导航也可能切到 Code；回到 Work 后检查该模式的发送目标。
  if (sidebar().mode !== "work") await act(async () => sidebar().onModeChange("work"));
  await act(async () => workList.resolve([remaining]));
  await act(async () => composer.mock.lastCall![0].onSubmit("发送到 Work"));
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(remaining.id, expect.anything());
});

it("连续两次变更用各自成功的列表及时校正发送目标", async () => {
  const first = { ...session, messages: [], schemaVersion: 1 as const };
  const second = { ...first, id: "work-2" };
  const third = { ...first, id: "work-3" };
  store.list.mockResolvedValue([first, second, third]);
  store.get.mockImplementation(async (id) => [first, second, third].find((entry) => entry.id === id) ?? null);
  await mount();
  const earlier = Promise.withResolvers<ChatSessionMeta[]>();
  const later = Promise.withResolvers<ChatSessionMeta[]>();
  const lists = [earlier, later];
  store.list.mockImplementation(async (options) => options?.mode ? lists.shift()!.promise : [third]);
  const notify = store.onChanged.mock.calls[0][0];
  await act(async () => { notify(); notify(); });
  await act(async () => earlier.resolve([second, third]));
  await act(async () => composer.mock.lastCall![0].onSubmit("第二次刷新还在等待"));
  expect(store.pendingEnqueue).toHaveBeenLastCalledWith(second.id, expect.anything());
  await act(async () => later.resolve([third]));
  await act(async () => composer.mock.lastCall![0].onSubmit("第二次刷新已返回"));
  expect(store.pendingEnqueue).toHaveBeenLastCalledWith(third.id, expect.anything());
});

it("较新列表已清空时，迟到的自动会话读取不能恢复旧发送目标", async () => {
  const first = { ...session, messages: [], schemaVersion: 1 as const };
  const remaining = { ...first, id: "work-2" };
  store.list.mockResolvedValue([first, remaining]);
  store.get.mockResolvedValue(first);
  await mount();
  const history = Promise.withResolvers<typeof remaining>();
  store.get.mockReturnValue(history.promise);
  store.list.mockResolvedValue([remaining]);
  const notify = store.onChanged.mock.calls[0][0];
  await act(async () => notify());
  expect(store.get).toHaveBeenLastCalledWith(remaining.id);
  store.list.mockResolvedValue([]);
  await act(async () => notify());
  await act(async () => history.resolve(remaining));
  expect(sidebar().activeSessionId).toBeUndefined();
  expect(store.setActiveSession).toHaveBeenLastCalledWith(null, "work");
});

it.each([true, false])("点选期间的变更通知会更新列表，仅保留仍存在的选择（点选目标存在=%s）", async (stillExists) => {
  const first = { ...session, messages: [], schemaVersion: 1 as const };
  const second = { ...first, id: "work-2" };
  store.list.mockResolvedValue([first, second]);
  store.get.mockResolvedValue(first);
  await mount();
  const click = Promise.withResolvers<typeof second>();
  store.get.mockReturnValueOnce(click.promise);
  await act(async () => sidebar().onSelectSession(second.id, "work"));
  const updated = { ...first, title: "更新后的标题" };
  store.list.mockResolvedValue(stillExists ? [updated, second] : [updated]);
  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(sidebar().sessions[0]?.title).toBe("更新后的标题");
  await act(async () => click.resolve(second));
  expect(sidebar().activeSessionId).toBe(stillExists ? second.id : first.id);
});

it.each(["成功", "读取失败", "已删除", "列表为空"])("点选期间确认原会话已删除，保留输入并恢复发送（%s）", async (result) => {
  const a = { ...session, id: "A", messages: [], schemaVersion: 1 as const };
  const b = { ...a, id: "B" };
  const c = { ...a, id: "C" };
  let entries = [a, b, c];
  store.list.mockImplementation(async () => entries);
  store.get.mockImplementation(async (id) => entries.find((entry) => entry.id === id) ?? null);
  await mount();
  const history = Promise.withResolvers<typeof b | null>();
  store.get.mockReturnValueOnce(history.promise);
  await act(async () => composer.mock.lastCall![0].onChange("保留这段草稿"));
  await act(async () => sidebar().onSelectSession(b.id, "work"));
  entries = [b, c];
  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(sidebar().activeSessionId).toBeUndefined();
  expect(store.setActiveSession).toHaveBeenLastCalledWith(null, "work");
  expect(composer.mock.lastCall![0]).toMatchObject({ value: "保留这段草稿", restoringSession: true });
  await act(async () => composer.mock.lastCall![0].onSubmit("保留这段草稿"));
  expect(store.pendingEnqueue).not.toHaveBeenCalled();
  expect(store.create).not.toHaveBeenCalled();
  if (result === "已删除") entries = [c];
  if (result === "列表为空") entries = [];
  await act(async () => {
    if (result === "读取失败") history.reject(new Error("读取 B 失败"));
    else history.resolve(result === "成功" ? b : null);
  });
  expect(composer.mock.lastCall![0].restoringSession).toBe(false);
  if (result === "列表为空") {
    expect(sidebar().activeSessionId).toBeUndefined();
    return;
  }
  const target = result === "成功" ? b : c;
  expect(sidebar().activeSessionId).toBe(target.id);
  await act(async () => composer.mock.lastCall![0].onSubmit("确认后发送"));
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(target.id, expect.anything());
});

it.each(["侧栏点选", "顶部切换"])("通过%s离开模式后，迟到的点选保留未读且不认领队列", async (entry) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "code");
  const a = { ...session, id: "A", mode: "code" as const, messages: [], schemaVersion: 1 as const };
  const b = { ...a, id: "B" };
  const c = { ...a, id: "C", mode: "work" as const };
  let entries = [a, b, c];
  store.list.mockImplementation(async (options) => entries.filter((entry) => !options?.mode || entry.mode === options.mode));
  store.get.mockImplementation(async (id) => entries.find((entry) => entry.id === id) ?? null);
  await mount();
  entries = [a, { ...b, messageCount: 1 }, c];
  await act(async () => store.onSidebarOrganizationChanged.mock.calls[0][0]());
  expect(sidebar().unreadSessionIds.has(b.id)).toBe(true);
  const history = Promise.withResolvers<typeof b>();
  store.get.mockReturnValueOnce(history.promise);
  await act(async () => sidebar().onSelectSession(b.id, "code"));
  await act(async () => {
    if (entry === "顶部切换") sidebar().onModeChange("work");
    else sidebar().onSelectSession(c.id, "work");
  });
  expect(sidebar().activeSessionId).toBe(c.id);
  store.pendingClaim.mockClear();
  await act(async () => history.resolve(b));
  expect(sidebar().activeSessionId).toBe(c.id);
  expect(sidebar().unreadSessionIds.has(b.id)).toBe(true);
  expect(store.pendingClaim).not.toHaveBeenCalledWith(b.id);
  await act(async () => sidebar().onModeChange("code"));
  expect(sidebar().activeSessionId).toBe(a.id);
});

it.each(["侧栏点选", "顶部切换"])("通过%s离开再切回时，无需等待已作废的点选即可恢复发送", async (entry) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "code");
  const a = { ...session, id: "A", mode: "code" as const, messages: [], schemaVersion: 1 as const };
  const b = { ...a, id: "B" };
  const work = { ...a, id: "work", mode: "work" as const };
  const remaining = { ...a, id: "remaining" };
  let entries = [a, remaining, b, work];
  store.list.mockImplementation(async (options) => entries.filter((item) => !options?.mode || item.mode === options.mode));
  store.get.mockImplementation(async (id) => entries.find((item) => item.id === id) ?? null);
  await mount();
  expect(sidebar().activeSessionId).toBe(a.id);

  const history = Promise.withResolvers<typeof b>();
  store.get.mockReturnValueOnce(history.promise);
  await act(async () => sidebar().onSelectSession(b.id, "code"));
  entries = [remaining, b, work];
  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(composer.mock.lastCall![0].restoringSession).toBe(true);
  await act(async () => {
    if (entry === "顶部切换") sidebar().onModeChange("work");
    else sidebar().onSelectSession(work.id, "work");
  });
  expect(sidebar().activeSessionId).toBe(work.id);
  await act(async () => sidebar().onModeChange("code"));
  expect(composer.mock.lastCall![0].restoringSession).toBe(false);
  await act(async () => composer.mock.lastCall![0].onSubmit("切回后发送"));
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(remaining.id, expect.anything());
  await act(async () => history.resolve(b));
  expect(sidebar().activeSessionId).toBe(remaining.id);
  expect(store.pendingClaim).not.toHaveBeenCalledWith(b.id);
});

it("重选当前会话时，迟到的历史无法覆盖跨窗口更新的模型", async () => {
  const current = { ...session, messages: [], schemaVersion: 1 as const, model: "old" };
  store.list.mockResolvedValue([current]);
  store.get.mockResolvedValue(current);
  await mount();
  const history = Promise.withResolvers<typeof current>();
  store.get.mockReturnValueOnce(history.promise).mockResolvedValue({ ...current, model: "new" });
  await act(async () => sidebar().onSelectSession(current.id, "work"));
  await act(async () => store.onChanged.mock.calls[0][0]());
  await act(async () => history.resolve(current));
  expect(composer.mock.lastCall![0].activeSessionModel).toBe("new");
});

it("置顶没有改变替代会话时，复用正在加载的历史并恢复发送", async () => {
  const deleted = { ...session, messages: [], schemaVersion: 1 as const };
  const remaining = { ...deleted, id: "work-2" };
  store.list.mockResolvedValue([deleted, remaining]);
  store.get.mockResolvedValue(deleted);
  await mount();
  const history = Promise.withResolvers<typeof remaining>();
  store.list.mockResolvedValue([remaining]);
  store.get.mockClear().mockReturnValueOnce(history.promise).mockRejectedValue(new Error("重复的历史读取失败"));
  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(composer.mock.lastCall![0].restoringSession).toBe(true);
  await act(async () => sidebar().onTogglePinSession(remaining.id, true));
  expect(store.get).toHaveBeenCalledExactlyOnceWith(remaining.id);
  store.get.mockResolvedValue(remaining);
  await act(async () => history.resolve(remaining));
  expect(composer.mock.lastCall![0].restoringSession).toBe(false);
  await act(async () => composer.mock.lastCall![0].onSubmit("发给剩余会话"));
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(remaining.id, expect.anything());
});

it("替代会话的内容刷新失败时，采用同一会话已成功的历史", async () => {
  const deleted = { ...session, messages: [], schemaVersion: 1 as const };
  const remaining = { ...deleted, id: "work-2" };
  store.list.mockResolvedValue([deleted, remaining]);
  store.get.mockResolvedValue(deleted);
  await mount();
  const history = Promise.withResolvers<typeof remaining>();
  const update = Promise.withResolvers<typeof remaining>();
  store.list.mockResolvedValue([remaining]);
  store.get.mockClear().mockReturnValueOnce(history.promise).mockReturnValueOnce(update.promise).mockResolvedValue(remaining);
  const notify = store.onChanged.mock.calls[0][0];
  await act(async () => notify());
  await act(async () => notify());
  expect(store.get.mock.calls).toEqual([[remaining.id], [remaining.id]]);
  await act(async () => history.resolve(remaining));
  await act(async () => update.reject(new Error("新详情读取失败")));
  expect(composer.mock.lastCall![0].restoringSession).toBe(false);
  await act(async () => composer.mock.lastCall![0].onSubmit("采用已读取的历史"));
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(remaining.id, expect.anything());
});

it("后台删除最后一个 Work 会话，切回空 Work 时清除窗口的语音目标", async () => {
  const work = { ...session, messages: [], schemaVersion: 1 as const };
  const code = { ...work, mode: "code" as const, id: "code-1" };
  let entries = [work, code];
  store.list.mockImplementation(async (options) => entries.filter((entry) => !options?.mode || entry.mode === options.mode));
  store.get.mockImplementation(async (id) => entries.find((entry) => entry.id === id) ?? null);
  const deletion = Promise.withResolvers<boolean>();
  store.delete.mockReturnValueOnce(deletion.promise);
  await mount();
  await act(async () => sidebar().onDeleteSession(work.id));
  await act(async () => sidebar().onModeChange("code"));
  entries = [code];
  await act(async () => deletion.resolve(true));
  expect(store.setActiveSession).toHaveBeenLastCalledWith(code.id, "code");
  await act(async () => sidebar().onModeChange("work"));
  expect(sidebar().activeSessionId).toBeUndefined();
  expect(composer.mock.lastCall![0].restoringSession).toBe(false);
  expect(store.setActiveSession).toHaveBeenLastCalledWith(null, "work");
});

it.each(["异常", "不存在", "全部不可用"])("自动读取替代会话遇到%s后恢复发送", async (failure) => {
  const a = { ...session, id: "A", messages: [], schemaVersion: 1 as const };
  const b = { ...a, id: "B" };
  const c = { ...a, id: "C" };
  const created = { ...a, id: "新会话" };
  store.list.mockResolvedValue([a, b, c]);
  store.get.mockResolvedValue(a);
  await mount();
  await act(async () => composer.mock.lastCall![0].onChange("未发草稿"));
  store.list.mockResolvedValue([b, c]);
  store.get.mockClear().mockImplementation(async (id) => {
    if (id === b.id && failure === "异常") throw new Error("替代会话读取失败");
    return id === c.id && failure !== "全部不可用" ? c : null;
  });
  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(store.get.mock.calls.slice(0, 2)).toEqual([[b.id], [c.id]]);
  expect(composer.mock.lastCall![0].restoringSession).toBe(false);
  if (failure === "全部不可用") {
    expect(sidebar().activeSessionId).toBeUndefined();
    expect(composer.mock.lastCall![0].value).toBe("未发草稿");
    expect(store.setActiveSession).toHaveBeenLastCalledWith(null, "work");
    store.create.mockResolvedValue(created);
    store.list.mockResolvedValue([created]);
    store.get.mockResolvedValue(created);
    await act(async () => composer.mock.lastCall![0].onSubmit(composer.mock.lastCall![0].value));
    expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(created.id, expect.objectContaining({ rawContent: "未发草稿" }));
  } else {
    expect(sidebar().activeSessionId).toBe(c.id);
    await act(async () => composer.mock.lastCall![0].onSubmit("确认目标后发送"));
    expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(c.id, expect.anything());
  }
});

it.each(["置顶", "新建草稿"])("读取第二个替代会话时%s，保留最新选择", async (action) => {
  const a = { ...session, id: "A", messages: [], schemaVersion: 1 as const };
  const b = { ...a, id: "B" };
  const c = { ...a, id: "C" };
  const d = { ...a, id: "D" };
  store.list.mockResolvedValue([a, b, c, d]);
  store.get.mockResolvedValue(a);
  await mount();
  const history = Promise.withResolvers<typeof c | null>();
  store.list.mockResolvedValue([b, c, d]);
  store.get.mockClear().mockImplementation(async (id) => {
    if (id === c.id) return history.promise;
    return id === d.id ? d : null;
  });
  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(store.get.mock.calls).toEqual([[b.id], [c.id]]);
  if (action === "置顶") {
    store.list.mockResolvedValue([d, b, c]);
    await act(async () => sidebar().onTogglePinSession(d.id, true));
    expect(store.get.mock.calls).toEqual([[b.id], [c.id]]);
    await act(async () => history.resolve(c));
    expect(sidebar().activeSessionId).toBe(c.id);
  } else {
    await act(async () => sidebar().onNewTask());
    await act(async () => composer.mock.lastCall![0].onChange("新草稿"));
    await act(async () => history.resolve(null));
    expect(store.get).not.toHaveBeenCalledWith(d.id);
    expect(sidebar().activeSessionId).toBeUndefined();
    expect(composer.mock.lastCall![0]).toMatchObject({ restoringSession: false, value: "新草稿" });
  }
});

it("一轮模式列表读取失败时，仍在等待的初始化可以由置顶刷新完成", async () => {
  const current = { ...session, messages: [], schemaVersion: 1 as const };
  const initial = Promise.withResolvers<ChatSessionMeta[]>();
  store.list.mockImplementation(async (options) => options?.mode ? initial.promise : [current]);
  store.get.mockResolvedValue(current);
  await mount();
  store.list.mockImplementation(async (options) => {
    if (options?.mode) throw new Error("模式列表读取失败");
    return [current];
  });
  await act(async () => store.onChanged.mock.calls[0][0]());
  store.list.mockResolvedValue([current]);
  await act(async () => sidebar().onTogglePinSession(current.id, true));
  expect(sidebar().activeSessionId).toBe(current.id);
  await act(async () => initial.resolve([]));
  expect(sidebar().activeSessionId).toBe(current.id);
});

it.each(["置顶", "重命名"])("变更通知读取失败后，%s保留新草稿和发送目标", async (action) => {
  const old = { ...session, messages: [], schemaVersion: 1 as const };
  const created = { ...old, id: "new-work" };
  store.list.mockResolvedValue([old]);
  store.get.mockResolvedValue(old);
  store.create.mockResolvedValue(created);
  await mount();
  await act(async () => sidebar().onNewTask());
  await act(async () => composer.mock.lastCall![0].onChange("新草稿的内容"));
  store.list.mockImplementation(async (options) => {
    if (options?.mode) throw new Error("模式列表读取失败");
    return [old];
  });
  await act(async () => store.onChanged.mock.calls[0][0]());
  store.list.mockResolvedValue([old]);
  await act(async () => {
    if (action === "置顶") sidebar().onTogglePinSession(old.id, true);
    else sidebar().onRenameSession(old.id, "新标题");
  });
  expect(sidebar().activeSessionId).toBeUndefined();
  expect(composer.mock.lastCall![0].value).toBe("新草稿的内容");
  store.list.mockResolvedValue([created, old]);
  store.get.mockResolvedValue(created);
  await act(async () => composer.mock.lastCall![0].onSubmit(composer.mock.lastCall![0].value));
  expect(store.create).toHaveBeenCalledOnce();
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(created.id, expect.anything());
});
