import { describe, expect, it } from "vitest";
import { QQ_API_SUPPORT, QQ_RUNTIME_API_SUPPORT, negotiateQqApi, validateEnvelope, validateRequestPayload,
  validateResponsePayload, type QqInvokeRequest } from "./index";
const binding = { driverId: "onebot", accountId: "10000" };
const input = { operationId: "op", runtimeEpoch: 1, connectionEpoch: 2, selfId: "10000",
  conversation: { type: "private" as const, peerId: "30000" }, parts: [{ kind: "text" as const, text: "hi" }] };
const invoke: QqInvokeRequest = { ...binding, capabilityId: "messaging", capabilityVersion: 1, operation: "send", input };
const request = (method: string, payload: unknown, minor = 1) => ({
  kind: "request", apiVersion: { major: 1, minor }, instanceId: "inst", runtimeEpoch: 1, requestId: "r", method, payload,
});
describe("API 1.1 contract", () => {
  it.each([[QQ_API_SUPPORT, QQ_API_SUPPORT, 0], [QQ_API_SUPPORT, QQ_RUNTIME_API_SUPPORT, 0],
    [QQ_RUNTIME_API_SUPPORT, QQ_API_SUPPORT, 0], [QQ_RUNTIME_API_SUPPORT, QQ_RUNTIME_API_SUPPORT, 1]] as const)
    ("selects the greatest supported minor", (host, module, minor) => {
      expect(negotiateQqApi(host, module)).toEqual({ ok: true, version: { major: 1, minor } });
    });
  it("bootstraps hello on 1.0 only, requires explicit selection in the second response", () => {
    const support = QQ_RUNTIME_API_SUPPORT;
    const probe = { moduleId: "qfca", moduleVersion: "0.1.0", apiSupport: support };
    const explicit = { hostApiSupport: support };
    const selected = { ...probe, negotiatedVersion: { major: 1, minor: 1 } };
    expect(validateEnvelope(request("hello", {}, 0))).toBe(true);
    expect(validateEnvelope(request("hello", explicit, 0))).toBe(true);
    expect(validateEnvelope(request("hello", explicit))).toBe(false);
    expect(validateResponsePayload("hello", probe, {})).toBe(true);
    expect(validateResponsePayload("hello", selected, {})).toBe(false);
    expect(validateResponsePayload("hello", probe, explicit)).toBe(false);
    expect(validateResponsePayload("hello", selected, explicit)).toBe(true);
    expect(validateResponsePayload("hello", { ...selected, apiSupport: QQ_API_SUPPORT }, explicit)).toBe(false);
  });
  it("uses the existing narrow input and response schemas, never raw actions", () => {
    expect(validateEnvelope(request("invoke", invoke))).toBe(true);
    expect(validateEnvelope(request("invoke", invoke, 0))).toBe(false);
    for (const bad of [{ ...invoke, operation: "arbitrary" }, { ...invoke, capabilityId: "media" },
      { ...invoke, capabilityVersion: 2 }, { ...invoke, accountId: "other" },
      { ...invoke, input: { ...input, action: "arbitrary" } }, { ...invoke, input: { ...input, parts: [] } }]) {
      expect(validateRequestPayload("invoke", bad, 1)).toBe(false);
    }
    const sent = { ok: true, value: { operationId: "op", outcome: "sent", parts: [{ partIndex: 0, outcome: "sent" }] } };
    expect(validateResponsePayload("invoke", sent, invoke, 1)).toBe(true);
    expect(validateResponsePayload("invoke", { ...sent, value: { ...sent.value, operationId: "wrong" } }, invoke, 1)).toBe(false);
    expect(validateResponsePayload("getDriverStatus", { ...binding, available: true, connectionEpoch: 2 }, binding, 1)).toBe(true);
    expect(validateResponsePayload("getDriverStatus", { ...binding, accountId: "wrong", available: false }, binding, 1)).toBe(false);
    expect(validateResponsePayload("getCapabilities", { ...binding, capabilities: [{ id: "messaging", version: 1,
      supported: true, available: true, authorized: true, operations: [{ name: "mediaRead" }] }] }, binding, 1)).toBe(false);
  });
  it("separates delivery identity from the business event and checks event metadata", () => {
    const payload = { ...binding, eventId: "event", deliveryId: "delivery", timestamp: 1, connectionEpoch: 2,
      event: "driver.notice", payload: { code: "degraded" } };
    const event = { kind: "event", apiVersion: { major: 1, minor: 1 }, instanceId: "inst", runtimeEpoch: 1,
      event: "driver-event", payload };
    expect(validateEnvelope(event)).toBe(true);
    expect(validateEnvelope({ ...event, apiVersion: { major: 1, minor: 0 } })).toBe(false);
    expect(validateEnvelope({ ...event, payload: { ...payload, payload: { code: "degraded", text: "chat" } } })).toBe(false);
    expect(validateEnvelope(request("ackDelivery", { deliveryId: "delivery", outcome: "accepted" }))).toBe(true);
    expect(validateEnvelope(request("ackDelivery", { eventId: "event", outcome: "accepted" }))).toBe(false);
    expect(validateEnvelope(request("ackInbound", { eventId: "event", outcome: "accepted" }))).toBe(false);
  });
});
