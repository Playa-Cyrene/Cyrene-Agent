import type { QqInboundMessageV1, QqSendRequestV1, QqSendResultV1 } from "./types";
import { validateMediaBeginUpload, validateMediaWrite, validateMediaRead, validateMediaRelease, validateMediaChunk,
  type QqMediaBeginUpload, type QqMediaWrite, type QqMediaRead, type QqMediaRelease, type QqMediaChunk } from "./media";
import { QQ_CONTRACT_LIMITS, isBoundedJson, strictObject, validateInboundMessage, validateSendRequest, validateSendResult } from "./validation";

export const QQ_ONEBOT_DRIVER_ID = "onebot";
export interface QqDriverBinding { driverId: string; accountId: string }
export interface QqDriverStatus extends QqDriverBinding { available: boolean; connectionEpoch?: number }
export interface QqOperationInputs {
  send: QqSendRequestV1;
  mediaBeginUpload: QqMediaBeginUpload;
  mediaWrite: QqMediaWrite;
  mediaRead: QqMediaRead;
  mediaRelease: QqMediaRelease;
}
export interface QqOperationOutputs {
  send: QqSendResultV1;
  mediaBeginUpload: { mediaId: string };
  mediaWrite: Record<string, never>;
  mediaRead: QqMediaChunk;
  mediaRelease: Record<string, never>;
}
export type QqOperationName = keyof QqOperationInputs;
export type QqCapabilityId = "messaging" | "media";
export type QqInvokeRequest = { [K in QqOperationName]: QqDriverBinding & {
  capabilityId: K extends "send" ? "messaging" : "media"; capabilityVersion: 1; operation: K; input: QqOperationInputs[K];
} }[QqOperationName];
export type QqInvokeResult = { ok: true; value: QqOperationOutputs[QqOperationName] } |
  { ok: false; error: { code: "unsupported" | "unavailable" | "unauthorized" | "conflict" | "invalid-input" | "driver-error" } };
/** The name and capability version identify a shared, closed input/output contract; no executable or arbitrary schemas. */
export interface QqDriverCapability {
  id: QqCapabilityId; version: 1; supported: boolean; available: boolean; authorized: boolean;
  operations: { name: QqOperationName }[];
}
export interface QqDriverCapabilities extends QqDriverBinding { capabilities: QqDriverCapability[] }

export interface QqDriverNotice { code: "degraded" | "recovered" }
interface DeliveryIdentity extends QqDriverBinding { eventId: string; deliveryId: string; timestamp: number; connectionEpoch: number }
export type QqDriverDelivery = DeliveryIdentity & (
  { event: "message.received"; payload: QqInboundMessageV1 } |
  { event: "driver.notice"; payload: QqDriverNotice }
);
export type QqAckOutcome = "accepted" | "rejected-policy" | "busy" | "stale-instance" | "unsupported" | "duplicate";
export interface QqDeliveryAck { deliveryId: string; outcome: QqAckOutcome }

const id = (v: unknown): boolean => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const integer = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0;
const bool = (v: unknown): boolean => typeof v === "boolean";
const empty = (v: unknown): boolean => strictObject(v, {});
const binding = { driverId: id, accountId: id };
const operations = {
  messaging: ["send"],
  media: ["mediaBeginUpload", "mediaWrite", "mediaRead", "mediaRelease"],
} as const;
export function isQqOperation(capability: unknown, version: unknown, operation: unknown): operation is QqOperationName {
  return version === 1 && (capability === "messaging" || capability === "media")
    && (operations[capability] as readonly unknown[]).includes(operation);
}
export function validateDriverBinding(v: unknown): v is QqDriverBinding {
  return isBoundedJson(v) && strictObject(v, binding);
}
export function validateDriverBindings(v: unknown): v is QqDriverBinding[] {
  return isBoundedJson(v) && Array.isArray(v) && v.length >= 1 && v.length <= 8 && v.every(validateDriverBinding)
    && new Set(v.map(b => b.driverId)).size === v.length;
}
export function validateDriverStatus(v: unknown): v is QqDriverStatus {
  if (!isBoundedJson(v) || !strictObject(v, { ...binding, available: bool }, { connectionEpoch: integer })) return false;
  const status = v as QqDriverStatus;
  return status.available === (status.connectionEpoch !== undefined);
}
export function validateDriverCapabilities(v: unknown): v is QqDriverCapabilities {
  if (!isBoundedJson(v) || !strictObject(v, { ...binding, capabilities: (c) => Array.isArray(c) && c.length <= 2
    && c.every(cap => strictObject(cap, { id: (x) => x === "messaging" || x === "media", version: (x) => x === 1,
      supported: bool, available: bool, authorized: bool, operations: (o) => Array.isArray(o) && o.length <= 4
        && o.every(op => strictObject(op, { name: (n) => isQqOperation(cap.id, cap.version, n) }))
        && new Set(o.map(op => op.name)).size === o.length }))
    && new Set(c.map(cap => cap.id)).size === c.length })) return false;
  return (v as QqDriverCapabilities).capabilities.every(cap => !cap.available || cap.supported);
}
export function validateInvokeRequest(v: unknown): v is QqInvokeRequest {
  if (!isBoundedJson(v) || !strictObject(v, { ...binding, capabilityId: id, capabilityVersion: integer, operation: id, input: () => true })) return false;
  const r = v as QqInvokeRequest;
  if (!isQqOperation(r.capabilityId, r.capabilityVersion, r.operation)) return false;
  switch (r.operation) {
    case "send": return validateSendRequest(r.input) && r.input.selfId === r.accountId;
    case "mediaBeginUpload": return validateMediaBeginUpload(r.input);
    case "mediaWrite": return validateMediaWrite(r.input);
    case "mediaRead": return validateMediaRead(r.input);
    case "mediaRelease": return validateMediaRelease(r.input);
  }
}
export function validateInvokeResult(v: unknown, request: unknown): v is QqInvokeResult {
  if (!isBoundedJson(v) || !validateInvokeRequest(request)) return false;
  if (strictObject(v, { ok: (x) => x === false, error: (e) => strictObject(e, { code: (c) =>
    ["unsupported", "unavailable", "unauthorized", "conflict", "invalid-input", "driver-error"].includes(c as string) }) })) return true;
  if (!strictObject(v, { ok: (x) => x === true, value: () => true })) return false;
  const { value } = v as { value: unknown };
  switch (request.operation) {
    case "send": return validateSendResult(value, request.input);
    case "mediaBeginUpload": return strictObject(value, { mediaId: id });
    case "mediaWrite": case "mediaRelease": return empty(value);
    case "mediaRead": return validateMediaChunk(value, request.input);
  }
}
export function validateDriverDelivery(v: unknown): v is QqDriverDelivery {
  if (!isBoundedJson(v, QQ_CONTRACT_LIMITS.maxDriverDeliveryBytes) || !strictObject(v, { ...binding, eventId: id, deliveryId: id, timestamp: integer, connectionEpoch: integer,
    event: (e) => e === "message.received" || e === "driver.notice", payload: () => true })) return false;
  const d = v as QqDriverDelivery;
  if (d.event === "message.received") return validateInboundMessage(d.payload) && d.eventId === d.payload.eventId
    && d.accountId === d.payload.selfId && d.timestamp === d.payload.timestampMs && d.connectionEpoch === d.payload.connectionEpoch;
  return strictObject(d.payload, { code: (c) => c === "degraded" || c === "recovered" });
}
export function validateDeliveryAck(v: unknown): v is QqDeliveryAck {
  return isBoundedJson(v) && strictObject(v, { deliveryId: id, outcome: (o) =>
    ["accepted", "rejected-policy", "busy", "stale-instance", "unsupported", "duplicate"].includes(o as string) });
}
