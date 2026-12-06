import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QqModuleManager } from "./manager";
import { QqModuleRuntime } from "./runtime";
import { QqMediaBroker } from "./media-broker";
import { FakeTransport, configuration, inbound } from "../../../scripts/verify/qq-module/fixtures";
import { QQ_RUNTIME_API_SUPPORT, QQ_CONTRACT_LIMITS, type QqDriverDelivery, type QqInvokeRequest, type QqRequest } from "../../shared/qq-module";

const binding = { driverId: "onebot", accountId: "10000" };
const v11 = { major: 1, minor: 1 };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const managers: QqModuleManager[] = [];
function peer11() {
  const peer = new FakeTransport(), original = peer.behavior;
  peer.behavior = request => {
    switch (request.method) {
      case "hello": peer.reply(request, { moduleId: "qfca", moduleVersion: "0.1.0", apiSupport: QQ_RUNTIME_API_SUPPORT,
        ...(Object.hasOwn(request.payload, "hostApiSupport") ? { negotiatedVersion: v11 } : {}) }); break;
      case "listDrivers": peer.reply(request, { drivers: [binding] }); break;
      case "getCapabilities": peer.reply(request, { ...binding, capabilities: [
        { id: "messaging", version: 1, supported: true, available: true, authorized: true, operations: [{ name: "send" }] },
      ] }); break;
      case "getDriverStatus": peer.reply(request, { ...binding, available: true, connectionEpoch: 1 }); break;
      case "invoke": {
        if (request.payload.operation === "send") peer.reply(request, { ok: true, value: { operationId: request.payload.input.operationId,
          outcome: "sent", parts: [{ partIndex: 0, outcome: "sent" }] } });
        break;
      }
      default: original(request);
    }
  };
  return peer;
}
function setup(options: Partial<ConstructorParameters<typeof QqModuleManager>[0]> = {}, peer = peer11()) {
  const manager = new QqModuleManager({ getConfiguration: configuration, createTransport: () => peer, requestTimeoutMs: 30, drainTimeoutMs: 30, ...options });
  managers.push(manager);
  const event = (delivery: QqDriverDelivery) => peer.event("driver-event", delivery, { apiVersion: v11 });
  return { manager, peer, event };
}
const request: QqInvokeRequest = { ...binding, capabilityId: "messaging", capabilityVersion: 1, operation: "send",
  input: { operationId: "op", runtimeEpoch: 1, connectionEpoch: 1, selfId: binding.accountId, conversation: { type: "private", peerId: "30000" }, parts: [{ kind: "text", text: "hello" }] } };
const notice = (deliveryId: string, eventId = "notice"): QqDriverDelivery => ({ ...binding, event: "driver.notice", eventId, deliveryId, timestamp: 10, connectionEpoch: 1, payload: { code: "degraded" } });
const message = (deliveryId: string, eventId = "message"): QqDriverDelivery => {
  const payload = inbound(eventId);
  return { ...binding, event: "message.received", eventId, deliveryId, timestamp: payload.timestampMs, connectionEpoch: payload.connectionEpoch, payload };
};
const acks = (peer: FakeTransport) => peer.messages.filter((m): m is Extract<QqRequest, { method: "ackDelivery" }> => m.method === "ackDelivery").map(m => m.payload);
afterEach(async () => { await Promise.all(managers.splice(0).map(m => m.stop())); });
describe("QQ API 1.1 negotiated host runtime", () => {
  it("uses one legacy hello and no new fields against a 1.0 peer", async () => {
    const { manager, peer } = setup({}, new FakeTransport());
    await manager.start();
    expect(manager.getState().phase).toBe("running");
    expect(peer.messages.map(m => m.method)).toEqual(["hello", "initialize", "start"]);
    expect(peer.messages.every(m => m.apiVersion.minor === 0)).toBe(true);
    expect(peer.messages[1].payload).not.toHaveProperty("driverBindings");
    expect(await manager.listDrivers()).toEqual([]);
    await expect(manager.invoke(request)).resolves.toMatchObject({ ok: false });
  });
  it("rejects unnegotiated requests, locks 1.1 only after explicit hello, and rejects mixed active versions", async () => {
    const peer = peer11(), runtime = new QqModuleRuntime(peer, 1);
    await expect(runtime.request("listDrivers", {})).rejects.toMatchObject({ code: "protocol", transmitted: false });
    expect(peer.messages).toHaveLength(0);
    await expect(runtime.negotiate()).resolves.toBe(true);
    expect(peer.messages.map(m => m.apiVersion.minor)).toEqual([0, 0]);
    expect(runtime.apiVersion).toEqual(v11);
    await expect(runtime.request("listDrivers", {})).resolves.toEqual({ drivers: [binding] });
    expect(peer.messages.at(-1)?.apiVersion).toEqual(v11);
    peer.behavior = req => peer.emit({ apiVersion: { major: 1, minor: 0 }, instanceId: req.instanceId,
      runtimeEpoch: req.runtimeEpoch, kind: "response", responseTo: req.requestId, ok: true, payload: {} });
    await expect(runtime.request("ping", {})).rejects.toMatchObject({ code: "protocol" });
    await runtime.close();
  });
  it("does not release credentials or downgrade if the second hello is not confirmed", async () => {
    const peer = peer11(), original = peer.behavior;
    peer.behavior = req => {
      if (req.method === "hello" && Object.hasOwn(req.payload, "hostApiSupport")) {
        peer.reply(req, { moduleId: "qfca", moduleVersion: "0.1.0", apiSupport: QQ_RUNTIME_API_SUPPORT });
      } else original(req);
    };
    const { manager } = setup({}, peer);
    await manager.start();
    expect(manager.getState().phase).not.toBe("running");
    expect(peer.messages.map(m => m.method)).toEqual(["hello", "hello"]);
    expect(JSON.stringify(peer.messages)).not.toContain("test-only-token");
    expect(peer.killed).toBe(true);
  });
  it("explicitly binds the initialized driver and only transmits an authorized advertised operation", async () => {
    const deny = setup();
    await deny.manager.start();
    expect(deny.peer.messages.map(m => m.method)).toEqual(["hello", "hello", "initialize", "start"]);
    expect(deny.peer.messages[2]).toMatchObject({ apiVersion: v11, payload: { driverBindings: [binding] } });
    expect(await deny.manager.listDrivers()).toEqual([binding]);
    expect(await deny.manager.getDriverStatus(binding)).toEqual({ ...binding, available: true, connectionEpoch: 1 });
    expect(await deny.manager.getDriverCapabilities({ ...binding, accountId: "wrong" })).toBeNull();
    expect(await deny.manager.invoke(request)).toEqual({ ok: false, error: { code: "unauthorized" } });
    expect(deny.peer.messages.some(m => m.method === "invoke")).toBe(false);
    const allow = setup({ authorizeDriverOperation: () => true });
    await allow.manager.start();
    const invalid = { ...request, operation: "arbitrary" } as unknown as QqInvokeRequest;
    expect(await allow.manager.invoke(invalid)).toMatchObject({ ok: false, error: { code: "invalid-input" } });
    expect(await allow.manager.invoke({ ...request, driverId: "wrong" })).toMatchObject({ ok: false });
    expect(await allow.manager.invoke({ ...request, accountId: "wrong", input: { ...request.input, selfId: "wrong" } })).toMatchObject({ ok: false });
    expect(await allow.manager.invoke({ ...request, input: { ...request.input, connectionEpoch: 0 } })).toMatchObject({ ok: false });
    expect(await allow.manager.invoke({ ...request, input: { ...request.input, conversation: { type: "private", peerId: "unlisted" } } })).toMatchObject({ ok: false });
    expect(allow.peer.messages.some(m => m.method === "invoke")).toBe(false);
    await expect(allow.manager.invoke(request)).resolves.toMatchObject({ ok: true, value: { outcome: "sent" } });
    expect(allow.peer.messages.filter(m => m.method === "invoke")).toHaveLength(1);
    allow.manager.updateAccessPolicy({ ...configuration().config, configRevision: 2, allowedPrivateUserIds: [] });
    expect(await allow.manager.invoke(request)).toMatchObject({ ok: false, error: { code: "unauthorized" } });
    expect(allow.peer.messages.filter(m => m.method === "invoke")).toHaveLength(1);
  });
  it("rejects an authorized private reply rather than reporting a plain message as a reply", async () => {
    const { manager, peer } = setup({ authorizeDriverOperation: () => true });
    await manager.start();
    for (const replyContext of [{ messageId: "quoted" }, { messageId: "quoted", mentionUserId: "30000" }]) {
      expect(await manager.invoke({ ...request, input: { ...request.input, replyContext } })).toEqual({ ok: false, error: { code: "unsupported" } });
    }
    expect(peer.messages.some(m => m.method === "getCapabilities" || m.method === "invoke")).toBe(false);
    const group = { ...request, input: { ...request.input, conversation: { type: "group" as const, groupId: "20000" },
      replyContext: { messageId: "quoted", mentionUserId: "30000" } } };
    expect(await manager.invoke(group)).toMatchObject({ ok: true, value: { outcome: "sent" } });
    expect(peer.messages.filter(m => m.method === "invoke")).toHaveLength(1);
  });
  it.each(["busy", "internal", "timeout", "closed"] as const)("preserves invoke outcome semantics when the module returns %s", async (failure) => {
    const { manager, peer } = setup({ authorizeDriverOperation: () => true, sendTimeoutMs: 20 });
    await manager.start();
    const original = peer.behavior;
    peer.behavior = req => {
      if (req.method !== "invoke") return original(req);
      if (failure === "closed") return peer.crash();
      if (failure !== "timeout") peer.emit({ apiVersion: req.apiVersion, instanceId: req.instanceId, runtimeEpoch: req.runtimeEpoch,
        kind: "response", responseTo: req.requestId, ok: false, error: { code: failure } });
    };
    const result = await manager.invoke(request);
    if (failure === "busy") {
      expect(result).toEqual({ ok: false, error: { code: "unavailable" } });
    } else {
      expect(result).toMatchObject({ ok: true, value: { operationId: request.input.operationId, outcome: "unknown", parts: [
        { partIndex: 0, outcome: "unknown", errorCode: failure === "timeout" ? "timeout" : "disconnected" }] } });
    }
    expect(peer.messages.filter(m => m.method === "invoke")).toHaveLength(1);
  });
  it("accepts an intact versioned message delivery at the legacy payload budget", async () => {
    const peer = peer11(), runtime = new QqModuleRuntime(peer, 1);
    const listener = vi.fn();
    runtime.onEvent(listener);
    try {
      await expect(runtime.negotiate()).resolves.toBe(true);
      const payload = { ...inbound("near_limit"), attachments: Array.from({ length: 8 }, (_, i) => ({
        kind: "file" as const, mediaId: "fixture_" + i, caption: "x".repeat(i < 7 ? 32768 : 0),
      })) };
      const legacy = { kind: "event", apiVersion: { major: 1, minor: 0 }, instanceId: runtime.instanceId, runtimeEpoch: 1, event: "inbound", payload };
      payload.attachments[7].caption = "x".repeat(QQ_CONTRACT_LIMITS.maxJsonBytes - 64 - Buffer.byteLength(JSON.stringify(legacy)));
      const delivery = { ...binding, event: "message.received", eventId: payload.eventId, deliveryId: "d".repeat(36),
        timestamp: payload.timestampMs, connectionEpoch: payload.connectionEpoch, payload };
      peer.event("driver-event", delivery, { apiVersion: v11 });
      expect(listener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ event: "driver-event", payload: delivery }));
      expect(runtime.isClosed).toBe(false);
    } finally { await runtime.close(); }
  });
  it("rechecks host authorization after capability discovery and rejects an undeclared operation", async () => {
    let authorized = true;
    const { manager, peer } = setup({ authorizeDriverOperation: () => authorized });
    await manager.start();
    const original = peer.behavior;
    peer.behavior = req => {
      original(req);
      if (req.method === "getCapabilities") authorized = false;
    };
    expect(await manager.invoke(request)).toMatchObject({ ok: false, error: { code: "unauthorized" } });
    authorized = true;
    peer.behavior = req => {
      if (req.method === "getCapabilities") peer.reply(req, { ...binding, capabilities: [
        { id: "messaging", version: 1, supported: true, available: true, authorized: true, operations: [] }] });
      else original(req);
    };
    expect(await manager.invoke(request)).toMatchObject({ ok: false, error: { code: "unsupported" } });
    expect(peer.messages.some(m => m.method === "invoke")).toBe(false);
  });
  it("settles each unique delivery once and admits notices only through a separate authorized callback", async () => {
    const onDriverEvent = vi.fn(), onMessage = vi.fn(async () => null);
    const { manager, peer, event } = setup({ onDriverEvent, authorizeDriverEvent: () => true });
    manager.onMessage = onMessage;
    await manager.start();
    event(notice("n1")); event(notice("n1")); event(notice("n2"));
    event({ ...notice("wrong"), accountId: "wrong" }); event({ ...notice("stale"), connectionEpoch: 2 });
    event(message("m1")); event(message("m1")); event(message("m2"));
    await tick();
    expect(onDriverEvent).toHaveBeenCalledOnce(); expect(onMessage).toHaveBeenCalledOnce();
    expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ channel: "qq", text: "hello" }));
    expect(acks(peer)).toEqual([
      { deliveryId: "n1", outcome: "accepted" }, { deliveryId: "n2", outcome: "duplicate" },
      { deliveryId: "wrong", outcome: "stale-instance" }, { deliveryId: "stale", outcome: "stale-instance" },
      { deliveryId: "m1", outcome: "accepted" }, { deliveryId: "m2", outcome: "duplicate" },
    ]);
    expect(peer.messages.some(m => m.method === "ackInbound")).toBe(false);
    const denied = setup({ onDriverEvent }); await denied.manager.start(); denied.event(notice("denied"));
    expect(acks(denied.peer)).toEqual([{ deliveryId: "denied", outcome: "rejected-policy" }]);
    expect(onDriverEvent).toHaveBeenCalledOnce();
  });
  it("ACKs every distinct delivery once while ordinary host requests are at capacity", async () => {
    const onDriverEvent = vi.fn(), onMessage = vi.fn(async () => null);
    const { manager, peer, event } = setup({ requestTimeoutMs: 1000, onDriverEvent, authorizeDriverEvent: () => true });
    manager.onMessage = onMessage;
    await manager.start();
    const original = peer.behavior, held: QqRequest[] = [];
    peer.behavior = req => { if (req.method === "getDriverStatus" || req.method === "ackDelivery") held.push(req); else original(req); };
    const queries = Array.from({ length: 64 }, () => manager.getDriverStatus(binding).catch(error => error));
    expect(held.filter(req => req.method === "getDriverStatus")).toHaveLength(64);
    await expect(manager.getDriverStatus(binding)).rejects.toMatchObject({ code: "busy", transmitted: false });
    event(message("m1")); event(message("m1"));
    event(notice("n1")); event(notice("n1"));
    await tick();
    expect(onMessage).toHaveBeenCalledOnce(); expect(onDriverEvent).toHaveBeenCalledOnce();
    expect(acks(peer)).toEqual([{ deliveryId: "m1", outcome: "accepted" }, { deliveryId: "n1", outcome: "accepted" }]);
    for (const req of held) original(req);
    expect(await Promise.all(queries)).toEqual(Array(64).fill({ ...binding, available: true, connectionEpoch: 1 }));
    event(message("m1")); event(notice("n1"));
    expect(acks(peer)).toHaveLength(2);
  });
  it.each([true, false])("settles a rejected attachment delivery only after confirmed cleanup (%s)", async confirmed => {
    const onMessage = vi.fn(async () => null);
    const { manager, peer, event } = setup({ requestTimeoutMs: 1000 });
    manager.onMessage = onMessage;
    await manager.start();
    const original = peer.behavior;
    let release: QqRequest | undefined;
    peer.behavior = req => { if (req.method === "mediaRelease") release = req; else original(req); };
    const payload = { ...inbound("file-event"), attachments: [{ kind: "file" as const, mediaId: "file-fixture", size: 8 }] };
    const delivery = { ...message("file-delivery", payload.eventId), event: "message.received" as const, payload };
    event(delivery);
    expect(release).toMatchObject({ method: "mediaRelease", payload: { connectionEpoch: 1, mediaId: "file-fixture" } });
    expect(acks(peer)).toHaveLength(0);
    if (confirmed) peer.reply(release!, {});
    else peer.emit({ apiVersion: v11, instanceId: release!.instanceId, runtimeEpoch: release!.runtimeEpoch,
      kind: "response", responseTo: release!.requestId, ok: false, error: { code: "internal" } });
    await tick();
    expect(acks(peer)).toEqual(confirmed ? [{ deliveryId: "file-delivery", outcome: "unsupported" }] : []);
    event(delivery);
    expect(peer.messages.filter(req => req.method === "mediaRelease")).toHaveLength(1);
    expect(acks(peer)).toHaveLength(confirmed ? 1 : 0);
    expect(onMessage).not.toHaveBeenCalled();
  });
  it.each([true, false])("preserves received media but only settles delivery after the broker confirms release (%s)", async confirmed => {
    const root = await mkdtemp(join(tmpdir(), "qq-api11-media-"));
    const onMessage = vi.fn(async () => null);
    const { manager, peer, event } = setup({ mediaBroker: new QqMediaBroker(root), requestTimeoutMs: 1000 });
    manager.onMessage = onMessage;
    try {
      await manager.start();
      const original = peer.behavior;
      const bytes = Buffer.from("fixture");
      peer.behavior = req => {
        if (req.method === "mediaRead") peer.reply(req, { data: bytes.toString("base64"), eof: true });
        else if (req.method === "mediaRelease" && !confirmed) peer.emit({ apiVersion: v11,
          instanceId: req.instanceId, runtimeEpoch: req.runtimeEpoch, kind: "response", responseTo: req.requestId, ok: false, error: { code: "internal" } });
        else original(req);
      };
      const payload = { ...inbound("received-file"), attachments: [{ kind: "file" as const, mediaId: "file-fixture", size: bytes.length }] };
      event({ ...message("received-delivery", payload.eventId), event: "message.received", payload });
      await vi.waitFor(() => expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ attachments: [expect.objectContaining({ kind: "file", filePath: expect.any(String) })] })));
      expect(acks(peer)).toEqual(confirmed ? [{ deliveryId: "received-delivery", outcome: "accepted" }] : []);
    } finally { await manager.stop(); await rm(root, { recursive: true, force: true }); }
  });
  it.each(["confirmed", "failed", "reconnected", "stopped"] as const)("settles a cancelled delivery according to late release results (%s)", async completion => {
    const root = await mkdtemp(join(tmpdir(), "qq-api11-revoked-"));
    const broker = new QqMediaBroker(root);
    const onMessage = vi.fn(async () => null);
    const { manager, peer, event } = setup({ mediaBroker: broker, requestTimeoutMs: 1000 });
    manager.onMessage = onMessage;
    try {
      await manager.start();
      const original = peer.behavior, bytes = Buffer.from("fixture");
      const releases = new Map<string, Extract<QqRequest, { method: "mediaRelease" }>>();
      peer.behavior = req => {
        if (req.method === "mediaRead") peer.reply(req, { data: bytes.toString("base64"), eof: true });
        else if (req.method === "mediaRelease") releases.set(req.payload.mediaId, req);
        else original(req);
      };
      const payload = { ...inbound("revoked-file"), attachments: ["first", "second"].map(mediaId => ({ kind: "file" as const, mediaId, size: bytes.length })) };
      const delivery = { ...message("revoked-delivery", payload.eventId), event: "message.received" as const, payload };
      event(delivery);
      await vi.waitFor(() => expect(releases.has("first")).toBe(true));
      manager.updateAccessPolicy({ ...configuration().config, configRevision: 2 });
      await vi.waitFor(() => expect(releases.has("second")).toBe(true));
      peer.reply(releases.get("second")!, {});
      // Local cancellation/discard settles without waiting for the first remote release.
      await vi.waitFor(async () => {
        expect(broker.hasPendingCleanup).toBe(false);
        expect(await readdir(root)).toEqual([]);
      });
      await tick();
      expect(onMessage).not.toHaveBeenCalled();
      expect(acks(peer)).toHaveLength(0);

      const first = releases.get("first")!;
      if (completion === "reconnected") {
        peer.event("status", { phase: "waiting-backend" }, { apiVersion: v11 });
        peer.event("status", { phase: "running", selfId: "10000", connectionEpoch: 2 }, { apiVersion: v11 });
      } else if (completion === "stopped") {
        await manager.stop();
        expect(manager.getState().phase).toBe("stopped");
      }
      if (completion === "failed") peer.emit({ apiVersion: v11, instanceId: first.instanceId, runtimeEpoch: first.runtimeEpoch,
        kind: "response", responseTo: first.requestId, ok: false, error: { code: "internal" } });
      else peer.reply(first, {});
      await tick();
      const settled = completion === "confirmed" || completion === "reconnected";
      expect(acks(peer)).toEqual(settled ? [{ deliveryId: "revoked-delivery", outcome: "stale-instance" }] : []);
      peer.reply(first, {}); event(delivery);
      await tick();
      expect(acks(peer)).toHaveLength(settled ? 1 : 0);
      expect(onMessage).not.toHaveBeenCalled();
      if (settled) {
        const connectionEpoch = completion === "reconnected" ? 2 : 1;
        const next = { ...inbound("next"), connectionEpoch };
        event({ ...message("next-delivery", "next"), event: "message.received", connectionEpoch, payload: next });
        await vi.waitFor(() => expect(onMessage).toHaveBeenCalledOnce());
        expect(acks(peer).at(-1)).toEqual({ deliveryId: "next-delivery", outcome: "accepted" });
      }
    } finally { await manager.stop(); await rm(root, { recursive: true, force: true }); }
  });
  it("keeps the dedicated delivery ACK lane bounded and releases its slot independently", async () => {
    const peer = peer11(), runtime = new QqModuleRuntime(peer, 1, 1000);
    try {
      await expect(runtime.negotiate()).resolves.toBe(true);
      peer.behavior = () => {};
      const ordinary = Array.from({ length: 64 }, () => runtime.request("ping", {}).catch(error => error.code));
      const ack = (id: string) => runtime.request("ackDelivery", { deliveryId: id, outcome: "accepted" });
      const acknowledgements = Array.from({ length: 80 }, (_, i) => ack("d" + i).catch(error => error.code));
      expect(runtime.pendingCount).toBe(144);
      const release = runtime.request("mediaRelease", { connectionEpoch: 1, mediaId: "fixture" });
      expect(runtime.pendingCount).toBe(145);
      peer.reply(peer.messages.find(req => req.method === "mediaRelease")!, {});
      await expect(release).resolves.toEqual({});
      expect(runtime.pendingCount).toBe(144);
      await expect(ack("extra")).rejects.toMatchObject({ code: "busy", transmitted: false });
      await expect(runtime.request("ping", {})).rejects.toMatchObject({ code: "busy", transmitted: false });
      peer.reply(peer.messages.find(req => req.method === "ackDelivery")!, {});
      await expect(acknowledgements[0]).resolves.toEqual({});
      const last = ack("extra").catch(error => error.code);
      expect(runtime.pendingCount).toBe(144);
      await expect(runtime.request("ping", {})).rejects.toMatchObject({ code: "busy", transmitted: false });
      await runtime.close();
      expect(runtime.pendingCount).toBe(0);
      expect(await last).toBe("closed");
      expect(await Promise.all(ordinary)).toEqual(Array(64).fill("closed"));
      expect(await Promise.all(acknowledgements.slice(1))).toEqual(Array(79).fill("closed"));
    } finally { await runtime.close(); }
  });
});
