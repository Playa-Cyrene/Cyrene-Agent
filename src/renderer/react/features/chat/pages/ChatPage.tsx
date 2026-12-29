import { WorkspacePreviewContext, type WorkspacePreview } from "../components/WorkspacePreview";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Globe, MessageSquareText } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { DownOutlined } from "@ant-design/icons";
import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import { ChatComposer, parseComposerMessage, type ComposerAttachment } from "../components/ChatComposer";
import { collectNewlyUnreadSessionIds } from "../components/session-unread";
import { ComposerSlot } from "../components/ComposerSlot";
import { TodoPanel } from "../components/TodoPanel";
import { CodeGitPanel } from "../components/CodeGitPanel";
import type { PlanReviewPhase } from "../components/PlanReviewPanel";
import { ChatPageInspector } from "../components/ChatPageInspector";
import {
  normalizePopQuizCard,
  shouldDismissAsk,
  type ComposerInteraction,
} from "../components/run-presentation";
import { ChatMessageList, type ChatMessageItem } from "../components/ChatMessageList";
import { ChatPageNavigation, type ChatPagePanel } from "../components/ChatPageNavigation";
import {
  FileDropOverlay,
  RunRecoveryNotices,
} from "../components/ChatWorkspaceNotices";
import { getTtsPlaybackSnapshot, playTtsToCompletion, stopTtsPlayback } from "../components/tts-playback";
import { EarlyTtsPlaybackQueue, type EarlyTtsSplitMode } from "../tts/early-tts-queue";

import type {
  ChatMessage,
  ChatSession,
  ChatSessionMeta,
  ConversationMode,
  PendingChatMessage,
  TaskDelegationDisplayRecord,
} from "../../../../../shared/chat-types";
import type { SidebarOrganizationDraft, SidebarOrganizationSnapshot } from "../../../../../shared/sidebar-organization";
import { isContextUsageSnapshot, type ContextUsageSnapshot } from "../../../../../shared/context-usage";
import type { ModelFailureInfo } from "../../../../../shared/model-error";
import { ChatPagePanelHost } from "../components/ChatPagePanelHost";
import { useUserCallPreference } from "../../../hooks/useUserNickname";
import { resolveRevisableLastTurn } from "../components/last-turn-actions";
import { createSessionModelSwitcher, type SessionModelSwitcher } from "../components/session-model-switch";

import {
  aguiApi,
  chatStore,
  choiceApi,
  learnExamApi,
  settingsApprovalApi,
  sidebarApi,
  type ModelConfigApi,
  type PublicModelConfig,
} from "./chat-page-bridge";
import {
  getInitialMode,
  isConversationMode,
  isShellCompletionSettlementPending,
  LAST_MODE_STORAGE_KEY,
  permissionInteraction,
  toUiMessages,
} from "./chat-page-normalizers";
import {
  bootstrapReactSession,
  normalizeSessionMode,
  openSessionByIdWithDeps,
  type OpenSessionArgs,
  type ReactSessionMode,
} from "./openSessionByDeps";
import { useComposerAttachments } from "../hooks/useComposerAttachments";
import { useSessionMessages } from "../hooks/useSessionMessages";
import { useSchedulerEvents } from "../hooks/useSchedulerEvents";
import { useChannelMirrorEvents } from "../hooks/useChannelMirrorEvents";
import { useFeedback } from "../../../components/feedback/FeedbackProvider";
import { AgentRunController, type AgentRunInput } from "./run/AgentRunController";
import {
  clearSessionInteraction,
  bindWorkspaceName,
  findSessionIdForRun,
  hasActiveRunForSession,
  sessionInteraction,
  setSessionInteraction,
  setSessionInteractionBusy,
  type SessionInteractionState,
  type TodoStateBySession,
} from "./session-runtime-state";
import {
  createPendingQueueFlow,
  type PendingQueueFlow,
  type PendingQueueFlowHost,
} from "./pending-queue-flow";
import "../../../components/ui/SidebarToggle.css";
import { InspectorToggle } from "../../../components/ui/InspectorToggle";
import { OpenWorkspaceMenu } from "../components/OpenWorkspaceMenu";
import "../../../components/ui/ModeSwitch.css";
import "../../../components/ui/WindowControls.css";
import "../../../components/ui/SettingsButton.css";
import "../../../components/ui/UserAvatar.css";
import "../../../components/ui/NewTaskButton.css";
import "../components/ChatComposer.css";
import "../components/ReasoningControl.css";
import "../components/StyleControl.css";
import "../components/PermissionControl.css";
import "../components/ChatMessageList.css";
import "../components/ConversationSidebar.css";
/**
 * React 窗口会话打开的纯函数 helper：
 * 从同目录的 openSessionByDeps 模块 re-export 出来，便于 ChatPage 内部组件与
 * 独立测试文件共享同一份实现。
 */
export {
  normalizeSessionMode,
  openSessionByIdWithDeps,
  type ReactSessionMode,
  type OpenSessionArgs,
};

// 空列表固定引用：sessionsByMode[mode] 未加载时避免每次渲染产生新数组穿透导航 memo
const EMPTY_SESSIONS: ChatSessionMeta[] = [];

// 会话列表内容浅比较：run 结束等触发的重复刷新内容未变时保持原引用，
// 避免无谓的 sessionsByMode 新引用穿透导航/侧栏 memo（阶段 1A）
function sessionMetaListEqual(a: ChatSessionMeta[], b: ChatSessionMeta[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.id !== y.id
      || x.title !== y.title
      || x.identityId !== y.identityId
      || x.createdAt !== y.createdAt
      || x.updatedAt !== y.updatedAt
      || x.messageCount !== y.messageCount
      || x.purpose !== y.purpose
      || x.mode !== y.mode
      || x.workspaceRoot !== y.workspaceRoot
      || x.workspaceDisplayName !== y.workspaceDisplayName
      || x.pinned !== y.pinned
    ) return false;
  }
  return true;
}

// 重载时 URL 中的会话优先于上次使用的模式。手动导航后应取消旧链接的指定目标。
function syncSessionUrl(sessionId: string | null) {
  try {
    const url = new URL(window.location.href);
    if (sessionId === null) {
      if (!url.searchParams.has("sessionId")) return;
      url.searchParams.delete("sessionId");
    } else {
      url.searchParams.set("sessionId", sessionId);
    }
    window.history.replaceState(window.history.state, "", url.href);
  } catch {
    // URL 同步失败不影响会话切换。
  }
}

/** 导航动作函数的最小签名（供 navActionsRef 转发，见组件内注释） */
interface NavActions {
  createNewTask: () => Promise<void>;
  openSidebarSession: (sessionId: string) => Promise<boolean>;
  selectSession: (sessionId: string, targetMode?: ConversationMode) => Promise<boolean>;
  handleRenameSession: (sessionId: string, newTitle: string) => Promise<void>;
  handleDeleteSession: (sessionId: string) => Promise<void>;
  handleTogglePinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  openProject: (workspaceRoot: string) => void;
}

/** 用主进程实时解析出的窗口容量覆盖快照分母。
 *  快照里的 contextWindowTokens 是生成那一刻（run 前 / 压缩时）的口径，
 *  切换模型或在设置页改窗口后就会过期；窗口缺失或没变时原样返回以避免多余渲染。 */
function applyLiveContextWindow(
  snapshot: ContextUsageSnapshot,
  liveContextWindow?: number,
): ContextUsageSnapshot {
  if (!liveContextWindow || liveContextWindow === snapshot.contextWindowTokens) return snapshot;
  return { ...snapshot, contextWindowTokens: liveContextWindow };
}

interface PendingWorkspace {
  path: string;
  displayName?: string;
}

interface WelcomeModels {
  profileId?: string;
  model?: string;
}

interface SubmissionTail {
  draftId: string;
  committed: Promise<void>;
  selectionGeneration: number;
  workspace?: PendingWorkspace;
  models?: WelcomeModels;
  creation?: Promise<string | undefined>;
}

interface SubmittingDraft {
  scope: string;
  content: string;
  attachments: ComposerAttachment[];
  committedId?: string;
  stop: { requested: boolean; pendingId?: string; sessionId?: string };
}

export function ChatPage({ onOpenSettings, scheduledTasksNavigation = 0 }: { onOpenSettings?: () => void; scheduledTasksNavigation?: number } = {}) {
  const { t } = useTranslation();
  // 统一反馈入口：错误轻提示 / 需阅读的错误弹窗 / 危险确认
  const feedback = useFeedback();
  const preferredAddress = useUserCallPreference();
  // 侧栏收起不进 React 状态：直接翻转根节点 class，避免整棵页面树为一次点击重渲染
  // （ZCode 同思路：布局类状态走 DOM，React 只负责内容）
  const pageRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);
  const [activePanel, setActivePanel] = useState<ChatPagePanel | null>(null);
  useEffect(() => {
    if (scheduledTasksNavigation > 0) setActivePanel("scheduledTasks");
  }, [scheduledTasksNavigation]);
  /** 右侧面板已打开的 diff 标签，ID 规范 diff:<runId>:<文件路径>，同 ID 只激活不重开 */
  const [diffTabs, setDiffTabs] = useState<
    { id: string; runId: string; fileIndex: number; filePath: string }[]
  >([]);
  /** 右侧已打开的子任务会话标签，任务详情始终通过子任务会话 ID 读取。 */
  const [taskTabs, setTaskTabs] = useState<{ id: string; taskId: string; description: string; nickname: string; assetFileName: string }[]>([]);
  /** 右侧面板已打开的文件预览标签，ID 规范 file:<相对路径> */
  const [fileTabs, setFileTabs] = useState<{ id: string; relPath: string; line?: number; lineSeq?: number }[]>([]);
  /** 工作区文件树标签是否打开（ID 固定为 files） */
  const [filesTabOpen, setFilesTabOpen] = useState(false);
  const [browserTabOpen, setBrowserTabOpen] = useState(() => localStorage.getItem("cyrene.browser-panel.open") === "1");
  /** 右侧面板当前激活的标签 ID（files / file:... / diff:... / plan:...），null 时面板取第一个标签 */
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [preview, setPreview] = useState<WorkspacePreview | null>(null);
  const previewReturnTab = useRef<string | null>(null);
  const openWorkspacePreview = useCallback((next: WorkspacePreview) => {
    if (activeTabId !== "preview") previewReturnTab.current = activeTabId;
    setPreview(next);
    setActiveTabId("preview");
  }, [activeTabId]);
  useEffect(() => {
    localStorage.setItem("cyrene.browser-panel.open", browserTabOpen ? "1" : "0");
  }, [browserTabOpen]);
  // 右栏拖宽布局：聊天区 + 右侧面板套 Group/Panel，宽度持久化到 localStorage。
  // onlySaveAfterUserInteractions 保证只记用户拖动结果，不在挂载/程序化布局时写盘。
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "cyrene.chat-page-dock",
    panelIds: ["chat", "inspector"],
    onlySaveAfterUserInteractions: true,
  });
  const [mode, setMode] = useState<ConversationMode>(getInitialMode);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const [workspaceNames, setWorkspaceNames] = useState<Partial<Record<ConversationMode, string>>>({});
  const workspaceSelectionRequest = useRef(0);
  const bindingSessions = useRef(new Set<string>());
  const [pendingWorkspaceByMode, setPendingWorkspaceByMode] = useState<
    Partial<Record<ConversationMode, PendingWorkspace>>
  >({});
  // 最近绑定的项目文件夹：工作文件夹下拉的候选，打开下拉时再懒加载
  const [recentProjects, setRecentProjects] = useState<string[]>([]);
  // 欢迎页（无会话）暂存档案选择：ensureSession 建会话后落地（与 pendingWorkspaceByMode 同构）。
  const [pendingModelProfileByMode, setPendingModelProfileByMode] = useState<
    Partial<Record<ConversationMode, string>>
  >({});
  // 欢迎页暂存的档案内模型选择；创建会话后在档案写入完成时落地。
  const [pendingSessionModelByMode, setPendingSessionModelByMode] = useState<
    Partial<Record<ConversationMode, string>>
  >({});
  const creatingModels = useRef<Partial<Record<ConversationMode, WelcomeModels>>>({});
  const [sessionsByMode, setSessionsByMode] = useState<Partial<Record<ConversationMode, ChatSessionMeta[]>>>({});
  const [searchSessions, setSearchSessions] = useState<ChatSessionMeta[]>(EMPTY_SESSIONS);
  // 项目和分组只管理 Work / Code，搜索则使用同一次读取的所有模式。
  const sidebarSessions = useMemo(() => searchSessions.filter(
    session => session.mode === "work" || session.mode === "code",
  ), [searchSessions]);
  // 会话未读检测：列表刷新时对比新旧 messageCount，非当前查看的会话收到新消息则加入集合
  const [unreadSessionIds, setUnreadSessionIds] = useState<ReadonlySet<string>>(() => new Set());
  const prevSidebarSessionsRef = useRef<ChatSessionMeta[] | null>(null);
  const [sidebarOrganization, setSidebarOrganization] = useState<SidebarOrganizationSnapshot | null>(null);
  const [activeSessionIds, setActiveSessionIds] = useState<Partial<Record<ConversationMode, string>>>({});

  const [modelBusyByMode, setModelBusyByMode] = useState<Partial<Record<ConversationMode, boolean>>>({});
  const [interactionsBySession, setInteractionsBySession] = useState<SessionInteractionState>({});
  const [lastTurnRevisionStarting, setLastTurnRevisionStarting] = useState(false);
  const [stickerSize, setStickerSize] = useState<"small" | "standard" | "large">("standard");
  // 手动压缩进行中：消息流尾部渲染「正在触发压缩」呼吸占位条（完成后由投影 marker 接管）。
  const [manualCompacting, setManualCompacting] = useState(false);
  const handleCompactPhaseChange = useCallback(
    (phase: "idle" | "running" | "done" | "error") => setManualCompacting(phase === "running"),
    [],
  );
  // 自动压缩进行中（主进程推送）：与手动压缩共用同一条呼吸占位条。
  // 自动压缩发生在 run 开始前的主进程侧，渲染端收不到 AG-UI 事件，只能靠这条推送。
  const [autoCompactingSessionId, setAutoCompactingSessionId] = useState<string | null>(null);
  useEffect(() => {
    const store = chatStore();
    if (!store?.onCompactionPhase) return;
    return store.onCompactionPhase(({ sessionId, phase, contextUsage }) => {
      if (isContextUsageSnapshot(contextUsage)) {
        setSessionContextUsageBySession((current) => {
          const previous = current[sessionId];
          if (previous && previous.updatedAt > contextUsage.updatedAt) return current;
          return { ...current, [sessionId]: contextUsage };
        });
      }
      setAutoCompactingSessionId((current) =>
        phase === "running" ? sessionId : current === sessionId ? null : current,
      );
    });
  }, []);

  const [todoStateBySession, setTodoStateBySession] = useState<TodoStateBySession>({});
  // 计划模式（Plan Mode 二期）：会话级计划面板内容与阶段（review → executing → completed）。
  const [planReviewBySession, setPlanReviewBySession] = useState<
    Record<string, { content: string; planPath: string; phase: PlanReviewPhase }>
  >({});
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);
  // 会话守卫冲突（SESSION_RUN_ACTIVE）：主进程拒绝了并发 run，
  // 等用户决定是否终止旧 run 并接管重开本轮。仅 UX 层；正确性由主进程守卫保证。
  const [sessionTakeover, setSessionTakeover] = useState<{
    sessionId: string;
    activeRunId: string;
    retry: () => Promise<void>;
  } | null>(null);
  const activeModeRef = useRef(mode);
  const activeSessionIdsRef = useRef(activeSessionIds);
  const activeScopeRef = useRef(`mode:${mode}`);
  const sessionSelectionGeneration = useRef(0);
  const newChatModes = useRef(new Set<ConversationMode>());
  const pendingNewChat = useRef<{ mode: ConversationMode; generation: number } | null>(null);
  const sidebarSelectionRequest = useRef(0);

  const activeRunsBySession = useRef<Record<string, { assistantId: string; runId?: string; mode: ConversationMode }>>({});
  const runCheckpointBySessionRef = useRef<Record<string, (status: "running" | "waiting_user") => void>>({});
  // bootstrap 标志：只由 cold-start finally 写入；模式切换 effect 仅检查
  const [bootstrapCompleted, setBootstrapCompleted] = useState(false);
  const observedModeRef = useRef(mode);
  const pendingExternalSelection = useRef<number | null>(null);
  // 长期持有的刷新操作 ref：供 IPC 回调读取当前实现
  const refreshSessionsRef = useRef<
    (targetMode: ConversationMode, selectCurrent: boolean) => Promise<void>
  >(async () => {});
  // IPC 切换串行链：保证 Ready 后连续切换按顺序完成
  const reactSessionSwitchChainRef = useRef<Promise<void>>(Promise.resolve());
  // 滚动到底部按钮状态
  const [scrollToBottomVisible, setScrollToBottomVisible] = useState(false);
  const scrollToBottomRef = useRef<() => void>(() => {});
  // 阶段 1B：注册回调稳定化——ChatMessageList 的注册 effect 依赖该引用，避免每次渲染反复注销/重注册
  const registerScrollToBottom = useCallback((scroll: () => void) => {
    scrollToBottomRef.current = scroll;
  }, []);

  // 消息域：渲染态消息按会话存储；补丁通道供 run 事件流、TTS、取消与附件预处理共用
  const {
    messagesBySession,
    patchMessage: updateMessage,
    hydrateMessages,
    replaceSessionMessages,
    appendMessages,
    patchMessageAttachments: updateMessageAttachments,
  } = useSessionMessages((targetMode) => activeSessionIdsRef.current[targetMode]);

  // 定时任务执行事件：任务触发/流式回复/终态展示在当前会话（主进程 scheduler-runner 推送）
  useSchedulerEvents({
    appendMessages,
    patchMessage: updateMessage,
  });

  // 渠道消息镜像：微信/飞书等外部渠道收发消息以临时系统消息展示在当前会话（dispatcher 推送）
  useChannelMirrorEvents({
    getActiveSessionId: () => activeSessionIdsRef.current[activeModeRef.current],
    appendMessages,
  });

  useEffect(() => {
    const settings = settingsApprovalApi();
    if (!settings) return;
    const offRequest = settings.onPermissionApprovalRequest((request) => {
      const currentMode = activeModeRef.current;
      const currentSessionId = activeSessionIdsRef.current[currentMode];
      const ownerSessionId = findSessionIdForRun(activeRunsBySession.current, request.runId)
        ?? currentSessionId;
      // 路由不到会话时先丢弃：主进程每 10s 幂等重播，会话就绪后卡片自然出现。
      if (!ownerSessionId) return;
      setInteractionForSession(ownerSessionId, permissionInteraction(request));
      const activeRun = activeRunsBySession.current[ownerSessionId];
      if (activeRun) {
        updateMessage(ownerSessionId, activeRun.assistantId, { runStage: { kind: "waiting_permission" } });
        runCheckpointBySessionRef.current[ownerSessionId]?.("waiting_user");
      }
    });
    // 结算广播：pending 已在主进程被结算（用户已答 / run 取消），
    // 渲染端据此立即清卡——这是「僵尸审批卡（点了没反应）」的根治点。
    const offSettled = settings.onPermissionApprovalSettled((settlement) => {
      setInteractionsBySession((current) => {
        for (const [sessionId, entry] of Object.entries(current)) {
          if (entry.interaction.kind === "permission" && entry.interaction.id === settlement.id) {
            const next = { ...current };
            delete next[sessionId];
            return next;
          }
        }
        return current;
      });
    });
    return () => {
      offRequest();
      offSettled();
    };
  }, []);

  // pop_quiz 抽查卡片（learn 模式）：与审批流同构的持久监听。
  // 请求按 runId 路由到所属会话；结算广播只清 skipped/cancelled——
  // submitted 时卡片要留在原地切展示态（判分结果 + 解析），等 run 结束统一收卡。
  useEffect(() => {
    const settings = settingsApprovalApi();
    if (!settings) return;
    const offRequest = settings.onPopQuizRequest((card) => {
      const interaction = normalizePopQuizCard(card);
      if (!interaction) return;
      const currentMode = activeModeRef.current;
      const currentSessionId = activeSessionIdsRef.current[currentMode];
      const ownerSessionId = findSessionIdForRun(activeRunsBySession.current, card.runId)
        ?? currentSessionId;
      // 路由不到会话时先丢弃：主进程每 10s 幂等重播，会话就绪后卡片自然出现。
      if (!ownerSessionId) return;
      setInteractionForSession(ownerSessionId, interaction);
      const activeRun = activeRunsBySession.current[ownerSessionId];
      if (activeRun) {
        updateMessage(ownerSessionId, activeRun.assistantId, { runStage: { kind: "waiting_user" } });
        runCheckpointBySessionRef.current[ownerSessionId]?.("waiting_user");
      }
    });
    const offSettled = settings.onPopQuizSettled((settlement) => {
      if (settlement.reason === "submitted") return;
      setInteractionsBySession((current) => {
        for (const [sessionId, entry] of Object.entries(current)) {
          if (entry.interaction.kind === "quiz" && entry.interaction.id === settlement.quizId) {
            const next = { ...current };
            delete next[sessionId];
            return next;
          }
        }
        return current;
      });
    });
    return () => {
      offRequest();
      offSettled();
    };
  }, []);

  useEffect(() => {
    const modelConfig = (window as typeof window & { modelConfig?: ModelConfigApi }).modelConfig;
    if (!modelConfig) return;
    let active = true;
    const apply = (config: PublicModelConfig) => {
      if (!active) return;
      setStickerSize(config.stickerSize === "small" || config.stickerSize === "large" ? config.stickerSize : "standard");
    };
    void modelConfig.get().then(apply).catch(() => {
      if (active) setStickerSize("standard");
    });
    const off = modelConfig.onChanged(apply);
    return () => {
      active = false;
      off();
    };
  }, []);
  const modelBusyByModeRef = useRef<Partial<Record<ConversationMode, boolean>>>({});
  const lastTurnRevisionStartingRef = useRef(false);
  const activeAguiOffsRef = useRef(new Set<() => void>());
  const cancelRequestedTurnsRef = useRef(new Set<string>());
  // 会话待发队列投影：权威数据是主进程会话文件里的 pendingMessages，
  // 页面只持显示快照，入队/删除/认领/其他窗口变更后按稳定标识（id）对账刷新
  const submissionTails = useRef(new Map<string, SubmissionTail>());
  const submissions = useRef(new Map<string, SubmittingDraft>());
  const [submittingDrafts, setSubmittingDrafts] = useState<SubmittingDraft[]>([]);
  const [waitingClaims, setWaitingClaims] = useState<ReadonlySet<string>>(new Set());
  const [pendingQueueBySession, setPendingQueueBySession] = useState<Record<string, PendingChatMessage[]>>({});
  const pendingQueueBySessionRef = useRef(pendingQueueBySession);
  useEffect(() => {
    pendingQueueBySessionRef.current = pendingQueueBySession;
  }, [pendingQueueBySession]);
  const activeEarlyTtsRef = useRef<{
    queue: EarlyTtsPlaybackQueue;
    mode: ConversationMode;
    sessionId: string;
    messageId: string;
  } | null>(null);

  const activeSessionId = activeSessionIds[mode];
  const scopeKey = activeSessionId ?? `mode:${mode}`;
  useEffect(() => {
    setPreview(null);
    setActiveTabId((id) => id === "preview" ? null : id);
  }, [scopeKey]);
  const draft = drafts[scopeKey] ?? "";
  const messages = activeSessionId ? (messagesBySession[activeSessionId] ?? []) : [];
  const activeInteraction = sessionInteraction(interactionsBySession, activeSessionId);
  useEffect(() => {
    if (!activeSessionId || mode !== "learn") return;
    const api = learnExamApi();
    if (!api) return;
    const onCreated = (event: { conversationId: string; examId: string }) => {
      if (event.conversationId !== activeSessionId) return;
      void window.browserPanel?.openExam(event.examId, event.conversationId);
    };
    const onChanged = (event: { conversationId: string; examId: string; gradingRequested?: boolean }) => {
      if (event.conversationId !== activeSessionId) return;
      if (event.gradingRequested) void queueLearnExamGrading(event.conversationId, event.examId);
    };
    const offCreated = api.onCreated(onCreated);
    const offChanged = api.onChanged(onChanged);
    return () => { offCreated(); offChanged(); };
  }, [activeSessionId, mode]);
  const composerInteraction = activeInteraction?.interaction;
  const interactionBusy = activeInteraction?.busy ?? false;
  const {
    attachments,
    attachmentBusy,
    isDraggingFiles,
    chooseFiles,
    handlePastedImage,
    handlePastedFiles,
    handleScreenshot,
    removeAttachment,
    prepareImageAttachments,
    clearScopeAttachments,
    deleteScopeAttachments,
    dragHandlers,
  } = useComposerAttachments({
    scopeKey,
    getActiveScope: () => activeScopeRef.current,
    patchMessageAttachments: updateMessageAttachments,
  });

  // 渲染态消息快照 ref：待发队列流程查询消息是否已在视图（刷新恢复时不重复追加）
  const messagesBySessionRef = useRef(messagesBySession);
  messagesBySessionRef.current = messagesBySession;
  const activeMailDraftControllersRef = useRef<Record<string, AgentRunController>>({});

  // 待发队列流程：入队/认领/派发/恢复的页面链路（独立模块，便于流程级测试）。
  // host 经 ref 每次渲染刷新到最新闭包；流程实例与入队失败缓存跨渲染稳定。
  const queueFlowHostRef = useRef<PendingQueueFlowHost | null>(null);
  queueFlowHostRef.current = {
    getStore: () => chatStore(),
    isSessionBusy,
    setClaimWaiting: (id, waiting) => setWaitingClaims((previous) => {
      const next = new Set(previous);
      if (waiting) next.add(id);
      else next.delete(id);
      return next;
    }),
    hasRenderedMessage: (sessionId, messageId) =>
      (messagesBySessionRef.current[sessionId] ?? []).some((item) => item.id === messageId),
    replaceProjection: (sessionId, queue) => {
      setPendingQueueBySession((current) => {
        if (queue === null) {
          if (!(sessionId in current)) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        }
        return { ...current, [sessionId]: queue.map((item) => ({ ...item })) };
      });
    },
    appendMessages,
    prepareImageAttachments: (sessionId, messageId, attachmentList) => {
      void prepareImageAttachments(sessionId, messageId, attachmentList);
    },
    refreshSessions: (targetMode) => {
      void refreshSessions(targetMode, false);
    },
    startRun: runModel,
    reportError: (message) => feedback.notice({ tone: "error", message }),
  };
  const queueFlowRef = useRef<PendingQueueFlow | null>(null);
  if (!queueFlowRef.current) {
    queueFlowRef.current = createPendingQueueFlow(() => queueFlowHostRef.current!);
  }
  const queueFlow = queueFlowRef.current;
  const sessions = sessionsByMode[mode] ?? EMPTY_SESSIONS;
  const [activeSession, setActiveSession] = useState<ChatSession | null>(null);
  const activeSessionTitle = sessions.find((session) => session.id === activeSessionId)?.title
    ?? (activeSession && activeSession.id === activeSessionId ? activeSession.title : "");
  // 对话级模型切换的竞态防护两件套（barrier + operation token，阶段③）：
  // 惰性创建一次，闭包捕获的 chatStore/setActiveSession 引用均稳定
  const modelSwitcherRef = useRef<SessionModelSwitcher | null>(null);
  if (!modelSwitcherRef.current) {
    modelSwitcherRef.current = createSessionModelSwitcher<ChatSession>({
      ipc: {
        setModelProfile: (sessionId, modelProfileId) => {
          const store = chatStore();
          if (!store) return Promise.resolve(null);
          return store.setModelProfile(sessionId, modelProfileId);
        },
        setSessionModel: (sessionId, model) => {
          const store = chatStore();
          if (!store) return Promise.resolve({ ok: false as const, error: "store-unavailable" });
          return store.setSessionModel(sessionId, model);
        },
      },
      onSessionUpdated: (session) => {
        setActiveSession(session);
        // 换档案/换模型后返回值带主进程实时解析的容量：本地直接换掉分母，
        // 否则发起方窗口不回读会话，环形图会停在旧模型的窗口上。
        setSessionContextUsageBySession((current) => {
          const snapshot = current[session.id];
          if (!snapshot) return current;
          const next = applyLiveContextWindow(snapshot, session.contextWindowTokens);
          return next === snapshot ? current : { ...current, [session.id]: next };
        });
      },
    });
  }
  const modelSwitcher = modelSwitcherRef.current;
  // 会话级最新上下文快照（环形图优先读取点）：run 事件实时写入；
  // 手动压缩后随会话重载从 session.currentContextUsage 初始化（known-issues 问题 3）。
  const [sessionContextUsageBySession, setSessionContextUsageBySession] = useState<Record<string, ContextUsageSnapshot>>({});
  const [mainModelFailureBySession, setMainModelFailureBySession] = useState<Record<string, ModelFailureInfo>>({});

  activeModeRef.current = mode;
  activeSessionIdsRef.current = activeSessionIds;
  activeScopeRef.current = scopeKey;

  // 缓存用户最后停留的模式，下次打开窗口时恢复
  useEffect(() => {
    try {
      localStorage.setItem(LAST_MODE_STORAGE_KEY, mode);
    } catch {
      // 忽略写入失败
    }
  }, [mode]);

  useEffect(() => () => {
    for (const off of activeAguiOffsRef.current) off();
    activeAguiOffsRef.current.clear();
    activeEarlyTtsRef.current?.queue.cancel();
    activeEarlyTtsRef.current = null;
  }, []);

  useEffect(() => {
    const store = chatStore();
    if (!store) return;
    const refresh = () => {
      void refreshSidebarData();
      void refreshSessions(activeModeRef.current, true);
      // 队列投影对账：刷新当前各模式活跃会话与所有仍有投影的会话
      // （其他窗口可能入队/删除/认领；会话已删时 pendingList 返回 null 清除投影）
      const sessionIds = new Set<string>(Object.keys(pendingQueueBySessionRef.current));
      for (const activeId of Object.values(activeSessionIdsRef.current)) {
        if (activeId) sessionIds.add(activeId);
      }
      for (const sessionId of sessionIds) void queueFlow.syncProjection(sessionId);
    };
    const off = store.onChanged(refresh);
    const offOrganization = store.onSidebarOrganizationChanged(refreshSidebarData);
    void refreshSidebarData();
    return () => { off(); offOrganization(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 会话未读检测：列表变化时对比新旧 messageCount，消息数增加且不属于任何模式当前查看的
  // 会话视为收到新消息，标记未读；首次加载（无前值）不检测，避免启动时全量误标。
  useEffect(() => {
    const prev = prevSidebarSessionsRef.current;
    prevSidebarSessionsRef.current = sidebarSessions;
    if (!prev || prev === sidebarSessions) return;
    const viewingIds = new Set(Object.values(activeSessionIdsRef.current).filter(Boolean));
    const newlyUnread = collectNewlyUnreadSessionIds(prev, sidebarSessions, viewingIds);
    if (newlyUnread.length === 0) return;
    setUnreadSessionIds((current) => {
      if (newlyUnread.every((id) => current.has(id))) return current;
      const next = new Set(current);
      for (const id of newlyUnread) next.add(id);
      return next;
    });
  }, [sidebarSessions]);

  // 模式 effect：bootstrap 完成后才刷新；bootstrap 自身由下方合并 effect 接管
  useEffect(() => {
    const previousMode = observedModeRef.current;
    observedModeRef.current = mode;
    if (!bootstrapCompleted || previousMode === mode) return;
    void refreshSessionsRef.current(mode, true).catch((error) => {
      console.error("[ChatPage] Failed to refresh sessions after mode change:", error);
    });
  }, [bootstrapCompleted, mode]);

  // 合并 effect：注册 IPC → cold-start → finally 置 bootstrap + 通知 ready
  useEffect(() => {
    const store = chatStore();
    if (!store?.onReactSwitchSession) return;

    let disposed = false;

    const unsubscribe = store.onReactSwitchSession((sessionId) => {
      if (!sessionId) return;
      // 请求可能还在等待上一条通知；队列中的旧导航也应让位于用户的新选择。
      const navigation = sidebarSelectionRequest.current;
      reactSessionSwitchChainRef.current = reactSessionSwitchChainRef.current
        .then(async () => {
          if (disposed || navigation !== sidebarSelectionRequest.current) return;
          const opened = await openSessionById(sessionId);
          if (!opened && !disposed && navigation === sidebarSelectionRequest.current) {
            await refreshSessionsRef.current(activeModeRef.current, true);
          }
        })
        .catch(async (error) => {
          if (disposed || navigation !== sidebarSelectionRequest.current) return;
          console.error("[ChatPage] Failed to switch React session:", error);
          try {
            await refreshSessionsRef.current(activeModeRef.current, true);
          } catch (fallbackError) {
            console.error("[ChatPage] Switch fallback failed:", fallbackError);
          }
        });
    });

    void bootstrapReactSession({
      urlSessionId: new URLSearchParams(window.location.search).get("sessionId"),
      getCurrentMode: () => activeModeRef.current,
      openSession: openSessionById,
      refreshSessions: async (targetMode, selectCurrent) => {
        await refreshSessions(targetMode as ConversationMode, selectCurrent);
      },
    }).catch((error) => {
      console.error("[ChatPage] Failed to bootstrap React session:", error);
    }).finally(() => {
        // cold-start 全程完成才标记 bootstrap 完成；只有该标志置位后
        // mode 切换 effect 才会触发 refreshSessions
        if (!disposed) setBootstrapCompleted(true);
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (bootstrapCompleted) chatStore()?.notifyReactReady?.();
  }, [bootstrapCompleted]);

  // 外部语音文本提交：主进程经 IPC 要求把文本提交到租约冻结的会话。
  // 页面重新加载后 rendererTargetId 变化，旧目标的迟到请求直接回绝。
  useEffect(() => {
    const store = chatStore();
    if (!store?.onSpeechInputCommitRequest) return;
    const unsubscribe = store.onSpeechInputCommitRequest((request) => {
      void (async () => {
        let result: { ok: true } | { ok: false; error: { code: string; message: string } };
        if (request.rendererTargetId !== store.getRendererTargetId()) {
          result = {
            ok: false,
            error: { code: "E_NO_ACTIVE_INPUT_TARGET", message: "渲染目标已过期" },
          };
        } else {
          result = await submitTextToSession({
            sessionId: request.sessionId,
            mode: request.mode,
            text: request.text,
          });
        }
        store.sendSpeechInputCommitResult({
          requestId: request.requestId,
          rendererTargetId: request.rendererTargetId,
          ...(result.ok ? { ok: true } : { ok: false, error: result.error }),
        });
      })();
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const active = activeEarlyTtsRef.current;
    if (active && (active.mode !== mode || active.sessionId !== activeSessionId)) {
      active.queue.cancel();
      activeEarlyTtsRef.current = null;
    }
  }, [activeSessionId, mode]);

  function setInteractionForSession(sessionId: string, interaction: ComposerInteraction): void {
    setInteractionsBySession((current) => setSessionInteraction(current, sessionId, interaction));
  }

  function clearInteractionForSession(sessionId: string): void {
    setInteractionsBySession((current) => clearSessionInteraction(current, sessionId));
  }

  function setInteractionBusyForSession(sessionId: string, busy: boolean): void {
    setInteractionsBySession((current) => setSessionInteractionBusy(current, sessionId, busy));
  }


  function handleTtsCacheKey(
    sessionId: string,
    messageId: string,
    cacheKey: string,
    converterVersion: string,
  ) {
    updateMessage(sessionId, messageId, { ttsCacheKey: cacheKey, ttsCacheVersion: converterVersion });
    const mutationKey = `tts:${messageId}:${encodeURIComponent(cacheKey)}:${encodeURIComponent(converterVersion)}`;
    void chatStore()?.checkpointPresentation(sessionId, messageId, mutationKey, {
      ttsCacheKey: cacheKey,
      ttsCacheVersion: converterVersion,
    }).then((result) => {
      if (!result.ok) throw new Error(result.error);
    }).catch((error) => {
      console.error("[ChatPage] TTS presentation checkpoint failed", error);
    });
  }

  // 阶段 1B：TTS 缓存回调稳定化——roles 依赖该引用，仅会话切换时换新；
  // 内部 updateMessage 走函数式 setState，捕获旧闭包安全
  const handleTtsCacheKeyForActiveSession = useCallback(
    (messageId: string, cacheKey: string, converterVersion: string) => {
      if (!activeSessionId) return;
      handleTtsCacheKey(activeSessionId, messageId, cacheKey, converterVersion);
    },
    [activeSessionId],
  );

  function createEarlyTtsQueue(
    targetMode: ConversationMode,
    sessionId: string,
    messageId: string,
    splitMode: EarlyTtsSplitMode = "sentence",
  ): EarlyTtsPlaybackQueue {
    activeEarlyTtsRef.current?.queue.cancel();
    const queue = new EarlyTtsPlaybackQueue(
      async (segment) => {
        if (
          activeModeRef.current !== targetMode
          || activeSessionIdsRef.current[targetMode] !== sessionId
          || activeEarlyTtsRef.current?.queue !== queue
        ) return "interrupted";
        return await playTtsToCompletion({
          conversationId: sessionId,
          messageId,
          text: segment,
          speechMode: targetMode === "learn" ? "learn" : "default",
          preferredAddress,
          automatic: true,
        });
      },
      stopTtsPlayback,
      splitMode,
    );
    activeEarlyTtsRef.current = { queue, mode: targetMode, sessionId, messageId };
    return queue;
  }

  function finishEarlyTtsQueue(queue: EarlyTtsPlaybackQueue, fullText: string): void {
    void queue.finish(fullText).finally(() => {
      const active = activeEarlyTtsRef.current;
      if (active?.queue !== queue) return;
      const playback = getTtsPlaybackSnapshot();
      if (playback.messageId === active.messageId && playback.status === "completed") stopTtsPlayback();
      activeEarlyTtsRef.current = null;
    });
  }

  function detachWelcomeModels(targetMode: ConversationMode) {
    if (!creatingModels.current[targetMode]) return;
    delete creatingModels.current[targetMode];
    setPendingModelProfileByMode((current) => ({ ...current, [targetMode]: undefined }));
    setPendingSessionModelByMode((current) => ({ ...current, [targetMode]: undefined }));
  }

  async function selectSession(
    sessionId: string,
    targetMode: ConversationMode = mode,
    prepare?: (session: ChatSession) => Promise<ChatSession>,
  ): Promise<boolean> {
    const store = chatStore();
    if (!store) return false;
    const generation = ++sessionSelectionGeneration.current;
    const loaded = await store.get(sessionId);
    if (prepare && !loaded) throw new Error(t("chatPage.lastTurnRefreshFailed"));
    const session = loaded && prepare ? await prepare(loaded) : loaded;
    if (!session || generation !== sessionSelectionGeneration.current) return false;
    applySessionSelection(session, targetMode);
    return true;
  }

  function applySessionSelection(session: ChatSession, targetMode: ConversationMode) {
    const sessionId = session.id;
    // 同会话后台回读不应使正在打开的目录选择器失效。
    if (activeSessionIdsRef.current[targetMode] !== sessionId) {
      ++workspaceSelectionRequest.current;
      detachWelcomeModels(targetMode);
    }
    setActiveSession(session);
    // 环形图快照初始化：session 级（压缩后写入）与消息级（最近 run 留下）取最新；
    // 分母统一换成主进程实时解析的窗口容量，避免展示陈旧值。
    setSessionContextUsageBySession((current) => {
      const messageLevel = session.messages.findLast((message) => message.contextUsage)?.contextUsage;
      const sessionLevel = session.currentContextUsage;
      const best = sessionLevel && (!messageLevel || sessionLevel.updatedAt >= messageLevel.updatedAt)
        ? sessionLevel
        : messageLevel;
      if (!best) return current;
      const next = applyLiveContextWindow(best, session.contextWindowTokens);
      if (current[sessionId]?.updatedAt === next.updatedAt
        && current[sessionId]?.contextWindowTokens === next.contextWindowTokens) return current;
      return { ...current, [sessionId]: next };
    });
    newChatModes.current.delete(targetMode);
    setActiveSessionIds((current) => {
      const next = { ...current, [targetMode]: sessionId };
      activeSessionIdsRef.current = next;
      return next;
    });
    // 用户切进该会话即视为已读
    setUnreadSessionIds((current) => {
      if (!current.has(sessionId)) return current;
      const next = new Set(current);
      next.delete(sessionId);
      return next;
    });
    const uiMessages = toUiMessages(session);
    const latestRunSnapshot = session.messages.findLast((message) => message.runSnapshot)?.runSnapshot;
    if (latestRunSnapshot?.todos) {
      setTodoStateBySession((current) => {
        if (hasActiveRunForSession(activeRunsBySession.current, sessionId) && current[sessionId]) return current;
        return {
          ...current,
          [sessionId]: {
            runId: latestRunSnapshot.runId,
            todos: latestRunSnapshot.todos ?? [],
            updatedAt: latestRunSnapshot.updatedAt,
          },
        };
      });
    }
    hydrateMessages(sessionId, uiMessages, hasActiveRunForSession(activeRunsBySession.current, sessionId));
    // 选中会话即离开该模式的欢迎页，不能让旧目录被下次新建继承。
    setPendingWorkspaceByMode((current) => current[targetMode] ? { ...current, [targetMode]: undefined } : current);
    setWorkspaceNames((current) => bindWorkspaceName(current, targetMode, session.workspaceBinding?.displayName));
    if (targetMode === activeModeRef.current) void chatStore()?.setActiveSession(sessionId, targetMode);
    // 切到会话即对账队列投影，并尝试消费队列/恢复残留认领
    // （页面刷新、进程重启后队列消费的恢复入口；会话忙或队列空时内部直接返回）
    void queueFlow.syncProjection(sessionId);
    void queueFlow.consume(targetMode, sessionId);
  }

  async function openSessionById(sessionId: string, source: "external" | "sidebar" = "external"): Promise<boolean> {
    const store = chatStore();
    if (!store) return false;
    const generation = ++sessionSelectionGeneration.current;
    pendingExternalSelection.current = generation;
    const opened = await openSessionByIdWithDeps({
      sessionId,
      getSession: (id) => store.get(id),
      selectSession: (_id, targetMode, session) => {
        if (generation !== sessionSelectionGeneration.current) return;
        activeModeRef.current = targetMode;
        setMode(targetMode);
        applySessionSelection(session, targetMode);
        syncSessionUrl(source === "sidebar" ? null : sessionId);
      },
    }).finally(() => {
      if (pendingExternalSelection.current === generation) pendingExternalSelection.current = null;
    });
    // 已有更新的选择时，过期请求无需再回退到列表首项。
    return opened || generation !== sessionSelectionGeneration.current;
  }

  async function refreshSessions(targetMode: ConversationMode, selectCurrent: boolean) {
    const store = chatStore();
    if (!store) return;
    const selectionGeneration = sessionSelectionGeneration.current;
    const listed = await store.list({ mode: targetMode });
    void refreshSidebarData();
    // 内容未变时返回原引用：React 对同引用 state 会 bailout，导航/侧栏 memo 不再被重复刷新穿透
    setSessionsByMode((current) => {
      const existing = current[targetMode];
      if (existing && sessionMetaListEqual(existing, listed)) return current;
      return { ...current, [targetMode]: listed };
    });
    const pending = pendingNewChat.current;
    if (!selectCurrent || newChatModes.current.has(targetMode)
      || (pending?.mode === targetMode && pending.generation === sessionSelectionGeneration.current)) return;
    const currentId = activeSessionIdsRef.current[targetMode];
    // 首发准备期间仅更新列表，等工作区和模型就绪后由 ensureSession 激活会话。
    const preparing = creatingModels.current[targetMode];
    if (!currentId && preparing && submissionTails.current.get(`mode:${targetMode}`)?.models === preparing) return;
    const nextId = listed.some((session) => session.id === currentId) ? currentId : listed[0]?.id;
    if (selectionGeneration !== sessionSelectionGeneration.current
      || pendingExternalSelection.current === selectionGeneration
      || targetMode !== activeModeRef.current) return;
    if (nextId) {
      await selectSession(nextId, targetMode);
      return;
    }
    setActiveSessionIds((current) => {
      const next = { ...current };
      delete next[targetMode];
      activeSessionIdsRef.current = next;
      return next;
    });
    setWorkspaceNames((current) => ({ ...current, [targetMode]: undefined }));
    if (targetMode === activeModeRef.current) void store.setActiveSession(null, targetMode);
  }

  async function refreshSidebarData() {
    const store = chatStore();
    if (!store) return;
    try {
      const [listed, organization] = await Promise.all([
        store.list(),
        store.getSidebarOrganization(),
      ]);
      setSearchSessions((current) => sessionMetaListEqual(current, listed) ? current : listed);
      setSidebarOrganization(organization);
    } catch (error) {
      console.error("[ChatPage] Failed to refresh sidebar organization:", error);
    }
  }

  const saveSidebarOrganization = useCallback(async (draft: SidebarOrganizationDraft): Promise<boolean> => {
    const store = chatStore();
    if (!store) return false;
    try {
      const base = sidebarOrganization ?? await store.getSidebarOrganization();
      const cleanDraft: SidebarOrganizationDraft = {
        projects: draft.projects,
        projectOrder: draft.projectOrder,
        projectCategories: draft.projectCategories,
        projectCategoryMembers: draft.projectCategoryMembers,
        groups: draft.groups,
        topLevelOrder: draft.topLevelOrder,
        groupMembers: draft.groupMembers,
      };
      const result = await store.applySidebarOrganization(base.revision, cleanDraft);
      setSidebarOrganization(result.snapshot);
      if (!result.ok) {
        if (result.reason === "conflict") void refreshSidebarData();
        feedback.notice({ tone: "error", message: t("sidebar.organizationSaveFailed") });
        return false;
      }
      return true;
    } catch (error) {
      console.error("[ChatPage] Failed to save sidebar organization:", error);
      feedback.notice({ tone: "error", message: t("sidebar.organizationSaveFailed") });
      return false;
    }
  }, [sidebarOrganization, feedback, t]);

  // 渲染期间同步安装真实实现，保证 mount effect 不会先观察到默认 no-op。
  refreshSessionsRef.current = refreshSessions;

  /**
   * 模型运行入口：组装运行宿主与共享注册表，交给运行控制器执行。
   * run 结束后的会话列表刷新与待发队列消费在 onRunFinished 中协调。
   */
  async function runModel(input: AgentRunInput) {
    const controller = new AgentRunController(input, {
      api: aguiApi(),
      store: chatStore(),
      host: {
        restoreSession: (sessionId, session) => {
          replaceSessionMessages(sessionId, toUiMessages(session));
          feedback.notice({ tone: "info", message: t("chatPage.lastTurnChanged") });
        },
        appendMessages,
        onAssistantSegment: (previousId, nextId) => {
          if (activeMailDraftControllersRef.current[previousId] === controller) {
            delete activeMailDraftControllersRef.current[previousId];
          }
          activeMailDraftControllersRef.current[nextId] = controller;
        },
        patchMessage: updateMessage,
        setInteraction: setInteractionForSession,
        clearInteraction: clearInteractionForSession,
        dismissAskIfMatched: (sessionId, value) => {
          setInteractionsBySession((current) => {
            const interaction = sessionInteraction(current, sessionId)?.interaction;
            if (interaction?.kind !== "ask" || !shouldDismissAsk(interaction, value)) return current;
            return clearSessionInteraction(current, sessionId);
          });
        },
        updateTodos: (_sessionId, updater) => setTodoStateBySession((current) => updater(current)),
        updateContextUsage: (sessionId, snapshot) => setSessionContextUsageBySession((current) => ({
          ...current,
          [sessionId]: snapshot,
        })),
        setMainModelFailure: (sessionId, failure) => setMainModelFailureBySession((current) => {
          if (!failure) {
            const next = { ...current };
            delete next[sessionId];
            return next;
          }
          return { ...current, [sessionId]: failure };
        }),
        updatePlanReview: (sessionId, update) => {
          if (update.kind === "submitted") {
            // submit_plan 交卷：载入计划全文并打开计划面板，供用户在审批等待期间审阅
            setPlanReviewBySession((current) => ({
              ...current,
              [sessionId]: {
                content: update.planContent,
                planPath: update.planPath,
                phase: "review",
              },
            }));
            setPlanDrawerOpen(true);
            setActiveTabId(`plan:${sessionId}`);
            return;
          }
          // 执行收尾：已有面板条目标记为已完成，无条目不新建
          setPlanReviewBySession((current) => current[sessionId]
            ? { ...current, [sessionId]: { ...current[sessionId], phase: "completed" } }
            : current);
        },
        setModeBusy: (targetMode, busy) => {
          if (busy) {
            modelBusyByModeRef.current = { ...modelBusyByModeRef.current, [targetMode]: true };
            setModelBusyByMode((current) => ({ ...current, [targetMode]: true }));
          } else {
            const nextBusy = { ...modelBusyByModeRef.current };
            delete nextBusy[targetMode];
            modelBusyByModeRef.current = nextBusy;
            setModelBusyByMode((current) => {
              const next = { ...current };
              delete next[targetMode];
              return next;
            });
          }
        },
        requestTakeover: (sessionId, activeRunId, retry) => setSessionTakeover({ sessionId, activeRunId, retry }),
        clearTakeover: (sessionId) => setSessionTakeover((current) => (current && current.sessionId === sessionId ? null : current)),
        earlyTts: {
          start: createEarlyTtsQueue,
          finish: finishEarlyTtsQueue,
        },
        onRunFinished: ({ mode, sessionId, queuePaused }) => {
          void (async () => {
            try {
              // 先修复本轮未完成的批改状态，再消费下一条队列，避免把下一轮的 grading 状态误判为本轮失败。
              if (mode === "learn") {
                const api = learnExamApi();
                if (api) {
                  const exams = await api.listByConversation(sessionId).catch(() => []);
                  for (const exam of exams) {
                    if (exam.status === "grading") await api.markGradingFailed(sessionId, exam.examId).catch(() => undefined);
                  }
                }
              }
            } finally {
              // 刷新列表与队列投影；queuePaused 时暂停消费（先恢复认领再说），否则消费下一条。
              queueFlow.handleRunFinished({ mode, sessionId, queuePaused });
            }
          })();
        },
      },
      registries: {
        activeRuns: activeRunsBySession,
        checkpointTriggers: runCheckpointBySessionRef,
        cancelRequestedTurns: cancelRequestedTurnsRef,
        eventUnsubscribers: activeAguiOffsRef,
      },
      startRun: runModel,
    });
    activeMailDraftControllersRef.current[input.assistantId] = controller;
    try {
      await controller.start();
    } finally {
      for (const [messageId, active] of Object.entries(activeMailDraftControllersRef.current)) {
        if (active === controller) delete activeMailDraftControllersRef.current[messageId];
      }
    }
  }

  function isSessionBusy(sessionId: string): boolean {
    return hasActiveRunForSession(activeRunsBySession.current, sessionId);
  }

  async function restartLastChatTurn(
    expectedUserMessageId: string,
    expectedAssistantMessageId: string,
    disposition: "replace_user" | "keep_user",
    editedContent?: string,
  ): Promise<boolean> {
    if (
      activeModeRef.current !== "chat"
      || modelBusyByModeRef.current.chat
      || lastTurnRevisionStartingRef.current
    ) return false;
    const store = chatStore();
    const sessionId = activeSessionIdsRef.current.chat;
    if (!store || !sessionId) return false;
    lastTurnRevisionStartingRef.current = true;
    setLastTurnRevisionStarting(true);
    try {
      const session = await store.get(sessionId);
      if (!session || session.mode !== "chat") return false;
      const lastTurn = resolveRevisableLastTurn(session.messages, "chat");
      if (
        !lastTurn
        || lastTurn.userMessageId !== expectedUserMessageId
        || lastTurn.assistantMessageId !== expectedAssistantMessageId
      ) return false;

      const nextContent = editedContent === undefined ? undefined : editedContent.trim();
      if (editedContent !== undefined && !nextContent) return false;
      const userIndex = session.messages.length - 2;
      const previousUserMessage = session.messages[userIndex];
      const nextUserMessage: ChatMessage = nextContent === undefined
        ? previousUserMessage
        : {
            ...previousUserMessage,
            content: nextContent,
            at: Date.now(),
          };
      // 编辑/重新生成只把回退元数据交给主进程轨迹；这里构造临时内存视图，
      // 不再通过旧正式消息写接口改写持久化 messages。
      const truncatedSession: ChatSession = {
        ...session,
        messages: [...session.messages.slice(0, userIndex), nextUserMessage],
      };

      activeEarlyTtsRef.current?.queue.cancel();
      activeEarlyTtsRef.current = null;
      stopTtsPlayback();
      const assistantId = crypto.randomUUID();
      replaceSessionMessages(sessionId, [
        ...toUiMessages(truncatedSession),
        {
          id: assistantId,
          role: "assistant",
          content: "",
          loading: true,
          waitingForFirstEvent: true,
          streaming: false,
          responseStarted: false,
        },
      ]);
      void runModel({
        targetMode: "chat",
        sessionId,
        userMessageId: nextUserMessage.id,
        assistantId,
        session: truncatedSession,
        attachments: (nextUserMessage.attachments ?? []).map((attachment) => ({ ...attachment })),
        visibleContent: nextUserMessage.content,
        // 轨迹回退锚点：主进程据此写 turn_rewind（edit=replace_user / regenerate=keep_user）
        transcriptRewind: { anchorUserTurnId: expectedUserMessageId, expectedAssistantMessageId, disposition },
      });
      return true;
    } catch (error) {
      console.error("[Cyrene React] 重建最后一轮对话失败:", error);
      return false;
    } finally {
      lastTurnRevisionStartingRef.current = false;
      setLastTurnRevisionStarting(false);
    }
  }

  async function editLastChatUserMessageImpl(messageId: string, content: string): Promise<boolean> {
    const sessionId = activeSessionIdsRef.current.chat;
    const lastTurn = resolveRevisableLastTurn(sessionId ? (messagesBySessionRef.current[sessionId] ?? []) : [], "chat");
    if (!lastTurn || lastTurn.userMessageId !== messageId) return false;
    return restartLastChatTurn(lastTurn.userMessageId, lastTurn.assistantMessageId, "replace_user", content);
  }

  async function regenerateLastChatResponseImpl(
    userMessageId: string,
    assistantMessageId: string,
  ): Promise<boolean> {
    return restartLastChatTurn(userMessageId, assistantMessageId, "keep_user");
  }

  // 阶段 1B：编辑/重新生成回调稳定化（同 navActionsRef 模式）——ChatMessageList 的 roles
  // 依赖这两个引用，每次渲染新建会连锁重建 roles（全部气泡重渲染）。实现走 ref 取最新闭包。
  const lastTurnActionsRef = useRef({
    editLastChatUserMessage: editLastChatUserMessageImpl,
    regenerateLastChatResponse: regenerateLastChatResponseImpl,
  });
  lastTurnActionsRef.current = {
    editLastChatUserMessage: editLastChatUserMessageImpl,
    regenerateLastChatResponse: regenerateLastChatResponseImpl,
  };
  const editLastChatUserMessage = useCallback(
    async (messageId: string, content: string): Promise<boolean> =>
      lastTurnActionsRef.current.editLastChatUserMessage(messageId, content),
    [],
  );
  const regenerateLastChatResponse = useCallback(
    async (userMessageId: string, assistantMessageId: string): Promise<boolean> =>
      lastTurnActionsRef.current.regenerateLastChatResponse(userMessageId, assistantMessageId),
    [],
  );

  async function ensureSession(targetMode: ConversationMode, tail: SubmissionTail): Promise<string | undefined> {
    // 已有会话在按 Enter 时冻结，欢迎页提交始终创建自己的会话。
    const store = chatStore();
    if (!store) throw new Error(t("chatPage.errorChatStoreUnavailable"));
    const { workspace: pendingWorkspace, selectionGeneration } = tail;
    const session = await store.create({
      identityId: null,
      mode: targetMode,
      title:
        targetMode === "work" || targetMode === "code" || pendingWorkspace
          ? t("chatPage.newTaskTitle")
          : t("chatPage.newChatTitle"),
    });
    // 绑定、刷新和读取会话期间欢迎页仍可切换模型。激活前按档案、模型的顺序提交同次新建的最新选择。
    const prepareModels = async (current: ChatSession) => {
      const pending = tail.models;
      // 只记录本次创建已写入的值，不消费用户选择。任一步失败后，重试仍需完整应用档案和模型。
      const applied: WelcomeModels = {};
      while (pending) {
        const { profileId, model: pendingSessionModel } = pending;
        // 重新选择同一档案也会清除先前指定的模型。
        if (profileId && (profileId !== applied.profileId || (applied.model && !pendingSessionModel))) {
          const updated = await store.setModelProfile(session.id, profileId);
          if (!updated) throw new Error(t("chatPage.errorModelRequestFailed"));
          current = updated;
          applied.profileId = profileId;
          applied.model = undefined;
        } else if (pendingSessionModel && pendingSessionModel !== applied.model) {
          const result = await store.setSessionModel(session.id, pendingSessionModel);
          if (!result.ok) throw new Error(result.error);
          current = result.session;
          applied.model = pendingSessionModel;
        } else break;
      }
      return current;
    };
    // 只绑定本次创建的会话。先完成绑定，再由选中的会话回读目录名，避免迟到回执覆盖其他会话。
    const workspaceResult = pendingWorkspace && await store.setWorkspace(session.id, pendingWorkspace.path);
    await refreshSessions(targetMode, false);
    // 再次新建时欢迎页的 scopeKey 不变，必须以按下发送时的选择代次为准。
    if (activeScopeRef.current === scopeKey && selectionGeneration === sessionSelectionGeneration.current) {
      await selectSession(session.id, targetMode, prepareModels);
    } else {
      await prepareModels(session);
    }
    if (creatingModels.current[targetMode] === tail.models) detachWelcomeModels(targetMode);
    // 读取新会话期间追加的消息仍属于这次新建。切走时只清理本次选择。
    if (pendingWorkspace) {
      setPendingWorkspaceByMode((current) => current[targetMode] === pendingWorkspace
        ? { ...current, [targetMode]: undefined }
        : current);
    }
    if (pendingWorkspace && !workspaceResult?.ok) {
      // 最近项目或继承的目录可能已被移动或删除，提示重选并阻止入队。
      await feedback.alert({
        tone: "error",
        title: t("chatPage.setWorkspaceFailedTitle"),
        message: t("chatPage.setWorkspaceFailed", {
          error: isShellCompletionSettlementPending(workspaceResult?.error) ? t("chatPage.backgroundSettlementPending") : workspaceResult?.error ?? t("chatPage.unknownError"),
        }),
      });
      return;
    }
    if (targetMode === "learn" && workspaceResult?.isEmpty) {
      // 新会话已激活，等待状态和停止操作要跟随它。此时追加的消息也必须排在本次初始化之后。
      const draft = submissions.current.get(tail.draftId);
      const latest = submissionTails.current.get(scopeKey);
      const hasNext = latest && latest !== tail && latest.models === tail.models;
      if (draft?.stop.requested && !hasNext) return session.id;
      if (draft) updateSubmittingDraft(tail.draftId, { ...draft, scope: session.id });
      if (latest && latest.models === tail.models) {
        submissionTails.current.set(session.id, latest);
        void latest.committed.then(() => {
          if (submissionTails.current.get(session.id) === latest) submissionTails.current.delete(session.id);
        });
      }
      const confirmed = await feedback.confirm({
        title: t("chatPage.learnStructureConfirmTitle"),
        message: t("chatPage.emptyDirLearnStructureConfirm"),
        confirmText: t("common.confirm"),
      });
      if (confirmed && (!draft?.stop.requested || hasNext)) await initVaultStructure(session.id, { confirm: false });
    }
    return session.id;
  }



  async function initVaultStructure(sessionId: string, options?: { confirm?: boolean }) {
    const store = chatStore();
    if (!store) return;
    // 结构学习会在工作区写入文件：覆盖性选择，需确认后执行
    const confirmed = options?.confirm === false || await feedback.confirm({
      title: t("chatPage.learnStructureConfirmTitle"),
      message: t("chatPage.learnStructureConfirm"),
      confirmText: t("common.confirm"),
    });
    if (!confirmed) return;
    const result = await store.initLearnWorkspace(sessionId);
    if (!result.ok) {
      // 长操作失败：错误详情需阅读，用单按钮错误弹窗
      await feedback.alert({
        tone: "error",
        title: t("chatPage.learnStructureFailedTitle"),
        message: t("chatPage.learnStructureFailed", { error: result.error ?? t("chatPage.unknownError") }),
      });
    } else {
      const created = result.created?.length ?? 0;
      const skipped = result.skipped?.length ?? 0;
      // 普通成功反馈：非阻塞轻提示
      feedback.notice({
        tone: "success",
        message: skipped > 0
          ? t("chatPage.learnStructureCreatedWithSkipped", { created, skipped })
          : t("chatPage.learnStructureCreated", { created }),
      });
    }
  }

  // 把选定的工作区落到当前模式：有会话立即绑定，无会话暂存到首条消息一起绑定。
  // 系统文件夹选择框与"最近项目"下拉共用这条落地路径。
  async function applyWorkspaceSelection(
    targetMode: ConversationMode,
    workspace: { path: string; displayName: string },
    request = ++workspaceSelectionRequest.current,
  ) {
    if (targetMode === "chat") return;
    const store = chatStore();
    if (!store) return;

    // 目录选择属于点击时的会话或欢迎页，异步返回时不得改绑后来选中的会话。
    const activeId = activeSessionId;
    const isCurrent = () => request === workspaceSelectionRequest.current && activeScopeRef.current === scopeKey;
    // 选中即验证：最近项目下拉是打开时的快照，目录可能在选中前已被移走；
    // 失效路径不得显示为已选上，直接提示重选（发送时的 setWorkspace 会再兜底验证一次）
    const validated = await store.validateWorkspacePath(workspace.path);
    if (!isCurrent()) return;
    if (!validated?.ok) {
      await feedback.alert({
        tone: "error",
        title: t("chatPage.setWorkspaceFailedTitle"),
        message: t("chatPage.setWorkspaceFailed", {
          error: validated?.error ?? t("chatPage.unknownError"),
        }),
      });
      return;
    }

    // 引用可能已过期（例如会话已在侧边栏被删除），绑定前先确认存在；
    // 已不存在就清掉残留引用，按"无会话"走暂存路径，避免报"session not found"。
    const activeSession = activeId ? await store.get(activeId) : null;
    if (!isCurrent()) return;
    if (activeId && !activeSession) {
      setActiveSessionIds((current) => {
        const next = { ...current };
        delete next[targetMode];
        activeSessionIdsRef.current = next;
        return next;
      });
    }
    if (activeSession && activeId) {
      // 同一会话只允许一次写入；已经绑定时直接用回读值同步界面。
      if (bindingSessions.current.has(activeId)) return;
      const existing = activeSession.workspaceBinding;
      bindingSessions.current.add(activeId);
      const result = existing
        ? { ok: true, binding: existing }
        : await store.setWorkspace(activeId, workspace.path).finally(() => bindingSessions.current.delete(activeId));
      if (existing) bindingSessions.current.delete(activeId);
      if (activeScopeRef.current !== scopeKey) return;
      if (!result.ok) {
        // 长操作失败：错误详情需阅读，用单按钮错误弹窗
        await feedback.alert({
          tone: "error",
          title: t("chatPage.setWorkspaceFailedTitle"),
          message: t("chatPage.setWorkspaceFailed", { error: isShellCompletionSettlementPending(result.error) ? t("chatPage.backgroundSettlementPending") : result.error ?? t("chatPage.unknownError") }),
        });
        return;
      }
      if (result.binding) {
        setActiveSession((current) => current?.id === activeId ? { ...current, workspaceBinding: result.binding } : current);
      }
      setWorkspaceNames((current) => bindWorkspaceName(current, targetMode, result.binding?.displayName ?? workspace.displayName));
      // Learn 模式：空目录询问是否初始化通用学习结构
      if (targetMode === "learn" && result.isEmpty) {
        const confirmed = await feedback.confirm({
          title: t("chatPage.learnStructureConfirmTitle"),
          message: t("chatPage.emptyDirLearnStructureConfirm"),
          confirmText: t("common.confirm"),
        });
        if (confirmed) {
          await initVaultStructure(activeId, { confirm: false });
        }
      }
      await refreshSessions(targetMode, false);
    } else {
      // 还没有发送第一条消息、未创建 session，先暂存工作区，发消息时一起绑定。
      setWorkspaceNames((current) => ({ ...current, [targetMode]: workspace.displayName }));
      setPendingWorkspaceByMode((current) => ({ ...current, [targetMode]: workspace }));
    }
  }

  async function chooseWorkspace() {
    const targetMode = mode;
    if (targetMode === "chat") return;
    const store = chatStore();
    if (!store) return;
    const request = ++workspaceSelectionRequest.current;
    const picked = await store.pickWorkspaceFolder();
    if (!picked.ok || !picked.path || request !== workspaceSelectionRequest.current) return;
    await applyWorkspaceSelection(targetMode, {
      path: picked.path,
      displayName: picked.displayName ?? t("chatPage.defaultWorkspaceName"),
    }, request);
  }

  // 打开工作文件夹下拉时刷新最近项目列表
  const loadRecentProjects = useCallback(async () => {
    const store = chatStore();
    if (!store) return;
    try {
      setRecentProjects(await store.listRecentProjects());
    } catch {
      // 读不到就维持现有列表，不影响选择流程
    }
  }, []);

  // 进入可绑定工作区的模式时预取最近项目：
  // 列表为空时按钮不渲染下拉，下拉懒加载永远不会被触发，
  // 必须主动拉一次让主进程完成"存量会话回填"，按钮才有内容可展示。
  useEffect(() => {
    if (mode === "chat") return;
    void loadRecentProjects();
  }, [mode, loadRecentProjects]);

  // 从"最近项目"下拉直接选定历史项目，跳过系统文件夹选择框
  async function selectRecentProject(projectPath: string) {
    const folderName = projectPath.split(/[\\/]/).filter(Boolean).pop() ?? projectPath;
    await applyWorkspaceSelection(mode, { path: projectPath, displayName: folderName });
  }

  async function createNewTask() {
    const targetMode = mode;
    const store = chatStore();
    if (!store) return;

    // 点“新建”不真正创建 session，只清空当前模式的状态并回到欢迎页。
    // 工作区保留：如果当前 session 已绑定项目，新任务继续在该项目下创建；
    // 否则沿用之前通过 chooseWorkspace 选好的待绑定目录。
    const generation = ++sessionSelectionGeneration.current;
    const activeId = activeSessionIdsRef.current[targetMode];
    const workspaceRequest = ++workspaceSelectionRequest.current;
    const request = { mode: targetMode, generation };
    pendingNewChat.current = request;
    let activeSession: ChatSession | null | undefined;
    try {
      activeSession = activeId ? await store.get(activeId) : null;
    } finally {
      if (pendingNewChat.current === request) pendingNewChat.current = null;
    }
    if (generation !== sessionSelectionGeneration.current || targetMode !== activeModeRef.current) return;
    if (workspaceRequest !== workspaceSelectionRequest.current) return;
    newChatModes.current.add(targetMode);
    syncSessionUrl(null);
    detachWelcomeModels(targetMode);
    const inheritedWorkspace = activeSession?.workspaceBinding?.workspaceRoot
      ? {
          path: activeSession.workspaceBinding.workspaceRoot,
          displayName: activeSession.workspaceBinding.displayName,
        }
      : pendingWorkspaceByMode[targetMode];

    void store.setActiveSession(null, targetMode);
    setActiveSessionIds((current) => {
      const next = { ...current };
      delete next[targetMode];
      activeSessionIdsRef.current = next;
      return next;
    });
    setDrafts((current) => {
      const next = { ...current };
      delete next[`mode:${targetMode}`];
      return next;
    });
    deleteScopeAttachments(`mode:${targetMode}`);
    setPendingWorkspaceByMode((current) => {
      const next = { ...current };
      if (inheritedWorkspace) {
        next[targetMode] = { ...inheritedWorkspace };
      } else {
        delete next[targetMode];
      }
      return next;
    });
    setWorkspaceNames((current) => {
      const next = { ...current };
      if (!inheritedWorkspace) {
        delete next[targetMode];
      }
      return next;
    });
    setActivePanel(null);
  }

  async function handleRenameSession(sessionId: string, newTitle: string) {
    const store = chatStore();
    if (!store?.rename) return;
    const title = newTitle.trim();
    if (!title) return;
    await store.rename(sessionId, title);
    await refreshSessionsRef.current(mode, false);
  }

  async function handleDeleteSession(sessionId: string) {
    const store = chatStore();
    if (!store) return;
    try {
      const ok = await store.delete(sessionId);
      if (!ok) return;
    } catch (error) {
      if (!isShellCompletionSettlementPending(error)) throw error;
      await feedback.alert({ tone: "error", title: t("chatPage.backgroundSettlementTitle"), message: t("chatPage.backgroundSettlementPending") });
      return;
    }
    await refreshSessionsRef.current(mode, true);
  }

  async function handleTogglePinSession(sessionId: string, pinned: boolean) {
    const store = chatStore();
    if (!store?.setPinned) return;
    await store.setPinned(sessionId, pinned);
    await refreshSessionsRef.current(mode, false);
  }


  function updateSubmittingDraft(id: string, value?: SubmittingDraft) {
    if (value) submissions.current.set(id, value);
    else submissions.current.delete(id);
    setSubmittingDrafts([...submissions.current.values()]);
  }

  async function sendMessage(content: string) {
    const parsedMessage = parseComposerMessage(mode, content);
    if (!parsedMessage.rawContent) return;
    // 回执前保留草稿；连按 Enter 只提交同一份草稿一次。
    if ([...submissions.current.values()].some((other) =>
      !other.committedId && other.scope === scopeKey && other.content === content &&
      other.attachments.length === attachments.length && other.attachments.every((item, i) => item === attachments[i])
    )) return;
    const id = crypto.randomUUID();
    const submission: SubmittingDraft = { scope: scopeKey, content, attachments, stop: { requested: false } };
    updateSubmittingDraft(id, submission);
    // 只串行等待持久入队，依赖等待与模型运行不占用后续提交的位置。
    const previous = submissionTails.current.get(scopeKey);
    let release!: () => void;
    const committed = new Promise<void>(resolve => { release = resolve; });
    const tail: SubmissionTail = {
      draftId: id,
      committed,
      selectionGeneration: sessionSelectionGeneration.current,
      workspace: activeSessionId ? undefined : pendingWorkspaceByMode[mode],
      models: activeSessionId ? undefined : (creatingModels.current[mode] ??= {
        profileId: pendingModelProfileByMode[mode], model: pendingSessionModelByMode[mode],
      }),
    };
    submissionTails.current.set(scopeKey, tail);
    try {
      await previous?.committed;
      // 每次新建都有独立的模型选择对象；没有工作区的欢迎页同样复用本次创建。
      if (tail.models && previous?.models === tail.models) tail.creation = previous.creation;
      await enqueueAndConsumeDraft(id, submission, parsedMessage, release, tail);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      feedback.notice({ tone: "error", message: submissions.current.get(id)?.committedId
        ? detail : t("chatPage.errorEnqueueFailed", { error: detail }) });
    } finally {
      release();
      if (submissionTails.current.get(scopeKey) === tail) submissionTails.current.delete(scopeKey);
      updateSubmittingDraft(id);
    }
  }

  async function enqueueAndConsumeDraft(
    userMessageId: string, submission: SubmittingDraft, parsedMessage: ReturnType<typeof parseComposerMessage>, release: () => void,
    tail: SubmissionTail,
  ) {
    const { content } = submission;
    // 提前反馈仅用于显示，模型变更、会话准备、入队成功仍是派发前置条件。
    await modelSwitcher.barrier();
    if (submission.stop.requested) return;
    const message = parsedMessage.rawContent;
    if (!activeSessionId || !activeRunsBySession.current[activeSessionId]) {
      activeEarlyTtsRef.current?.queue.cancel();
      activeEarlyTtsRef.current = null;
    }
    const userSticker = parsedMessage.userSticker;
    const visibleMessage = parsedMessage.visibleContent;
    const attachmentsForMessage = submission.attachments.map((attachment) => ({ ...attachment }));
    const targetMode = mode;
    const sessionId = activeSessionId ?? await (tail.creation ??= ensureSession(targetMode, tail));
    if (!sessionId) return;
    if (submission.scope !== sessionId) {
      submission = { ...submission, scope: sessionId };
      updateSubmittingDraft(userMessageId, submission);
    }

    // 统一走主进程权威队列：只有入队确认成功后才清草稿和附件（失败保留并提示）。
    // 会话忙时留在队列等 run 结束消费；空闲时立即认领派发——
    // 发送瞬间的并发由主进程 claim 原子性与 SESSION_RUN_ACTIVE 守卫兜底。
    // 入队失败/异常时流程内部复用原稳定标识，重试靠主进程幂等去重不产生重复消息。
    if (submission.stop.requested) return;
    const enqueued = await queueFlow.enqueue(sessionId, targetMode, {
      id: userMessageId,
      rawContent: message,
      visibleContent: visibleMessage,
      attachments: attachmentsForMessage,
      userSticker,
      onEnqueuing: (id) => { submission.stop.sessionId = sessionId; submission.stop.pendingId = id; },
      onCommitted: (committedId) => { updateSubmittingDraft(userMessageId, { ...submission, committedId }); release(); },
    });
    if (!enqueued) return;
    if (submission.stop.requested) {
      await stopPendingTurn(sessionId, submission.stop.pendingId!);
      return;
    }
    // 请求期间用户继续输入时不清掉新内容：仅当草稿仍是发送时的文本才清空；
    // 附件同样只清随消息发送的那些（空快照不清任何附件），期间新加的保留
    setDrafts((current) => (current[scopeKey] === content ? { ...current, [scopeKey]: "" } : current));
    clearScopeAttachments(attachmentsForMessage);
    await queueFlow.consume(targetMode, sessionId);
  }

  /**
   * 外部（语音输入租约）向指定会话提交文本：
   * - 使用提交请求冻结的会话与模式，不读取当前页面状态；
   * - 不清空用户正在编辑的草稿、附件和输入框；
   * - 与手动发送走同一持久队列：入队确认成功（消息已落盘）才返回成功，
   *   绝不能只进页面内存就回执；空闲时随即认领派发，模型运行后台继续。
   */
  async function submitTextToSession(input: {
    sessionId: string;
    mode: ConversationMode;
    text: string;
  }): Promise<{ ok: true } | { ok: false; error: { code: string; message: string } }> {
    const text = input.text.trim();
    if (!text) {
      return { ok: false, error: { code: "E_INVALID_ARGUMENT", message: "提交文本不能为空" } };
    }
    const store = chatStore();
    if (!store) {
      return { ok: false, error: { code: "E_INTERNAL", message: "会话存储不可用" } };
    }
    const session = await store.get(input.sessionId);
    if (!session) {
      return { ok: false, error: { code: "E_NOT_FOUND", message: "会话已删除" } };
    }
    if (session.mode !== input.mode) {
      return { ok: false, error: { code: "E_INVALID_ARGUMENT", message: "会话模式不匹配" } };
    }
    // 入队失败不弹窗（外部提交场景）：错误码回传给语音调用方；
    // 同样走流程的失败标识缓存——外部重试同文本也复用原稳定标识
    const enqueued = await queueFlow.enqueue(
      input.sessionId,
      input.mode,
      {
        id: crypto.randomUUID(),
        rawContent: text,
        visibleContent: text,
        attachments: [],
      },
      false,
    );
    if (!enqueued) {
      return { ok: false, error: { code: "E_INTERNAL", message: "消息入队失败" } };
    }
    // 空闲时立即消费派发（忙时等 run 结束的 onRunFinished）；不等待模型回答
    void queueFlow.consume(input.mode, input.sessionId);
    return { ok: true };
  }

  async function queueLearnExamGrading(conversationId: string, examId: string) {
    const result = await submitTextToSession({
      sessionId: conversationId,
      mode: "learn",
      text: `请批改我刚刚提交的试卷（试卷编号：${examId}）。先调用 learn_exam_get_submission 获取冻结的试卷与作答，再按试卷中的评分标准逐题批改，最后调用 learn_exam_save_grading 保存评分结果。`,
    });
    if (!result.ok) console.warn("[LearnExam] 批改请求入队失败:", result.error.message);
  }

  async function stopPendingTurn(sessionId: string, messageId: string) {
    const result = await chatStore()?.pendingRemove(sessionId, messageId);
    if (!result?.ok) {
      feedback.notice({ tone: "error", message: t("chatPage.errorQueueRemoveFailed", { error: result?.error ?? t("chatPage.unknownError") }) });
      return;
    }
    if (!result.removed) await aguiApi()?.cancel({ sessionId, messageId });
    await queueFlow.syncProjection(sessionId);
    await queueFlow.consume(mode, sessionId);
  }

  async function cancelCurrentRun() {
    const sessionId = activeSessionId;
    const activeRun = sessionId ? activeRunsBySession.current[sessionId] : undefined;
    if (!sessionId || !activeRun) {
      if (sessionId && waitingHead) {
        await stopPendingTurn(sessionId, waitingHead.id);
      } else {
        const draft = localDrafts.find(item => !item.committedId);
        if (draft) {
          draft.stop.requested = true;
          if (draft.stop.sessionId && draft.stop.pendingId) await stopPendingTurn(draft.stop.sessionId, draft.stop.pendingId);
        }
      }
      return;
    }
    updateMessage(activeRun.mode, activeRun.assistantId, {
      streaming: false,
      loading: false,
      waitingForFirstEvent: false,
      responseStarted: false,
    });
    if (!activeRun.runId) {
      cancelRequestedTurnsRef.current.add(activeRun.assistantId);
      // ack 前使用已知的助手轮次标识，避免误停其他会话。
      await aguiApi()?.cancel({ sessionId, assistantTurnId: activeRun.assistantId });
      return;
    }
    await aguiApi()?.cancel(activeRun.runId);
  }

  /** 修改待发文字：保留原条目的附件快照，只更新解析后的正文与表情标记。 */
  async function editQueuedMessage(
    sessionId: string,
    targetMode: ConversationMode,
    id: string,
    content: string,
  ) {
    const parsedMessage = parseComposerMessage(targetMode, content);
    if (!parsedMessage.rawContent) return false;
    return queueFlow.editMessage(sessionId, id, {
      rawContent: parsedMessage.rawContent,
      visibleContent: parsedMessage.visibleContent,
      userSticker: parsedMessage.userSticker,
    });
  }

  /** 运行和依赖等待期间共用提交去重、顺序与持久回执。 */
  async function queueCurrentDraft(value: string) {
    await sendMessage(value);
  }

  const isCurrentScopeRunning = Boolean(activeSessionId && activeRunsBySession.current[activeSessionId]);
  const localDrafts = submittingDrafts.filter((submission) => submission.scope === scopeKey);
  const head = activeSessionId ? pendingQueueBySession[activeSessionId]?.[0] : undefined;
  const waitingHead = !isCurrentScopeRunning && activeSessionId && head &&
    (waitingClaims.has(activeSessionId) || localDrafts.some((item) => item.committedId === head.id)) ? head : undefined;
  const currentPendingQueue = activeSessionId
    ? (pendingQueueBySession[activeSessionId] ?? []).filter((item) => item.adjustAcceptedAt === undefined
      && (item.id !== waitingHead?.id || waitingClaims.has(activeSessionId))).map((item) => ({
      id: item.id,
      content: item.visibleContent || item.rawContent,
      attachmentCount: item.attachments?.length,
    }))
    : [];
  const showLocalWait = !isCurrentScopeRunning && localDrafts.some((item) => !item.committedId);
  // 草稿确认前只显示等待动画；用户气泡和队首顺序均来自持久队列。
  const visibleMessages: ChatMessageItem[] = waitingHead || showLocalWait ? [...messages] : messages;
  if (waitingHead && !messages.some((item) => item.id === waitingHead.id)) {
    visibleMessages.push({
      id: waitingHead.id, role: "user", content: waitingHead.visibleContent, sticker: waitingHead.userSticker,
      attachments: waitingHead.attachments?.map((attachment) => ({ ...attachment, status: "pending" as const })),
    });
  }
  if (waitingHead || showLocalWait) {
    visibleMessages.push({ id: `waiting-${scopeKey}`, role: "assistant", content: "", loading: true, waitingForFirstEvent: true });
  }
  const hasMessages = visibleMessages.length > 0;
  // 上下文容量圆环：session 级快照优先（手动压缩等不产生新消息的操作也即时刷新），
  // 消息级快照兜底兼容旧数据；无快照不渲染。
  const latestContextUsage = (activeSessionId ? sessionContextUsageBySession[activeSessionId] : undefined)
    ?? messages.findLast((message) => message.contextUsage)?.contextUsage;
  const activePlan = mode === "code" && activeSessionId ? planReviewBySession[activeSessionId] : null;

  // ── 右侧面板标签管理 ──
  // 会话隔离：切换会话时清空工作区相关标签，避免把 A 会话的文件带进 B 会话
  useEffect(() => {
    setDiffTabs([]);
    setTaskTabs([]);
    setFileTabs([]);
    setFilesTabOpen(false);
    setActiveTabId(null);
  }, [activeSessionId]);

  /** 打开/激活一个 diff 标签：同 runId + 文件路径已存在则仅激活，不重复开 */
  // 阶段 1B：useCallback 稳定引用——作为 onOpenReviewInspector 进 roles 依赖，每次渲染新建会连锁重建 roles
  const openDiffTab = useCallback((runId: string, fileIndex: number, filePath: string) => {
    const id = `diff:${runId}:${filePath || `#${fileIndex}`}`;
    setDiffTabs((tabs) =>
      tabs.some((tab) => tab.id === id) ? tabs : [...tabs, { id, runId, fileIndex, filePath }],
    );
    // 点开 diff 时自动带出文件树标签（会话已绑定工作区才有意义）
    if (activeSession?.workspaceBinding) setFilesTabOpen(true);
    setActiveTabId(id);
  }, [activeSession?.workspaceBinding]);

  const openTaskInspector = useCallback((delegation: TaskDelegationDisplayRecord) => {
    const id = `task:${delegation.taskId}`;
    setTaskTabs((tabs) => tabs.some((tab) => tab.id === id)
      ? tabs
      : [...tabs, {
          id,
          taskId: delegation.taskId,
          description: delegation.description,
          nickname: delegation.nickname,
          assetFileName: delegation.assetFileName,
        }]);
    setActiveTabId(id);
  }, []);

  /** 打开/激活文件树标签 */
  const openFilesTab = () => {
    setFilesTabOpen(true);
    setActiveTabId("files");
  };

  const openBrowserTab = () => {
    setBrowserTabOpen(true);
    setActiveTabId("browser");
  };

  useEffect(() => window.browserPanel?.onOpenForControl(() => {
    setBrowserTabOpen(true);
    setActiveTabId("browser");
  }), []);

  const openWebLink = useCallback(async (url: string, destination: "cyrene" | "external") => {
    if (destination === "external") {
      await window.system?.openExternal(url);
      return;
    }
    setBrowserTabOpen(true);
    setActiveTabId("browser");
    const browser = window.browserPanel;
    if (!browser) return;
    await browser.openInNewTab(url);
  }, []);

  /** 收起右侧面板：关闭全部标签（再次点击开关可重新展开文件树） */
  const collapseInspector = () => {
    setPreview(null);
    setFilesTabOpen(false);
    setBrowserTabOpen(false);
    setFileTabs([]);
    setDiffTabs([]);
    setTaskTabs([]);
    setPlanDrawerOpen(false);
    setActiveTabId(null);
  };

  /** 打开/激活一个文件预览标签：同路径只激活不重开；带行号时更新定位并触发滚动 */
  const fileLineSeqRef = useRef(0);
  // 阶段 1B：useCallback 稳定引用——进 fileLinkEnv 依赖，防止 FileLink 消费者全量更新
  const openFileTab = useCallback((relPath: string, line?: number) => {
    const id = `file:${relPath}`;
    setFileTabs((tabs) => {
      const existing = tabs.some((tab) => tab.id === id);
      if (!existing) {
        return [...tabs, line === undefined ? { id, relPath } : { id, relPath, line, lineSeq: ++fileLineSeqRef.current }];
      }
      // 已打开：带行号则更新定位（lineSeq 变化触发预览重新滚动），不带则清除定位
      return tabs.map((tab) =>
        tab.id === id
          ? line === undefined
            ? { ...tab, line: undefined, lineSeq: undefined }
            : { ...tab, line, lineSeq: ++fileLineSeqRef.current }
          : tab,
      );
    });
    // 文件预览与 diff 一样：打开时自动带出文件树标签
    if (activeSession?.workspaceBinding) setFilesTabOpen(true);
    setActiveTabId(id);
  }, [activeSession?.workspaceBinding]);

  /** 计划标签 ID：会话内唯一（计划内容始终跟随当前会话） */
  const planTabId = `plan:${activeSessionId ?? "session"}`;

  /** 右侧面板标签固定顺序：图片/图表预览 → 浏览器 → 文件树 → 文件预览 → Diff → 子任务 → 计划 */
  const inspectorTabIds = [
    ...(preview ? ["preview"] : []),
    ...(browserTabOpen ? ["browser"] : []),
    ...(filesTabOpen ? ["files"] : []),
    ...fileTabs.map((tab) => tab.id),
    ...diffTabs.map((tab) => tab.id),
    ...taskTabs.map((tab) => tab.id),
    ...((activePlan !== null && planDrawerOpen) ? [planTabId] : []),
  ];

  /**
   * 文件树标签是否被钉住：面板里还有 diff / 文件预览 / 计划标签时，
   * 文件树不可关闭（chip 无 ×、右上角关闭按钮对它无效），
   * 只剩它一个时恢复可关——关掉即收起整个面板。
   */
  const filesTabPinned = filesTabOpen
    && (fileTabs.length > 0 || diffTabs.length > 0 || taskTabs.length > 0 || (activePlan !== null && planDrawerOpen));

  /** 关闭右侧面板标签：活动标签关闭后回退到相邻标签（优先左侧） */
  const closeInspectorTab = (id: string) => {
    const index = inspectorTabIds.indexOf(id);
    if (index < 0) return;
    // 钉住的文件树标签：关闭请求降级为激活它
    if (id === "files" && filesTabPinned) {
      setActiveTabId("files");
      return;
    }
    const remaining = inspectorTabIds.filter((tabId) => tabId !== id);
    if (id === "preview") {
      setPreview(null);
    } else if (id === "files") {
      setFilesTabOpen(false);
    } else if (id === "browser") {
      setBrowserTabOpen(false);
    } else if (id.startsWith("file:")) {
      setFileTabs((tabs) => tabs.filter((tab) => tab.id !== id));
    } else if (id.startsWith("plan:")) {
      setPlanDrawerOpen(false);
    } else if (id.startsWith("task:")) {
      setTaskTabs((tabs) => tabs.filter((tab) => tab.id !== id));
    } else {
      setDiffTabs((tabs) => tabs.filter((tab) => tab.id !== id));
    }
    if (activeTabId === id) {
      const returnToPreviewOrigin = id === "preview" && remaining.includes(previewReturnTab.current ?? "");
      setActiveTabId(returnToPreviewOrigin
        ? previewReturnTab.current
        : remaining[index - 1] ?? remaining[index] ?? null);
    }
  };

  // ── 阶段 1A：导航 props 引用稳定化 ──
  // 下方 6 个动作函数读取大量页面状态、内部调用链每次渲染都产生新引用，
  // 属"需读最新状态且引用不能变"的场景：用 ref 转发当次渲染的最新实现，
  // 外层回调引用恒定，配合 React.memo 让导航/侧栏子树在流式期间保持命中。
  const navActionsRef = useRef<NavActions>({
    createNewTask: () => Promise.resolve(),
    openSidebarSession: () => Promise.resolve(false),
    selectSession: () => Promise.resolve(false),
    handleRenameSession: () => Promise.resolve(),
    handleDeleteSession: () => Promise.resolve(),
    handleTogglePinSession: () => Promise.resolve(),
    openProject: () => undefined,
  });
  // 渲染期同步最新实现（函数声明在组件体内提升，此处可安全引用）
  navActionsRef.current = {
    createNewTask,
    openSidebarSession: (id) => openSessionById(id, "sidebar"),
    selectSession,
    handleRenameSession,
    handleDeleteSession,
    handleTogglePinSession,
    openProject: (workspaceRoot) => {
      void chatStore()?.openWorkspace(workspaceRoot).then((result) => {
        // 简短失败反馈：非阻塞错误轻提示
        if (!result.ok) feedback.notice({ tone: "error", message: t("chatPage.openProjectFolderFailed", { error: result.error ?? t("chatPage.unknownError") }) });
      });
    },
  };

  const navToggleCollapsed = useCallback(() => {
    pageRef.current?.classList.toggle("is-collapsed");
  }, []);
  const navModeChange = useCallback((nextMode: string) => {
    if (!isConversationMode(nextMode) || nextMode === activeModeRef.current) return;
    ++sidebarSelectionRequest.current;
    ++sessionSelectionGeneration.current;
    syncSessionUrl(null);
    setMode(nextMode);
  }, []);
  const navNewTask = useCallback(() => {
    ++sidebarSelectionRequest.current;
    void navActionsRef.current.createNewTask();
  }, []);
  const navTogglePanel = useCallback((panel: ChatPagePanel) => {
    setActivePanel((current) => current === panel ? null : panel);
  }, []);
  const navSelectSession = useCallback((sessionId: string, targetMode?: ConversationMode) => {
    setActivePanel(null);
    const requestId = ++sidebarSelectionRequest.current;
    // 先读回指定会话再切模式，避免列表刷新抢先选中该模式的最新会话。
    if (targetMode && targetMode !== activeModeRef.current) {
      void navActionsRef.current.openSidebarSession(sessionId).catch((error) => {
        console.error("[ChatPage] Failed to open sidebar session:", error);
      });
      return;
    }
    void navActionsRef.current.selectSession(sessionId, activeModeRef.current).then((selected) => {
      if (selected && sidebarSelectionRequest.current === requestId) syncSessionUrl(null);
    });
  }, []);
  const navOpenProject = useCallback((workspaceRoot: string) => {
    navActionsRef.current.openProject(workspaceRoot);
  }, []);
  const navRenameSession = useCallback((sessionId: string, newTitle: string) => {
    void navActionsRef.current.handleRenameSession(sessionId, newTitle);
  }, []);
  const navDeleteSession = useCallback((sessionId: string) => {
    void navActionsRef.current.handleDeleteSession(sessionId);
  }, []);
  const navTogglePinSession = useCallback((sessionId: string, pinned: boolean) => {
    void navActionsRef.current.handleTogglePinSession(sessionId, pinned);
  }, []);
  const navMinimize = useCallback(() => window.chat?.minimize(), []);
  const navMaximize = useCallback(() => window.chat?.toggleMaximize(), []);
  const navCloseWindow = useCallback(() => window.chat?.close(), []);
  const navOpenSettings = useCallback(() => {
    if (onOpenSettings) onOpenSettings();
    else sidebarApi()?.openSettings("appearance");
  }, [onOpenSettings]);

  return (
    <WorkspacePreviewContext.Provider value={openWorkspacePreview}>
    <div ref={pageRef} className="cy-page cy-page--chat">
      <ChatPageNavigation
        activePanel={activePanel}
        mode={mode}
        sessions={sessions}
        sidebarSessions={sidebarSessions}
        searchSessions={searchSessions}
        sidebarOrganization={sidebarOrganization}
        onSaveSidebarOrganization={saveSidebarOrganization}
        activeSessionId={activeSessionId}
        unreadSessionIds={unreadSessionIds}
        onToggleCollapsed={navToggleCollapsed}
        onModeChange={navModeChange}
        onNewTask={navNewTask}
        onTogglePanel={navTogglePanel}
        onSelectSession={navSelectSession}
        onOpenProject={navOpenProject}
        onRenameSession={navRenameSession}
        onDeleteSession={navDeleteSession}
        onTogglePinSession={navTogglePinSession}
        onMinimize={navMinimize}
        onMaximize={navMaximize}
        onCloseWindow={navCloseWindow}
        onOpenSettings={navOpenSettings}
      />
      {/* 右栏可拖宽布局：聊天区 Panel 常驻（保证内容不重挂载），右侧面板按需挂载 */}
      <Group
        orientation="horizontal"
        className="cy-page-dock"
        defaultLayout={defaultLayout}
        onLayoutChanged={onLayoutChanged}
        // 拖动条命中区外溢到两侧（视觉条只有 12px，命中区鼠标 24px / 触屏 33px）
        resizeTargetMinimumSize={{ coarse: 33, fine: 24 }}
      >
        <Panel id="chat" minSize={480} className="cy-dock-body">
      <main
        ref={workspaceRef}
        className={`cy-page-main cy-workspace ${hasMessages ? "has-messages" : "is-empty"} ${isDraggingFiles ? "is-dragging-files" : ""}`}
        onDragEnter={dragHandlers.onDragEnter}
        onDragOver={dragHandlers.onDragOver}
        onDragLeave={dragHandlers.onDragLeave}
        onDrop={dragHandlers.onDrop}
      >
        <FileDropOverlay visible={isDraggingFiles} />
        <header className="cy-workspace-titlebar">
          {activeSessionTitle && (
            <>
              <MessageSquareText className="cy-workspace-titlebar__icon" size={16} strokeWidth={1.8} aria-hidden="true" />
              <span className="cy-workspace-titlebar__title" title={activeSessionTitle}>
                {activeSessionTitle}
              </span>
            </>
          )}
        </header>
        {/* 白色工作区右上角：浏览器入口与右侧面板开关；工具/技能等面板页不显示。 */}
        {!activePanel && (
          <span className="cy-inspector-toggle-float">
            {activeSession?.workspaceBinding && activeSessionId && (
              <>
                <OpenWorkspaceMenu sessionId={activeSessionId} />
                <span className="cy-inspector-toggle-divider" aria-hidden="true" />
              </>
            )}
            <button
              type="button"
              className="cy-inspector-browser-toggle"
              title={t("browserPanel.open")}
              aria-label={t("browserPanel.open")}
              onClick={openBrowserTab}
            >
              <Globe size={17} strokeWidth={1.8} />
            </button>
            <InspectorToggle
              open={inspectorTabIds.length > 0}
              onToggle={() => (inspectorTabIds.length > 0
                ? collapseInspector()
                : activeSession?.workspaceBinding ? openFilesTab() : openBrowserTab())}
            />
          </span>
        )}
        {activePanel ? (
          <ChatPagePanelHost
            panel={activePanel}
            onPickWorkspace={async () => {
              const store = chatStore();
              return store ? store.pickWorkspaceFolder() : { ok: false, error: t("scheduler.workspacePickerUnavailable") };
            }}
            onOpenSession={(sessionId) => {
              setActivePanel(null);
              void openSessionById(sessionId);
            }}
          />
        ) : (
        <>
        {(mode === "work" || mode === "learn") && (
          <TodoPanel
            state={activeSessionId ? todoStateBySession[activeSessionId] : null}
            mode={mode}
            containerRef={workspaceRef}
          />
        )}
        {mode === "code" && activeSessionId && (
          <CodeGitPanel
            sessionId={activeSessionId}
            projectName={workspaceNames.code}
            todoState={todoStateBySession[activeSessionId] ?? null}
            containerRef={workspaceRef}
            planPhase={planReviewBySession[activeSessionId]?.phase}
            onOpenPlan={() => {
              setPlanDrawerOpen(true);
              setActiveTabId(planTabId);
            }}
          />
        )}
        <RunRecoveryNotices
          sessionTakeover={sessionTakeover}
          activeSessionId={activeSessionId}
          isRunning={isCurrentScopeRunning}
          onTakeover={() => {
            const takeover = sessionTakeover;
            if (!takeover) return;
            setSessionTakeover(null);
            void takeover.retry();
          }}
        />
        {hasMessages && (
          <ChatMessageList
            messages={visibleMessages}
            conversationId={activeSessionId}
            mode={mode}
            preferredAddress={preferredAddress}
            compacting={manualCompacting || autoCompactingSessionId === activeSessionId}
            stickerSize={stickerSize}
            revisionBusy={Boolean(modelBusyByMode[mode]) || lastTurnRevisionStarting}
            onEditLastUserMessage={mode === "chat" ? editLastChatUserMessage : undefined}
            onRegenerateLastResponse={mode === "chat" ? regenerateLastChatResponse : undefined}
            onTtsCacheKey={activeSessionId ? handleTtsCacheKeyForActiveSession : undefined}
            onMailDraftChange={activeSessionId ? (messageId, card) => {
              const controller = activeMailDraftControllersRef.current[messageId];
              if (controller) {
                controller.updateEmailDraftCard(card);
                return;
              }
              const current = messagesBySessionRef.current[activeSessionId]?.find((message) => message.id === messageId);
              if (!current) return;
              const cards = current.emailDraftCards ?? [];
              const index = cards.findIndex((item) => item.id === card.id);
              const nextCards = index < 0 ? [...cards, card] : cards.map((item, itemIndex) => itemIndex === index ? card : item);
              updateMessage(activeSessionId, messageId, { emailDraftCards: nextCards });
              const mutationKey = `mail-card:${messageId}:${card.id}:${card.status}:${crypto.randomUUID()}`;
              void chatStore()?.checkpointPresentation(activeSessionId, messageId, mutationKey, { emailDraftCards: nextCards })
                .then((result) => { if (!result.ok) throw new Error(result.error); })
                .catch((error) => console.error("[ChatPage] mail card checkpoint failed", error));
            } : undefined}
            onScrollToBottomVisibilityChange={setScrollToBottomVisible}
            onRegisterScrollToBottom={registerScrollToBottom}
            onOpenReviewInspector={openDiffTab}
            onOpenTaskInspector={openTaskInspector}
            workspaceRoot={activeSession?.workspaceBinding?.workspaceRoot}
            onOpenFileLink={openFileTab}
            onOpenWebLink={openWebLink}
          />
        )}
        <div className={`cy-workspace-composer${composerInteraction ? " has-interaction" : ""}`}>
          {scrollToBottomVisible && (
            <button
              type="button"
              className="cy-workspace-composer__scroll-to-bottom"
              onClick={() => scrollToBottomRef.current()}
              aria-label={t("chatPage.scrollToBottom")}
              title={t("chatPage.scrollToBottom")}
            >
              <DownOutlined />
            </button>
          )}
          <ComposerSlot
            composer={<ChatComposer
              restoringSession={!bootstrapCompleted}
            value={draft}
            mode={mode}
            docked={hasMessages}
            conversationId={activeSessionId ?? undefined}
            workspaceName={workspaceNames[mode]}
            workspaceRoot={activeSession?.workspaceBinding?.workspaceRoot}
            attachments={attachments}
            attachmentBusy={attachmentBusy}
            modelBusy={isCurrentScopeRunning}
            waitingToSend={Boolean(waitingHead || showLocalWait)}
            onCompactPhaseChange={handleCompactPhaseChange}
            pendingQueue={currentPendingQueue}
            onChange={(value) => setDrafts((current) => ({ ...current, [scopeKey]: value }))}
            onSubmit={(value) => void sendMessage(value)}
            onCancel={() => void cancelCurrentRun()}
            onQueueMessage={(value) => void queueCurrentDraft(value)}
            onRemoveQueuedMessage={(id) => activeSessionId && void queueFlow.removeMessage(mode, activeSessionId, id)}
            onEditQueuedMessage={(id, content) => activeSessionId
              ? editQueuedMessage(activeSessionId, mode, id, content)
              : Promise.resolve(false)}
            onAdjustQueuedMessage={(id) => activeSessionId
              ? queueFlow.adjustMessage(activeSessionId, id)
              : Promise.resolve(false)}
            onChooseWorkspace={() => void chooseWorkspace()}
            recentProjects={recentProjects}
            onOpenRecentProjects={() => void loadRecentProjects()}
            onSelectRecentProject={(projectPath) => void selectRecentProject(projectPath)}
            onChooseFiles={(files) => void chooseFiles(files)}
            onRemoveAttachment={removeAttachment}
            onScreenshot={() => void handleScreenshot()}
            onPasteImage={(file) => void handlePastedImage(file)}
            onPasteFiles={() => void handlePastedFiles()}
            onChooseSticker={(id) => {
              const separator = draft && !draft.endsWith(" ") ? " " : "";
              setDrafts((current) => ({ ...current, [scopeKey]: `${draft}${separator}[sticker:${id}]` }));
            }}
            activeModelProfileId={
              activeSession?.id === activeSessionId && activeSession
                ? activeSession.modelProfileId
                : pendingModelProfileByMode[mode]
            }
            activeSessionModel={activeSession && activeSession.id === activeSessionId
              ? activeSession.model
              : pendingSessionModelByMode[mode]}
            contextUsage={latestContextUsage}
            mainModelFailure={activeSessionId ? mainModelFailureBySession[activeSessionId] : undefined}
            onSelectSessionModel={(model) => {
              if (activeSessionId) {
                modelSwitcher.switchModel(activeSessionId, model);
                return;
              }
              const pending = creatingModels.current[mode];
              if (pending) pending.model = model;
              setPendingSessionModelByMode((current) => ({ ...current, [mode]: model }));
            }}
            onSelectModelProfile={(modelProfileId) => {
              // 欢迎页（无会话）：暂存选择，ensureSession 建会话后落地；不再静默丢弃。
              if (!activeSessionId) {
                const pending = creatingModels.current[mode];
                if (pending) {
                  pending.profileId = modelProfileId;
                  delete pending.model;
                }
                setPendingModelProfileByMode((current) => ({ ...current, [mode]: modelProfileId }));
                setPendingSessionModelByMode((current) => {
                  const next = { ...current };
                  delete next[mode];
                  return next;
                });
                return;
              }
              // operation token（决策 11）：最新一次切换独占 UI 更新权，迟到回调丢弃
              modelSwitcher.switchProfile(activeSessionId, modelProfileId);
            }}
            />}
            interaction={composerInteraction}
            interactionBusy={interactionBusy}
            onAnswer={(id, answer) => {
              if (!activeSessionId) return;
              const choice = choiceApi();
              if (!choice) return;
              setInteractionBusyForSession(activeSessionId, true);
              void choice.resolve(id, answer).then((result) => {
                // ok:false = pending 已在主进程被结算（超时/取消等）：卡片不可能再提交成功，直接清掉，
                // 避免留下一张点多少次都没反应的僵尸卡。
                if (result.ok) {
                  runCheckpointBySessionRef.current[activeSessionId]?.("running");
                }
                clearInteractionForSession(activeSessionId);
                setInteractionBusyForSession(activeSessionId, false);
              }).catch(() => setInteractionBusyForSession(activeSessionId, false));
            }}
            onIgnore={(id) => {
              if (!activeSessionId) return;
              const choice = choiceApi();
              if (!choice) return;
              setInteractionBusyForSession(activeSessionId, true);
              void choice.resolve(id, "").then((result) => {
                // 同 onAnswer：ok:false 说明 pending 已被主进程结算，卡片清掉不留僵尸。
                if (result.ok) {
                  runCheckpointBySessionRef.current[activeSessionId]?.("running");
                }
                clearInteractionForSession(activeSessionId);
                setInteractionBusyForSession(activeSessionId, false);
              }).catch(() => setInteractionBusyForSession(activeSessionId, false));
            }}
            onPermissionDecision={(id, allowed) => {
              if (!activeSessionId) return;
              const settings = settingsApprovalApi();
              if (!settings) return;
              setInteractionBusyForSession(activeSessionId, true);
              void settings.resolvePermissionApproval(id, allowed).then((result) => {
                // ok:false = pending 已在主进程被结算（run 取消等）：卡片不可能再提交成功，直接清掉，
                // 避免留下一张点多少次都没反应的僵尸卡。
                if (result.ok) {
                  runCheckpointBySessionRef.current[activeSessionId]?.("running");
                }
                clearInteractionForSession(activeSessionId);
                setInteractionBusyForSession(activeSessionId, false);
              }).catch(() => setInteractionBusyForSession(activeSessionId, false));
            }}
            onQuizSubmit={(submission) => {
              const settings = settingsApprovalApi();
              if (!settings) return Promise.resolve({ ok: false, error: "E_QUIZ_NO_BRIDGE" });
              // 展示态切换由卡片组件处理，这里只透传判分结果
              return settings.resolvePopQuiz(submission);
            }}
            onQuizSkip={(quizId) => {
              const settings = settingsApprovalApi();
              if (!settings) return Promise.resolve({ ok: false, error: "E_QUIZ_NO_BRIDGE" });
              return settings.skipPopQuiz(quizId);
            }}
          />
        </div>
        </>
        )}
      </main>
        </Panel>
        {/* 右侧面板打开时才挂载 Panel + 拖动条；默认 45% 宽，范围 320px ～ 窗口 70% */}
        {inspectorTabIds.length > 0 && (
          <>
            <Separator className="cy-dock-separator" />
            <Panel id="inspector" defaultSize="45" minSize={320} maxSize="70%" className="cy-dock-body">
              <ChatPageInspector
                preview={preview}
                sessionId={activeSessionId}
                workspaceRoot={activeSession?.workspaceBinding?.workspaceRoot}
                filesTabOpen={filesTabOpen}
                browserTabOpen={browserTabOpen}
                filesTabPinned={filesTabPinned}
                fileTabs={fileTabs}
                diffTabs={diffTabs}
                taskTabs={taskTabs}
                activePlan={activePlan}
                planDrawerOpen={planDrawerOpen}
                planTabId={planTabId}
                activeTabId={activeTabId}
                onTabChange={setActiveTabId}
                onCloseTab={closeInspectorTab}
                onOpenFile={openFileTab}
                preferredAddress={preferredAddress}
              />
            </Panel>
          </>
        )}
      </Group>
    </div>
    </WorkspacePreviewContext.Provider>
  );
}
