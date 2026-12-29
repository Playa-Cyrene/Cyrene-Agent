// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatSession, ConversationMode } from "../../../../../shared/chat-types";
import type { ChatPageNavigationProps } from "../components/ChatPageNavigation";
import type { ChatStoreApi } from "./chat-page-bridge";
import { LAST_MODE_STORAGE_KEY } from "./chat-page-normalizers";
import { ChatPage } from "./ChatPage";

const { alert, confirm, notice } = vi.hoisted(() => ({
  alert: vi.fn(async () => {}), confirm: vi.fn(async () => true), notice: vi.fn(),
}));
vi.mock("../../../components/feedback/FeedbackProvider", () => ({
  useFeedback: () => ({ alert, confirm, notice }),
}));
vi.mock("../components/ChatPageNavigation", () => ({
  ChatPageNavigation: ({ onNewTask, onSelectSession, onModeChange }: ChatPageNavigationProps) => (
    <>
      <button onClick={onNewTask}>New task</button>
      <button onClick={() => onModeChange("code")}>Code</button>
      <button onClick={() => onModeChange("work")}>Work mode</button>
      <button onClick={() => onModeChange("learn")}>Learn mode</button>
      <button onClick={() => onModeChange("chat")}>Chat mode</button>
      <button onClick={() => onSelectSession("B")}>Select B</button>
    </>
  ),
}));
vi.mock("../components/ChatPagePanelHost", () => ({ ChatPagePanelHost: () => null }));
vi.mock("../components/ChatMessageList", () => ({ ChatMessageList: () => null }));
vi.mock("../components/ChatComposer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components/ChatComposer")>();
  return {
    ...actual,
    ChatComposer: (props: React.ComponentProps<typeof actual.ChatComposer>) => (
      <>
        <button onClick={() => props.onChange("unsent draft")}>Type draft</button>
        <output data-testid="editor">{props.conversationId ?? "new"}:{props.value}</output>
        <button onClick={() => props.onSubmit("A")}>Send A</button>
        <button onClick={() => props.onQueueMessage?.("A")}>Queue A</button>
        <button onClick={() => props.onQueueMessage?.("B")}>Queue B</button>
        <button onClick={props.onCancel}>Stop</button>
        <button onClick={props.onChooseWorkspace}>Pick folder</button>
        <button onClick={() => props.onSelectModelProfile?.("new-profile")}>Switch profile</button>
        <button onClick={() => props.onSelectModelProfile?.("next-profile")}>Next profile</button>
        <button onClick={() => props.onSelectSessionModel?.("new-model")}>Switch model</button>
        {props.recentProjects?.map((project) => (
          <button key={project} onClick={() => props.onSelectRecentProject?.(project)}>{project}</button>
        ))}
        <output data-testid="conversation">{props.conversationId}</output>
        <output data-testid="workspace">{props.workspaceName}</output>
        <output data-testid="workspace-root">{props.workspaceRoot}</output>
        <output data-testid="model">{props.activeModelProfileId}/{props.activeSessionModel}</output>
        <output data-testid="waiting">{String(props.waitingToSend)}</output>
      </>
    ),
  };
});

const session: ChatSession = {
  id: "session-1", title: "Test chat", identityId: null, mode: "chat",
  messages: [], createdAt: 1, updatedAt: 1, schemaVersion: 1,
};
const recentPath = "C:/projects/removed";
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.clearAllMocks();
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

async function render(activeSession: ChatSession | null, otherSessions: ChatSession[] = [], listGate?: Promise<void>) {
  const unsubscribe = () => () => {};
  const sessions = [...(activeSession ? [activeSession] : []), ...otherSessions];
  const store = {
    list: vi.fn(async (options?: { mode?: string }) => {
      if (listGate) await listGate;
      return sessions.filter((entry) => !options?.mode || entry.mode === options.mode)
        .map((entry) => ({ ...entry, messageCount: 0 }));
    }),
    get: vi.fn<ChatStoreApi["get"]>(async (id: string) => sessions.find((entry) => entry.id === id) ?? null),
    create: vi.fn<ChatStoreApi["create"]>(),
    getSidebarOrganization: vi.fn(async () => null),
    onChanged: vi.fn<NonNullable<ChatStoreApi["onChanged"]>>(unsubscribe),
    onSidebarOrganizationChanged: unsubscribe,
    onReactSwitchSession: vi.fn<ChatStoreApi["onReactSwitchSession"]>(() => () => {}),
    setActiveSession: vi.fn(),
    pendingList: vi.fn(async () => []),
    pendingClaim: vi.fn<ChatStoreApi["pendingClaim"]>().mockResolvedValue({ ok: true, claimed: false }),
    pendingEnqueue: vi.fn<ChatStoreApi["pendingEnqueue"]>().mockResolvedValue({ ok: true, queue: [] }),
    setSessionModel: vi.fn<ChatStoreApi["setSessionModel"]>(),
    setModelProfile: vi.fn<ChatStoreApi["setModelProfile"]>(),
    listRecentProjects: vi.fn<ChatStoreApi["listRecentProjects"]>().mockResolvedValue([recentPath]),
    validateWorkspacePath: vi.fn<ChatStoreApi["validateWorkspacePath"]>(),
    pickWorkspaceFolder: vi.fn<ChatStoreApi["pickWorkspaceFolder"]>(),
    setWorkspace: vi.fn<ChatStoreApi["setWorkspace"]>(),
    initLearnWorkspace: vi.fn<ChatStoreApi["initLearnWorkspace"]>(),
  };
  vi.stubGlobal("chatStore", store);
  await act(async () => root.render(<ChatPage />));
  return store;
}

async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find((item) => item.textContent === label);
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}

it("新建期间和完成后的后台刷新不会重新登记旧语音目标", async () => {
  const store = await render(session);
  const history = Promise.withResolvers<ChatSession>();
  store.get.mockReturnValueOnce(history.promise);
  store.setActiveSession.mockClear();
  const [changed] = store.onChanged.mock.calls[0];
  await click("New task");
  await act(async () => changed());
  await act(async () => history.resolve(session));
  await act(async () => changed());
  expect(store.setActiveSession).toHaveBeenCalledExactlyOnceWith(null, "chat");
  expect(container.querySelector('[data-testid="conversation"]')?.textContent).toBe("");
});

it("新建任务后撤销该窗口的语音目标，首次发言后登记新会话", async () => {
  const store = await render(session);
  expect(store.setActiveSession).toHaveBeenLastCalledWith(session.id, "chat");
  await click("New task");
  expect(container.querySelector('[data-testid="conversation"]')?.textContent).toBe("");
  expect(store.setActiveSession).toHaveBeenLastCalledWith(null, "chat");

  const next = { ...session, id: "new-chat" };
  store.create.mockResolvedValue(next);
  store.get.mockResolvedValue(next);
  await click("Send A");
  expect(store.setActiveSession).toHaveBeenLastCalledWith(next.id, "chat");
  expect(store.pendingEnqueue).toHaveBeenCalledWith(next.id, expect.objectContaining({ rawContent: "A" }));
});

it("显示等待状态，模型切换提交后才入队及认领", async () => {
  const store = await render(session);
  const change = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["setSessionModel"]>>>();
  const enqueue = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["pendingEnqueue"]>>>();
  store.setSessionModel.mockReturnValue(change.promise);
  store.pendingEnqueue.mockReturnValueOnce(enqueue.promise);
  store.pendingClaim.mockClear();
  try {
    await click("Switch model");
    await click("Send A");

    expect(store.setSessionModel).toHaveBeenCalledWith(session.id, "new-model");
    expect(container.querySelector('[data-testid="waiting"]')?.textContent).toBe("true");
    expect(store.pendingEnqueue).not.toHaveBeenCalled();
    expect(store.pendingClaim).not.toHaveBeenCalled();

    await act(async () => change.resolve({ ok: true, session: { ...session, model: "new-model" } }));
    expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(session.id, expect.objectContaining({ rawContent: "A" }));
    expect(store.pendingClaim).not.toHaveBeenCalled();

    await act(async () => enqueue.resolve({ ok: true, queue: [] }));
    expect(store.pendingClaim).toHaveBeenCalledWith(session.id);
  } finally {
    // Release both deferred replies even if an assertion fails.
    await act(async () => {
      change.resolve({ ok: true, session: { ...session, model: "new-model" } });
      enqueue.resolve({ ok: true, queue: [] });
    });
  }
});

function projectSession(id: string, mode: ConversationMode = "work"): ChatSession {
  return { ...session, id, mode, workspaceBinding: { workspaceRoot: `C:/projects/${id}`, displayName: id, boundAt: 1 } };
}

function workspaceName() {
  return container.querySelector('[data-testid="workspace"]')?.textContent;
}

for (const mode of ["work", "code", "learn"] as const) {
  it.each([false, true])(`${mode} 切到已有会话后发送保留该会话的工作区（先点新建=%s）`, async (newTask) => {
    localStorage.setItem(LAST_MODE_STORAGE_KEY, mode);
    const store = await render(projectSession("A", mode));
    store.get.mockImplementation(async (id) => projectSession(id, mode));
    store.setWorkspace.mockResolvedValue({ ok: true });

    expect(workspaceName()).toBe("A");
    if (newTask) await click("New task");
    await click("Select B");
    expect(workspaceName()).toBe("B");
    await click("Send A");

    expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith("B", expect.objectContaining({ rawContent: "A" }));
    expect(store.setWorkspace).not.toHaveBeenCalled();
    expect(workspaceName()).toBe("B");
  });
}

it.each([false, true])("欢迎页首发只给新会话绑定一次目录（继承=%s）", async (inherit) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(inherit ? projectSession("A") : null);
  const created = { ...session, mode: "work" as const };
  store.create.mockResolvedValue(created);
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.setWorkspace.mockImplementation(async (id, workspaceRoot) => {
    const displayName = workspaceRoot.split("/").pop()!;
    store.get.mockResolvedValue({ ...created, id, workspaceBinding: { workspaceRoot, displayName, boundAt: 1 } });
    return { ok: true };
  });

  await click(inherit ? "New task" : recentPath);
  store.get.mockResolvedValue(created);
  await click("Send A");
  await click("Queue B");

  expect(store.setWorkspace).toHaveBeenCalledExactlyOnceWith(created.id, inherit ? "C:/projects/A" : recentPath);
  expect(store.setWorkspace).toHaveBeenCalledBefore(store.pendingEnqueue);
  expect(store.pendingEnqueue.mock.calls.map(([id]) => id)).toEqual([created.id, created.id]);
  expect(workspaceName()).toBe(inherit ? "A" : "removed");
});

it("切到未绑定的会话后再新建，不沿用之前欢迎页的目录", async () => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(projectSession("A"));
  const created = { ...session, mode: "work" as const };
  store.create.mockResolvedValue(created);
  store.setWorkspace.mockResolvedValue({ ok: true });
  await click("New task");
  store.get.mockImplementation(async (id) => ({ ...created, id }));
  await click("Select B");
  await click("New task");
  await click("Send A");

  expect(store.create).toHaveBeenCalledOnce();
  expect(store.setWorkspace).not.toHaveBeenCalled();
  expect(workspaceName()).toBe("");
});

it.each([
  { ok: false, newTask: false },
  { ok: true, newTask: false },
  { ok: true, newTask: true },
])("首发绑定期间切换会话，回执不改写当前目录（成功=$ok，再新建=$newTask）", async ({ ok, newTask }) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(projectSession("A"));
  const created = { ...session, mode: "work" as const };
  const binding = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["setWorkspace"]>>>();
  store.create.mockResolvedValue(created);
  store.setWorkspace.mockReturnValue(binding.promise);
  await click("New task");
  store.get.mockImplementation(async (id) => id === "B" ? projectSession("B") : { ...created, id });
  await click("Send A");
  expect(store.setWorkspace).toHaveBeenCalledExactlyOnceWith(created.id, "C:/projects/A");
  await click("Select B");
  if (newTask) await click("New task");
  expect(workspaceName()).toBe("B");

  await act(async () => binding.resolve({ ok }));
  expect(workspaceName()).toBe("B");
  expect(store.pendingEnqueue.mock.calls.map(([id]) => id)).toEqual(ok ? [created.id] : []);
  if (newTask) {
    store.create.mockResolvedValueOnce({ ...created, id: "new-B" });
    await click("Queue B");
    expect(store.setWorkspace).toHaveBeenLastCalledWith("new-B", "C:/projects/B");
  }
});

it.each([false, true])("首发未完成时直接再次新建，旧任务不得选中自己的会话（中间还有排队任务=%s）", async (queued) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(projectSession("A"));
  const binding = Promise.withResolvers<{ ok: boolean }>();
  let created = 0;
  store.create.mockImplementation(async ({ mode }) => ({ ...session, mode, id: `new-${++created}` }));
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.pickWorkspaceFolder.mockResolvedValue({ ok: true, path: "C:/projects/X", displayName: "X" });
  store.setWorkspace.mockReturnValueOnce(binding.promise).mockResolvedValue({ ok: true });
  await click("New task");
  store.get.mockImplementation(async (id) => projectSession(id));
  await click("Send A");
  await click("New task");
  if (queued) {
    await click(recentPath);
    await click("Queue B");
    await click("New task");
  }
  await click("Pick folder");
  await act(async () => binding.resolve({ ok: true }));
  expect(workspaceName()).toBe("X");
  await click("Queue B");
  expect(store.setWorkspace.mock.calls).toEqual([
    ["new-1", "C:/projects/A"],
    ...(queued ? [["new-2", recentPath]] : []),
    [queued ? "new-3" : "new-2", "C:/projects/X"],
  ]);
});

it.each([
  { pause: "绑定", ok: true },
  { pause: "绑定", ok: false },
  { pause: "刷新列表", ok: true },
  { pause: "读取会话", ok: true },
])("首发期间追加消息共用新会话，失败后可重新选择（等待$pause，成功=$ok）", async ({ pause, ok }) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(null);
  const gate = Promise.withResolvers<void>();
  let created = 0;
  store.create.mockImplementation(async ({ mode }) => ({ ...session, mode, id: `new-${++created}` }));
  store.get.mockImplementation(async (id) => {
    if (pause === "读取会话") await gate.promise;
    return { ...session, id, mode: "work", workspaceBinding: ok ? projectSession("removed").workspaceBinding : undefined };
  });
  if (pause === "刷新列表") store.list.mockReturnValueOnce(gate.promise.then(() => []));
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.setWorkspace.mockImplementationOnce(async () => {
    if (pause === "绑定") await gate.promise;
    return { ok };
  }).mockResolvedValue({ ok: true });
  await click(recentPath);
  await click("Send A");
  await click("Queue B");
  expect(store.pendingEnqueue).not.toHaveBeenCalled();
  await act(async () => gate.resolve());

  expect(store.create).toHaveBeenCalledOnce();
  expect(store.setWorkspace).toHaveBeenCalledExactlyOnceWith("new-1", recentPath);
  expect(store.pendingEnqueue.mock.calls.map(([id, entry]) => [id, entry.rawContent]))
    .toEqual(ok ? [["new-1", "A"], ["new-1", "B"]] : []);
  if (!ok) {
    expect(alert).toHaveBeenCalledOnce();
    await click(recentPath);
    await click("Queue B");
    expect(store.setWorkspace).toHaveBeenCalledTimes(2);
    expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith("new-1", expect.objectContaining({ rawContent: "B" }));
  }
});

it.each([
  { mode: "chat", newTask: false },
  { mode: "learn", newTask: false },
  { mode: "chat", newTask: true },
] as const)("$mode 无目录欢迎页仅在同一次新建时共用会话与所选模型（再新建=$newTask）", async ({ mode, newTask }) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, mode);
  const store = await render(null);
  const first = Promise.withResolvers<ChatSession>();
  const created = { ...session, id: "new-1", mode };
  store.create.mockResolvedValue({ ...created, id: "new-2" });
  store.get.mockImplementation(async (id) => ({ ...created, id }));
  if (mode === "chat") store.create.mockReturnValueOnce(first.promise);
  else {
    store.create.mockResolvedValueOnce(created);
    store.get.mockReturnValueOnce(first.promise);
  }
  store.setSessionModel.mockResolvedValue({ ok: true, session: { ...created, model: "new-model" } });
  await click("Switch model");
  await click("Send A");
  if (newTask) await click("New task");
  await click("Queue B");
  expect(store.pendingEnqueue).not.toHaveBeenCalled();
  await act(async () => first.resolve(created));

  expect(store.create).toHaveBeenCalledTimes(newTask ? 2 : 1);
  expect(store.setSessionModel).toHaveBeenCalledExactlyOnceWith(created.id, "new-model");
  expect(store.pendingEnqueue.mock.calls.map(([id, entry]) => [id, entry.rawContent]))
    .toEqual([[created.id, "A"], [newTask ? "new-2" : created.id, "B"]]);
});

for (const failure of ["回读会话", "档案", "模型", "档案成功后写模型"] as const) {
  it.each([false, true])(`欢迎页${failure}失败时不入队，重试保留原选择（抛异常=%s）`, async (reject) => {
    const store = await render(null);
    let created = 0;
    store.create.mockImplementation(async () => ({ ...session, id: `new-${++created}` }));
    store.get.mockImplementation(async (id) => ({ ...session, id }));
    store.setModelProfile.mockImplementation(async (id, modelProfileId) => ({ ...session, id, modelProfileId }));
    store.setSessionModel.mockImplementation(async (id, model) => ({ ok: true, session: { ...session, id, model } }));
    if (failure === "回读会话") {
      if (reject) store.get.mockRejectedValueOnce(new Error("read failed"));
      else store.get.mockResolvedValueOnce(null);
    } else if (failure === "档案") {
      if (reject) store.setModelProfile.mockRejectedValueOnce(new Error("write failed"));
      else store.setModelProfile.mockResolvedValueOnce(null);
    } else {
      if (reject) store.setSessionModel.mockRejectedValueOnce(new Error("write failed"));
      else store.setSessionModel.mockResolvedValueOnce({ ok: false, error: "write failed" });
    }

    if (failure !== "模型") await click("Switch profile");
    if (failure !== "档案") await click("Switch model");
    await click("Send A");
    expect(store.pendingEnqueue).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));
    await click("Send A");

    expect(store.pendingEnqueue).toHaveBeenCalledOnce();
    const [id] = store.pendingEnqueue.mock.calls[0];
    if (failure !== "模型") expect(store.setModelProfile).toHaveBeenLastCalledWith(id, "new-profile");
    if (failure !== "档案") expect(store.setSessionModel).toHaveBeenLastCalledWith(id, "new-model");
  });
}

it("工作区首发准备期间后台刷新不抢先激活会话，档案切换以最后一次选择为准", async () => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(null);
  const binding = Promise.withResolvers<{ ok: boolean }>();
  const created = { ...session, mode: "work" as const };
  store.create.mockResolvedValue(created);
  store.get.mockResolvedValue(created);
  store.list.mockResolvedValue([{ ...created, messageCount: 0 }]);
  store.setModelProfile.mockImplementation(async (_id, modelProfileId) => ({ ...created, modelProfileId }));
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.setWorkspace.mockReturnValue(binding.promise);
  await click(recentPath);
  await click("Switch profile");
  await click("Send A");
  await act(async () => store.onChanged.mock.calls[0][0]());
  await click("Next profile");
  await act(async () => binding.resolve({ ok: true }));

  expect(store.setModelProfile).toHaveBeenCalledExactlyOnceWith(created.id, "next-profile");
  expect(store.pendingEnqueue).toHaveBeenCalledOnce();
});

it("首发准备失败后后台刷新仍可选择现有会话", async () => {
  const store = await render(null);
  store.create.mockRejectedValueOnce(new Error("create failed"));
  await click("Send A");
  expect(store.pendingEnqueue).not.toHaveBeenCalled();
  store.list.mockResolvedValue([{ ...session, messageCount: 0 }]);
  store.get.mockResolvedValue(session);
  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(store.setActiveSession).toHaveBeenCalledWith(session.id, session.mode);
});

it.each(["确认前停止", "停止", "激活前追加", "激活后追加"])("学习目录初始化时保留等待状态和发送顺序（%s）", async (action) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "learn");
  const store = await render(null);
  const created = projectSession("new-learn", "learn");
  const binding = Promise.withResolvers<{ ok: boolean; isEmpty: boolean }>();
  const init = Promise.withResolvers<{ ok: boolean }>();
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.create.mockResolvedValue(created);
  store.get.mockResolvedValue(created);
  store.setWorkspace.mockReturnValue(binding.promise);
  store.initLearnWorkspace.mockReturnValue(init.promise);
  await click(recentPath);
  await click("Send A");
  if (action === "激活前追加") await click("Queue B");
  if (action === "确认前停止") await click("Stop");
  await act(async () => binding.resolve({ ok: true, isEmpty: true }));
  expect(store.setActiveSession).toHaveBeenCalledWith(created.id, "learn");
  if (action === "确认前停止") {
    expect(confirm).not.toHaveBeenCalled();
    expect(store.initLearnWorkspace).not.toHaveBeenCalled();
    expect(store.pendingEnqueue).not.toHaveBeenCalled();
    return;
  }
  expect(store.initLearnWorkspace).toHaveBeenCalledExactlyOnceWith(created.id);
  const waiting = container.querySelector('[data-testid="waiting"]')?.textContent;
  if (action === "停止") await click("Stop");
  if (action === "激活后追加") await click("Queue B");
  expect(store.pendingEnqueue).not.toHaveBeenCalled();
  await act(async () => init.resolve({ ok: true }));

  expect(store.pendingEnqueue.mock.calls.map(([, entry]) => entry.rawContent)).toEqual(action === "停止" ? [] : ["A", "B"]);
  expect(confirm).toHaveBeenCalledOnce();
  expect(waiting).toBe("true");
});

it.each([false, true])("首发绑定中切换档案和模型只作用于本次新会话（切走=%s）", async (switchAway) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(null);
  const binding = Promise.withResolvers<{ ok: boolean }>();
  let created: ChatSession = { ...session, id: "new-A", mode: "work", model: "old-model" };
  const other = { ...projectSession("B"), modelProfileId: "B-profile", model: "B-model" };
  store.create.mockResolvedValueOnce(created).mockResolvedValue({ ...created, id: "next" });
  store.get.mockImplementation(async (id) => id === "B" ? other : { ...created, id });
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.setWorkspace.mockReturnValueOnce(binding.promise).mockResolvedValue({ ok: true });
  store.setModelProfile.mockImplementation(async (_id, modelProfileId) => {
    created = { ...created, modelProfileId, model: "default" };
    return created;
  });
  store.setSessionModel.mockImplementation(async (_id, model) => {
    created = { ...created, model };
    return { ok: true, session: created };
  });
  await click(recentPath);
  await click("Send A");
  expect(store.setWorkspace).toHaveBeenCalledOnce();
  await click("Switch profile");
  await click("Queue B");
  await click("Switch model");
  if (switchAway) await click("Select B");
  await act(async () => binding.resolve({ ok: true }));

  expect(store.setModelProfile).toHaveBeenCalledExactlyOnceWith("new-A", "new-profile");
  expect(store.setSessionModel).toHaveBeenCalledExactlyOnceWith("new-A", "new-model");
  expect(store.setModelProfile).toHaveBeenCalledBefore(store.setSessionModel);
  expect(store.setSessionModel).toHaveBeenCalledBefore(store.pendingEnqueue);
  expect(store.pendingEnqueue.mock.calls.map(([id]) => id)).toEqual(["new-A", "new-A"]);
  expect(container.querySelector('[data-testid="model"]')?.textContent).toBe(switchAway ? "B-profile/B-model" : "new-profile/new-model");

  await click("New task");
  expect(container.querySelector('[data-testid="model"]')?.textContent).toBe("/");
  await click(recentPath);
  await click("Send A");
  expect(store.setModelProfile).toHaveBeenCalledOnce();
  expect(store.setSessionModel).toHaveBeenCalledOnce();
});

it("欢迎页读回新会话时仍可更换档案，档案提交期间选择的模型在入队前生效", async () => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(null);
  const read = Promise.withResolvers<ChatSession>();
  const profile = Promise.withResolvers<ChatSession>();
  const created = projectSession("new-A");
  store.create.mockResolvedValue(created);
  store.get.mockReturnValue(read.promise);
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.setWorkspace.mockResolvedValue({ ok: true });
  store.setModelProfile.mockReturnValue(profile.promise);
  store.setSessionModel.mockResolvedValue({ ok: true, session: { ...created, modelProfileId: "new-profile", model: "new-model" } });
  await click(recentPath);
  await click("Send A");
  expect(store.get).toHaveBeenCalledWith(created.id);
  await click("Switch profile");
  await act(async () => read.resolve(created));
  expect(store.setModelProfile).toHaveBeenCalledExactlyOnceWith(created.id, "new-profile");
  await click("Switch model");
  expect(store.setSessionModel).not.toHaveBeenCalled();
  expect(store.pendingEnqueue).not.toHaveBeenCalled();
  await act(async () => profile.resolve({ ...created, modelProfileId: "new-profile" }));

  expect(store.setSessionModel).toHaveBeenCalledExactlyOnceWith(created.id, "new-model");
  expect(store.pendingEnqueue).toHaveBeenCalledOnce();
  expect(store.setSessionModel).toHaveBeenCalledBefore(store.pendingEnqueue);
});

it("模型写入期间重新选回档案时，迟到的模型回执不覆盖该档案的默认模型", async () => {
  const store = await render(null);
  const write = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["setSessionModel"]>>>();
  const profile = { ...session, modelProfileId: "new-profile", model: "default" };
  store.create.mockResolvedValue(session);
  store.get.mockResolvedValue(session);
  store.setModelProfile.mockResolvedValue(profile);
  store.setSessionModel.mockReturnValue(write.promise);
  await click("Switch profile");
  await click("Switch model");
  await click("Send A");
  expect(store.setSessionModel).toHaveBeenCalledOnce();
  await click("Switch profile");
  await act(async () => write.resolve({ ok: true, session: { ...profile, model: "new-model" } }));

  expect(store.setModelProfile).toHaveBeenCalledTimes(2);
  expect(store.pendingEnqueue).toHaveBeenCalledOnce();
  expect(container.querySelector('[data-testid="model"]')?.textContent).toBe("new-profile/default");
});

it.each(["Switch model", "Switch profile"])("切到 B 后，A 的 %s 回执不能覆盖 B 的工作区或模型", async (action) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "learn");
  const first = projectSession("A", "learn");
  const second = { ...projectSession("B", "learn"), modelProfileId: "B-profile", model: "B-model" };
  const store = await render(first, [second]);
  const reply = Promise.withResolvers<ChatSession>();
  store.setModelProfile.mockReturnValue(reply.promise);
  store.setSessionModel.mockImplementation(async () => ({ ok: true, session: await reply.promise }));
  await click(action);
  await click("Select B");
  await act(async () => reply.resolve({ ...first, modelProfileId: "new-profile", model: "new-model" }));

  expect(container.querySelector('[data-testid="workspace-root"]')?.textContent).toBe("C:/projects/B");
  expect(container.querySelector('[data-testid="model"]')?.textContent).toBe("B-profile/B-model");
  await click("Send A");
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith("B", expect.anything());
});

it("切换模型期间绑定工作区，早于绑定生成的回执只更新模型", async () => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const unbound = { ...session, mode: "work" as const };
  const store = await render(unbound);
  const reply = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["setSessionModel"]>>>();
  store.setSessionModel.mockReturnValue(reply.promise);
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.setWorkspace.mockResolvedValue({ ok: true, binding: projectSession("removed").workspaceBinding });
  await click("Switch model");
  await click(recentPath);
  await act(async () => reply.resolve({ ok: true, session: { ...unbound, model: "new-model" } }));

  expect(container.querySelector('[data-testid="workspace-root"]')?.textContent).toBe(recentPath);
  expect(container.querySelector('[data-testid="model"]')?.textContent).toBe("/new-model");
});

it.each([false, true])("目录选择器等待期间，同会话刷新保留选择（切换会话=%s）", async (switchAway) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const active = { ...session, id: "A", mode: "work" as const };
  const store = await render(active);
  const picker = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["pickWorkspaceFolder"]>>>();
  store.pickWorkspaceFolder.mockReturnValue(picker.promise);
  store.get.mockImplementation(async (id) => ({ ...active, id }));
  store.get.mockClear();
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.setWorkspace.mockResolvedValue({ ok: true, binding: projectSession("removed").workspaceBinding });
  await click("Pick folder");
  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(store.get).toHaveBeenCalledWith("A");
  if (switchAway) await click("Select B");
  await act(async () => picker.resolve({ ok: true, path: recentPath, displayName: "removed" }));

  expect(store.setWorkspace.mock.calls).toEqual(switchAway ? [] : [["A", recentPath]]);
  expect(workspaceName()).toBe(switchAway ? "" : "removed");
});

it.each([false, true])("欢迎页选择目录时切到已有会话，丢弃迟到的选择（系统选择器=%s）", async (pick) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(null);
  const selection = Promise.withResolvers<{ ok: boolean; path: string }>();
  store.get.mockResolvedValue(projectSession("B"));
  store.pickWorkspaceFolder.mockReturnValue(selection.promise);
  store.validateWorkspacePath.mockReturnValue(pick ? Promise.resolve({ ok: true }) : selection.promise);
  store.setWorkspace.mockResolvedValue({ ok: true });
  await click(pick ? "Pick folder" : recentPath);
  await click("Select B");
  await act(async () => selection.resolve({ ok: true, path: recentPath }));

  expect(store.setWorkspace).not.toHaveBeenCalled();
  expect(workspaceName()).toBe("B");
});

it.each([false, true])("未绑定的已有会话选择最近项目后同步目录路径（绑定中再次打开选择器并取消=%s）", async (cancel) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render({ ...session, id: "A", mode: "work" });
  const binding = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["setWorkspace"]>>>();
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  store.pickWorkspaceFolder.mockResolvedValue({ ok: false });
  store.setWorkspace.mockReturnValue(binding.promise);
  await click(recentPath);
  if (cancel) await click("Pick folder");
  await act(async () => binding.resolve({ ok: true, binding: projectSession("removed").workspaceBinding }));

  expect(store.setWorkspace).toHaveBeenCalledExactlyOnceWith("A", recentPath);
  expect(workspaceName()).toBe("removed");
  expect(container.querySelector('[data-testid="workspace-root"]')?.textContent).toBe(recentPath);
});

it.each(["Code", "Learn mode"])("从已绑定的 Work 切到空白 %s 时不沿用上个会话的工作区", async (action) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  await render(projectSession("A"));
  const workspaceRoot = () => container.querySelector('[data-testid="workspace-root"]')?.textContent;
  expect(workspaceRoot()).toBe("C:/projects/A");
  await click(action);
  expect(workspaceName()).toBe("");
  expect(workspaceRoot()).toBe("");
});

it.each(["/", "D:\\"])("Learn 选择根目录 %s 后使用实际路径，在首发入队前完成绑定", async (path) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "learn");
  const store = await render(null);
  store.pickWorkspaceFolder.mockResolvedValue({ ok: true, path, displayName: "" });
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  await click("Pick folder");
  expect(container.querySelector('[data-testid="workspace-root"]')?.textContent).toBe(path);
  expect(workspaceName()).toBe(path);

  const created = { ...session, mode: "learn" as const };
  const binding = { workspaceRoot: path, displayName: "", boundAt: 1 };
  store.create.mockResolvedValue(created);
  store.setWorkspace.mockResolvedValue({ ok: true, binding });
  store.get.mockResolvedValue({ ...created, workspaceBinding: binding });
  await click("Send A");
  expect(store.setWorkspace).toHaveBeenCalledExactlyOnceWith(created.id, path);
  expect(store.setWorkspace).toHaveBeenCalledBefore(store.pendingEnqueue);
  expect(store.pendingEnqueue).toHaveBeenCalledOnce();
});

it("最近项目失效时提示重选，并保持工作区未选中", async () => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(null);
  store.validateWorkspacePath.mockResolvedValue({ ok: false, error: "目录已移走" });
  await click(recentPath);

  expect(store.validateWorkspacePath).toHaveBeenCalledExactlyOnceWith(recentPath);
  expect(alert).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));
  expect(container.querySelector('[data-testid="workspace"]')?.textContent).toBe("");
  expect(store.setWorkspace).not.toHaveBeenCalled();
});

it("后台刷新列表时保留新聊天草稿，显式选择仍可打开旧会话", async () => {
  const store = await render(session);
  const editor = () => container.querySelector('[data-testid="editor"]')?.textContent;
  expect(editor()).toBe("session-1:");
  const loading = Promise.withResolvers<ChatSession | null>();
  store.get.mockReturnValueOnce(loading.promise);
  await click("New task");
  await act(async () => store.onChanged.mock.calls[0][0]());
  await act(async () => loading.resolve(session));
  await click("Type draft");
  expect(editor()).toBe("new:unsent draft");

  await act(async () => store.onChanged.mock.calls[0][0]());
  expect(editor()).toBe("new:unsent draft");
  await act(async () => store.onReactSwitchSession.mock.calls[0][0](session.id));
  window.history.replaceState(null, "", "/");
  expect(editor()).toBe("session-1:");
});

it("新建请求被模式切换取消后，回到原模式会重新选取有效会话", async () => {
  const store = await render(session);
  const loading = Promise.withResolvers<ChatSession | null>();
  store.get.mockReturnValueOnce(loading.promise);
  await click("New task");
  const workSession = { ...session, id: "work-session", mode: "work" as const };
  store.list.mockResolvedValue([{ ...workSession, messageCount: 0 }]);
  store.get.mockResolvedValue(workSession);
  await click("Work mode");
  expect(container.querySelector('[data-testid="editor"]')?.textContent).toBe("work-session:");
  await act(async () => loading.resolve(session));
  const replacement = { ...session, id: "replacement" };
  store.list.mockResolvedValue([{ ...replacement, messageCount: 0 }]);
  store.get.mockResolvedValue(replacement);
  await click("Chat mode");
  expect(container.querySelector('[data-testid="editor"]')?.textContent).toBe("replacement:");
});

it("首条消息绑定工作区失败时清除失效选择并阻止入队", async () => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const store = await render(null);
  store.validateWorkspacePath.mockResolvedValue({ ok: true });
  const created = { ...session, mode: "work" as const };
  store.create.mockResolvedValue(created);
  store.get.mockResolvedValue(created);
  store.setWorkspace.mockResolvedValue({ ok: false, error: "目录已移走" });
  await click(recentPath);
  expect(container.querySelector('[data-testid="workspace"]')?.textContent).toBe("removed");
  await click("Send A");

  expect(store.setWorkspace).toHaveBeenCalledExactlyOnceWith(created.id, recentPath);
  expect(alert).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));
  expect(container.querySelector('[data-testid="workspace"]')?.textContent).toBe("");
  expect(store.pendingEnqueue).not.toHaveBeenCalled();
});

it.each([false, true])("草稿去重并按序入队，首条失败时可继续（失败=%s）", async (failFirst) => {
  const store = await render(session);
  const first = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["pendingEnqueue"]>>>();
  store.pendingEnqueue.mockReturnValueOnce(first.promise);
  await click("Send A");
  await click("Queue A");
  await click("Queue B");
  expect(store.pendingEnqueue.mock.calls.map(([, entry]) => entry.rawContent)).toEqual(["A"]);

  const claim = Promise.withResolvers<Awaited<ReturnType<ChatStoreApi["pendingClaim"]>>>();
  store.pendingClaim.mockReturnValueOnce(claim.promise);
  try {
    await act(async () => first.resolve(failFirst ? { ok: false, error: "enqueue failed" } : { ok: true, queue: [] }));
    expect(store.pendingEnqueue.mock.calls.map(([, entry]) => entry.rawContent)).toEqual(["A", "B"]);
    expect(notice).toHaveBeenCalledTimes(failFirst ? 1 : 0);
  } finally {
    await act(async () => claim.resolve({ ok: true, claimed: false }));
  }
});

it.each(["通知", "冷启动链接"])("%s 打开另一模式的会话后，输入框发送到指定会话", async (entry) => {
  const newest = { ...session, id: "newer-code", mode: "code" as const };
  const target = { ...newest, id: "requested-code" };
  if (entry === "冷启动链接") window.history.replaceState(null, "", `/?sessionId=${target.id}`);
  const store = await render(session, [newest, target]);
  if (entry === "通知") {
    const [open] = store.onReactSwitchSession.mock.calls[0];
    await act(async () => open(target.id));
  }
  expect(new URL(location.href).searchParams.get("sessionId")).toBe(target.id);
  await click("Send A");
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(target.id, expect.objectContaining({ rawContent: "A" }));
  expect(store.setActiveSession).toHaveBeenLastCalledWith(target.id, target.mode);
});

it("冷启动跨模式链接加载目标列表，迟到的列表响应保留指定会话", async () => {
  const newest = { ...session, id: "newest-learn", mode: "learn" as const };
  const target = { ...newest, id: "requested-learn" };
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "chat");
  window.history.replaceState(null, "", `/?sessionId=${target.id}`);
  const gate = Promise.withResolvers<void>();
  const store = await render(session, [newest, target], gate.promise);
  await act(async () => gate.resolve());
  expect(store.list).toHaveBeenCalledWith({ mode: "learn" });
  expect(store.setActiveSession).toHaveBeenLastCalledWith(target.id, target.mode);
  expect(store.get).not.toHaveBeenCalledWith(newest.id);
});

it.each(["Code", "New task"])("手动选择 %s 后，已开始和排队中的旧通知不再切换发送目标", async (action) => {
  localStorage.setItem(LAST_MODE_STORAGE_KEY, "work");
  const first = { ...session, mode: "work" as const };
  const delayed = { ...first, id: "delayed" };
  const queued = { ...first, id: "queued" };
  const code = { ...session, id: "code", mode: "code" as const };
  const created = { ...first, id: "created" };
  const store = await render(first, [delayed, queued, code]);
  const history = Promise.withResolvers<ChatSession>();
  store.get.mockReturnValueOnce(history.promise);
  const [open] = store.onReactSwitchSession.mock.calls[0];
  await act(async () => { open(delayed.id); open(queued.id); });
  expect(store.get).toHaveBeenLastCalledWith(delayed.id);
  await click(action);
  await act(async () => history.resolve(delayed));
  expect(store.get).not.toHaveBeenCalledWith(queued.id);
  expect(new URL(location.href).searchParams.has("sessionId")).toBe(false);
  store.create.mockResolvedValue(created);
  if (action === "New task") store.get.mockResolvedValueOnce(created);
  await click("Send A");
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(
    action === "Code" ? code.id : created.id, expect.objectContaining({ rawContent: "A" }),
  );
});

it.each([false, true])("列表返回时保留仍在加载的新外部会话（同时收到会话列表变更=%s）", async (notifyChange) => {
  const first = { ...session, id: "first-learn", mode: "learn" as const };
  const second = { ...first, id: "second-learn" };
  const store = await render(session, [first, second]);
  const [open] = store.onReactSwitchSession.mock.calls[0];
  const listGate = Promise.withResolvers<void>();
  const listSessions = store.list.getMockImplementation()!;
  store.list.mockImplementation(async (options) => {
    if (options?.mode === first.mode) await listGate.promise;
    return listSessions(options);
  });
  const secondSessionGate = Promise.withResolvers<void>();
  const getSession = store.get.getMockImplementation()!;
  store.get.mockImplementation(async (id) => {
    if (id === second.id) await secondSessionGate.promise;
    return getSession(id);
  });

  await act(async () => open(first.id));
  expect(store.list).toHaveBeenCalledWith({ mode: first.mode });
  await act(async () => open(second.id));
  expect(store.get).toHaveBeenCalledWith(second.id);
  if (notifyChange) {
    const [onChanged] = store.onChanged.mock.calls[0];
    await act(async () => onChanged());
  }
  await act(async () => listGate.resolve());
  await act(async () => secondSessionGate.resolve());

  expect(new URL(location.href).searchParams.get("sessionId")).toBe(second.id);
  expect(store.setActiveSession).toHaveBeenLastCalledWith(second.id, second.mode);
  await click("Send A");
  expect(store.pendingEnqueue).toHaveBeenCalledExactlyOnceWith(second.id, expect.objectContaining({ rawContent: "A" }));
});
