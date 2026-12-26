// init-channels —— channels 模块的主入口。由 index.ts 在 app.whenReady() 调一次。
//
// 已接入渠道：飞书（长连接）、微信（ilink 协议）、QQ（NapCat OneBot）、QQ 机器人（官方网关）。
// 另含消息日志与渠道安装进度上报。
//
// 生命周期（Task 1 起，显式化）：
//   - initializeChannels()：注入 dispatcher、注册 adapter、注册 IPC（无网络/定时器副作用）
//   - startChannels()：启动 inbound-server + 所有 adapter（真正的网络启动）
//   - shutdownChannels()：停 adapter + inbound-server，并复位两个 flag
//
// 注意：startChannels 必须晚于 initRAG / initMcpManager / loadModelSettings。
import { app, BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { getQqStartupMode } from "../qq-modules/startup-recovery";
import { registerQqModuleActionIpc, type QqModuleActionBinding } from "../qq-modules/action-ipc";
import { getQqModuleInstallationStatus } from "../qq-modules/installation-status";
import { IPC } from "../../shared/ipc-channels";
import { CHANNEL_RESTART_ERROR, type ChannelRestartResult } from "../../shared/channel-restart";
import { createIpcScope, type IpcScope } from "../application/ipc-scope";
import {
  loadChannelsSettings,
  readQqModulePreflightToken,
  saveChannelsSettings,
} from "./settings-store";
import { channelManager } from "./manager";
import type { MessageHandler } from "./types";
import { getChannelConversationBindingStore } from "./conversation-binding-store";
import { listSessions, getSession } from "../chats/chats-store";
import {
  bindContextConversation,
  getContextBindingSnapshot,
  unbindContextConversation,
} from "./conversation-binding-api";
import { startInboundServer, stopInboundServer } from "./inbound-server";
import { FeishuAdapter } from "./adapters/feishu";
import { ILinkBotAdapter, loadCredentials } from "./adapters/wechat/ilink-bot-adapter";
import { QqRoutingAdapter } from "./adapters/qq-routing-adapter";
import { NapCatAdapter } from "./adapters/qq/napcat-adapter";
import { resolveQqListenAuthRequirement } from "./qq-listen-policy";
import { QqBotAdapter } from "./adapters/qqbot/qqbot-adapter";
import { getRecentLog, clearLog, reloadLogFromDisk } from "./message-log";
import { logger, LogTag } from "../logger";

const LOG = "[ChannelsInit]";

let initialized = false;
let started = false;
let channelsLifetime = new AbortController();
let conversationLifecycle: {
  onUserMessage(): void;
  onConversationStarted(): void;
  onConversationEnded(): void;
} | null = null;

export function setChannelsConversationLifecycle(lifecycle: typeof conversationLifecycle): void {
  conversationLifecycle = lifecycle;
}
/** 微信 adapter 全局引用（UI 登录按钮需要） */
let wxAdapter: ILinkBotAdapter | null = null;
type WechatLoginAttempt = {
  controller: AbortController;
  ownerId: number;
  id?: string;
};
let wechatLogin: WechatLoginAttempt | undefined;
let connectedWechatLogin: { ownerId: number; id?: string; botId: string } | undefined;
let qqAdapter: NapCatAdapter | null = null;
let qqRouting: QqRoutingAdapter | null = null;
let qqModuleActions: QqModuleActionBinding | undefined;
let qqBotAdapter: QqBotAdapter | null = null;

export interface InitializeChannelsOptions {
  ipc?: IpcScope;
  /** Host-only recovery decision. Unknown/incomplete module state must block QQ startup. */
  qqStartupMode?: "legacy" | "blocked";
  /** Trusted composition only; never renderer input. Called after dispatch binding and before ordinary startup. */
  configureQqRouting?: (router: QqRoutingAdapter) => QqModuleActionBinding | void;
  handleIncoming: MessageHandler;
  reloadDispatcherSettings: () => void;
}

function getPublicChannelsSettings(): Record<string, unknown> {
  const settings = loadChannelsSettings();
  return {
    ...settings,
    qq: {
      ...settings.qq,
      accessToken: undefined,
      hasAccessToken: Boolean(settings.qq.accessToken),
    },
    qqbot: {
      ...settings.qqbot,
      appSecret: undefined,
      hasAppSecret: Boolean(settings.qqbot.appSecret),
    },
  };
}
/** 应用启动编排在核心阶段调用一次。只做装配，无网络副作用，并且可重复调用。 */
export function initializeChannels(options: InitializeChannelsOptions): void {
  if (initialized) return;
  initialized = true;
  channelsLifetime = new AbortController();
  reloadLogFromDisk();

  // 将当前子系统的消息入口注入渠道管理器。
  channelManager.setDispatcher(async (msg) => {
    conversationLifecycle?.onUserMessage();
    conversationLifecycle?.onConversationStarted();
    try {
      return await options.handleIncoming(msg);
    } finally {
      conversationLifecycle?.onConversationEnded();
    }
  });

  // 注册 adapter（不启动，startChannels 时统一 startAll）
  registerAdapters(options);

  // 注册全局 IPC
  registerChannelsIpc(options.ipc, options.reloadDispatcherSettings);

  logger.info(LogTag.Channels, "channels module initialized");
}

/** 注册各渠道 adapter。adapter 构造不产生网络副作用，真正的连接在 startChannels。 */
function registerAdapters(options: InitializeChannelsOptions): void {
  const feishuAdapter = new FeishuAdapter();
  channelManager.register(feishuAdapter);

  // 注册微信 adapter（iLink 直连微信，不依赖 OpenClaw Gateway）
  // 改为 module-level handle，UI 登录按钮也能拿到
  wxAdapter = new ILinkBotAdapter();
  channelManager.register(wxAdapter);

  qqAdapter = new NapCatAdapter(broadcastChannelsStatus);
  const lifetime = channelsLifetime.signal;
  const userDataPath = app.getPath("userData");
  const legacyStartupMode = (): "legacy" | "blocked" => options.qqStartupMode === "blocked" ? "blocked" : getQqStartupMode(userDataPath);
  const router = new QqRoutingAdapter(qqAdapter, legacyStartupMode(),
    () => { if (!lifetime.aborted && qqRouting === router) broadcastChannelsStatus(); }, legacyStartupMode,
    () => loadChannelsSettings()?.qq?.enabled !== false);
  qqRouting = router;
  // Trusted QQ actions can start a quarantined module before background startAll.
  channelManager.register(router, { bindBeforeStart: true, independentlyManaged: () => router.shouldPreserveForSettingsRestart() });
  const binding = options.configureQqRouting?.(router);
  qqModuleActions = binding ? {
    isTrustedSender: (event) => binding.isTrustedSender(event),
    shutdown: () => binding.shutdown(),
    port: { execute: (command) => {
      const action = command.action;
      if (action !== "confirm-setup" && action !== "confirm-migration" && action !== "confirm-recovery" && action !== "confirm-reconfigure") {
        return binding.port.execute(command);
      }
      // An ordinary legacy restart may already have revoked the route's lease.
      // Do not start any transaction or ACK events through a detached dispatcher.
      if (lifetime.aborted || !channelManager.hasLiveDispatcher(router)) return { ok: false, error: "busy" };
      return router.protectConfirmedOperation(() => binding.port.execute(command));
    } },
  } : undefined;

  qqBotAdapter = new QqBotAdapter(broadcastChannelsStatus);
  channelManager.register(qqBotAdapter);
}

/** 显式启动：inbound-server + 所有已注册 adapter。必须晚于 initRAG / initMcpManager。idempotent。 */
export async function startChannels(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw signal.reason;
  if (started) return;
  started = true;
  const lifetime = channelsLifetime.signal;

  // 启动 inbound-server
  try {
    const handle = await startInboundServer();
    logger.info(LogTag.InboundServer, `listening on http://127.0.0.1:${handle.port}`);
  } catch (err) {
    console.error(LOG, "入站 server 启动失败:", err);
  }

  if (signal?.aborted) {
    await stopInboundServer();
    throw signal.reason;
  }

  if (lifetime.aborted) {
    await stopInboundServer();
    return;
  }

  // startAll 的取消由管理器负责，退出时必须能立即调用 stopAll。
  await channelManager.startAll();
  if (lifetime.aborted) return;

  logger.info(LogTag.Channels, "channels module started");
  broadcastChannelsStatus();
}

/** app.on('before-quit') 调 */
export async function shutdownChannels(): Promise<void> {
  // Do not wait for ordinary restart: stopAll owns cancellation of in-flight
  // starts, and this signal prevents a restart still stopping from starting later.
  channelsLifetime.abort();
  wechatLogin?.controller.abort();
  wechatLogin = undefined;
  connectedWechatLogin = undefined;
  wxAdapter = null;
  // Confirmed lifecycle work must settle before channel teardown can finish.
  // The trusted binding prevents a late candidate start after shutdown.
  try {
    if (qqModuleActions) {
      const binding = qqModuleActions;
      // The host must own QQ rollback/stop; independent channels need not wait
      // for it under application's overall quit budget.
      const results = await Promise.allSettled([
        (async () => binding.shutdown())(),
        channelManager.stopAll(id => id === "qq"),
      ]);
      for (const result of results) if (result.status === "rejected") throw result.reason;
    }
  }
  finally {
    await channelManager.stopAll();
    await stopInboundServer();
    qqModuleActions = undefined;
    initialized = false;
    started = false;
  }
}

/** 注册进程间通信处理器。 */
function registerChannelsIpc(
  ipcOption: IpcScope | undefined,
  reloadDispatcherSettings: () => void,
): void {
  const ipc = ipcOption ?? createIpcScope();
  registerQqModuleActionIpc(ipc, qqModuleActions);
  ipc.handle(IPC.CHANNELS_GET_CONFIG, () => getPublicChannelsSettings());

  ipc.handle(IPC.CHANNELS_SAVE_CONFIG, (_e, patch: unknown, connect: unknown = false) => {
    const previous = loadChannelsSettings();
    // The module runs a confirmed configuration snapshot. Do not report legacy
    // setting edits as effective permission revocation while it still uses that snapshot.
    if (qqRouting && patch && typeof patch === "object" && Object.prototype.hasOwnProperty.call(patch, "qq")) {
      if (qqRouting.isLegacyBlocked()) throw new Error(CHANNEL_RESTART_ERROR.qqManaged);
      // During the confirmed handoff the old route may still be serving its
      // existing listener. Do not persist settings that ordinary restart must skip.
      if (qqRouting.shouldPreserveForSettingsRestart()) throw new Error(CHANNEL_RESTART_ERROR.qqBusy);
      if (qqRouting.isLegacyStartBlocked()) throw new Error(CHANNEL_RESTART_ERROR.qqManaged);
    }
    saveChannelsSettings(patch as Parameters<typeof saveChannelsSettings>[0]);
    // save 的返回值会将缺省密钥补成空串；两侧必须使用相同的持久化读取形态。
    const current = loadChannelsSettings();
    reloadDispatcherSettings();
    // 显式连接也可重试原配置，但仅限本次提交且已启用的内置渠道。
    const changed = (["wechat", "feishu", "qq", "qqbot"] as const)
      .filter((id) => JSON.stringify(previous[id]) !== JSON.stringify(current[id])
        || (connect === true && patch != null && typeof patch === "object"
          && Object.hasOwn(patch, id) && current[id].enabled));
    return Promise.all(changed.map(async (id) => {
      if (id === "wechat" && !current.wechat.enabled) {
        wechatLogin?.controller.abort();
        wechatLogin = undefined;
        connectedWechatLogin = undefined;
      }
      await channelManager.stopOne(id);
      if (restartSignal.aborted) throw new Error(CHANNEL_RESTART_ERROR.shuttingDown);
      if (id === "qq" && qqRouting?.shouldPreserveForSettingsRestart()) {
        throw new Error(CHANNEL_RESTART_ERROR.qqNotApplied);
      }
      // QQ 即使停用旧监听，也需要恢复显式模块配置使用的受信任路由。
      if (started && (id === "qq" || loadChannelsSettings()[id].enabled)) await channelManager.startOne(id);
    })).then(() => {
      broadcastChannelsStatus();
      return getPublicChannelsSettings();
    });
  });

  ipc.handle(IPC.CHANNELS_LIST, () => channelManager.listChannels());

  ipc.handle(IPC.CHANNELS_GET_STATUS, () => channelManager.getAllStatus());
  ipc.handle(IPC.CHANNELS_QQ_MODULE_INSTALLATION_STATUS, (_e, input: unknown) => getQqModuleInstallationStatus(input, undefined, readQqModulePreflightToken));

  // QQ 监听鉴权预检：渲染进程看不到网络接口，无法自行判断监听地址是否回环，
  // 因此「是否需要 Access Token」只能由主进程给出（与启动时的硬校验同一实现）。
  ipc.handle(IPC.CHANNELS_QQ_RESOLVE_AUTH_REQUIREMENT, (_e, payload: unknown) =>
    resolveQqListenAuthRequirement(
      (payload ?? {}) as { listenMode?: unknown; customHost?: unknown },
    ),
  );

  const restartSignal = channelsLifetime.signal;
  ipc.handle(IPC.CHANNELS_RESTART, async (_e, requiredTarget?: unknown): Promise<ChannelRestartResult> => {
    if (restartSignal.aborted) return { ok: false, error: CHANNEL_RESTART_ERROR.shuttingDown };
    if (requiredTarget !== undefined && requiredTarget !== "qq") return { ok: false, error: CHANNEL_RESTART_ERROR.invalidTarget };
    let qqSkipped: typeof CHANNEL_RESTART_ERROR.qqManaged | typeof CHANNEL_RESTART_ERROR.qqBusy | undefined;
    // Preserve explicit QQ lifecycle work even while the old route is draining.
    // Remember which stop/start iteration skipped it, even if the handoff
    // finishes while another adapter's stop or start is still pending.
    const restarted = await channelManager.restartAll((id) => {
      if (id !== "qq" || !qqRouting?.shouldPreserveForSettingsRestart()) return false;
      qqSkipped ??= qqRouting.isLegacyBlocked() ? CHANNEL_RESTART_ERROR.qqManaged : CHANNEL_RESTART_ERROR.qqBusy;
      return true;
    }, restartSignal);
    if (restartSignal.aborted) return { ok: false, error: CHANNEL_RESTART_ERROR.shuttingDown };
    broadcastChannelsStatus();
    if (requiredTarget === "qq") {
      if (qqSkipped) return { ok: false, error: qqSkipped };
      if (qqRouting?.isLegacyStartBlocked()) return { ok: false, error: CHANNEL_RESTART_ERROR.qqManaged };
      if (!restarted.has("qq")) return { ok: false, error: CHANNEL_RESTART_ERROR.qqNotApplied };
    }
    return { ok: true };
  });

  // ── 微信 IPC (iLink 直连版) ───────────────────────────────────────────────────────

  ipc.handle(IPC.CHANNELS_WECHAT_RUNTIME_DETECT, () => {
    // iLink Bot API 是腾讯的远程协议，不需本地安装
    return { installed: true, version: "ilink/1.0.0" };
  });

  ipc.handle(IPC.CHANNELS_WECHAT_LOGIN_START, async (event: IpcMainInvokeEvent, attemptId?: string) => {
    const adapter = wxAdapter;
    if (!adapter) return { ok: false, error: "adapter 未初始化" };
    const owner = event.sender;
    if (owner.isDestroyed()) return { ok: false, error: "窗口已关闭" };
    wechatLogin?.controller.abort();
    const attempt: WechatLoginAttempt = { controller: new AbortController(), ownerId: owner.id, id: attemptId };
    wechatLogin = attempt;
    const { signal } = attempt.controller;
    const abandon = () => attempt.controller.abort();
    const onNavigation = (navigation: Electron.WebContentsDidStartNavigationEventParams) => {
      if (navigation.isMainFrame && !navigation.isSameDocument) abandon();
    };
    owner.once("destroyed", abandon);
    owner.once("render-process-gone", abandon);
    owner.on("did-start-navigation", onNavigation);
    const detach = () => {
      owner.removeListener("destroyed", abandon);
      owner.removeListener("render-process-gone", abandon);
      owner.removeListener("did-start-navigation", onNavigation);
    };
    signal.addEventListener("abort", detach, { once: true });
    const finish = () => {
      detach();
      signal.removeEventListener("abort", detach);
      if (wechatLogin === attempt) wechatLogin = undefined;
    };
    const resultId = attemptId === undefined ? {} : { attemptId };
    try {
      const { fetchQrCode } = await import("./adapters/wechat/ilink-protocol-client.js");
      const { createQrDataUrl } = await import("./adapters/wechat/qr.js");
      const { qrcode, qrcode_img_content } = await fetchQrCode(signal);
      signal.throwIfAborted();
      const dataUrl = await createQrDataUrl(qrcode_img_content, 256);
      signal.throwIfAborted();
      owner.send(IPC.CHANNELS_WECHAT_QRCODE, dataUrl, attemptId);

      void (async () => {
        try {
          const creds = await adapter.login(qrcode, signal);
          signal.throwIfAborted();
          if (loadChannelsSettings().wechat.enabled) await channelManager.startOne(adapter.id);
          signal.throwIfAborted();
          await adapter.confirmLogin(creds, signal);
          connectedWechatLogin = { ownerId: owner.id, id: attemptId, botId: creds.ilinkBotId };
          if (!signal.aborted) owner.send(IPC.CHANNELS_WECHAT_LOGIN_DONE, { ok: true, botId: creds.ilinkBotId, ...resultId });
        } catch (error) {
          if (!signal.aborted) owner.send(IPC.CHANNELS_WECHAT_LOGIN_DONE, { ok: false, error: String(error), ...resultId });
        } finally {
          finish();
        }
      })();
      return { ok: true, hint: "请扫描二维码" };
    } catch (error) {
      finish();
      return { ok: false, error: String(error) };
    }
  });

  ipc.handle(IPC.CHANNELS_WECHAT_LOGIN_CANCEL, (event: IpcMainInvokeEvent, attemptId?: string) => {
    const attempt = wechatLogin;
    if (attempt && attempt.ownerId === event.sender.id && attempt.id === attemptId) {
      attempt.controller.abort();
    } else if (connectedWechatLogin?.ownerId === event.sender.id && connectedWechatLogin.id === attemptId) {
      return { ok: false, connected: true, botId: connectedWechatLogin.botId };
    }
    return { ok: true };
  });

  ipc.handle(IPC.CHANNELS_WECHAT_LOGIN_RESULT, async () => {
    if (!wxAdapter) return { connected: false };
    const status = wxAdapter.getStatus();
    return {
      running: status.phase === "starting",
      connected: status.phase === "running",
      // 本地凭证存在与业务连接运行是两个独立状态；停用不等于注销。
      loggedIn: Boolean(await loadCredentials()),
    };
  });

  ipc.handle(IPC.CHANNELS_WECHAT_PAIRING_LIST, () => {
    // iLink 模式没有 pairing 概念
    return [];
  });

  ipc.handle(IPC.CHANNELS_WECHAT_PAIRING_APPROVE, () => ({ ok: false, error: "iLink 模式不支持 pairing" }));

  ipc.handle(IPC.CHANNELS_WECHAT_LOGOUT, async () => {
    wechatLogin?.controller.abort();
    wechatLogin = undefined;
    connectedWechatLogin = undefined;
    const adapter = wxAdapter;
    if (!adapter) return { ok: false };
    await channelManager.stopOne("wechat");
    await adapter.logout();
    return { ok: true };
  });

  ipc.handle(IPC.CHANNELS_WECHAT_RUNTIME_INSTALL, () => ({
    ok: true,
    hint: "iLink Bot API 是云端协议，无需本地安装",
  }));

  ipc.handle(IPC.CHANNELS_WECHAT_RUNTIME_UPDATE, () => ({ ok: true }));

  ipc.handle(IPC.CHANNELS_WECHAT_INSTALL, async () => {
    const adapter = wxAdapter;
    if (!adapter) return { ok: false };
    await channelManager.stopOne(adapter.id);
    if (restartSignal.aborted) return { ok: false };
    if (started && loadChannelsSettings().wechat.enabled) await channelManager.startOne(adapter.id);
    return { ok: true, phase: "ready" };
  });

  // 飞书长连接：测试连接 = 重建 LarkChannel（SDK 内部会自动跑 WSS handshake）
  ipc.handle(IPC.CHANNELS_FEISHU_TEST_CONNECTION, async () => {
    const adapter = channelManager.getAdapter("feishu") as FeishuAdapter | undefined;
    if (!adapter) return { ok: false, error: "飞书 adapter 未注册" };
    const status = adapter.getStatus();
    if (!status.enabled) return { ok: false, error: "飞书渠道未启用" };
    if (!loadChannelsSettings().feishu.appId || !loadChannelsSettings().feishu.appSecret) {
      return { ok: false, error: "App ID / App Secret 未配置" };
    }
    try {
      await channelManager.stopOne("feishu");
      if (started && loadChannelsSettings().feishu.enabled) await channelManager.startOne("feishu");
      const s = adapter.getStatus();
      if (s.phase === "running") {
        return { ok: true, message: "WSS 长连接已建立" };
      }
      return { ok: false, error: s.message ?? "握手未完成" };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 长连接模式不需要 webhook URL —— 这个 IPC 保留但返回 ok 提示用户用长连接
  ipc.handle(IPC.CHANNELS_FEISHU_TEST_WEBHOOK_REACHABLE, async () => {
    return {
      ok: true,
      message: "长连接模式不需要公网 URL — SDK 已自动建立 WSS 连接",
    };
  });

  ipc.handle(IPC.CHANNELS_QQ_TEST_CONNECTION, async () => {
    if (!qqAdapter) return { ok: false, error: "QQ adapter 未初始化" };
    if (qqRouting?.getDriver() !== "legacy") return { ok: false, error: "QQ_ROUTING_EXPLICIT_ACTIVATION_REQUIRED" };
    return await qqAdapter.testConnection();
  });

  // ── QQ 官方机器人 IPC ─────────────────────────────────────────────────────
  ipc.handle(IPC.CHANNELS_QQBOT_TEST_CONNECTION, async () => {
    if (!qqBotAdapter) return { ok: false, error: "QQ Bot adapter 未初始化" };
    return await qqBotAdapter.testConnection();
  });

  // 消息日志
  ipc.handle(IPC.CHANNELS_LOG_GET, (_e, limit: unknown) => {
    const n = typeof limit === "number" && limit > 0 ? limit : 100;
    return getRecentLog(n);
  });
  ipc.handle(IPC.CHANNELS_LOG_CLEAR, () => {
    clearLog();
    return { ok: true };
  });

  ipc.handle(IPC.CHANNELS_CONTEXT_BINDINGS_GET, async () => {
    return getContextBindingSnapshot(getChannelConversationBindingStore(), (await listSessions()));
  });

  ipc.handle(IPC.CHANNELS_CONTEXT_BIND, (_e, payload: unknown) => {
    return bindContextConversation(
      getChannelConversationBindingStore(),
      payload,
      async (conversationId) => (await getSession(conversationId)) !== null,
    );
  });

  ipc.handle(IPC.CHANNELS_CONTEXT_UNBIND, (_e, sessionId: unknown) => {
    return unbindContextConversation(getChannelConversationBindingStore(), sessionId);
  });
}

/** 工具：把所有 BrowserWindow 广播 channels 状态变更（UI 轮询用）。 */
export function broadcastChannelsStatus(): void {
  const status = channelManager.getAllStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    try {
      win.webContents.send(IPC.CHANNELS_STATUS_CHANGED, status);
    } catch (err) {
      console.warn(LOG, "广播失败:", err);
    }
  }
}

/** 工具：把所有 BrowserWindow 广播安装进度。 */
export function broadcastChannelsInstallProgress(progress: {
  channel: string;
  phase: string;
  pct: number;
}): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    try {
      win.webContents.send(IPC.CHANNELS_INSTALL_PROGRESS, progress);
    } catch (err) {
      console.warn(LOG, "广播安装进度失败:", err);
    }
  }
}
