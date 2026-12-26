import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { QQ_ONEBOT_DRIVER_ID, QQ_RUNTIME_TIMEOUTS, validateDriverBinding, validateInvokeRequest, validateRequestPayload, validateRuntimeConfig, validateSendRequest,
  type QqBackendStatus, type QqCapabilitySnapshot, type QqInboundAck, type QqInboundMessageV1, type QqInitialize,
  type QqRuntimeConfig, type QqSendRequestV1, type QqSendResultV1, type QqDriverBinding, type QqDriverCapabilities,
  type QqDriverStatus, type QqDriverDelivery, type QqInvokeRequest, type QqInvokeResult } from "../../shared/qq-module";
import { isQqModuleLoopbackHost } from "./listen-policy";
import type { IncomingMessage, MessageHandler, OutgoingMessage } from "../channels/types";
import { QqMediaBroker } from "./media-broker";
import { QqModuleRuntime, QqRuntimeError, type QqProcessTransport } from "./runtime";

export type QqModulePhase = "disabled" | "module-missing" | "config-missing" | "starting" | "waiting-backend" | "running" | "draining" | "stopped" | "incompatible" | "account-mismatch" | "crashed" | "failed";
export interface QqModuleState { phase: QqModulePhase; runtimeEpoch: number; enabled: boolean }
type DriverNotice = Extract<QqDriverDelivery, { event: "driver.notice" }>;
interface Generation {
  runtime: QqModuleRuntime;
  binding: QqDriverBinding;
  deliveries: Set<string>;
  noticesSeen: Set<string>;
  noticesPending: number;
  config: QqRuntimeConfig;
  policy: QqRuntimeConfig;
  capabilities: QqCapabilitySnapshot | null;
  connectionEpoch?: number;
  highestConnectionEpoch: number;
  startComplete: boolean;
  pendingStatus?: QqBackendStatus;
  accepting: boolean;
  mediaEpoch: number;
  mediaAbort: AbortController;
  authorized: boolean;
  seen: Set<string>;
  turns: Set<Promise<unknown>>;
  mediaPreparations: Set<Promise<void>>;
  sends: Set<Promise<unknown>>;
}
interface TurnLease { active: boolean; generation: Generation; connectionEpoch: number; conversation: QqInboundMessageV1["conversation"] }
export interface QqModuleManagerOptions {
  /** null means explicitly disabled; no configuration is read during construction. */
  getConfiguration: () => QqInitialize | null;
  /** Supplied only by trusted host composition, never renderer input. Absent = not installed. */
  createTransport?: () => QqProcessTransport;
  /** Explicit trusted host composition; absence disables every media capability. */
  mediaBroker?: QqMediaBroker;
  /** Main-process composition only. No raw renderer/agent capability port. Default deny. */
  authorizeDriverOperation?: (request: QqInvokeRequest) => boolean;
  authorizeDriverEvent?: (event: DriverNotice) => boolean;
  onDriverEvent?: (event: DriverNotice) => void | Promise<void>;
  requestTimeoutMs?: number;
  /** Dedicated delivery budget; control RPC timeout must not truncate text chunks. */
  sendTimeoutMs?: number;
  drainTimeoutMs?: number;
}
const NO_CAPABILITIES: QqCapabilitySnapshot = { messages: { text: false, image: false, audio: false, file: false, video: false, markdown: false, card: false, sticker: false, reply: false, mention: false, maxTextLength: 0, maxFileBytes: 0 }, backend: { napcatStream: false } };

/** Exclusive QQ driver lifecycle. Does not own agents, session IDs, history or tools.
 * This opt-in runtime is intentionally not registered by initializeChannels yet. */
export class QqModuleManager {
  onMessage: MessageHandler | null = null;
  private state: QqModuleState = { phase: "disabled", runtimeEpoch: 0, enabled: false };
  private current?: Generation;
  private migrationQuarantine = false;
  private sequence = Promise.resolve();
  private readonly context = new AsyncLocalStorage<TurnLease>();
  private readonly stateListeners = new Set<() => void>();
  constructor(private readonly options: QqModuleManagerOptions) {}
  getState(): QqModuleState { return { ...this.state }; }
  /** Observational only; listener failures cannot interrupt runtime state transitions. */
  subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => { this.stateListeners.delete(listener); };
  }
  private notifyState(): void {
    for (const listener of this.stateListeners) {
      try { listener(); } catch { /* status observers do not control the driver */ }
    }
  }
  private setState(next: QqModuleState): void {
    const previous = this.state;
    this.state = next;
    if (next.phase !== previous.phase || next.enabled !== previous.enabled || next.runtimeEpoch !== previous.runtimeEpoch) this.notifyState();
  }
  getCapabilities(): QqCapabilitySnapshot {
    const cap = this.current?.capabilities ?? NO_CAPABILITIES;
    const media = Boolean(this.options.mediaBroker);
    return { messages: { ...cap.messages, image: media && cap.messages.image, audio: media && cap.messages.audio, file: media && cap.messages.file, video: media && cap.messages.video, card: false, sticker: false, maxFileBytes: media ? Math.min(cap.messages.maxFileBytes, 100 * 1024 * 1024) : 0 }, backend: { napcatStream: false } };
  }
  private serialize(action: () => Promise<void>): Promise<void> {
    const next = this.sequence.then(action, action);
    this.sequence = next.catch(() => {});
    return next;
  }
  start(): Promise<void> { return this.serialize(() => this.startInternal()); }
  stop(): Promise<void> { return this.serialize(() => this.stopInternal()); }
  /** Migration probes must not dispatch or send before the durable host selection.
   * Not connected to production IPC; a confirmed host migration owns this manager. */
  stageForMigration(): Promise<void> {
    return this.serialize(async () => {
      if (this.current) throw new Error("QQ_MODULE_ALREADY_STARTED");
      this.migrationQuarantine = true;
      await this.startInternal();
    });
  }
  getMigrationIdentity(): { selfId: string; connectionEpoch: number } | null {
    const gen = this.current;
    return gen?.authorized && gen.connectionEpoch !== undefined && this.state.phase === "running"
      ? { selfId: gen.config.expectedSelfId, connectionEpoch: gen.connectionEpoch } : null;
  }
  /** Live proof only: never serialize this as permission to restart a driver. */
  getActiveMigrationIdentity(): { selfId: string; connectionEpoch: number; runtimeEpoch: number } | null {
    const identity = this.getMigrationIdentity();
    const gen = this.current;
    return gen && !this.migrationQuarantine && gen.accepting && identity
      ? { ...identity, runtimeEpoch: gen.runtime.runtimeEpoch } : null;
  }
  /** Reverse-WS backends reconnect asynchronously after the old listener closes.
   * Shutdown only interrupts this wait; the coordinator still owns rollback. */
  async waitForMigrationIdentity(timeoutMs = 30_000, signal?: AbortSignal): Promise<{ selfId: string; connectionEpoch: number } | null> {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) return null;
    const deadline = Date.now() + timeoutMs;
    while (this.migrationQuarantine && !signal?.aborted) {
      const identity = this.getMigrationIdentity();
      if (identity) return identity;
      if (!["starting", "waiting-backend"].includes(this.state.phase) || Date.now() >= deadline) return null;
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(20, Math.max(1, deadline - Date.now()))));
    }
    return null;
  }
  activateMigration(): boolean {
    const gen = this.current;
    if (!this.migrationQuarantine || !gen || !this.getMigrationIdentity()) return false;
    this.migrationQuarantine = false;
    gen.accepting = true;
    this.notifyState(); // A verified staged connection becomes usable only here.
    return true;
  }
  isStoppedForMigration(): boolean { return !this.current && this.state.phase === "stopped"; }
  restart(): Promise<void> {
    return this.serialize(async () => {
      await this.stopInternal();
      // A retained generation means this stop could not confirm exit/cleanup.
      // Do not let startInternal spend a second stop budget within this restart.
      if (!this.current) await this.startInternal();
    });
  }
  private setPhase(phase: QqModulePhase): void { this.setState({ ...this.state, phase }); }
  private async startInternal(): Promise<void> {
    if (this.current) {
      if (!this.current.runtime.isClosed) return;
      await this.stopInternal();
      if (this.current) return;
    }
    const input = this.options.getConfiguration();
    if (input === null) { this.setState({ ...this.state, enabled: false, phase: "disabled" }); return; }
    if (!validateRequestPayload("initialize", input) || !isQqModuleLoopbackHost(input.config.listen.host) || !input.credentials.accessToken.trim()) { this.setState({ ...this.state, enabled: true, phase: "config-missing" }); return; }
    if (!this.options.createTransport) { this.setState({ ...this.state, enabled: true, phase: "module-missing" }); return; }
    this.setState({ enabled: true, phase: "starting", runtimeEpoch: this.state.runtimeEpoch + 1 });
    let gen: Generation | undefined;
    try {
      // Snapshot host policy before invoking untrusted/async process work.
      const initialize: QqInitialize = JSON.parse(JSON.stringify(input));
      // Media is an explicit host capability, never a module/default assumption.
      if (this.options.mediaBroker) initialize.mediaTransfer = "chunked-v1";
      else delete initialize.mediaTransfer;
      const runtime = new QqModuleRuntime(this.options.createTransport(), this.state.runtimeEpoch, this.options.requestTimeoutMs);
      gen = { runtime, binding: { driverId: QQ_ONEBOT_DRIVER_ID, accountId: initialize.config.expectedSelfId }, deliveries: new Set(), noticesSeen: new Set(), noticesPending: 0, config: initialize.config, policy: initialize.config, capabilities: null, highestConnectionEpoch: -1, startComplete: false, mediaEpoch: 0, mediaAbort: new AbortController(), accepting: false, authorized: true, seen: new Set(), turns: new Set(), mediaPreparations: new Set(), sends: new Set() };
      this.current = gen;
      const instance = gen;
      runtime.onClose(() => {
        instance.authorized = false; instance.accepting = false; instance.mediaAbort.abort();
        if (this.current === instance && !["draining", "incompatible", "account-mismatch", "failed"].includes(this.state.phase)) this.setPhase("crashed");
      });
      runtime.onEvent((event) => {
        if (this.current !== instance || !instance.authorized) return;
        if (event.event === "status") {
          // No pre-initialize event may authorize inbound or sending.
          if (instance.capabilities) {
            if (instance.startComplete) this.applyStatus(instance, event.payload);
            else instance.pendingStatus = event.payload;
          }
        } else if (event.event === "capability-changed") {
          if (instance.capabilities) instance.capabilities = event.payload;
        } else if (event.event === "inbound") this.acceptInbound(instance, event.payload);
        else if (event.event === "driver-event") this.acceptDelivery(instance, event.payload);
      });
      if (!await runtime.negotiate()) { this.setPhase("incompatible"); runtime.close(); return; }
      if (runtime.apiVersion.minor === 1) initialize.driverBindings = [{ ...instance.binding }];
      const initialized = await runtime.request("initialize", initialize);
      instance.capabilities = initialized.capabilities;
      await runtime.request("start", {}, undefined, undefined, (status) => {
        // Authorize only after a validated start reply, but before a following
        // inbound event in the same IPC batch. An await here loses that event.
        if (this.current === instance && instance.authorized) {
          instance.startComplete = true;
          this.applyStatus(instance, instance.pendingStatus ?? status);
          instance.pendingStatus = undefined;
        }
      });
    } catch {
      if (!["incompatible", "account-mismatch", "crashed"].includes(this.state.phase)) this.setPhase("failed");
      gen?.runtime.close();
    }
  }
  private applyStatus(gen: Generation, status: QqBackendStatus): void {
    if (status.phase === "running") {
      if (status.selfId !== gen.config.expectedSelfId) { this.setPhase("account-mismatch"); gen.runtime.close(); return; }
      if (status.connectionEpoch < gen.highestConnectionEpoch) return;
      // Reusing a disconnected epoch would reactivate old turn leases.
      if (gen.connectionEpoch === undefined && status.connectionEpoch <= gen.highestConnectionEpoch) { gen.runtime.close("protocol"); return; }
      if (gen.connectionEpoch !== status.connectionEpoch) { gen.mediaAbort.abort(); gen.mediaAbort = new AbortController(); gen.mediaEpoch++; }
      gen.highestConnectionEpoch = status.connectionEpoch;
      gen.connectionEpoch = status.connectionEpoch;
      if (this.state.phase !== "draining") { gen.accepting = !this.migrationQuarantine; this.setPhase("running"); }
    } else {
      gen.mediaAbort.abort(); gen.mediaEpoch++;
      gen.connectionEpoch = undefined; gen.accepting = false;
      if (this.state.phase !== "draining") this.setPhase("waiting-backend");
    }
  }
  /** Immediate host-side revocation, even while module still holds its old snapshot.
   * Address/account changes require restart and a newly confirmed pin. */
  updateAccessPolicy(config: QqRuntimeConfig): void {
    const gen = this.current;
    if (!gen || !validateRuntimeConfig(config) || config.configRevision <= gen.policy.configRevision
      || config.expectedSelfId !== gen.config.expectedSelfId || config.listen.host !== gen.config.listen.host || config.listen.port !== gen.config.listen.port) throw new Error("QQ_MODULE_INVALID_POLICY_UPDATE");
    gen.policy = JSON.parse(JSON.stringify(config));
    gen.mediaAbort.abort(); gen.mediaAbort = new AbortController(); gen.mediaEpoch++;
  }
  private ack(gen: Generation, eventId: string, outcome: QqInboundAck["outcome"], deliveryId?: string): void {
    const request = deliveryId === undefined
      ? gen.runtime.request("ackInbound", { eventId, outcome })
      : gen.runtime.request("ackDelivery", { deliveryId, outcome });
    void request.catch(() => {});
  }
  private sameBinding(gen: Generation, binding: QqDriverBinding): boolean {
    return binding.driverId === gen.binding.driverId && binding.accountId === gen.binding.accountId;
  }
  private acceptDelivery(gen: Generation, delivery: QqDriverDelivery): void {
    // Remember every distinct delivery for the lifetime of this bounded process.
    // Never evict IDs into a window where a replay could cause a second ACK.
    if (gen.deliveries.has(delivery.deliveryId)) return;
    if (gen.deliveries.size >= 10000) { void gen.runtime.close("protocol"); return; }
    gen.deliveries.add(delivery.deliveryId);
    if (!this.sameBinding(gen, delivery)) { this.ack(gen, delivery.eventId, "stale-instance", delivery.deliveryId); return; }
    if (delivery.event === "message.received") { this.acceptInbound(gen, delivery.payload, delivery.deliveryId); return; }
    const ack = (outcome: QqInboundAck["outcome"]) => this.ack(gen, delivery.eventId, outcome, delivery.deliveryId);
    if (!gen.accepting || !gen.authorized || this.current !== gen || delivery.connectionEpoch !== gen.connectionEpoch || this.migrationQuarantine) { ack("stale-instance"); return; }
    const policy = gen.policy;
    let allowed = false;
    try { allowed = this.options.authorizeDriverEvent?.(structuredClone(delivery)) === true; } catch { /* default deny */ }
    if (!allowed || gen.policy !== policy) { ack("rejected-policy"); return; }
    if (this.current !== gen || !gen.accepting || !gen.authorized || delivery.connectionEpoch !== gen.connectionEpoch) { ack("stale-instance"); return; }
    if (!this.options.onDriverEvent) { ack("unsupported"); return; }
    if (gen.noticesSeen.has(delivery.eventId)) { ack("duplicate"); return; }
    if (gen.noticesPending >= 16) { ack("busy"); return; }
    gen.noticesSeen.add(delivery.eventId);
    if (gen.noticesSeen.size > 1024) gen.noticesSeen.delete(gen.noticesSeen.values().next().value!);
    gen.noticesPending++;
    try {
      // The callback is not a chat turn and does not share the chat quota/history.
      const result = this.options.onDriverEvent(structuredClone(delivery));
      ack("accepted");
      void Promise.resolve(result).catch(() => {}).finally(() => { gen.noticesPending--; });
    } catch { gen.noticesPending--; ack("unsupported"); }
  }
  private async releaseInboundMedia(gen: Generation, connectionEpoch: number, mediaIds: Iterable<string>): Promise<boolean> {
    // Releasing opaque handles needs no broker, local file access or active lease.
    // Each RPC keeps the bounded control timeout; disconnect also revokes handles.
    const results = await Promise.all([...mediaIds].map(async (mediaId) => {
      try { await gen.runtime.request("mediaRelease", { connectionEpoch, mediaId }); return true; }
      catch { return false; /* best effort on a closed/unresponsive module */ }
    }));
    return results.every(Boolean);
  }
  private acceptInbound(gen: Generation, message: QqInboundMessageV1, deliveryId?: string): void {
    let acknowledged = false;
    const ack = (outcome: QqInboundAck["outcome"]) => {
      // Preserve legacy event-ID ACK; in 1.1 only this specific delivery may be settled.
      if (deliveryId !== undefined && acknowledged) return;
      acknowledged = true;
      this.ack(gen, message.eventId, outcome, deliveryId);
    };
    let rejection: QqInboundAck["outcome"] | undefined;
    const conversation = message.conversation;
    const allowed = conversation.type === "private"
      ? message.senderId === conversation.peerId && gen.policy.allowedPrivateUserIds.includes(conversation.peerId)
      : gen.policy.allowedGroupIds.includes(conversation.groupId) && (!gen.policy.groupRequireMention || message.mentions?.some((m) => m.userId === gen.config.expectedSelfId));
    if (!gen.accepting || !gen.authorized || message.selfId !== gen.config.expectedSelfId || message.connectionEpoch !== gen.connectionEpoch || message.configRevision !== gen.config.configRevision) rejection = "stale-instance";
    else if (!allowed || message.senderId === gen.config.expectedSelfId) rejection = "rejected-policy";
    else if (message.attachments?.length && !this.options.mediaBroker) rejection = "unsupported";
    else if (gen.seen.has(message.eventId)) rejection = "duplicate";
    else if (!this.onMessage || gen.turns.size >= 16) rejection = "busy";
    if (rejection) {
      // ACK releases transport pressure only. A rejected event's pre-downloaded
      // module handles must be released before allowing the next event through.
      // A previously accepted event still owns its handles, even if a duplicate
      // arrives after policy revocation or stop changes the rejection reason.
      if (!message.attachments?.length || gen.seen.has(message.eventId)) { ack(rejection); return; }
      const outcome = rejection;
      const cleanup = this.releaseInboundMedia(gen, message.connectionEpoch, new Set(message.attachments.map((media) => media.mediaId)))
        .then(released => { if (released || deliveryId === undefined) ack(outcome); });
      gen.turns.add(cleanup);
      void cleanup.finally(() => gen.turns.delete(cleanup));
      return;
    }
    gen.seen.add(message.eventId);
    if (gen.seen.size > 1024) gen.seen.delete(gen.seen.values().next().value!);
    const handler = this.onMessage!;
    const lease = { active: true, generation: gen, connectionEpoch: message.connectionEpoch, conversation };
    const incoming: IncomingMessage = {
      channel: "qq" as const, chatType: conversation.type, messageId: message.backendMessageId,
      senderId: message.senderId, ...(message.senderName !== undefined ? { senderName: message.senderName } : {}),
      chatId: conversation.type === "private" ? conversation.peerId : conversation.groupId,
      ...(conversation.type === "group" ? { threadId: conversation.groupId } : {}),
      text: message.text, at: new Date(message.timestampMs),
      ...(message.mentions ? { mentions: message.mentions.map((m) => ({ ...m, isBot: m.userId === gen.config.expectedSelfId })) } : {}),
      ...(message.reply ? { reply: { ...message.reply } } : {}),
    };
    // Track the FULL dispatcher promise, not just receipt of this event. The handler
    // owns delivery; its returned OutgoingMessage must never be sent a second time.
    const mediaEpoch = gen.mediaEpoch;
    const check = () => {
      const allowedNow = conversation.type === "private" ? gen.policy.allowedPrivateUserIds.includes(conversation.peerId)
        : gen.policy.allowedGroupIds.includes(conversation.groupId) && (!gen.policy.groupRequireMention || message.mentions?.some((m) => m.userId === gen.config.expectedSelfId));
      if (this.current !== gen || !gen.authorized || gen.connectionEpoch !== message.connectionEpoch || !lease.active || !allowedNow
        || (message.attachments?.length && mediaEpoch !== gen.mediaEpoch)) throw new Error("QQ_MEDIA_REVOKED");
    };
    let finishPreparation!: () => void;
    const preparation = new Promise<void>((resolve) => { finishPreparation = resolve; });
    if (message.attachments?.length) gen.mediaPreparations.add(preparation);
    const prepared = () => { gen.mediaPreparations.delete(preparation); finishPreparation(); };
    const turn = this.context.run(lease, async () => {
      const attachments = [];
      const unclaimed = new Set((message.attachments ?? []).map((media) => media.mediaId));
      const unconfirmed = new Set(unclaimed);
      let staleCleanupComplete = false;
      const maybeAckStale = () => {
        // The original delivery ID is scoped to this runtime, even across a
        // backend reconnect. Never direct a late completion to a new runtime.
        if (staleCleanupComplete && unconfirmed.size === 0 && this.current === gen && gen.authorized && !gen.runtime.isClosed) ack("stale-instance");
      };
      let dispatched = false;
      try {
        for (const media of message.attachments ?? []) {
          try {
            check();
            // From this point the broker releases the handle on success/failure.
            unclaimed.delete(media.mediaId);
            attachments.push(await this.options.mediaBroker!.download({ runtime: gen.runtime, connectionEpoch: message.connectionEpoch, signal: gen.mediaAbort.signal, assertAuthorized: check,
              onReleased: mediaId => { unconfirmed.delete(mediaId); maybeAckStale(); } }, message.eventId, media));
          }
          catch { incoming.text += `${incoming.text ? "\n" : ""}[附件加载失败]`; }
        }
        check(); if (attachments.length) incoming.attachments = attachments;
        if (message.attachments?.length && (deliveryId === undefined || unconfirmed.size === 0)) ack("accepted");
        dispatched = true;
        prepared();
        return await handler(incoming);
      } finally {
        if (!dispatched && message.attachments?.length) {
          const released = this.releaseInboundMedia(gen, message.connectionEpoch, unclaimed);
          try { await Promise.all(attachments.map((attachment) => this.options.mediaBroker!.discard(attachment))); }
          finally { prepared(); }
          // Do not settle 1.1 delivery pressure as if unconfirmed handles were freed.
          if (await released) for (const mediaId of unclaimed) unconfirmed.delete(mediaId);
          if (deliveryId === undefined) ack("stale-instance");
          else {
            // Revocation ends the local download wait, not its already-issued
            // release RPC. The last confirmed release can settle this delivery later.
            staleCleanupComplete = true;
            maybeAckStale();
          }
        }
      }
    }).catch(() => {}).finally(() => { lease.active = false; });
    gen.turns.add(turn);
    void turn.finally(() => gen.turns.delete(turn));
    if (!message.attachments?.length) ack("accepted");
  }
  private driverGeneration(binding?: QqDriverBinding): Generation | undefined {
    const gen = this.current;
    if (!gen || !gen.authorized || !gen.startComplete || gen.runtime.isClosed || gen.runtime.apiVersion.minor !== 1 || this.migrationQuarantine
      || !["running", "waiting-backend"].includes(this.state.phase)
      || (binding !== undefined && (!validateDriverBinding(binding) || !this.sameBinding(gen, binding)))) return undefined;
    return gen;
  }
  async listDrivers(): Promise<QqDriverBinding[]> {
    const gen = this.driverGeneration();
    if (!gen) return [];
    const result = await gen.runtime.request("listDrivers", {});
    if (this.driverGeneration() !== gen) return [];
    if (result.drivers.length !== 1 || !this.sameBinding(gen, result.drivers[0])) { void gen.runtime.close("protocol"); return []; }
    return result.drivers;
  }
  async getDriverCapabilities(binding: QqDriverBinding): Promise<QqDriverCapabilities | null> {
    const gen = this.driverGeneration(binding);
    if (!gen) return null;
    const result = await gen.runtime.request("getCapabilities", { ...binding });
    return this.driverGeneration(binding) === gen ? result : null;
  }
  async getDriverStatus(binding: QqDriverBinding): Promise<QqDriverStatus | null> {
    const gen = this.driverGeneration(binding);
    if (!gen) return null;
    const result = await gen.runtime.request("getDriverStatus", { ...binding });
    return this.driverGeneration(binding) === gen && (!result.available || result.connectionEpoch === gen.connectionEpoch) ? result : null;
  }
  /** Explicit trusted use only; raw media handles stay exclusively under QqMediaBroker. */
  async invoke(input: QqInvokeRequest): Promise<QqInvokeResult> {
    const error = (code: Extract<QqInvokeResult, { ok: false }>["error"]["code"]): QqInvokeResult => ({ ok: false, error: { code } });
    if (!validateInvokeRequest(input)) return error("invalid-input");
    const request = structuredClone(input);
    if (request.operation !== "send") return error("unsupported");
    const binding = { driverId: request.driverId, accountId: request.accountId };
    const gen = this.driverGeneration(binding);
    if (!gen) return error("unauthorized");
    const lease = this.context.getStore();
    const conversation = request.input.conversation;
    const permitted = () => {
      let approved = false;
      try { approved = this.options.authorizeDriverOperation?.(structuredClone(request)) === true; } catch { /* default deny */ }
      if (!approved || this.driverGeneration(binding) !== gen || !gen.accepting || this.state.phase !== "running"
        || request.input.runtimeEpoch !== gen.runtime.runtimeEpoch || request.input.connectionEpoch !== gen.connectionEpoch
        || (lease && (!lease.active || lease.generation !== gen || lease.connectionEpoch !== gen.connectionEpoch))) return false;
      const target = conversation.type === "private" ? conversation.peerId : conversation.groupId;
      if (lease && (lease.conversation.type !== conversation.type || target !== (lease.conversation.type === "private" ? lease.conversation.peerId : lease.conversation.groupId))) return false;
      return conversation.type === "private" ? gen.policy.allowedPrivateUserIds.includes(target) : gen.policy.allowedGroupIds.includes(target);
    };
    const supported = () => {
      const cap = this.getCapabilities().messages;
      return request.input.parts.every(p => p.kind === "text" && cap.text && p.text.length <= cap.maxTextLength)
        && (!request.input.replyContext || conversation.type === "group" && cap.reply && (!request.input.replyContext.mentionUserId || cap.mention));
    };
    if (!permitted()) return error("unauthorized");
    if (!supported()) return error("unsupported");
    let snapshot: QqDriverCapabilities | null;
    try { snapshot = await this.getDriverCapabilities(binding); } catch { return error("unavailable"); }
    const capability = snapshot?.capabilities.find(c => c.id === request.capabilityId && c.version === request.capabilityVersion);
    if (!permitted()) return error("unauthorized");
    if (!supported() || !capability?.supported || !capability.operations.some(op => op.name === request.operation)) return error("unsupported");
    if (!capability.authorized) return error("unauthorized");
    if (!capability.available) return error("unavailable");
    const operation = gen.runtime.request("invoke", request, undefined, this.options.sendTimeoutMs ?? QQ_RUNTIME_TIMEOUTS.sendResponseMs)
      // A validated remote busy response is a pre-dispatch rejection, unlike a lost send response.
      .catch((failure): QqInvokeResult => failure instanceof QqRuntimeError && failure.transmitted && failure.remoteCode !== "busy"
        ? { ok: true, value: { operationId: request.input.operationId, outcome: "unknown", parts: request.input.parts.map((_, partIndex) => ({
          partIndex, outcome: "unknown", errorCode: failure.code === "timeout" ? "timeout" : "disconnected" })) } }
        : error("unavailable"));
    gen.sends.add(operation);
    try { return await operation; } finally { gen.sends.delete(operation); }
  }
  async send(input: OutgoingMessage): Promise<QqSendResultV1> {
    const message: OutgoingMessage = structuredClone(input);
    const gen = this.current;
    const lease = this.context.getStore();
    const operationId = randomUUID();
    const failure = (outcome: "failed" | "unknown", errorCode: "rejected" | "unsupported" | "disconnected" | "timeout" | "internal"): QqSendResultV1 => ({ operationId, outcome, parts: message.parts.map((_, partIndex) => ({ partIndex, outcome, errorCode })) });
    if (this.migrationQuarantine || !gen || !gen.authorized || gen.connectionEpoch === undefined || message.channel !== "qq" || !message.chatType
      || (lease && (!lease.active || lease.generation !== gen || lease.connectionEpoch !== gen.connectionEpoch))
      || (this.state.phase === "draining" && !lease)) return failure("failed", "rejected");
    const conversation = message.chatType === "group" ? { type: "group" as const, groupId: message.targetId } : { type: "private" as const, peerId: message.targetId };
    if (lease && (conversation.type === "private"
      ? lease.conversation.type !== "private" || lease.conversation.peerId !== conversation.peerId
      : lease.conversation.type !== "group" || lease.conversation.groupId !== conversation.groupId)) return failure("failed", "rejected");
    if (conversation.type === "private" ? !gen.policy.allowedPrivateUserIds.includes(conversation.peerId) : !gen.policy.allowedGroupIds.includes(conversation.groupId)) return failure("failed", "rejected");
    const epoch = gen.connectionEpoch;
    const mediaEpoch = gen.mediaEpoch;
    const hasMedia = message.parts.some((part) => !["text", "card", "sticker"].includes(part.kind));
    const check = () => {
      if (this.current !== gen || !gen.authorized || gen.connectionEpoch !== epoch || (lease && !lease.active)
        || (hasMedia && (gen.mediaEpoch !== mediaEpoch || this.state.phase === "draining"))
        || (conversation.type === "private" ? !gen.policy.allowedPrivateUserIds.includes(conversation.peerId) : !gen.policy.allowedGroupIds.includes(conversation.groupId))) throw new Error("QQ_MEDIA_REVOKED");
    };
    const supported = (part: QqSendRequestV1["parts"][number] | OutgoingMessage["parts"][number]): boolean => {
      const capabilities = this.getCapabilities().messages;
      return part.kind === "text" ? capabilities.text && part.text.length <= capabilities.maxTextLength
        : part.kind === "card" || part.kind === "sticker" ? false
          : capabilities[part.kind] && (!("mediaId" in part) || (part.size ?? Infinity) <= capabilities.maxFileBytes);
    };
    const replySupported = () => {
      const capabilities = this.getCapabilities().messages;
      return !message.replyContext || capabilities.reply && (!message.replyContext.mentionUserId || capabilities.mention);
    };
    try { check(); } catch { return failure("failed", "rejected"); }
    if (!replySupported()) return failure("failed", "unsupported");
    const context = { runtime: gen.runtime, connectionEpoch: epoch, signal: gen.mediaAbort.signal, maxFileBytes: this.getCapabilities().messages.maxFileBytes, assertAuthorized: check };
    const handles: string[] = [];
    const operation = (async (): Promise<QqSendResultV1> => {
      const results: QqSendResultV1["parts"] = message.parts.map((_, partIndex) => ({ partIndex, outcome: "failed", errorCode: "rejected" }));
      const aggregate = (): QqSendResultV1 => ({ operationId, parts: results,
        outcome: results.some((part) => part.outcome === "unknown") ? "unknown"
          : results.length > 0 && results.every((part) => part.outcome === "sent") ? "sent"
            : results.some((part) => part.outcome === "sent") ? "partial" : "failed" });
      try {
        const prepared: { part: QqSendRequestV1["parts"][number]; originalIndex: number }[] = [];
        for (const [originalIndex, part] of message.parts.entries()) {
          check();
          if (!supported(part)) { results[originalIndex] = { partIndex: originalIndex, outcome: "failed", errorCode: "unsupported" }; continue; }
          if (part.kind === "text") prepared.push({ part: { ...part }, originalIndex });
          else if (part.kind !== "card" && part.kind !== "sticker") {
            try {
              const media = await this.options.mediaBroker!.upload(context, operationId, conversation, part);
              handles.push(media.mediaId); check();
              prepared.push({ part: media, originalIndex });
            } catch {
              // File/transfer failures affect only this part. Authorization failure
              // must escape to the whole-message rejection before any send occurs.
              check();
            }
          }
        }
        check();
        if (!replySupported()) return failure("failed", "unsupported");
        const selected = prepared.filter(({ part, originalIndex }) => {
          if (supported(part)) return true;
          results[originalIndex] = { partIndex: originalIndex, outcome: "failed", errorCode: "unsupported" }; return false;
        });
        if (!selected.length) return aggregate();
        const request: QqSendRequestV1 = { operationId, runtimeEpoch: gen.runtime.runtimeEpoch, connectionEpoch: epoch, selfId: gen.config.expectedSelfId, conversation,
          parts: selected.map(({ part }) => part), ...(message.replyContext ? { replyContext: { ...message.replyContext } } : {}) };
        if (!validateSendRequest(request)) return failure("failed", "rejected");
        // Only uncertainty of the final send may mean a backend side effect.
        // Translate compact backend indices back to the original host parts.
        try {
          const result = await gen.runtime.request("send", request, undefined, this.options.sendTimeoutMs ?? QQ_RUNTIME_TIMEOUTS.sendResponseMs);
          for (const part of result.parts) {
            const originalIndex = selected[part.partIndex].originalIndex;
            results[originalIndex] = { ...part, partIndex: originalIndex };
          }
        } catch (error) {
          const uncertain = error instanceof QqRuntimeError && error.transmitted;
          for (const { originalIndex } of selected) results[originalIndex] = { partIndex: originalIndex, outcome: uncertain ? "unknown" : "failed", errorCode: error instanceof QqRuntimeError && error.code === "timeout" ? "timeout" : "disconnected" };
        }
        return aggregate();
      } catch { return failure("failed", "rejected"); }
      finally { await Promise.all(handles.map((id) => this.options.mediaBroker!.release(context, id))); }
    })();
    gen.sends.add(operation);
    try { return await operation; } finally { gen.sends.delete(operation); }
  }

  private async stopInternal(): Promise<void> {
    const gen = this.current;
    if (!gen) { this.setState({ ...this.state, enabled: false, phase: "stopped" }); return; }
    gen.accepting = false; gen.mediaEpoch++; gen.mediaAbort.abort();
    this.setPhase("draining");
    // One overall deadline covers quiesce, active turns/sends and graceful stop.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => { timer = setTimeout(resolve, this.options.drainTimeoutMs ?? 5000); });
    const drain = async () => {
      try {
        // A closed runtime cannot use those results. Its exit is still checked
        // below, independently of draining potentially noncooperative handlers.
        if (gen.runtime.isClosed) return;
        await gen.runtime.request("quiesce", {});
        if (gen.runtime.isClosed) return;
        await Promise.allSettled([...gen.turns, ...gen.sends]);
        if (gen.authorized) await gen.runtime.request("stop", {});
      } catch { /* bounded shutdown; pending sends retain unknown */ }
    };
    // Media cleanup runs independently of potentially uncooperative chat handlers.
    // Its failure remains observable through the broker's pending state.
    const mediaCleanup = (async () => {
      // Includes later discard of earlier attachments after a cancelled download.
      await Promise.allSettled([...gen.mediaPreparations]);
      await this.options.mediaBroker?.settleForShutdown();
    })().catch(() => {});
    await Promise.race([Promise.all([drain(), mediaCleanup]), deadline]);
    clearTimeout(timer);
    gen.authorized = false;
    const exited = await gen.runtime.close();
    if ((!exited && !gen.runtime.hasExited) || gen.mediaPreparations.size > 0 || this.options.mediaBroker?.hasPendingCleanup) {
      this.setState({ ...this.state, enabled: false, phase: "failed" });
      return;
    }
    if (this.current === gen) this.current = undefined;
    this.setState({ ...this.state, enabled: false, phase: "stopped" });
  }
}
