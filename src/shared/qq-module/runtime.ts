import { validateMediaBeginUpload, validateMediaWrite, validateMediaRead, validateMediaRelease, validateMediaChunk, type QqMediaBeginUpload, type QqMediaWrite, type QqMediaRead, type QqMediaRelease, type QqMediaChunk } from "./media";
import type { QqApiSupport, QqApiVersion, QqCapabilitySnapshot, QqInboundMessageV1, QqSendRequestV1, QqSendResultV1 } from "./types";
import { QQ_CONTRACT_LIMITS, isBoundedJson, strictObject, validateCapabilitySnapshot, validateInboundMessage, validateSendRequest, validateSendResult } from "./validation";
import { validateApiSupport, negotiateQqApi } from "./version";
import { validateDriverBindings, validateDriverBinding, validateDriverStatus, validateDriverCapabilities, validateDriverDelivery,
  validateInvokeRequest, validateInvokeResult, validateDeliveryAck, type QqDriverBinding, type QqDriverCapabilities,
  type QqDriverStatus, type QqDriverDelivery, type QqDeliveryAck, type QqInvokeRequest, type QqInvokeResult } from "./driver";

/** Same-machine bounded operation budget, including module queue time. */
export const QQ_RUNTIME_TIMEOUTS = Object.freeze({ controlMs: 5000, sendBudgetMs: 120000, sendResponseMs: 130000 });

/** Candidate 1.0 process protocol. Not a manifest, package trust check or plugin API. */
export interface QqRuntimeConfig {
  configRevision: number;
  listen: { host: string; port: number };
  expectedSelfId: string;
  allowedPrivateUserIds: string[];
  allowedGroupIds: string[];
  groupRequireMention: boolean;
}
export interface QqInitialize {
  config: QqRuntimeConfig;
  credentials: { accessToken: string };
  /** Trusted host opt-in only. Omission preserves text-only behavior with older hosts. */
  mediaTransfer?: "chunked-v1";
  /** Required only on negotiated API 1.1. Explicit host binding, never inferred. */
  driverBindings?: QqDriverBinding[];
}
export type QqBackendStatus =
  | { phase: "waiting-backend" }
  | { phase: "running"; selfId: string; connectionEpoch: number };
export type QqInboundAck = { eventId: string; outcome: "accepted" | "rejected-policy" | "busy" | "stale-instance" | "unsupported" | "duplicate" };
export interface QqRequestPayloads {
  hello: Record<string, never> | { hostApiSupport: QqApiSupport };
  initialize: QqInitialize;
  start: Record<string, never>;
  send: QqSendRequestV1;
  mediaBeginUpload: QqMediaBeginUpload;
  mediaWrite: QqMediaWrite;
  mediaRead: QqMediaRead;
  mediaRelease: QqMediaRelease;
  ackInbound: QqInboundAck;
  quiesce: Record<string, never>;
  stop: Record<string, never>;
  ping: Record<string, never>;
  listDrivers: Record<string, never>;
  getCapabilities: QqDriverBinding;
  getDriverStatus: QqDriverBinding;
  invoke: QqInvokeRequest;
  ackDelivery: QqDeliveryAck;
}
export interface QqResponsePayloads {
  hello: { moduleId: "qfca"; moduleVersion: string; apiSupport: QqApiSupport; negotiatedVersion?: QqApiVersion };
  initialize: { capabilities: QqCapabilitySnapshot };
  start: QqBackendStatus;
  send: QqSendResultV1;
  mediaBeginUpload: { mediaId: string };
  mediaWrite: Record<string, never>;
  mediaRead: QqMediaChunk;
  mediaRelease: Record<string, never>;
  ackInbound: Record<string, never>;
  quiesce: Record<string, never>;
  stop: Record<string, never>;
  ping: Record<string, never>;
  listDrivers: { drivers: QqDriverBinding[] };
  getCapabilities: QqDriverCapabilities;
  getDriverStatus: QqDriverStatus;
  invoke: QqInvokeResult;
  ackDelivery: Record<string, never>;
}
export interface QqEventPayloads { status: QqBackendStatus; inbound: QqInboundMessageV1; "capability-changed": QqCapabilitySnapshot; "driver-event": QqDriverDelivery }
export type QqMethod = keyof QqRequestPayloads;
export type QqRuntimeErrorCode = "invalid-request" | "incompatible" | "not-initialized" | "not-running" | "account-mismatch" | "internal" | "unsupported" | "busy";
interface EnvelopeIdentity { apiVersion: QqApiVersion; instanceId: string; runtimeEpoch: number }
export type QqRequest = { [K in QqMethod]: EnvelopeIdentity & { kind: "request"; requestId: string; method: K; payload: QqRequestPayloads[K] } }[QqMethod];
export type QqResponse = EnvelopeIdentity & { kind: "response"; responseTo: string } & ({ ok: true; payload: unknown } | { ok: false; error: { code: QqRuntimeErrorCode } });
export type QqEvent = { [K in keyof QqEventPayloads]: EnvelopeIdentity & { kind: "event"; event: K; payload: QqEventPayloads[K] } }[keyof QqEventPayloads];
export type QqEnvelope = QqRequest | QqResponse | QqEvent;

const id = (v: unknown): boolean => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const integer = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0;
const empty = (v: unknown): boolean => strictObject(v, {});
const bool = (v: unknown): boolean => typeof v === "boolean";
const ids = (v: unknown): boolean => Array.isArray(v) && v.length <= 1024 && v.every(id) && new Set(v).size === v.length;
export function validateRuntimeConfig(v: unknown): v is QqRuntimeConfig {
  return isBoundedJson(v) && strictObject(v, {
    configRevision: integer, expectedSelfId: id, allowedPrivateUserIds: ids, allowedGroupIds: ids, groupRequireMention: bool,
    listen: (x) => strictObject(x, {
      host: (h) => typeof h === "string" && h.length > 0 && h.length <= 253 && !/[\s/\\@?#]/.test(h),
      port: (p) => integer(p) && (p as number) > 0 && (p as number) <= 65535,
    }),
  });
}
export function validateBackendStatus(v: unknown): v is QqBackendStatus {
  return strictObject(v, { phase: (p) => p === "waiting-backend" }) || strictObject(v, { phase: (p) => p === "running", selfId: id, connectionEpoch: integer });
}
const v11Methods: readonly QqMethod[] = ["listDrivers", "getCapabilities", "getDriverStatus", "invoke", "ackDelivery"];
export function validateRequestPayload(method: QqMethod, v: unknown, minor = 0): boolean {
  if (!isBoundedJson(v) || (minor !== 0 && minor !== 1) || (minor === 0 && v11Methods.includes(method))
    || (minor === 1 && (method === "hello" || method === "ackInbound"))) return false;
  switch (method) {
    case "hello": return empty(v) || strictObject(v, { hostApiSupport: validateApiSupport });
    case "initialize": return strictObject(v, { config: validateRuntimeConfig, credentials: (c) => strictObject(c, { accessToken: (s) => typeof s === "string" && s.length <= 4096 }),
      ...(minor === 1 ? { driverBindings: validateDriverBindings } : {}) }, { mediaTransfer: (m) => m === "chunked-v1" });
    case "getCapabilities": case "getDriverStatus": return validateDriverBinding(v);
    case "invoke": return validateInvokeRequest(v);
    case "ackDelivery": return validateDeliveryAck(v);
    case "send": return validateSendRequest(v);
    case "mediaBeginUpload": return validateMediaBeginUpload(v);
    case "mediaWrite": return validateMediaWrite(v);
    case "mediaRead": return validateMediaRead(v);
    case "mediaRelease": return validateMediaRelease(v);
    case "ackInbound": return strictObject(v, { eventId: id, outcome: (o) => ["accepted", "rejected-policy", "busy", "stale-instance", "unsupported", "duplicate"].includes(o as string) });
    default: return empty(v);
  }
}
export function validateResponsePayload(method: QqMethod, v: unknown, request?: unknown, minor = 0): boolean {
  if (!isBoundedJson(v) || (minor !== 0 && minor !== 1) || (minor === 0 && v11Methods.includes(method))
    || (minor === 1 && (method === "hello" || method === "ackInbound"))) return false;
  switch (method) {
    case "hello": {
      const fields = { moduleId: (id: unknown) => id === "qfca", moduleVersion: (s: unknown) => typeof s === "string" && /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(s) && s.length <= 64, apiSupport: validateApiSupport };
      if (!request || typeof request !== "object" || !Object.hasOwn(request, "hostApiSupport")) return strictObject(v, fields);
      if (!strictObject(v, { ...fields, negotiatedVersion: (x) => strictObject(x, { major: (n) => n === 1, minor: (n) => n === 1 }) })) return false;
      const agreement = negotiateQqApi((request as { hostApiSupport: QqApiSupport }).hostApiSupport, (v as QqResponsePayloads["hello"]).apiSupport);
      return agreement.ok && agreement.version.major === 1 && agreement.version.minor === 1;
    }
    case "listDrivers": return strictObject(v, { drivers: validateDriverBindings });
    case "getCapabilities": case "getDriverStatus": {
      if (!(method === "getCapabilities" ? validateDriverCapabilities(v) : validateDriverStatus(v)) || !validateDriverBinding(request)) return false;
      const binding = v as QqDriverBinding;
      return binding.driverId === request.driverId && binding.accountId === request.accountId;
    }
    case "invoke": return validateInvokeResult(v, request);
    case "initialize": return strictObject(v, { capabilities: validateCapabilitySnapshot });
    case "start": return validateBackendStatus(v);
    case "send": return validateSendResult(v, request as QqSendRequestV1);
    case "mediaBeginUpload": return strictObject(v, { mediaId: id });
    case "mediaRead": return validateMediaChunk(v, request as QqMediaRead);
    default: return empty(v);
  }
}
const methods = ["hello", "initialize", "start", "send", "mediaBeginUpload", "mediaWrite", "mediaRead", "mediaRelease", "ackInbound", "quiesce", "stop", "ping", ...v11Methods];
const identity = {
  apiVersion: (v: unknown) => strictObject(v, { major: (n) => n === 1, minor: (n) => n === 0 || n === 1 }),
  instanceId: id, runtimeEpoch: integer,
};
/** Response payload is checked against its pending request separately. */
export function validateEnvelope(v: unknown): v is QqEnvelope {
  // First validate the full JSON shape (including rejection of accessors)
  // before inspecting any envelope fields. Only the narrow delivery wrapper
  // may use the extra fixed budget; every other frame retains 256 KiB.
  const ordinary = isBoundedJson(v);
  if ((!ordinary && !isBoundedJson(v, QQ_CONTRACT_LIMITS.maxDriverDeliveryBytes)) || v === null || typeof v !== "object") return false;
  const value = v as Record<string, unknown>;
  const minor = (value.apiVersion as QqApiVersion | undefined)?.minor;
  if (!ordinary && !(minor === 1 && value.kind === "event" && value.event === "driver-event")) return false;
  if (value.kind === "request") return strictObject(v, { ...identity, kind: (k) => k === "request", requestId: id, method: (m) => methods.includes(m as string), payload: () => true }) && validateRequestPayload(value.method as QqMethod, value.payload, minor);
  if (value.kind === "response") return value.ok === true
    ? strictObject(v, { ...identity, kind: (k) => k === "response", responseTo: id, ok: (o) => o === true, payload: () => true })
    : strictObject(v, { ...identity, kind: (k) => k === "response", responseTo: id, ok: (o) => o === false, error: (e) => strictObject(e, { code: (c) => ["invalid-request", "incompatible", "not-initialized", "not-running", "account-mismatch", "internal", "unsupported", "busy"].includes(c as string) }) });
  if (value.kind !== "event") return false;
  return strictObject(v, { ...identity, kind: (k) => k === "event", event: (e) => (minor === 1 ? ["status", "driver-event", "capability-changed"] : ["status", "inbound", "capability-changed"]).includes(e as string), payload: () => true })
    && (value.event === "driver-event" ? validateDriverDelivery(value.payload) : value.event === "inbound" ? validateInboundMessage(value.payload) : value.event === "status" ? validateBackendStatus(value.payload) : validateCapabilitySnapshot(value.payload));
}
