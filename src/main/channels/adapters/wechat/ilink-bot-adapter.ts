// ILink Bot Adapter —— 用 iLinkProtocolClient 包出 ChannelAdapter。
//
// 流程：
//   微信用户发消息
//     └─ ILinkClient.getUpdates() (long-poll 35s)
//           └─ adapter.onMessage() → dispatcher → buildAndRunAgent → OutgoingMessage
//                 └─ ILinkClient.sendText() → POST /sendmessage → 微信
//
// 凭据存盘：<userData>/weixin/credentials.json
// （首次运行需在 UI 点"扫码登录"生成；之后自动续用）
import { randomUUID } from "node:crypto";
import { promises as fs, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { decode, isSilk } from "silk-wasm";
import {
  ILinkClient,
  MediaType,
  pollQrStatus,
  SessionExpiredError,
  type CDNMedia,
  type Credentials,
  type SendMessageItem,
  type WeixinMessage,
} from "./ilink-protocol-client";
import { uploadWechatMedia, uploadWechatMediaFile } from "./wechat-media-upload";
import { downloadWechatMedia } from "./wechat-media-download";
import { encodeWechatVoiceSilk } from "./wechat-voice-encoding";
import {
  SAVE_INTENT_TTL_MS,
  buildUnsupportedWechatFilePrompt,
  buildWechatAsrFailedPrompt,
  buildWechatAsrMissingPrompt,
  buildWechatSaveSuccessPrompt,
  buildWechatSaveIntentPrompt,
  buildWechatVideoPrompt,
  describeInboundWechatMedia,
  getWechatDisplayName,
  isWechatSaveIntent,
  type InboundMediaDescriptor,
} from "./inbound-media";
import { getAsrConfig, type AsrConfig } from "../../../asr/asr-config";
import { createAsrStream } from "../../../asr/asr-dispatcher";
import type {
  ChannelAttachment,
  ChannelCapability,
  ChannelId,
  ChannelStatus,
  IncomingMessage,
  MessageHandler,
  OutgoingMessage,
} from "../../types";
import type { ChannelAdapter } from "../base";
import { logger, LogTag } from "../../../logger";
import { AdapterActivity } from "../../adapter-activity";
import { loadChannelsSettings } from "../../settings-store";

const LOG_PREFIX = "[WechatBot]";
const USER_PROFILE_FILE = "user-profile.json";

interface PendingInboundMedia {
  media: InboundMediaDescriptor;
  messageId: string;
  expiresAt: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Capability
// ─────────────────────────────────────────────────────────────────────────────

const CAPABILITY: ChannelCapability = {
  text: true,
  image: true,
  audio: false,
  file: true,
  video: true,
  markdown: false,
  card: false,
  sticker: true,
  maxTextLength: 2048,
};

// ─────────────────────────────────────────────────────────────────────────────
// Adapter
// ─────────────────────────────────────────────────────────────────────────────

function sameConnection(active: Credentials | null, confirmed: Credentials): boolean {
  return active !== null && active.botToken === confirmed.botToken &&
    active.ilinkBotId === confirmed.ilinkBotId && active.baseUrl === confirmed.baseUrl &&
    active.ilinkUserId === confirmed.ilinkUserId;
}

export class ILinkBotAdapter implements ChannelAdapter {
  readonly id: ChannelId = "wechat";
  readonly displayName = "微信";
  readonly capability = CAPABILITY;

  /** 由 ChannelManager.setDispatcher 注入 */
  onMessage: MessageHandler | null = null;

  private connectionChange: Promise<void> = Promise.resolve();
  private client: ILinkClient | null = null;
  private activity = new AdapterActivity();
  private connectionOwner?: AbortSignal;
  private pollAbort: AbortController | null = null;
  private pollLoopPromise: Promise<void> | null = null;
  /** 当前 credentials（动态加载） */
  currentCredentials: Credentials | null = null;
  private replyContextByTarget = new Map<string, string>();
  private pendingSaveIntentByTarget = new Map<string, number>();
  private pendingUnsupportedMediaByTarget = new Map<string, PendingInboundMedia>();
  private uploadMedia = uploadWechatMediaFile;
  private uploadMediaData = uploadWechatMedia;
  private downloadMedia = downloadInboundWechatMedia;
  private saveInboundMedia = saveInboundWechatMedia;
  private transcribeVoice = transcribeInboundWechatVoice;
  private isAsrConfigured = isWechatAsrConfigured;
  private encodeVoice = encodeWechatVoiceSilk;

  status: ChannelStatus = { enabled: false, phase: "offline" };

  // ── ChannelAdapter ────────────────────────────────────────────────────────

  private changeConnection(change: () => Promise<void>): Promise<void> {
    const next = this.connectionChange.then(change);
    this.connectionChange = next.catch(() => {});
    return next;
  }

  start(parent?: AbortSignal): Promise<void> {
    return this.changeConnection(async () => {
      this.connectionOwner = parent;
      await this.startPolling();
    });
  }

  stop(): Promise<void> {
    this.activity.stop();
    return this.changeConnection(async () => {
      await this.stopPolling();
      this.connectionOwner = undefined;
    });
  }

  restart(): Promise<void> {
    return this.changeConnection(async () => {
      await this.stopPolling();
      await this.startPolling();
    });
  }

  confirmLogin(confirmed: Credentials, signal: AbortSignal): Promise<void> {
    return this.changeConnection(async () => {
      signal.throwIfAborted();
      await fs.mkdir(path.dirname(credPath()), { recursive: true });
      signal.throwIfAborted();
      const previous = this.status.phase === "running" ? this.currentCredentials : null;
      if (sameConnection(previous, confirmed)) return;
      await this.stopPolling();
      try {
        // 落盘和安装新轮询之间没有 await；此前取消仍只涉及候选凭证。
        signal.throwIfAborted();
        this.connectionOwner?.throwIfAborted();
        saveCredentials(confirmed);
      } catch (error) {
        if (previous) this.activateCredentials(previous);
        throw error;
      }
      this.activateCredentials(confirmed);
    });
  }

  private async startPolling(): Promise<void> {
    if (this.status.phase === "running") return;
    const signal = this.activity.start(this.connectionOwner);
    if (!loadChannelsSettings().wechat.enabled || signal.aborted) {
      this.status = { enabled: false, phase: "offline", message: "未启用" };
      return;
    }
    this.status = { enabled: true, phase: "starting" };
    logger.info(LogTag.Wechat, "Starting...");

    // 1. 加载已存凭证
    const creds = await loadCredentials();
    if (signal.aborted) return;
    if (!creds) {
      this.status = {
        enabled: true,
        phase: "config_missing",
        message: "未登录，请先扫码",
      };
      console.log(LOG_PREFIX, "No credentials, please run /wechat login");
      return;
    }

    this.activateCredentials(creds);
  }

  private activateCredentials(creds: Credentials): void {
    this.currentCredentials = creds;
    if (!loadChannelsSettings().wechat.enabled || this.connectionOwner?.aborted) {
      this.status = { enabled: false, phase: "offline", message: "未启用" };
      return;
    }
    const signal = this.activity.start(this.connectionOwner);
    this.client = new ILinkClient(creds, { signal });

    // 2. 启动 long-poll 循环
    this.pollAbort = new AbortController();
    this.pollLoopPromise = this.#pollLoop();

    this.status = { enabled: true, phase: "running", message: "微信已连接" };
    logger.info(LogTag.Wechat, `Connected as botId=${creds.ilinkBotId}`);
  }

  private async stopPolling(): Promise<void> {
    this.activity.stop();
    this.replyContextByTarget.clear();
    this.pendingSaveIntentByTarget.clear();
    this.pendingUnsupportedMediaByTarget.clear();
    console.log(LOG_PREFIX, "Stopping...");
    this.pollAbort?.abort();
    if (this.pollLoopPromise) {
      try {
        await this.pollLoopPromise;
      } catch {}
      this.pollLoopPromise = null;
    }
    this.pollAbort = null;
    this.client = null;
    this.status = { enabled: false, phase: "offline" };
  }

  async send(msg: OutgoingMessage): Promise<{ ok: boolean; error?: string }> {
    const signal = msg.signal
      ? AbortSignal.any([msg.signal, this.activity.signal]) : this.activity.signal;
    if (signal.aborted) return { ok: false, error: "channel_stopped" };
    if (!this.client) return { ok: false, error: "微信未连接" };
    const contextToken = this.replyContextByTarget.get(msg.targetId);
    if (!contextToken) return { ok: false, error: "缺少微信 context_token，无法回复" };

    let anyOk = false;
    let lastErr: string | undefined;
    let requiredError: string | undefined;

    for (const part of msg.parts) {
      if (signal.aborted) return { ok: false, error: "channel_stopped" };
      if (part.kind === "text") {
        const text = part.text.trim();
        if (!text) continue;
        const textResult = await this.client.sendText(msg.targetId, text, contextToken);
        if (textResult.ok) {
          anyOk = true;
        } else {
          if (signal.aborted) return { ok: false, error: "channel_stopped" };
          lastErr = textResult.error ?? "微信文本发送失败";
          requiredError ??= lastErr;
          console.warn(LOG_PREFIX, "text_item 发送失败:", lastErr);
        }
      } else if (part.kind === "image") {
        if (!part.filePath) return { ok: false, error: "微信图片发送需要本地 filePath" };
        const media = await this.uploadMedia(this.client, msg.targetId, part.filePath, MediaType.IMAGE, { signal });
        if (signal.aborted) return { ok: false, error: "channel_stopped" };
        const result = await this.client.sendMessage(msg.targetId, [buildImageItem(media)], contextToken);
        if (result.ok) anyOk = true;
        else {
          if (signal.aborted) return { ok: false, error: "channel_stopped" };
          lastErr = result.error ?? "微信图片发送失败";
          requiredError ??= lastErr;
          console.warn(LOG_PREFIX, "image_item 发送失败:", lastErr);
        }
      } else if (part.kind === "sticker") {
        const media = await this.uploadMedia(this.client, msg.targetId, part.imagePath, MediaType.IMAGE, { signal });
        if (signal.aborted) return { ok: false, error: "channel_stopped" };
        const result = await this.client.sendMessage(msg.targetId, [buildImageItem(media)], contextToken);
        if (result.ok) anyOk = true;
        else {
          lastErr = result.error ?? "微信表情发送失败";
          console.warn(LOG_PREFIX, "sticker image_item 发送失败:", lastErr);
        }
      } else if (part.kind === "audio") {
        const voice = await this.buildVoiceItem(msg.targetId, part.filePath, signal).catch((err) => {
          console.warn(LOG_PREFIX, "voice_item 构造失败（跳过语音）:", err instanceof Error ? err.message : err);
          return null;
        });
        if (voice) {
          if (signal.aborted) return { ok: false, error: "channel_stopped" };
          const result = await this.client.sendMessage(msg.targetId, [voice], contextToken);
          if (result.ok) anyOk = true;
          else {
            lastErr = result.error ?? "微信语音发送失败";
            console.warn(LOG_PREFIX, "voice_item 发送失败:", lastErr);
          }
        }
      } else if (part.kind === "file") {
        const media = await this.uploadMedia(this.client, msg.targetId, part.filePath, MediaType.FILE, { signal });
        if (signal.aborted) return { ok: false, error: "channel_stopped" };
        const result = await this.client.sendMessage(msg.targetId, [buildFileItem(media, path.basename(part.name ?? part.filePath))], contextToken);
        if (result.ok) anyOk = true;
        else {
          if (signal.aborted) return { ok: false, error: "channel_stopped" };
          lastErr = result.error ?? "微信文件发送失败";
          requiredError ??= lastErr;
          console.warn(LOG_PREFIX, "file_item 发送失败:", lastErr);
        }
      } else if (part.kind === "video") {
        const media = await this.uploadMedia(this.client, msg.targetId, part.filePath, MediaType.VIDEO, { signal });
        if (signal.aborted) return { ok: false, error: "channel_stopped" };
        const result = await this.client.sendMessage(msg.targetId, [buildVideoItem(media)], contextToken);
        if (result.ok) anyOk = true;
        else {
          if (signal.aborted) return { ok: false, error: "channel_stopped" };
          lastErr = result.error ?? "微信视频发送失败";
          requiredError ??= lastErr;
          console.warn(LOG_PREFIX, "video_item 发送失败:", lastErr);
        }
      }
    }
    // 音频和表情可随文本降级，必需分段的失败不能被先前成功的分段覆盖。
    if (requiredError !== undefined) return { ok: false, error: requiredError };
    if (!anyOk && lastErr) return { ok: false, error: lastErr };
    return { ok: true };
  }

  private async buildVoiceItem(targetId: string, filePath: string, signal: AbortSignal): Promise<SendMessageItem> {
    if (!this.client) throw new Error("微信未连接");
    const source = await fs.readFile(filePath);
    const encoded = await this.encodeVoice(source, { format: "wav" });
    signal.throwIfAborted();
    const media = await this.uploadMediaData(this.client, targetId, encoded.data, MediaType.VOICE, { signal });
    return buildVoiceItem(media, encoded.durationMs, encoded.sampleRate, encoded.encodeType);
  }

  getStatus(): ChannelStatus {
    return this.status;
  }

  // ── Login UI flow ────────────────────────────────────────────────────────

  /**
   * 扫码登录入口（由 init.ts 调用）。
   * init.ts 已经调用过 fetchQrCode() + createQrDataUrl() 把 PNG 推到 renderer，
   * 这里只负责等扫码结果。
   *
   * @param qrcode  原始 qrcode 字符串（由 init.ts 传入）
   */
  async login(qrcode: string, signal?: AbortSignal): Promise<Credentials> {
    console.log(LOG_PREFIX, "Waiting for QR scan...");

    while (true) {
      signal?.throwIfAborted();
      let status: Awaited<ReturnType<typeof pollQrStatus>>;
      try {
        status = await pollQrStatus(qrcode, signal);
      } catch (err) {
        // timeout 是正常的 long-poll，继续
        if ((err as Error).name === "AbortError") throw new Error("login aborted");
        continue;
      }
      signal?.throwIfAborted();
      console.log(LOG_PREFIX, "QR status:", status.status);
      if (status.status === "confirmed") {
        if (!status.bot_token || !status.ilink_bot_id) {
          throw new Error("confirmed but missing bot_token or ilink_bot_id");
        }
        return {
          botToken: status.bot_token,
          ilinkBotId: status.ilink_bot_id,
          baseUrl: status.baseurl ?? "https://ilinkai.weixin.qq.com",
          ilinkUserId: status.ilink_user_id ?? "",
        };
      }
      if (status.status === "expired") {
        throw new Error("二维码已过期，请重新扫码");
      }
      // pending/scanning — 继续轮询
    }
  }

  /** 注销（删除凭证文件） */
  logout(): Promise<void> {
    return this.changeConnection(async () => {
      await this.stopPolling();
      await deleteCredentials();
      this.currentCredentials = null;
      this.status = { enabled: false, phase: "offline", message: "已登出" };
    });
  }

  // ── Internal: poll loop ──────────────────────────────────────────────────

  async #pollLoop(): Promise<void> {
    if (!this.client || !this.pollAbort) return;
    // 捕获本轮轮询的信号：stop() 会把它置空，循环体只认这一个信号。
    const signal = this.pollAbort.signal;
    const activity = this.activity.signal;
    let buf = "";
    let sessionExpired = false;

    while (!signal.aborted && !sessionExpired) {
      try {
        const { messages, buf: newBuf } = await this.client.getUpdates(buf, signal);
        if (signal.aborted || activity.aborted) break;
        buf = newBuf;
        for (const msg of messages) {
          if (signal.aborted || activity.aborted) break;
          await this.dispatchInbound(msg, activity);
        }
      } catch (err) {
        if (err instanceof SessionExpiredError) {
          console.warn(LOG_PREFIX, "Session expired — please re-login");
          sessionExpired = true;
          this.status = {
            enabled: true,
            phase: "error",
            message: "会话已过期，请重新扫码登录",
          };
          break;
        }
        if (signal.aborted) break;
        // 网络抖一下 backoff
        await new Promise((r) => setTimeout(r, 2_000));
      }
    }
  }

  private async dispatchInbound(msg: WeixinMessage, signal = this.activity.signal): Promise<void> {
    if (signal.aborted) return;
    const onMessage = this.onMessage;
    if (!this.onMessage) {
      console.warn(LOG_PREFIX, "onMessage 未注入，跳过消息");
      return;
    }
    console.log(LOG_PREFIX, `inbound from=${msg.fromUserId} text=${(msg.content ?? "").slice(0, 80)}`);
    this.replyContextByTarget.set(msg.fromUserId, msg.contextToken);

    const media = describeInboundWechatMedia(msg.items);
    const voiceText = await this.#maybeTranscribeInboundVoice(msg, media, signal);
    if (signal.aborted) return;
    if (voiceText === null) return;
    const intercept = await this.#maybeInterceptInboundMedia(msg, media, signal);
    if (signal.aborted) return;
    if (intercept.handled) {
      if (intercept.text) void this.#sendInterceptText(msg.fromUserId, msg.contextToken, intercept.text, signal);
      return;
    }
    const attachments = await this.#downloadInboundAttachments(msg, media, signal);
    if (signal.aborted) return;
    if (attachments === null) return;

    const incoming: IncomingMessage = {
      signal,
      channel: "wechat",
      senderId: msg.fromUserId,
      chatId: msg.fromUserId,
      // 透传平台消息 ID：turn ID 由此保持稳定，同一入站消息重投不会重复执行
      messageId: msg.msgId,
      text: voiceText || msg.content || "",
      attachments: attachments.length > 0 ? attachments : undefined,
      at: new Date(),
      _raw: msg,
    };

    void onMessage?.(incoming).catch((err) => {
      console.error(LOG_PREFIX, "dispatcher error:", err);
    });
  }

  async #maybeInterceptInboundMedia(msg: WeixinMessage, media: InboundMediaDescriptor[], signal: AbortSignal): Promise<{ handled: boolean; text?: string }> {
    const now = Date.now();
    this.#clearExpiredInboundState(msg.fromUserId, now);

    const username = loadWechatPreferredName();
    const text = msg.content ?? "";

    if (isWechatSaveIntent(text)) {
      const mediaToSave = firstSaveableMedia(media);
      if (mediaToSave) {
        const result = await this.#saveInboundMedia(mediaToSave, msg.msgId || String(now), username, signal);
        return { handled: true, text: result };
      }
      const pending = this.pendingUnsupportedMediaByTarget.get(msg.fromUserId);
      if (pending) {
        const result = await this.#saveInboundMedia(pending.media, pending.messageId, username, signal);
        this.pendingUnsupportedMediaByTarget.delete(msg.fromUserId);
        return { handled: true, text: result };
      }
      this.pendingSaveIntentByTarget.set(msg.fromUserId, now + SAVE_INTENT_TTL_MS);
      return { handled: true, text: buildWechatSaveIntentPrompt(username) };
    }

    if (media.length === 0) return { handled: false };

    const saveIntentUntil = this.pendingSaveIntentByTarget.get(msg.fromUserId);
    if (saveIntentUntil !== undefined) {
      const mediaToSave = firstSaveableMedia(media);
      if (mediaToSave) {
        this.pendingSaveIntentByTarget.delete(msg.fromUserId);
        const result = await this.#saveInboundMedia(mediaToSave, msg.msgId || String(now), username, signal);
        return { handled: true, text: result };
      }
    }

    const video = media.find((item) => item.kind === "video");
    if (video) {
      if (this.pendingSaveIntentByTarget.has(msg.fromUserId)) {
        this.pendingSaveIntentByTarget.delete(msg.fromUserId);
        const result = await this.#saveInboundMedia(video, msg.msgId || String(now), username, signal);
        return { handled: true, text: result };
      }
      this.pendingUnsupportedMediaByTarget.set(msg.fromUserId, { media: video, messageId: msg.msgId || String(now), expiresAt: now + SAVE_INTENT_TTL_MS });
      return { handled: true, text: buildWechatVideoPrompt(username) };
    }

    const voice = media.find((item) => item.kind === "voice");
    if (voice && !this.isAsrConfigured()) {
      return { handled: true, text: buildWechatAsrMissingPrompt(username) };
    }

    const unsupportedFile = media.find((item) => item.kind === "file" && !item.analyzable);
    if (unsupportedFile) {
      if (this.pendingSaveIntentByTarget.has(msg.fromUserId)) {
        this.pendingSaveIntentByTarget.delete(msg.fromUserId);
        const result = await this.#saveInboundMedia(unsupportedFile, msg.msgId || String(now), username, signal);
        return { handled: true, text: result };
      }
      this.pendingUnsupportedMediaByTarget.set(msg.fromUserId, { media: unsupportedFile, messageId: msg.msgId || String(now), expiresAt: now + SAVE_INTENT_TTL_MS });
      return { handled: true, text: buildUnsupportedWechatFilePrompt(username) };
    }

    return { handled: false };
  }

  async #saveInboundMedia(
    media: InboundMediaDescriptor,
    messageId: string,
    username: string,
    signal: AbortSignal,
  ): Promise<string> {
    try {
      const filePath = await this.saveInboundMedia(media, messageId, signal);
      return buildWechatSaveSuccessPrompt(username, filePath);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(LOG_PREFIX, "入站媒体保存失败:", reason);
      return `${username}，这个文件保存失败啦：${reason}`;
    }
  }

  async #maybeTranscribeInboundVoice(msg: WeixinMessage, media: InboundMediaDescriptor[], signal: AbortSignal): Promise<string | undefined | null> {
    const voice = media.find((item) => item.kind === "voice");
    if (!voice) return undefined;

    const username = loadWechatPreferredName();
    if (!this.isAsrConfigured()) {
      await this.#sendInterceptText(msg.fromUserId, msg.contextToken, buildWechatAsrMissingPrompt(username), signal);
      return null;
    }

    try {
      const transcript = (await this.transcribeVoice(voice, msg.msgId || String(Date.now()), signal)).trim();
      if (!transcript) {
        await this.#sendInterceptText(msg.fromUserId, msg.contextToken, buildWechatAsrFailedPrompt(username, "没有识别到文字"), signal);
        return null;
      }
      return transcript;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(LOG_PREFIX, "入站语音识别失败:", reason);
      await this.#sendInterceptText(msg.fromUserId, msg.contextToken, buildWechatAsrFailedPrompt(username, reason), signal);
      return null;
    }
  }

  async #downloadInboundAttachments(msg: WeixinMessage, media: InboundMediaDescriptor[], signal: AbortSignal): Promise<ChannelAttachment[] | null> {
    const attachments: ChannelAttachment[] = [];
    for (const item of media) {
      if (signal.aborted) return null;
      if (item.kind !== "image" && !(item.kind === "file" && item.analyzable)) continue;
      if (!item.media) {
        await this.#sendInterceptText(msg.fromUserId, msg.contextToken, `${loadWechatPreferredName()}，这个微信附件缺少下载信息，可以再发一次试试看哦~~`, signal);
        return null;
      }
      try {
        const downloaded = await this.downloadMedia(item, msg.msgId || String(Date.now()), signal);
        attachments.push({
          kind: item.kind === "image" ? "image" : "file",
          filePath: downloaded.filePath,
          mime: downloaded.mime,
          caption: item.fileName,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        console.warn(LOG_PREFIX, "入站媒体下载失败:", reason);
        await this.#sendInterceptText(msg.fromUserId, msg.contextToken, `${loadWechatPreferredName()}，这个微信附件下载失败啦：${reason}。可以再发一次试试看哦~~`, signal);
        return null;
      }
    }
    return attachments;
  }

  #clearExpiredInboundState(targetId: string, now: number): void {
    const saveIntentUntil = this.pendingSaveIntentByTarget.get(targetId);
    if (saveIntentUntil !== undefined && saveIntentUntil <= now) {
      this.pendingSaveIntentByTarget.delete(targetId);
    }
    const pendingMedia = this.pendingUnsupportedMediaByTarget.get(targetId);
    if (pendingMedia && pendingMedia.expiresAt <= now) {
      this.pendingUnsupportedMediaByTarget.delete(targetId);
    }
  }

  async #sendInterceptText(toUserId: string, contextToken: string, text: string, signal: AbortSignal): Promise<void> {
    if (!this.client || signal.aborted) return;
    const result = await this.client.sendText(toUserId, text, contextToken);
    if (!result.ok) {
      console.warn(LOG_PREFIX, "入站媒体拦截回复发送失败:", result.error);
    }
  }
}

function buildImageItem(media: CDNMedia): SendMessageItem {
  return {
    type: 2,
    image_item: { media },
  };
}

function buildFileItem(media: CDNMedia, fileName: string): SendMessageItem {
  return {
    type: 4,
    file_item: {
      file_name: fileName,
      media,
    },
  };
}

function buildVideoItem(media: CDNMedia): SendMessageItem {
  return {
    type: 5,
    video_item: {
      media,
    },
  };
}

function buildVoiceItem(media: CDNMedia, playtime: number, sampleRate: number, encodeType: number): SendMessageItem {
  return {
    type: 3,
    voice_item: {
      media,
      encode_type: encodeType,
      sample_rate: sampleRate,
      playtime,
    },
  };
}

function firstSaveableMedia(media: InboundMediaDescriptor[]): InboundMediaDescriptor | undefined {
  return media.find((item) =>
    (item.kind === "image" || item.kind === "file" || item.kind === "video") && Boolean(item.media),
  );
}

interface DownloadedInboundMedia {
  filePath: string;
  mime: string;
}

async function downloadInboundWechatMedia(
  item: InboundMediaDescriptor,
  messageId: string,
  signal?: AbortSignal,
): Promise<DownloadedInboundMedia> {
  if (!item.media) throw new Error("缺少媒体下载参数");
  const data = await downloadWechatMedia(item.media, { signal });
  signal?.throwIfAborted();
  const ext = pickInboundExtension(item, data);
  const cacheDir = path.join(app.getPath("userData"), "channels", "cache");
  await fs.mkdir(cacheDir, { recursive: true });
  const filePath = path.join(cacheDir, buildStoredFileName("wechat", messageId, item.fileName || item.kind, ext));
  signal?.throwIfAborted();
  await fs.writeFile(filePath, data, { signal });
  return { filePath, mime: mimeFromExtension(ext) };
}

async function saveInboundWechatMedia(
  item: InboundMediaDescriptor,
  messageId: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!item.media) throw new Error("缺少媒体下载参数");
  const data = await downloadWechatMedia(item.media, { signal });
  signal?.throwIfAborted();
  const ext = pickInboundExtension(item, data);
  const inboxDir = path.join(app.getPath("desktop"), "Cyrene 收件箱");
  await fs.mkdir(inboxDir, { recursive: true });
  const filePath = path.join(inboxDir, buildStoredFileName("wechat", messageId, item.fileName || item.kind, ext));
  signal?.throwIfAborted();
  await fs.writeFile(filePath, data, { signal });
  return filePath;
}

async function transcribeInboundWechatVoice(
  item: InboundMediaDescriptor,
  _messageId: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!item.media) throw new Error("缺少语音下载参数");
  const cfg = getAsrConfig();
  if (!cfg
      || (cfg.engine === "aliyun" && (!cfg.appKey || !cfg.accessKeyId || !cfg.accessKeySecret))
      || ((cfg.engine === "mossland" || cfg.engine === "minimax") && !cfg.apiKey)) {
    throw new Error("ASR 未配置");
  }

  const source = await downloadWechatMedia(item.media, { signal });
  const sampleRate = item.sampleRate ?? 16000;
  if (sampleRate !== 16000) {
    throw new Error(`暂不支持 ${sampleRate}Hz 微信语音识别`);
  }

  let pcm = source;
  if (isSilk(source)) {
    const decoded = await decode(source, sampleRate);
    pcm = Buffer.from(decoded.data);
  }
  signal?.throwIfAborted();
  return transcribePcmWithConfiguredAsr(pcm, cfg, signal);
}

async function transcribePcmWithConfiguredAsr(pcm: Buffer, cfg: AsrConfig, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const finals: string[] = [];
  const stream = createAsrStream(
    cfg,
    () => {},
    (text) => {
      if (text.trim()) finals.push(text.trim());
    },
  );

  if (cfg.engine === "mossland" || cfg.engine === "minimax") {
    await stream.start();
    if (signal?.aborted) {
      await stream.stop();
      signal.throwIfAborted();
    }
    stream.sendAudio(pcm);
    const completed = await stream.stop();
    const result = (completed || finals.join("")).trim();
    if (result) return result;
    throw new Error("没有识别到文字");
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      stream.stop();
      const result = finals.join("").trim();
      if (result) resolve(result);
      else reject(new Error("ASR timeout"));
    }, 15_000);

    stream.start()
      .then(async () => {
        await delay(500);
        signal?.throwIfAborted();
        stream.sendAudio(pcm);
        stream.stop();
        await delay(2500);
        clearTimeout(timeout);
        const result = finals.join("").trim();
        if (result) resolve(result);
        else reject(new Error("没有识别到文字"));
      })
      .catch((err) => {
        clearTimeout(timeout);
        stream.stop();
        reject(err instanceof Error ? err : new Error(String(err)));
      });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickInboundExtension(item: InboundMediaDescriptor, data: Buffer): string {
  if (item.extension) return item.extension;
  if (item.kind === "image") return inferImageExtension(data) ?? ".jpg";
  return ".bin";
}

function inferImageExtension(data: Buffer): string | undefined {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return ".jpg";
  if (data.length >= 6 && (data.subarray(0, 6).toString("ascii") === "GIF87a" || data.subarray(0, 6).toString("ascii") === "GIF89a")) return ".gif";
  if (data.length >= 12 && data.subarray(8, 12).toString("ascii") === "WEBP") return ".webp";
  if (data.length >= 2 && data.subarray(0, 2).toString("ascii") === "BM") return ".bmp";
  return undefined;
}

function mimeFromExtension(ext: string): string {
  switch (ext.toLowerCase()) {
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".webp": return "image/webp";
    case ".gif": return "image/gif";
    case ".bmp": return "image/bmp";
    case ".txt":
    case ".md":
    case ".markdown":
    case ".log":
    case ".csv":
    case ".tsv": return "text/plain";
    case ".json": return "application/json";
    case ".pdf": return "application/pdf";
    case ".docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case ".xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    default: return "application/octet-stream";
  }
}

function sanitizeFileName(value: string): string {
  const sanitized = value.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return sanitized || "attachment";
}

function buildStoredFileName(prefix: string, messageId: string, fileName: string, ext: string): string {
  const parsed = path.parse(fileName);
  const base = sanitizeFileName(parsed.name || fileName);
  return `${sanitizeFileName(prefix)}-${sanitizeFileName(messageId)}-${Date.now()}-${base}${ext}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Credentials storage
// ─────────────────────────────────────────────────────────────────────────────

function credPath(): string {
  return path.join(app.getPath("userData"), "weixin", "credentials.json");
}

export async function loadCredentials(): Promise<Credentials | null> {
  try {
    const raw = await fs.readFile(credPath(), "utf8");
    const creds = JSON.parse(raw) as Credentials;
    if (!creds.botToken || !creds.ilinkBotId) return null;
    return creds;
  } catch {
    return null;
  }
}

function saveCredentials(creds: Credentials): void {
  const file = credPath();
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(creds, null, 2), { flag: "wx", mode: 0o600 });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function deleteCredentials(): Promise<void> {
  try {
    await fs.unlink(credPath());
  } catch {}
}

function loadWechatPreferredName(): string {
  try {
    const filePath = path.join(app.getPath("userData"), USER_PROFILE_FILE);
    const raw = require("node:fs").readFileSync(filePath, "utf8") as string;
    const profile = JSON.parse(raw) as { callPreference?: unknown };
    return getWechatDisplayName(profile.callPreference);
  } catch {
    return "伙伴";
  }
}

function isWechatAsrConfigured(): boolean {
  try {
    const filePath = path.join(app.getPath("userData"), "app-settings.json");
    const raw = require("node:fs").readFileSync(filePath, "utf8") as string;
    const settings = JSON.parse(raw) as {
      asrEngine?: unknown;
      asrAliyunAppKey?: unknown;
      asrAliyunAccessKeyId?: unknown;
      asrAliyunAccessKeySecret?: unknown;
      ttsMosslandKey?: unknown;
      asrMinimaxKey?: unknown;
    };
    if (settings.asrEngine === "local") return true;
    if (settings.asrEngine === "mossland") {
      return Boolean(typeof settings.ttsMosslandKey === "string" && settings.ttsMosslandKey.trim());
    }
    if (settings.asrEngine === "minimax") {
      return Boolean(typeof settings.asrMinimaxKey === "string" && settings.asrMinimaxKey.trim());
    }
    if (settings.asrEngine !== "aliyun") return false;
    return Boolean(
      typeof settings.asrAliyunAppKey === "string" && settings.asrAliyunAppKey.trim()
      && typeof settings.asrAliyunAccessKeyId === "string" && settings.asrAliyunAccessKeyId.trim()
      && typeof settings.asrAliyunAccessKeySecret === "string" && settings.asrAliyunAccessKeySecret.trim(),
    );
  } catch {
    return false;
  }
}
