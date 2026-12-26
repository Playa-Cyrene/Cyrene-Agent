import { assertTermsExecutionAllowed, isTermsExecutionAllowed } from "./terms/terms-runtime";
// AG-UI IPC 桥：按会话模式选择执行链并把事件透传给渲染进程。
//
// 架构：
//   Chat  ──> CyreneAgent ──> 无工具 ChatLoop
//   Work / Learn / Code ──> CyreneAgent ──> CyreneHarness
//   各链路事件都由本桥通过 AGUI_EVENT 转发给渲染进程。
//
// Agent 的 Observable 是内存流、跨不过进程边界。
// 因此主进程统一持有运行并仅把事件发送给 Renderer。
import { app, IpcMainInvokeEvent, WebContents } from "electron";
import { randomUUID } from "node:crypto";
import { getConversationDatabase } from "./storage/conversation-database-client";
import type { DispatchReceipt } from "./storage/conversation-run-repository";
import { getHarnessRunStore } from "./orchestrator/harness/run-store";
import { IPC } from "../shared/ipc-channels";
import { createIpcScope, type IpcScope } from "./application/ipc-scope";
import { Subscription } from "rxjs";
import { AgentRuntimeError } from "./orchestrator/agent-runtime-error";
import {
  CyreneAgent,
  type AgentExecutionMode,
  type CyreneRunOptions,
  type CyreneRunResult,
} from "./orchestrator/cyrene-agent";
import { RunSettlementGate } from "./orchestrator/run-settlement";
import type { AguiCancelTarget, AguiRunAck, CyreneRunTerminalResult } from "../shared/run-terminal";
import { indexConversationTurn } from "./orchestrator/tools/history-tools";
import type { RelationshipChannel } from "./relationship/relationship-log";
import { createThinkFilter, type ThinkStreamFilter, type ThinkFilterMode } from "./chat/think-filter";
import { ChatTimeStreamPrefixFilter } from "./chat-time-stream-filter";
import { runLearnPostTurnHook } from "./learn/progress/learn-post-turn";
import { obsidianWorkspace } from "./learn/obsidian/obsidian-workspace-service";
import { registerObsidianTools, unregisterObsidianTools } from "./learn/obsidian/obsidian-tools";
import { getAdapterForConfig } from "./orchestrator/vendors";
import { perf } from "./perf-trace";
import { getLocaleContext } from "./locale-context";
import type { StyleId } from "../shared/style-sampling";
import type { PendingTurnLifecycle } from "./plugin-host/pending-turn-lifecycle";
import * as chatsStore from "./chats/chats-store";
import { createRunAdjustmentPoller } from "./chats/pending-adjustment";
import { broadcastChatsChanged } from "./chats/chats-ipc";
import { loadModelSettings, resolveSessionModelSettings } from "./settings/model-settings";
import type { ChatMessage, ConversationMode, PendingChatAttachment } from "../shared/chat-types";
import { normalizeBrowserElementSelection } from "../shared/browser-panel-types";
import { isModelFailureInfo } from "../shared/model-error";
import { type TranscriptRewindRequest } from "./orchestrator/conversation-transcript-coordinator";
import { getConversationTranscriptStore } from "./orchestrator/conversation-transcript-store";
import { createConversationSessionMigration } from "./orchestrator/conversation-session-migration";
import { refreshWikiMemorySources } from "./memory/wiki-memory-scheduler";
import { ConversationJournalService } from "./orchestrator/conversation-journal-service";
import { isTranscriptRunSuperseded, type MaterializedTranscript } from "./orchestrator/conversation-transcript-projection";
import type { TranscriptPresentationPatch } from "./orchestrator/conversation-transcript-types";
import {
  requestUserClarification,
  cancelPendingChoicesForRun,
} from "./user-choice";
import { cancelPendingApprovalsForRun } from "./permission";
import { cancelPendingQuizzesForRun, takeQuizEvidenceForRun } from "./orchestrator/pop-quiz";
import type { PluginPromptMode, PluginTurnCompletedEvent } from "../plugins/types";
import { ShellCompletionDispatcher, type ShellCompletionSource } from "./orchestrator/shell-completion-dispatcher";

let shellCompletions: ShellCompletionDispatcher | undefined;
// 失败的旧队列保留到持久化成功；并发重试共享同一次处置。
const retiringShellDispatchers = new Map<ShellCompletionDispatcher, Promise<void> | undefined>();
async function retryShellDisposals(dispatchers = [...retiringShellDispatchers.keys()]): Promise<void> {
  const results = await Promise.allSettled(dispatchers.map(dispatcher => {
    if (!retiringShellDispatchers.has(dispatcher)) return;
    const running = retiringShellDispatchers.get(dispatcher);
    if (running) return running;
    const operation = dispatcher.dispose().then(
      () => { retiringShellDispatchers.delete(dispatcher); },
      error => { retiringShellDispatchers.set(dispatcher, undefined); throw error; },
    );
    retiringShellDispatchers.set(dispatcher, operation);
    return operation;
  }));
  const failure = results.find(result => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}
const backgroundRunControllers = new Map<AbortController, Promise<void>>();
function shellWorkspaceIdentity(binding?: { workspaceRoot: string; boundAt: number }): string {
  return JSON.stringify([binding?.workspaceRoot ?? null, binding?.boundAt ?? null]);
}
export async function disposeShellCompletionDispatch(): Promise<void> {
  if (shellCompletions) retiringShellDispatchers.set(shellCompletions, undefined);
  const disposed = retryShellDisposals();
  shellCompletions = undefined;
  // abort 只发出取消信号；会话守卫的 settled 才代表轨迹、回执和清理已完成。
  const settlements = [...backgroundRunControllers.values()];
  for (const controller of backgroundRunControllers.keys()) controller.abort();
  const results = await Promise.allSettled([disposed, ...settlements,
    ...[...pendingCompletionRetirements.keys()].map(id => retryCompletionRetirements(id, false)),
  ]);
  const failure = results.find(result => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}
/**
 * 从 RUN_FINISHED 事件中提取规范的终态结果（terminal）。
 *
 * CyreneAgent.runWithEvents 在 success / cancelled / timeout / runtime_error 路径都会发出
 * RUN_FINISHED 并附带 `result: CyreneRunTerminalResult`。下游（bridge / settlement gate）据此决定：
 *  - 是否跑成功收尾副作用（仅 status="success"）
 *  - runtime_error 是否转走 RUN_ERROR
 *
 * 缺失 result 字段时按 success 兜底，兼容尚未升级的 upstream。
 */
function extractTerminalFromRunFinished(baseEvent: unknown): CyreneRunTerminalResult {
  const result = (baseEvent as { result?: unknown })?.result;
  if (
    result
    && typeof result === "object"
    && "status" in result
    && typeof (result as { status: unknown }).status === "string"
  ) {
    const status = (result as { status: string }).status;
    // 终态 status 与 AG-UI 事件名是两个命名空间：status 用 runtime_error，
    // AG-UI 事件名仍是 RUN_ERROR，不要混用。
    if (status === "success" || status === "cancelled" || status === "timeout" || status === "runtime_error") {
      const reason = (result as { reason?: unknown }).reason;
      // externalEffectsMayContinue 是必填 invariant；
      // upstream 缺省时按保守规则补齐（success → false，其余三态 → true）。
      const rawFlag = (result as { externalEffectsMayContinue?: unknown }).externalEffectsMayContinue;
      const externalEffectsMayContinue = typeof rawFlag === "boolean"
        ? rawFlag
        : status !== "success";
      const terminal: CyreneRunTerminalResult = { status, externalEffectsMayContinue };
      if (typeof reason === "string") terminal.reason = reason;
      return terminal;
    }
  }
  // 兼容旧 upstream：未带 result 字段时按 success 处理（无 unresolved uncertainty）。
  return { status: "success", externalEffectsMayContinue: false };
}

/** 当前轮的结构化用户事实；renderer 不再上传完整历史。 */
export interface AguiCurrentUserInput {
  turnId: string;
  text: string;
  visibleContent: string;
  attachments?: PendingChatAttachment[];
  sticker?: string;
  at?: number;
}

function normalizeCurrentUserAttachments(value: unknown): PendingChatAttachment[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const attachments: PendingChatAttachment[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const kind = raw.kind === "image" || raw.kind === "document" || raw.kind === "web-element" ? raw.kind : null;
    if (!kind || typeof raw.name !== "string") continue;
    if (kind === "web-element") {
      const element = normalizeBrowserElementSelection(raw.element);
      if (element) attachments.push({ kind, name: raw.name, element });
      continue;
    }
    if (typeof raw.filePath !== "string") continue;
    attachments.push({
      kind: kind as "image" | "document",
      name: raw.name,
      filePath: raw.filePath,
      ...(typeof raw.mime === "string" ? { mime: raw.mime } : {}),
      ...(typeof raw.caption === "string" ? { caption: raw.caption } : {}),
      ...(raw.hasAnnotations === true ? { hasAnnotations: true } : {}),
    });
  }
  return attachments.length > 0 ? attachments : undefined;
}

/** 渲染进程发起 run 时传的控制输入。 */
export interface AguiRunInput {
  sessionId: string;
  currentUser?: AguiCurrentUserInput;
  mode?: ConversationMode;
  /** 主进程在 append 后构建的权威模型上下文，renderer 无法构造。 */
  modelContext?: MaterializedTranscript;
  /** 仅旧内部调用兼容；renderer 新协议只放在 currentUser.turnId。 */
  userTurnId?: string;
  /** 本轮 assistant 占位消息的稳定 turn ID。 */
  assistantTurnId?: string;
  /** 旧版人格 style 文件名；仅保留兼容，不再承担运行模式语义。 */
  style?: string;
  /** 本轮表达风格，与 executionMode 正交。 */
  styleId?: StyleId | string;
  /** 主进程内部使用：为共享上下文指定工作区绑定来源；null 表示本轮不加载任何工作区。 */
  workspaceBindingSessionId?: string | null;
  /** 外部渠道入口。桌面聊天不传；微信/飞书用于注入渠道语气规则。 */
  channel?: RelationshipChannel;
  /** 仅主进程内部使用：插件无头 Agent 指定提示词 Provider 场景；缺省为 conversation。 */
  promptSource?: "conversation" | "plugin-agent";
  /** 仅主进程内部使用：传给插件提示词 Provider 的逻辑渠道，不参与内置渠道规则。 */
  promptChannel?: string;
  /** @deprecated 仅保留 Renderer 兼容；主进程按 ChatSession.mode 分流并忽略该值。 */
  executionMode?: ConversationMode | "soul-only" | "collaboration";
  /** 本轮附件（文本内容，临时注入系统上下文，不存历史）。 */
  attachments?: { name: string; text: string }[];
  /** 本轮图片附件。主进程会安全读取并转成 OpenAI-compatible image_url content block。 */
  imageAttachments?: { name: string; filePath: string; mime?: string }[];
  /** 同一会话上一次异常中断的只读恢复检查点。 */
  recoveryContext?: string;
  /** 显式接管：终止指定 run 并接管该会话（渲染端识别 SESSION_RUN_ACTIVE 后重发时携带）。 */
  takeoverFromRunId?: string;
  /** 只由主进程根据会话持久化字段注入，渲染端传值不可信。 */
  modelProfileId?: string;
  /**
   * 主进程按会话解析后的完整模型配置（含 effective model，四件套之④）。
   * 桌面 run 由 bridge 注入；提供时 build-options 直接消费、不再按
   * modelProfileId 重解析——防止 downstream 把会话模型覆盖回档案默认。
   * 渲染端传值不可信。
   */
  sessionModelSettings?: import("./orchestrator/build-options").ModelSettingsLite;
  /** 桌面 edit / regenerate 的轨迹回退锚点（主进程写 turn_rewind；渲染端只传锚点元数据）。 */
  transcriptRewind?: TranscriptRewindRequest & { expectedAssistantMessageId: string };
}

/** 调用方（index.ts）注入：把输入转成 agent 需要的 options（含 system prompt 拼接）。 */
export type BuildOptionsFn = (input: AguiRunInput & { signal?: AbortSignal }) => Promise<{
  options: CyreneRunOptions;
  /** 跑完后副作用需要的信息。 */
  latestUserText: string;
}>;

/** 调用方注入：agent 跑完后的副作用（记忆/sticker/表情/广播）。 */
export interface RunFinishedEffects {
  /** 由 bridge 发给本次 AG-UI run 的发起窗口，保证不会落到旧 chatWindow。 */
  sticker?: string | null;
}
export type OnRunFinishedFn = (
  result: CyreneRunResult,
  latestUserText: string,
  context: {
    source: PluginTurnCompletedEvent["source"];
    mode: PluginPromptMode;
    conversationId: string;
    channel?: string;
    runId?: string;
    assistantEntryId?: string;
    userTurnId?: string;
  },
) => Promise<void | RunFinishedEffects> | void | RunFinishedEffects;

/** 调用方注入：拿聊天窗口（广播副作用用，可空）。 */
export type GetChatWindowFn = () => { webContents: WebContents; isDestroyed(): boolean } | null;

export interface AguiConversationLifecycle {
  onUserMessage(): void;
  onConversationStarted(): void;
  onConversationEnded(): void;
}

/**
 * 单次对话的活跃订阅（用于取消）。键 = runId。
 * 每个 run 持有独立 AbortController，AGUI_CANCEL 调用 abort() 触发
 * harness 的 cancelled 流程，而非粗暴 unsubscribe()。
 */
const activeRuns = new Map<string, {
  subscription: Subscription;
  endLifecycle: () => void;
  abortController: AbortController;
}>();

/**
 * 测试专用——验证同步 complete 后没有幽灵 active run。
 * 仅在测试环境使用；生产代码不要调用。
 */
export function __hasActiveRunForTest(runId: string): boolean {
  return activeRuns.has(runId);
}

// ── 会话级运行守卫 ────────────────────────────────────────
// 同一会话同一时刻最多一个 active run；不同会话允许并发。
// 渲染端 busy 队列只是 UX 优化，本守卫才是跨进程最终一致性边界：
// 无论 IPC 时序如何（如 F5 后立即发消息），正确性不依赖渲染端调度顺序。

interface SessionActiveRun {
  messageId?: string;
  assistantTurnId?: string;
  mode: ConversationMode;
  runId: string;
  background: boolean;
  completions: Map<string, ShellCompletionSource>;
  retireCompletions: () => Promise<void>;
  /** 触发该 run 的 cancelled 流程（复用 AGUI_CANCEL 同款 abort 链路）。 */
  abort: () => void;
  /** run 终态结算完成（endLifecycle 释放守卫时 resolve）；takeover 等它保证旧 run checkpoint 已落盘。 */
  settled: Promise<void>;
}

const sessionActiveRuns = new Map<string, SessionActiveRun>();
// 失败不代表结果失效；进程内保留来源，直到后续成功消费或会话变更。
const retainedCompletionRuns = new Map<string, Set<SessionActiveRun>>();
const pendingCompletionRetirements = new Map<string, Set<SessionActiveRun>>();

function queueCompletionRetirement(sessionId: string, run: SessionActiveRun): Set<SessionActiveRun> {
  let pending = pendingCompletionRetirements.get(sessionId);
  if (!pending) pendingCompletionRetirements.set(sessionId, pending = new Set());
  pending.add(run);
  return pending;
}

/** 前后台共用：先登记再写入，仅成功后移除，失败保留来源供重试。 */
async function retireRunCompletions(sessionId: string, run: SessionActiveRun): Promise<void> {
  const pending = queueCompletionRetirement(sessionId, run);
  await run.retireCompletions();
  pending.delete(run);
  if (!pending.size && pendingCompletionRetirements.get(sessionId) === pending) pendingCompletionRetirements.delete(sessionId);
}

let completionSettlementTimeoutMs = 5_000;
export function __setCompletionSettlementTimeoutForTest(ms: number): void { completionSettlementTimeoutMs = ms; }

async function retryCompletionRetirements(sessionId: string, bounded = true): Promise<void> {
  for (const run of [...pendingCompletionRetirements.get(sessionId) ?? []]) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await (bounded ? Promise.race([run.settled, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("SHELL_COMPLETION_SETTLEMENT_TIMEOUT")), completionSettlementTimeoutMs);
      })]) : run.settled);
    } finally { clearTimeout(timer); }
    for (let attempt = 0; ; attempt++) {
      try { await retireRunCompletions(sessionId, run); break; }
      catch (error) { if (attempt >= 2) throw error; }
    }
  }
}

async function settleRunCompletions(sessionId: string, runId: string, succeeded: boolean): Promise<void> {
  const run = sessionActiveRuns.get(sessionId);
  if (run?.runId !== runId) return;
  if (succeeded) { retainedCompletionRuns.delete(sessionId); return; }
  // 会话变更已接管退休；不能在生命周期中等待自己的 settled。
  if (!run.completions.size || pendingCompletionRetirements.get(sessionId)?.has(run)) return;
  let retained = retainedCompletionRuns.get(sessionId);
  if (!retained) retainedCompletionRuns.set(sessionId, retained = new Set());
  retained.add(run);
}

/** 会话变更或删除前停止后台续轮，结算完成前不得修改会话。 */
export async function cancelBackgroundConversationRun(sessionId: string, suppressWake = true): Promise<void> {
  if (suppressWake) shellCompletions?.suppressWake(sessionId);
  for (const retained of retainedCompletionRuns.get(sessionId) ?? []) queueCompletionRetirement(sessionId, retained);
  retainedCompletionRuns.delete(sessionId);
  const run = sessionActiveRuns.get(sessionId);
  if (run?.background) {
    queueCompletionRetirement(sessionId, run);
    run.abort();
  }
  // 失败时保留来源，即使运行守卫已经释放，后续操作仍须先完成退休。
  await retryCompletionRetirements(sessionId);
}

/** 删除或工作区变更由 IPC 结算暂停令牌；失败不会改变用户原有的停止状态。 */
export async function prepareBackgroundSessionMutation(sessionId: string): Promise<(committed?: boolean) => void> {
  const finish = shellCompletions?.suspendWake(sessionId) ?? (() => {});
  try { await cancelBackgroundConversationRun(sessionId, false); }
  catch (error) {
    finish(false);
    throw new Error(`SHELL_COMPLETION_SETTLEMENT_PENDING: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  return finish;
}

/** 单次 takeover 等待旧 run 结算的时间上限：结算链路自身故障时超时回顶部重检，而非无限挂起。 */
let takeoverSettleTimeoutMs = 5_000;

/** compare-and-delete 释放：迟到的旧生命周期清理不误删新 run 的守卫。 */
function releaseSessionGuardEntry(sessionId: string, runId: string, resolveSettled?: () => void): void {
  if (sessionActiveRuns.get(sessionId)?.runId === runId) {
    sessionActiveRuns.delete(sessionId);
  }
  resolveSettled?.();
}

/** 测试专用：读取会话当前 active run 的 runId。 */
export function __getSessionActiveRunForTest(sessionId: string): string | undefined {
  return sessionActiveRuns.get(sessionId)?.runId;
}

/** 后台派生任务用：任一主会话运行期间避免并发占用模型配置。 */
export function hasActiveConversationRun(): boolean {
  return sessionActiveRuns.size > 0;
}

/** 测试专用：缩短 takeover 结算等待上限（避免真实等待 5s）。 */
export function __setTakeoverSettleTimeoutForTest(ms: number): void {
  takeoverSettleTimeoutMs = ms;
}

/** 测试专用：模拟旧 run 迟到的守卫释放（验证 compare-and-delete 语义）。 */
export function __releaseSessionGuardForTest(sessionId: string, runId: string): void {
  releaseSessionGuardEntry(sessionId, runId);
}

let buildOptionsFn: BuildOptionsFn | null = null;
let getChatWindowFn: GetChatWindowFn = () => null;

/**
 * 注册 AG-UI IPC。由 core bootstrap 在加载聊天页面前调一次。
 *
 * @param buildOptions 把渲染进程输入转成 agent options（含上下文构建）
 * @param onRunFinished agent 跑完的副作用（记忆/sticker 等）
 * @param getChatWindow 聊天窗口（事件要发到这里）
 * @param pendingTurns 桌面轮次生命周期协调器；缺省不发布轮次事件（测试与早期装配）
 */
export function registerAgUiIpc(
  buildOptions: BuildOptionsFn,
  onRunFinished: OnRunFinishedFn,
  getChatWindow: GetChatWindowFn,
  lifecycle?: AguiConversationLifecycle,
  ipcOption?: IpcScope,
  pendingTurns?: PendingTurnLifecycle,
): void {
  const ipc = ipcOption ?? createIpcScope();
  buildOptionsFn = buildOptions;
  getChatWindowFn = getChatWindow;
  const sessionMigration = createConversationSessionMigration(app.getPath("userData"));
  const transcriptStore = getConversationTranscriptStore(app.getPath("userData"));
  // Journal（会话日志服务）与 migration（迁移器）共享同一底层 store；
  // pending withdrawal 对账复用 Task 5 的持久状态，不创建旁路协议。
  // runReader 接入 harness 运行存储：崩溃孤儿工具按运行状态归类为 unknown，
  // 而不是被误判为 not_executed（避免模型重发外部副作用）。
  const journal = new ConversationJournalService({
    store: transcriptStore,
    pendingStore: chatsStore,
    runReader: getHarnessRunStore(app.getPath("userData")),
  });
  const loadComposedSession = async (sessionId: string) => {
    const recordReader = (chatsStore as typeof chatsStore & {
      getSessionRecord?: (id: string) => (ReturnType<typeof chatsStore.getSessionRecord>) | Promise<ReturnType<typeof chatsStore.getSessionRecord>>;
    }).getSessionRecord;
    const migrated = typeof recordReader === "function"
      ? await sessionMigration.ensureConversationMigrated(sessionId)
      : null;
    await journal.reconcilePendingWithdrawals();
    if (!migrated) return (await chatsStore.getSession(sessionId));
    return sessionMigration.loadComposedSession(sessionId);
  };

  // 渲染端落盘确认（单向通知）：ChatPage 在 checkpointRun("terminal", true) 成功后上报。
  // 协调器据此在"终态 + 落盘确认"双条件满足时发布桌面 turn:finished。
  if (pendingTurns) {
    ipc.on(IPC.AGUI_RUN_PERSISTED, (_event, payload: unknown) => {
      const ack = payload as { runId?: unknown; finalMessageId?: unknown };
      if (typeof ack?.runId !== "string" || !ack.runId) return;
      pendingTurns.confirmPersistence(ack.runId, {
        ...(typeof ack.finalMessageId === "string" && ack.finalMessageId
          ? { finalMessageId: ack.finalMessageId }
          : {}),
      });
    });
  }

  const onFinished = onRunFinished;
  // 只重试本次注册之前的队列，避免新队列处置时等待自身。
  const predecessors = [...retiringShellDispatchers.keys(), ...(shellCompletions ? [shellCompletions] : [])];
  const previousDispatchDisposed = disposeShellCompletionDispatch();
  void previousDispatchDisposed.catch(() => {});
  let previousDispatchReady = false;
  const waitPreviousDispatch = async () => {
    if (previousDispatchReady) return;
    try { await previousDispatchDisposed; }
    catch {
      if (previousDispatchReady) return;
      await retryShellDisposals(predecessors);
      await Promise.all([...pendingCompletionRetirements.keys()].map(id => retryCompletionRetirements(id)));
    }
    previousDispatchReady = true;
  };
  const retireCompletion = async (completion: ShellCompletionSource) => {
    if (!await chatsStore.getSession(completion.conversationId)) {
      inbox.discard(completion.conversationId);
      return;
    }
    const entries = await transcriptStore.readShellCompletionEntries(completion.conversationId);
    const source = entries.find(entry => entry.kind === "background_event" && entry.payload.jobId === completion.snapshot.jobId)
      ?? entries.find(entry => entry.kind === "background_event_pending" && entry.payload.jobId === completion.snapshot.jobId);
    await transcriptStore.append(completion.conversationId, {
      kind: "background_event_retired", id: `shell-retired:${completion.snapshot.jobId}`,
      at: Date.now(), runId: completion.sourceRunId, payload: { jobId: completion.snapshot.jobId, sourceSeq: source?.seq },
    });
  };
  const canDeliverCompletion = async (completion: ShellCompletionSource) => {
    if (completion.sourceWorkspace !== shellWorkspaceIdentity((await chatsStore.getSession(completion.conversationId))?.workspaceBinding)) return false;
    const entries = await transcriptStore.readShellCompletionEntries(completion.conversationId, true);
    if (entries.some(entry => entry.kind === "background_event_retired" && entry.payload.jobId === completion.snapshot.jobId)) return false;
    return !isTranscriptRunSuperseded(entries, completion.sourceRunId, completion.sourceToolCallId);
  };
  const validateRetainedCompletions = async (sessionId: string) => {
    const retained = retainedCompletionRuns.get(sessionId);
    if (!retained) return;
    for (const run of retained) {
      for (const [jobId, completion] of run.completions) {
        if (await canDeliverCompletion(completion)) continue;
        await retireCompletion(completion);
        run.completions.delete(jobId);
      }
      if (!run.completions.size) retained.delete(run);
    }
    if (!retained.size) retainedCompletionRuns.delete(sessionId);
  };
  const inbox = new ShellCompletionDispatcher({
    append: async (completion, message) => {
      await waitPreviousDispatch();
      if (!await chatsStore.getSession(completion.conversationId)) {
        inbox.discard(completion.conversationId);
        return;
      }
      await transcriptStore.append(completion.conversationId, {
        kind: "background_event_pending", id: `shell-completed:${completion.snapshot.jobId}`,
        at: message.internal!.createdAt, runId: completion.sourceRunId,
        payload: { jobId: completion.snapshot.jobId, sourceWorkspace: completion.sourceWorkspace, sourceToolCallId: completion.sourceToolCallId, message },
      });
    },
    deliver: async (completion, message) => {
      const run = sessionActiveRuns.get(completion.conversationId);
      if (run) run.completions.set(completion.snapshot.jobId, completion);
      // 收件事实不参与模型顺序；仅在请求边界提交可重放的投递位置。
      await transcriptStore.append(completion.conversationId, {
        kind: "background_event", id: "shell-delivered:" + completion.snapshot.jobId,
        at: message.internal!.createdAt, runId: completion.sourceRunId,
        payload: { jobId: completion.snapshot.jobId, sourceWorkspace: completion.sourceWorkspace, sourceToolCallId: completion.sourceToolCallId, message },
      });
    },
    retire: retireCompletion,
    isBusy: sessionId => sessionActiveRuns.has(sessionId),
    canWakeNow: async sessionId => {
      const session = await chatsStore.getSession(sessionId);
      return isTermsExecutionAllowed() && (session?.mode !== "learn"
        || ![...sessionActiveRuns.values()].some(run => run.mode === "learn"));
    },
    canDeliver: canDeliverCompletion,
    wake: async (sessionId, eventId, completion) => {
      if (!await chatsStore.getSession(sessionId)) { inbox.discard(sessionId); return; }
      // 每次重试独立接纳，避免失败回执阻止尚未消费的事件再次启动。
      await dispatchRun({}, { sessionId, assistantTurnId: `shell-reply:${eventId}:${randomUUID()}` }, true, completion);
    },
    onError: error => console.warn("[AgUiBridge] 后台任务通知失败:", error),
  });
  shellCompletions = inbox;
  const dispatchRun = async (event: { sender?: WebContents }, rawInput: unknown, background = false, sourceCompletion?: ShellCompletionSource, runAbortController = new AbortController()) => {
    const sourceWorkspace = sourceCompletion?.sourceWorkspace;
    await waitPreviousDispatch();
    assertTermsExecutionAllowed();
    if (!buildOptionsFn || !onFinished) {
      throw new Error("AG-UI 桥未初始化");
    }
    if (!background) lifecycle?.onUserMessage();
    lifecycle?.onConversationStarted();
    perf.beginTurn("desktop");
    let conversationEnded = false;
    const endConversation = () => {
      if (conversationEnded) return;
      conversationEnded = true;
      lifecycle?.onConversationEnded();
    };
    const input = rawInput as AguiRunInput;
    try {

    // 事件转发目标：优先用 invoke 的 sender（发起 run 的窗口），兜底用聊天窗口
    const sender = event.sender;
    let runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const turnStartedAt = Date.now();

    const send = (baseEvent: unknown): void => {
      // CyreneAgent 的 RUN_STARTED / RUN_FINISHED 自带 runId，但 ChatLoop 等内部
      // AgentLoopEvent 经 toAguiEvent 转换后没有。渲染端用 runId 隔离并发会话，
      // 因此所有桥层发出的事件都必须带 canonical runId，不能只给终态事件补上。
      const eventWithRunId = baseEvent && typeof baseEvent === "object"
        ? { ...(baseEvent as Record<string, unknown>), runId: (baseEvent as { runId?: unknown }).runId ?? runId }
        : baseEvent;
      const targets: WebContents[] = [];
      if (sender && !sender.isDestroyed()) targets.push(sender);
      const chatWin = getChatWindowFn();
      if (chatWin && !chatWin.isDestroyed() && chatWin.webContents !== sender) {
        targets.push(chatWin.webContents);
      }
      for (const t of targets) {
        try {
          t.send(IPC.AGUI_EVENT, eventWithRunId);
        } catch (err) {
          console.error("[AgUiBridge] send 失败:", (err instanceof Error ? err.message : String(err)), "事件类型=", (baseEvent as { type?: string })?.type);
        }
      }
    };

    // ── 顶层模式分流：读取 ChatSession.mode（唯一可信来源） ──
    const sessionId = input.sessionId;
    if (!sessionId) {
      endConversation();
      throw new Error("AGUI_RUN 缺少 sessionId");
    }
    const session = await loadComposedSession(sessionId);
    if (!session) {
      endConversation();
      if (background) { inbox.discard(sessionId); return { success: false, runId }; }
      throw new Error(`AGUI_RUN 会话不存在: ${sessionId}`);
    }
    const mode = session.mode ?? (session.purpose === "proactive-chat" ? "chat" : "work");
    const runWorkspace = shellWorkspaceIdentity(session.workspaceBinding);
    if (background && sourceWorkspace !== runWorkspace) throw new Error("SHELL_COMPLETION_WORKSPACE_CHANGED");
    if ((mode === "work" || mode === "code" || mode === "learn") && !session.workspaceBinding?.workspaceRoot) {
      endConversation();
      // 结束事实已落盘；工作区解绑后等用户显式继续，不能每秒重试唤醒。
      if (background) { inbox.discard(sessionId); return { success: false, runId }; }
      throw new Error(`${mode} 模式需要先绑定项目工作区`);
    }

    const currentUser = input.currentUser ?? (input.userTurnId
      ? (() => {
          const message = session.messages.find((candidate) => candidate.id === input.userTurnId && candidate.role === "user");
          return message ? {
            turnId: message.id,
            text: message.content,
            visibleContent: message.content,
            at: message.at,
            ...(message.attachments ? { attachments: message.attachments } : {}),
            ...(message.sticker ? { sticker: message.sticker } : {}),
          } : undefined;
        })()
      : undefined);
    if (input.currentUser && (!input.currentUser.turnId || typeof input.currentUser.text !== "string"
      || typeof input.currentUser.visibleContent !== "string")) {
      endConversation();
      throw new Error("AGUI_RUN_INVALID_CURRENT_USER");
    }
    if (input.userTurnId && !currentUser) {
      endConversation();
      throw new Error("TRANSCRIPT_USER_TURN_NOT_FOUND");
    }
    const currentUserAttachments = currentUser
      ? normalizeCurrentUserAttachments(currentUser.attachments)
      : undefined;
    const database = getConversationDatabase(app.getPath("userData"));
    const requestId = input.transcriptRewind ? input.assistantTurnId : currentUser?.turnId ?? input.assistantTurnId;
    if (!requestId) throw new Error("AGUI_RUN_REQUEST_ID_REQUIRED");
    const requestFacts = {
      mode, assistantTurnId: input.assistantTurnId,
      ...(currentUser ? { currentUser: { turnId: currentUser.turnId, text: currentUser.text, visibleContent: currentUser.visibleContent,
        ...(currentUserAttachments?.length ? { attachments: currentUserAttachments } : {}), ...(currentUser.sticker ? { sticker: currentUser.sticker } : {}) } } : {}),
      ...(input.transcriptRewind ? { transcriptRewind: input.transcriptRewind } : {}),
      ...(input.styleId ? { styleId: input.styleId } : {}),
    };
    const duplicateAck = (receipt: DispatchReceipt): AguiRunAck => ({
      success: ["prepared", "running", "completed"].includes(receipt.status), runId: receipt.runId, duplicate: true,
      status: receipt.status, ...(receipt.error ? { error: receipt.error } : {}),
    });
    const existingReceipt = await database.call<DispatchReceipt | null>("runs.lookup", sessionId, requestId, requestFacts);
    if (existingReceipt) { endConversation(); return duplicateAck(existingReceipt); }

    // ── 会话级运行守卫：同一会话同一时刻最多一个 active run ──
    // 检查 + 注册在同一同步代码块内完成（JS 单线程，get 与 set 之间无 await = 原子），
    // 早于下方 buildOptions（async，存在竞态窗口，F5 后立即发消息即命中）。
    // 渲染端 busy 队列不参与正确性论证：无论 IPC 时序如何，这里都是最终边界。
    await retryCompletionRetirements(sessionId);

    let releaseSessionGuard: (() => void) | null = null;
    let ownedGuard!: SessionActiveRun;
    for (let takeovers = 0; ; takeovers++) {
      const existing = sessionActiveRuns.get(sessionId);
      if (!existing) {
        // Learn 的工具和 Vault 使用全局注册，同步检查并占用运行槽位。
        const activeLearn = mode === "learn" ? [...sessionActiveRuns.values()].find(run => run.mode === "learn") : undefined;
        if (activeLearn) {
          const error = `LEARN_RUN_ACTIVE:${activeLearn.runId}`;
          if (currentUser && input.assistantTurnId) {
            const locale = getLocaleContext().uiLocale.toLowerCase();
            const notice = locale.startsWith("ja")
              ? "別の学習会話が実行中のため、このターンはまだ実行されていません。そのタスクが完了してから再試行してください。"
              : locale.startsWith("en")
                ? "Another learning conversation is running, so this turn has not started. Please retry after that task finishes."
                : "另一个学习会话正在运行，本轮尚未执行。请等待该任务结束后重试。";
            await database.call("runs.rejectLearnBusy", sessionId, requestId, requestFacts, runId, { error, notice });
          }
          endConversation();
          throw new Error(error);
        }
        let resolveSettled!: () => void;
        const settled = new Promise<void>((resolve) => { resolveSettled = resolve; });
        // 并发 takeover 中只有一个能走到这里（await 醒来后必须回顶部重新竞争）
        const completions = new Map<string, ShellCompletionSource>();
        ownedGuard = {
          mode,
          runId,
          background,
          completions,
          messageId: currentUser?.turnId,
          assistantTurnId: input.assistantTurnId,
          retireCompletions: async () => {
            for (const completion of completions.values()) await retireCompletion(completion);
          },
          abort: () => runAbortController.abort(),
          settled,
        };
        sessionActiveRuns.set(sessionId, ownedGuard);
        releaseSessionGuard = () => releaseSessionGuardEntry(sessionId, runId, resolveSettled);
        break;
      }
      if (input.takeoverFromRunId !== existing.runId) {
        endConversation();
        throw new Error(`SESSION_RUN_ACTIVE:${existing.runId}`);
      }
      if (takeovers >= 2) {
        // 防御上限：abort 后旧 run 始终未结算（结算链路自身故障）→ 明确报错而非无限等待
        endConversation();
        throw new Error(`SESSION_RUN_TAKEOVER_STUCK:${existing.runId}`);
      }
      existing.abort();
      // 有界等待旧 run 结算（checkpoint 落盘 + 副作用收尾），超时回顶部重新竞争
      let settleTimeout: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        existing.settled,
        new Promise<void>((resolve) => {
          settleTimeout = setTimeout(resolve, takeoverSettleTimeoutMs);
        }),
      ]);
      clearTimeout(settleTimeout);
    }

    let admitted = false;
    let detachPendingTurnWatchers: (() => void) | null = null;
    let registeredLearnTools = false;
    const settlePendingAdjustments = async (): Promise<void> => {
      const reset = await chatsStore.resetPendingAdjustByRun(sessionId, runId);
      if (reset?.ok === false) throw new Error(reset.error);
      if (reset?.reset) broadcastChatsChanged();
    };
    try {
      if (background && !inbox.canWake(sessionId)) {
        releaseSessionGuard?.();
        endConversation();
        return { success: false, runId };
      }
      const receipt = await database.call<DispatchReceipt>("runs.admit", sessionId, requestId, requestFacts, runId);
      if (receipt.duplicate) { releaseSessionGuard?.(); endConversation(); return duplicateAck(receipt); }
      const guard = ownedGuard;
      if (sessionActiveRuns.get(sessionId) !== guard) throw new Error("SESSION_RUN_OWNERSHIP_LOST");
      runId = receipt.runId;
      guard.runId = runId;
      admitted = true;
      runAbortController.signal.throwIfAborted();
      if (background) {
        if (!inbox.canWake(sessionId)) throw new Error("SHELL_COMPLETION_CANCELLED");
        backgroundRunControllers.set(runAbortController, guard.settled);
      } else {
        // 退出/重注册会清空内存队列，下一次主动运行从审计事实恢复尚未投递的结果。
        const entries = await transcriptStore.readShellCompletionEntries(sessionId);
        runAbortController.signal.throwIfAborted();
        const closed = new Set(entries.flatMap(entry => entry.kind === "background_event" || entry.kind === "background_event_retired"
          ? [entry.payload.jobId] : []));
        inbox.restore(sessionId, entries.flatMap(entry => entry.kind === "background_event_pending" && entry.runId && !closed.has(entry.payload.jobId)
          ? [{ event: { conversationId: sessionId, sourceRunId: entry.runId, sourceWorkspace: entry.payload.sourceWorkspace, sourceToolCallId: entry.payload.sourceToolCallId,
            snapshot: { jobId: entry.payload.jobId } }, message: entry.payload.message }] : []));
        inbox.resume(sessionId);
      }
    // ── 轨迹派发：canonical user/rewind → presentation → model context ──
    // renderer 的 messages（即使恶意/旧版载荷仍携带）永远不参与模型上下文。
    let modelContext: MaterializedTranscript | undefined;
    if (background) {
      if (!(await inbox.prepare(sessionId)).length) throw new Error("SHELL_COMPLETION_RETIRED");
      await validateRetainedCompletions(sessionId);
      modelContext = await journal.buildModelContext(sessionId);
    }
    if (currentUser) {
      try {
        const currentMessage: ChatMessage = {
          id: currentUser.turnId,
          role: "user" as const,
          content: currentUser.text,
          at: currentUser.at ?? Date.now(),
          ...(currentUserAttachments ? {
            attachments: currentUserAttachments.map((attachment) => attachment.kind === "web-element"
              ? {
                  kind: "web-element" as const,
                  name: attachment.name,
                  element: attachment.element!,
                }
              : attachment.kind === "image"
                ? {
                  kind: "image" as const,
                  name: attachment.name,
                  filePath: attachment.filePath!,
                  mime: attachment.mime ?? "application/octet-stream",
                  ...(attachment.caption ? { caption: attachment.caption } : {}),
                  status: "pending" as const,
                  ...(attachment.hasAnnotations ? { hasAnnotations: true } : {}),
                }
                : {
                  kind: "document" as const,
                  name: attachment.name,
                  filePath: attachment.filePath!,
                  status: "pending" as const,
                }),
          } : {}),
          ...(currentUser.sticker ? { sticker: currentUser.sticker } : {}),
        };
        const sessionRecord = (await (chatsStore as typeof chatsStore & {
          getSessionRecord?: (id: string) => (ReturnType<typeof chatsStore.getSessionRecord>) | Promise<ReturnType<typeof chatsStore.getSessionRecord>>;
        }).getSessionRecord?.(sessionId));
        const migrated = sessionRecord?.schemaVersion === 2
          || (session as unknown as { schemaVersion?: number }).schemaVersion === 2;
        let presentationRevision: number = 1;
        let canonicalMessageId = `user:v1:${currentUser.turnId}:r1`;
        if (migrated && input.transcriptRewind) {
          const rewindEntry = await journal.appendRewind(sessionId, {
            anchorUserTurnId: input.transcriptRewind.anchorUserTurnId,
            disposition: input.transcriptRewind.disposition,
            runId,
            at: currentMessage.at,
            ...(input.transcriptRewind.disposition === "replace_user" ? {
              replacementUser: {
                turnId: currentUser.turnId,
                text: currentUser.text,
                attachments: currentUserAttachments,
              },
            } : {}),
          });
          presentationRevision = rewindEntry.revision ?? 1;
        } else {
          const userEntry = await journal.appendUser(sessionId, {
            id: `user:v1:${currentUser.turnId}:r1`,
            turnId: currentUser.turnId,
            text: currentUser.text,
            attachments: currentUserAttachments,
            at: currentMessage.at,
            revision: 1,
          });
          canonicalMessageId = userEntry.id;
        }
        if (input.transcriptRewind) await refreshWikiMemorySources(sessionId);
        const presentationMessageId = input.transcriptRewind
          ? `${runId}:rewind:${input.transcriptRewind.anchorUserTurnId}`
          : canonicalMessageId;
        if (!input.transcriptRewind && session.pendingDispatch?.messageId === currentUser.turnId) presentationRevision = 2;
        const presentation: TranscriptPresentationPatch = {
          ...(currentUser.visibleContent !== currentUser.text ? { content: currentUser.visibleContent } : {}),
          ...(currentUser.sticker ? { sticker: currentUser.sticker } : {}),
        };
        if ((!input.transcriptRewind || input.transcriptRewind.disposition === "replace_user") && Object.keys(presentation).length) {
          try { await journal.appendPresentation(sessionId, presentationMessageId, presentationRevision, presentation); }
          catch (error) { console.warn("[AgUiBridge] 用户展示更新失败:", error); }
        }
        await validateRetainedCompletions(sessionId);
        modelContext = await journal.buildModelContext(sessionId);
      } catch (error) {
        perf.dump();
        throw error;
      }
    }

    // ── Chat / Work / Learn / Code：共用 CyreneAgent 外壳 ──
    const agentExecutionMode: AgentExecutionMode = mode === "chat" ? "chat" : "work";
    let built;
    try {
    // 运行时拒绝未知的历史旁路字段；类型层已不再声明 renderer messages。
    const { messages: _ignoredLegacyMessages, ...safeInput } = input as AguiRunInput & Record<string, unknown>;
    // 会话级模型解析（consumer #4）：bridge 完成唯一一次解析（binding + effective model），
    // build-options 直接消费，不再按 modelProfileId 重解析（#26：防 effective 被覆盖回默认）
    const sessionModelSettings = resolveSessionModelSettings(loadModelSettings(), session);
    if (!modelContext) await validateRetainedCompletions(sessionId);
    built = await perf.track("build_options", () => buildOptionsFn!({
      ...safeInput,
      mode,
      ...(currentUser ? {
        currentUser: {
          ...currentUser,
          ...(currentUserAttachments ? { attachments: currentUserAttachments } : {}),
        },
        modelContext,
      } : {}),
      modelProfileId: session.modelProfileId,
      sessionModelSettings,
      executionMode: agentExecutionMode,
      signal: runAbortController.signal,
      ...(background ? { modelContext } : {}),
    }));
    } catch (error) {
      perf.dump();
      // 所有订阅前失败统一在外层结算。
      throw error;
    }
    const { options, latestUserText } = built;
    if (!background) runAbortController.signal.throwIfAborted();
    if (background && runAbortController.signal.aborted) throw new Error("SHELL_COMPLETION_CANCELLED");
    options.executionMode = agentExecutionMode;
    // 空闲续跑没有渲染端 Ask 会话，工具权限仍沿用正常检查。
    if (background) {
      options.harnessInteractiveTools = false;
      options.allowPermissionPrompt = false;
    }
    // 轨迹侧崩溃孤儿提示与派发侧（渠道）恢复上下文合并，互不覆盖
    const mergedRecoveryContext = [options.recoveryContext, input.recoveryContext]
      .filter((value): value is string => Boolean(value?.trim()))
      .join("\n\n");
    if (mergedRecoveryContext) options.recoveryContext = mergedRecoveryContext;
    options.conversationMode = mode;
    // 把 bridge 创建的 canonical runId 注入 CyreneRunOptions，
    // 一路传到 Agent / Harness adapter / ToolContext / 所有 AG-UI 事件。
    // ack.runId 与 RUN_STARTED.runId 必须一致。
    options.runId = runId;
    // 用户派发和已持久化后台事件都写 canonical 回复；旧无锚点调用仍不写轨迹。
    const transcriptEnabled = Boolean(currentUser) || background;
    // 轨迹提交端（CTA）：每 run 一个 sink，entryId 全程确定性，canonical assistant /
    // tool_result 经它写入权威轨迹。
    // 渲染端 assistantTurnId 存在时透传（ChatLoop 单轮路径的 assistant 条目锚点）。
    options.transcriptSink = transcriptEnabled ? journal.createRunSink({
      conversationId: sessionId,
      runId,
      ...(input.assistantTurnId ? { assistantTurnId: input.assistantTurnId } : {}),
    }) : undefined;
    // AbortController 已在会话守卫注册前创建（守卫的 abort 需要引用它）。
    // signal 一路传到 Agent / harness；AGUI_CANCEL / takeover 调用 abort()，
    // 触发 harness 返回 cancelled，CyreneAgent 发出 RUN_FINISHED(result.status="cancelled")，
    // complete 回调自然清理。
    options.signal = runAbortController.signal;
    const completionWorkspace = shellWorkspaceIdentity(options.resolvedWorkspaceBinding === undefined
      ? session.workspaceBinding : options.resolvedWorkspaceBinding ?? undefined);
    // 任务可能晚于 IPC 重新注册结束；投递到当前队列，保留启动时的来源身份。
    options.onShellJobComplete = (snapshot, sourceToolCallId) => shellCompletions?.enqueue({
      conversationId: sessionId, sourceRunId: runId, sourceToolCallId, snapshot, signal: runAbortController.signal,
      sourceWorkspace: completionWorkspace,
    });
    const seenShellEvents = new Set((modelContext?.messages ?? options.messages)
      .flatMap(message => message.internal ? [message.internal.id] : []));
    options.pollShellCompletions = async () => (await shellCompletions?.take(sessionId) ?? []).filter(message => {
      const id = message.internal!.id;
      if (seenShellEvents.has(id)) return false;
      seenShellEvents.add(id);
      return true;
    });
    // 插话轮询：把"插入当前运行下一步"的待发条目在模型请求边界提交并注入。
    // Chat 无工具链路是单请求运行，没有安全的下一步，不接轮询（IPC 侧同步拒绝）。
    // 数据库事务同时提交插话与队列变更，成功后才注入运行。
    if (mode !== "chat") options.pollRunAdjustments = createRunAdjustmentPoller(
      sessionId, runId, chatsStore, undefined, () => broadcastChatsChanged(),
    );
    options.requestUserClarification = background ? undefined : (card) => requestUserClarification(card, (cardData) => {
      send({ type: "CUSTOM", name: "cyrene.choice", value: cardData, threadId, runId });
    }, (settlement) => {
      send({ type: "CUSTOM", name: "cyrene.choice.dismiss", value: settlement, threadId, runId });
    }, { runId, revision: 1 });

    // Learn 模式：配置 Obsidian Vault 并注册工具
    if (mode === "learn" && session.workspaceBinding?.workspaceRoot) {
      try {
        obsidianWorkspace.configure({
          enabled: true,
          vaultPath: session.workspaceBinding.workspaceRoot,
        });
      } catch (error) {
        // 守卫已注册：configure 失败时必须释放，否则该会话永久拒绝新 run。
        // 语义保持"配置失败 → 中断本次 run"（learn 工具不可用时不静默降级）。
        throw error;
      }
      try {
        registerObsidianTools();
        registeredLearnTools = true;
      } catch (err) {
        console.warn("[Learn] Obsidian 工具注册失败：", err);
      }
    }

    const threadId = `thread-${Date.now()}`;
    const agent = new CyreneAgent({ threadId, description: "Cyrene 主聊天" });
    // 纯 ChatLoop 没有 Harness 生命周期，由 bridge 将已接纳的 run 标记为 running；
    // Chat 启用工具时会进入 Harness，由 Harness adapter 创建同一条运行记录。
    if (mode === "chat" && (options.tools ?? []).length === 0) {
      await database.call("runs.create", { conversationId: sessionId, runId });
    }

    let pendingRunFinishedEvent: unknown | null = null;
    // exactly-once settlement gate。
    // complete / error 两条 RxJS 回调都会先 trySettle，只有第一次进入的那条会真正发出终态事件。
    // 这覆盖：upstream 连续发两个 terminal、success 后 error、error 后 success 等竞态。
    const settlementGate = new RunSettlementGate();
    let lifecycleEnded = false;
    // run 终态统一清理：从 activeRuns 移除 + 清理该 run 关联的 pending 审批/选择卡。
    // 审批卡不再设超时，任何终态路径（success/cancelled/timeout/error）都必须走到这里，
    // 否则 pending promise 会永久悬挂；取消时会广播 PERMISSION_APPROVAL_SETTLED 让渲染端清卡。
    const cleanupRunState = (): void => {
      activeRuns.delete(runId);
      cancelPendingChoicesForRun(runId);
      cancelPendingApprovalsForRun(runId);
      cancelPendingQuizzesForRun(runId);
      detachPendingTurnWatchers?.();
      detachPendingTurnWatchers = null;
    };
    const endLifecycle = async (): Promise<void> => {
      if (lifecycleEnded) return;
      lifecycleEnded = true;
      // 已接受的插话入册但不自动重跑；旧版本仅标记的条目仍回普通队列。
      // 先提交再释放守卫，确保下一次用户续跑能读到这些消息。
      try {
        await settlePendingAdjustments();
      } catch (err) {
        console.warn("[AgUiBridge] 插话标记复位失败:", err);
      }
      await settleRunCompletions(sessionId, runId, settlementGate.get()?.status === "success");
      // 释放会话守卫（compare-and-delete）并 resolve settled：
      // 等待中的 takeover 此刻才被放行，保证其开局时旧 run 的 checkpoint 已落盘。
      releaseSessionGuard?.();
      releaseSessionGuard = null;
      // Learn 模式：注销 Obsidian 工具
      if (mode === "learn") {
        try { unregisterObsidianTools(); } catch { /* ignore */ }
      }
      endConversation();
      backgroundRunControllers.delete(runAbortController);
      shellCompletions?.kick(sessionId);
    };

    // <think> 标签过滤器：按单条 assistant message 隔离（TEXT_MESSAGE_START ~ END）
    // leading-only 模式：只在消息开头以 <think> 开头时才过滤，避免误删正文中的 <think> 讨论
    let thinkFilter: ThinkStreamFilter | null = null;
    let timePrefixFilter: ChatTimeStreamPrefixFilter | null = null;
    const thinkFilterMode: ThinkFilterMode = "leading-only";
    let pendingTextStart: { type: string; messageId?: string; [key: string]: unknown } | null = null;
    let textStartForwarded = false;
    let embeddedReasoningStarted = false;
    let embeddedReasoningMessageId = "";
    const forwardTextStart = (): void => {
      if (!pendingTextStart || textStartForwarded) return;
      textStartForwarded = true;
      send(pendingTextStart);
    };
    const forwardEmbeddedReasoning = (delta: string): void => {
      if (!delta) return;
      if (!embeddedReasoningStarted) {
        embeddedReasoningStarted = true;
        embeddedReasoningMessageId = `${pendingTextStart?.messageId ?? runId}-reasoning`;
        send({
          type: "REASONING_MESSAGE_START",
          messageId: embeddedReasoningMessageId,
          role: "reasoning",
          threadId,
          runId,
        });
      }
      send({
        type: "REASONING_MESSAGE_CONTENT",
        messageId: embeddedReasoningMessageId,
        delta,
        threadId,
        runId,
      });
    };
    const endEmbeddedReasoning = (): void => {
      if (!embeddedReasoningStarted) return;
      send({ type: "REASONING_MESSAGE_END", messageId: embeddedReasoningMessageId, threadId, runId });
      embeddedReasoningStarted = false;
    };

    // 订阅 agent 事件流：每个事件透传渲染端；
    // TEXT_MESSAGE_CONTENT 经 <think> 过滤后再转发；
    // complete/error 时做副作用，并补发一个终态事件让渲染端知道这轮结束。
    perf.mark("agent_run_start");
    if (sourceCompletion && !await canDeliverCompletion(sourceCompletion)) {
      throw new Error("SHELL_COMPLETION_SOURCE_CHANGED");
    }
    if (background && runAbortController.signal.aborted) throw new Error("SHELL_COMPLETION_CANCELLED");
    if (!background) runAbortController.signal.throwIfAborted();
    // 桌面轮次事件：run 真正开跑时登记协调器（立即发布 turn:started）。
    // turn:finished 由协调器在"终态 + 渲染端落盘确认"双条件满足后发布一次。
    if (pendingTurns && sender && !background) {
      pendingTurns.beginTurn({
        runId,
        conversationId: sessionId,
        mode,
        inputMessageId: input.userTurnId ?? "",
        ...(input.assistantTurnId ? { assistantMessageId: input.assistantTurnId } : {}),
        startedAt: turnStartedAt,
        runTimeoutMs: options.timeoutMs,
      });
      // 发起 run 的渲染进程销毁 / 重载 / 导航后，落盘确认永远不会到达，直接清理
      const disposePendingTurn = (): void => { pendingTurns?.disposeEntry(runId); };
      sender.once("destroyed", disposePendingTurn);
      sender.once("did-start-navigation", disposePendingTurn);
      detachPendingTurnWatchers = () => {
        sender.removeListener("destroyed", disposePendingTurn);
        sender.removeListener("did-start-navigation", disposePendingTurn);
      };
    }

    const sub = agent.runWithEvents(options).subscribe({
      next: (baseEvent) => {
        const eventType = (baseEvent as { type?: string })?.type;

        // sticker / memory 等副作用在 complete 回调里执行。前端收到 RUN_FINISHED 后会收尾并取消监听，
        // 所以必须把 RUN_FINISHED 延后到副作用事件之后发送，否则 cyrene.sticker 会晚到而被丢掉。
        if (eventType === "RUN_FINISHED") {
          // 兜底清理：如果 filter 仍存在（TEXT_MESSAGE_END 缺失），销毁
          endEmbeddedReasoning();
          thinkFilter = null;
          timePrefixFilter = null;
          pendingTextStart = null;
          textStartForwarded = false;
          // 通过 settlement gate 保证 only-once terminal。
          // 如果 upstream 已经发过 RUN_FINISHED / RUN_ERROR（gate 已结算），丢弃后续重复事件。
          const terminal = extractTerminalFromRunFinished(baseEvent);
          if (!settlementGate.trySettle(terminal)) {
            return;
          }
          // runtime_error 必须走 RUN_ERROR，不缓存为 RUN_FINISHED。
          // complete 回调据此跳过成功收尾副作用；渲染端只收到 RUN_ERROR 作为终态。
          if (terminal.status === "runtime_error") {
            const reason = terminal.reason ?? "E_RUN_FAILURE";
            const eventMetadata = (baseEvent as { metadata?: unknown }).metadata;
            const modelFailure = eventMetadata && typeof eventMetadata === "object"
              ? (eventMetadata as { cyreneModelFailure?: unknown }).cyreneModelFailure
              : undefined;
            send({
              type: "RUN_ERROR", message: reason, code: reason, threadId, runId,
              ...(isModelFailureInfo(modelFailure) ? { metadata: { cyreneModelFailure: modelFailure } } : {}),
            });
            pendingRunFinishedEvent = null;
            return;
          }
          pendingRunFinishedEvent = baseEvent;
          return;
        }

        // <think> 过滤：拦截 TEXT_MESSAGE_* 事件
        if (eventType === "TEXT_MESSAGE_START") {
          thinkFilter = createThinkFilter(thinkFilterMode);
          timePrefixFilter = new ChatTimeStreamPrefixFilter();
          pendingTextStart = baseEvent as typeof pendingTextStart;
          textStartForwarded = false;
          embeddedReasoningStarted = false;
          embeddedReasoningMessageId = "";
          return;
        }

        if (eventType === "TEXT_MESSAGE_CONTENT") {
          if (!thinkFilter) {
            // 没有 START 边界（异常），原样转发
            send(baseEvent);
            return;
          }
          const event = baseEvent as { type: string; delta?: string };
          const rawDelta = typeof event.delta === "string" ? event.delta : "";
          const visibleDelta = timePrefixFilter?.push(thinkFilter.push(rawDelta)) ?? thinkFilter.push(rawDelta);
          forwardEmbeddedReasoning(thinkFilter.takeThinking());
          if (visibleDelta) {
            endEmbeddedReasoning();
            forwardTextStart();
            send({ ...event, delta: visibleDelta });
          }
          // visibleDelta 为空时跳过发送（不产生空 CONTENT 事件）
          return;
        }

        if (eventType === "TEXT_MESSAGE_END") {
          if (thinkFilter) {
            const tail = timePrefixFilter?.push(thinkFilter.flush()) ?? thinkFilter.flush();
            const timeTail = timePrefixFilter?.finish() ?? "";
            forwardEmbeddedReasoning(thinkFilter.takeThinking());
            if (tail || timeTail) {
              endEmbeddedReasoning();
              forwardTextStart();
              // flush 出的尾部文本作为最后一个 CONTENT 发送，确保在 END 之前到达
              send({ type: "TEXT_MESSAGE_CONTENT", delta: `${tail}${timeTail}`, threadId, runId });
            }
            thinkFilter = null;
            timePrefixFilter = null;
          }
          endEmbeddedReasoning();
          if (textStartForwarded) send(baseEvent);
          pendingTextStart = null;
          textStartForwarded = false;
          return;
        }

        // 其他事件原样透传
        send(baseEvent);
      },
      error: async (err) => {
        endEmbeddedReasoning();
        thinkFilter = null; // 错误时丢弃残留 filter 状态
        pendingTextStart = null;
        textStartForwarded = false;
        let message = err instanceof Error ? err.message : String(err);
        // 安全兜底：确保不泄漏原始 DOMException / AbortError 文本
        if (!message || message.includes("This operation was aborted") || message.includes("AbortError")) {
          message = "操作已中断，请重试。";
        }
        console.error("[AgUiBridge] run 失败:", message);
        perf.dump();
        const code = err instanceof AgentRuntimeError ? err.code : undefined;
        const modelFailure = err instanceof AgentRuntimeError ? err.modelFailure : undefined;
        // runtime error 必须经过同一个 settlement gate。
        // 如果 upstream 已经发过 RUN_FINISHED（gate 已结算为 success / cancelled / timeout），
        // 这里直接丢弃 RUN_ERROR，避免渲染端收到第二终态。
        // pendingRunFinishedEvent 仍会在 complete 回调里发出（如果 complete 被调用）；
        // 若 complete 不会被调用（error 后 RxJS 不再调 complete），则下面兜底直接发 RUN_FINISHED。
        const errorTerminal: CyreneRunTerminalResult = {
          status: "runtime_error",
          reason: code ?? "E_RUN_FAILURE",
          externalEffectsMayContinue: true,
        };
        if (!settlementGate.trySettle(errorTerminal)) {
          // 已结算：检查是否需要补发缓存的 RUN_FINISHED。
          // 仅当 RUN_FINISHED 被 next 缓存但尚未发出（complete 未触发）时才补发。
          if (pendingRunFinishedEvent) {
            send(pendingRunFinishedEvent);
            pendingRunFinishedEvent = null;
          }
          // 终态在 next(RUN_FINISHED) 已结算（success/cancelled/timeout），complete 可能不再被调用
          const settled = settlementGate.get();
          if (settled) {
            pendingTurns?.settleTerminal(runId, {
              status: settled.status,
              durationMs: Date.now() - turnStartedAt,
            });
          }
          await database.call("runs.terminal", runId, settled?.status === "success" ? "completed" : "failed").catch(error => console.error("[AgUiBridge] 运行回执写入失败:", error));
          cleanupRunState();
          endLifecycle();
          return;
        }
        // 桌面轮次终态登记（协调器内幂等：首个终态生效）
        pendingTurns?.settleTerminal(runId, {
          status: "runtime_error",
          durationMs: Date.now() - turnStartedAt,
        });
        // 补发 RUN_ERROR 事件，渲染端据此收尾（invoke 早已 resolve，靠事件驱动）
        send({ type: "RUN_ERROR", message, code, threadId, runId,
          ...(modelFailure ? { metadata: { cyreneModelFailure: modelFailure } } : {}),
        });
        await database.call("runs.terminal", runId, "failed", Date.now(), code ?? "E_RUN_FAILURE").catch(error => console.error("[AgUiBridge] 运行回执写入失败:", error));
        cleanupRunState();
        endLifecycle();
      },
      complete: async () => {
        perf.mark("agent_run_complete");
        // run 终态同步会话统计：assistant 回复只进轨迹投影、不经 chats-store 落盘，
        // 在 RUN_FINISHED 送达渲染端之前对齐 messageCount/updatedAt，
        // 侧栏的最近聊天时间、排序与未读检测才能看到本轮新消息
        try {
          const projection = await journal.readProjection(sessionId);
          (await chatsStore.syncSessionStats(sessionId, projection.messages.length));
        } catch { /* 统计同步尽力而为：失败不改变 run 终态语义 */ }
        // complete 路径下 settlement 应已由 next(RUN_FINISHED) 写入。
        // 若 upstream 走裸 complete（没有 RUN_FINISHED），必须补发一个合成的 RUN_FINISHED，
        // 否则 renderer 收到零个终态事件，exactly-once 退化为 at-most-once。
        // 若已被 error 路径或 runtime_error RUN_FINISHED 结算，则保持该终态，不再补发。
        if (!settlementGate.isSettled()) {
          const synthesizedTerminal: CyreneRunTerminalResult = {
            status: "success",
            externalEffectsMayContinue: false,
          };
          settlementGate.trySettle(synthesizedTerminal);
          pendingRunFinishedEvent = {
            type: "RUN_FINISHED",
            threadId,
            runId,
            result: synthesizedTerminal,
          };
        }
        const settlement = settlementGate.get();
        const isSuccessfulCompletion = settlement?.status === "success";
        await database.call("runs.terminal", runId, isSuccessfulCompletion ? "completed" : settlement?.status === "cancelled" ? "cancelled" : "failed", Date.now(), settlement?.reason).catch(error => console.error("[AgUiBridge] 运行回执写入失败:", error));
        cleanupRunState();
        // 桌面轮次终态登记：complete 与 error 双路径都会调用，协调器只认首个终态
        if (settlement) {
          pendingTurns?.settleTerminal(runId, {
            status: settlement.status,
            durationMs: Date.now() - turnStartedAt,
          });
        }
        try {
          // cancelled / timeout / runtime_error 不跑成功收尾副作用
          // （sticker / memory / learn-progress / 历史召回）。
          // 这些副作用假定 run 已经成功产出回复；其他终态不能保证有可用 finalAnswer。
          if (agent.lastResult && isSuccessfulCompletion && !background) {
            const lastResult = agent.lastResult;
            const effects = await perf.track("on_run_finished", async () => onFinished(lastResult, latestUserText, {
              source: "desktop",
              mode,
              conversationId: sessionId,
              runId,
              assistantEntryId: options.transcriptSink?.getLastAssistantEntryId?.() ?? input.assistantTurnId ?? runId,
              userTurnId: currentUser?.turnId,
            }));
            if (mode !== "code" && effects?.sticker !== undefined) {
              send({
                type: "CUSTOM",
                name: "cyrene.sticker",
                value: effects.sticker,
                threadId,
                runId,
              });
            }
            // 历史召回用：把这轮对话存入向量库（异步，不阻塞，失败不影响主流程）
            // 放在 onFinished 之后，确保记忆/sticker 等副作用先跑完
            void indexConversationTurn(
              input.sessionId || "default",
              latestUserText,
              lastResult.reply,
            );

            // Learn 模式：静默更新学习进度（异步，不阻塞，失败不影响主流程）
            if (mode === "learn" && obsidianWorkspace.isReady()) {
              const adapter = getAdapterForConfig({
                provider: options.settings.provider,
                baseUrl: options.settings.baseUrl,
                model: options.settings.model,
                apiKey: options.settings.apiKey,
              });
              // 取走本轮抽查的实测作答（take 语义：取后即清，避免重复计入）
              const quizEvidence = takeQuizEvidenceForRun(runId);
              void runLearnPostTurnHook({
                workspaceRoot: session.workspaceBinding!.workspaceRoot,
                adapter,
                cfg: {
                  provider: options.settings.provider,
                  baseUrl: options.settings.baseUrl,
                  model: options.settings.model,
                  apiKey: options.settings.apiKey,
                },
                systemPrompt: options.soulSystemBaseContent ?? "",
                userMessage: latestUserText,
                assistantMessage: lastResult.reply,
                quizEvidence: quizEvidence.length > 0 ? quizEvidence : undefined,
              });
            }
          }
        } catch (err) {
          console.warn("[AgUiBridge] 副作用失败（不影响结果）:", err);
        }
        // 先保存未注入的已发送消息并释放守卫，再让渲染端处理终态及后续发送。
        await endLifecycle();
        if (background) broadcastChatsChanged();
        // runtime_error 已在 next 回调发过 RUN_ERROR，complete 不再补发终态事件。
        if (settlement?.status === "runtime_error") {
          pendingRunFinishedEvent = null;
        } else if (pendingRunFinishedEvent) {
          send(pendingRunFinishedEvent);
          pendingRunFinishedEvent = null;
        }
        perf.dump();
      },
    });
    if (background) inbox.acknowledge(sessionId, seenShellEvents);
    // 同步 Observable 在 subscribe() 返回前可能已 complete 并 delete(runId)。
    // 若此时再无条件 set，会把已结算的 run 重新加入 map，留下幽灵 active run。
    // 仅在未结算（async、仍在运行）时才登记，供 cancel 取消用。
    if (!settlementGate.isSettled()) {
      activeRuns.set(runId, { subscription: sub, endLifecycle, abortController: runAbortController });
    }

    // invoke 立刻返回 ack，不等 Observable 结束。
    // 终态（RUN_FINISHED/RUN_ERROR）由事件流承载，渲染端据此 offEvent + 收尾。
    // 这样避免 invoke reply 与 send 事件的投递顺序竞争导致 offEvent 提前取消监听。
    return { success: true, runId };
    } catch (error) {
      const cancelled = !background && runAbortController.signal.aborted;
      if (cancelled) inbox.suppressWake(sessionId);
      let cleanupError: unknown;
      try {
        await settlePendingAdjustments();
      } catch (failure) { cleanupError = failure; }
      await settleRunCompletions(sessionId, runId, false);
      activeRuns.delete(runId);
      cancelPendingChoicesForRun(runId);
      cancelPendingApprovalsForRun(runId);
      cancelPendingQuizzesForRun(runId);
      detachPendingTurnWatchers?.();
      pendingTurns?.disposeEntry(runId);
      if (registeredLearnTools) { try { unregisterObsidianTools(); } catch { /* ignore */ } }
      if (admitted) await database.call("runs.terminal", runId, cancelled ? "cancelled" : "failed", Date.now(), (error as Error).message).catch(failure => console.error("[AgUiBridge] 失败回执写入失败:", failure));
      releaseSessionGuard?.();
      backgroundRunControllers.delete(runAbortController);
      endConversation();
      // 后台失败由派发器统一延迟重试，不能用立即定时器覆盖退避。
      if (!background && !cancelled && !cleanupError) shellCompletions?.kick(sessionId);
      if (cleanupError) throw cleanupError;
      if (cancelled) return { success: false, runId, status: "cancelled" };
      throw error;
    }
    } catch (error) {
      endConversation();
      const requestId = input.transcriptRewind ? input.assistantTurnId : input.currentUser?.turnId ?? input.userTurnId ?? input.assistantTurnId;
      if (input.sessionId && requestId) await getConversationDatabase(app.getPath("userData")).call("runs.failRequest", input.sessionId, requestId, (error as Error).message).catch(failure => console.error("[AgUiBridge] 接纳准备失败回执写入失败:", failure));
      throw error;
    }
  };
  // 后台结束派发只能由主进程发起，渲染端输入不能指定这一标记。
  // 从收到 IPC 到返回 runId 之间，停止也必须精确指向这一轮。
  const starting = new Set<{ input: AguiRunInput; controller: AbortController }>();
  ipc.handle(IPC.AGUI_RUN, async (event: IpcMainInvokeEvent, input: AguiRunInput) => {
    const entry = { input, controller: new AbortController() };
    starting.add(entry);
    try { return await dispatchRun(event, input, false, undefined, entry.controller); }
    finally { starting.delete(entry); }
  });

  ipc.handle(IPC.AGUI_CANCEL, async (_event, target?: AguiCancelTarget) => {
    if (target && typeof target === "object") {
      const { sessionId } = target;
      const byMessage = "messageId" in target;
      const id = byMessage ? target.messageId : target.assistantTurnId;
      if (typeof sessionId !== "string" || !sessionId || typeof id !== "string" || !id) return false;
      for (const { input, controller } of starting) {
        if (input?.sessionId === sessionId && (byMessage ? input.currentUser?.turnId : input.assistantTurnId) === id) { inbox.suppressWake(sessionId); controller.abort(); }
      }
      const active = sessionActiveRuns.get(sessionId);
      if (active && (byMessage ? active.messageId : active.assistantTurnId) === id) { inbox.suppressWake(sessionId); active.abort(); }
      if (byMessage) {
        // 认领与派发之间已有持久回执；取消后迟到的 runs.admit 会读到 cancelled。
        await getConversationDatabase(app.getPath("userData")).call("runs.cancelUnstartedRequest", sessionId, id);
      }
      return true;
    }
    const runId = target;
    // 通过 abort signal 触发 harness 的 cancelled 流程，
    // 而非粗暴 unsubscribe()。后者会阻止 RUN_FINISHED(result.status="cancelled")
    // 送达渲染端。abort() 让 harness 自然返回 cancelled → CyreneAgent 发出
    // RUN_FINISHED → complete 回调清理 activeRuns + endLifecycle。
    // 每个 run 持有独立 AbortController，cancel 一个 runId 绝不影响其他 run。
    const abortRun = (id: string): void => {
      for (const [sessionId, active] of sessionActiveRuns) {
        if (active.runId === id) inbox.suppressWake(sessionId);
      }
      const run = activeRuns.get(id);
      if (run && !run.abortController.signal.aborted) {
        run.abortController.abort();
      }
      // 清理该 run 关联的 pending permission / ask_user / pop_quiz 卡片。
      // 渲染端通过 RUN_FINISHED(result.status="cancelled") 自然收到卡片关闭信号。
      cancelPendingChoicesForRun(id);
      cancelPendingApprovalsForRun(id);
      cancelPendingQuizzesForRun(id);
    };
    if (runId) {
      abortRun(runId);
    } else {
      for (const id of [...activeRuns.keys()]) {
        abortRun(id);
      }
    }
    return true;
  });

  // ── 调整：把待发条目标记为"插入当前运行下一步" ──
  // 绑定会话当前活跃运行（会话级运行守卫是唯一可信来源）。
  // 无活跃运行、Chat 模式（单请求运行没有安全的下一步）、条目带附件、
  // 已被认领或已标记其他运行时明确拒绝，消息留在普通队列并返回最新权威队列。
  ipc.handle(IPC.CHATS_PENDING_ADJUST, async (event: IpcMainInvokeEvent, payload: unknown) => {
    const body = payload as { sessionId?: unknown; messageId?: unknown };
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
    const messageId = typeof body?.messageId === "string" ? body.messageId : "";
    if (!sessionId || !messageId) return { ok: false, error: "invalid-payload" };
    const session = await loadComposedSession(sessionId);
    if (!session) return { ok: false, error: "session-not-found" };
    const active = sessionActiveRuns.get(sessionId);
    if (!active) {
      return { ok: false, error: "no-active-run", queue: (await chatsStore.getPendingMessages(sessionId)) ?? [] };
    }
    const mode = session.mode ?? (session.purpose === "proactive-chat" ? "chat" : "work");
    if (mode === "chat") {
      return { ok: false, error: "no-safe-next-step", queue: (await chatsStore.getPendingMessages(sessionId)) ?? [] };
    }
    const result = (await chatsStore.markPendingAdjust(sessionId, messageId, active.runId));
    if (result.ok) {
      // 标记写盘期间运行可能已结束，补做终态入册，避免已显示的消息滞留在旧运行。
      if (sessionActiveRuns.get(sessionId)?.runId !== active.runId) {
        await chatsStore.resetPendingAdjustByRun(sessionId, active.runId);
      }
      broadcastChatsChanged(event.sender);
    }
    return result;
  });
}
