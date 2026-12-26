import { fork } from "node:child_process";
import { createServer } from "node:net";
import { isAbsolute } from "node:path";
import { WebSocket } from "ws";
import { afterEach, expect, it, vi } from "vitest";
import { QqModuleManager } from "./manager";
import { QqModuleRuntime, type QqProcessTransport } from "./runtime";
import { configuration, inbound } from "../../../scripts/verify/qq-module/fixtures";
import { QQ_CONTRACT_LIMITS, validateEnvelope, type QqEvent } from "../../shared/qq-module";

// Explicit opt-in against a locally reviewed and built candidate, never download
// or execute a release automatically. The peer below is fake QQ on loopback only.
const candidateEntry = process.env.QFCA_ENTRY;
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
it.skipIf(!candidateEntry)("interoperates with the real QFCA candidate through parent IPC and a fake loopback backend", async () => {
  if (!candidateEntry || !isAbsolute(candidateEntry)) throw new Error("QFCA_ENTRY must be an absolute reviewed candidate entry");
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const config = configuration(); config.config.listen.port = port;
  const wire: any[] = [];
  let child: ReturnType<typeof fork> | undefined;
  let exited: Promise<void> | undefined;
  const manager = new QqModuleManager({ getConfiguration: () => config, requestTimeoutMs: 1500, drainTimeoutMs: 200, authorizeDriverOperation: () => true,
    createTransport: (): QqProcessTransport => {
      child = fork(candidateEntry, [], { execArgv: [], env: {}, stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "advanced" });
      const peer = child;
      exited = new Promise<void>((resolve) => peer.once("exit", () => resolve()));
      return {
        postMessage: (message) => { wire.push(message); peer.send(message as object); },
        onMessage: (listener) => { const receive = (value: unknown) => { wire.push(value); listener(value); }; peer.on("message", receive); return () => { peer.removeListener("message", receive); }; },
        onExit: (listener) => { peer.on("exit", listener); return () => { peer.removeListener("exit", listener); }; },
        terminate: async () => { peer.kill(); await exited; },
      };
    },
  });
  cleanups.push(async () => { await manager.stop(); child?.kill(); await exited; });
  const received = vi.fn(async () => null); manager.onMessage = received;
  await manager.start(); expect(manager.getState().phase).toBe("waiting-backend");
  const socket = new WebSocket(`ws://127.0.0.1:${port}/onebot/v11/ws`, { headers: { Authorization: `Bearer ${config.credentials.accessToken}`, "X-Self-ID": "10000" } });
  cleanups.push(async () => { socket.terminate(); });
  const actions: { action: string; params: Record<string, unknown>; echo: string }[] = [];
  socket.on("message", (data) => {
    const action = JSON.parse(data.toString()); actions.push(action);
    socket.send(JSON.stringify({ status: "ok", retcode: 0, echo: action.echo, data: action.action === "get_login_info" ? { user_id: "10000" } : { message_id: 777 } }));
  });
  await new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  await vi.waitFor(() => expect(manager.getState().phase).toBe("running"));
  socket.send(JSON.stringify({ self_id: 10000, post_type: "message", message_type: "group", message_id: 123, group_id: 20000, user_id: 30000, time: 1700000000, sender: { nickname: "Fake sender" }, message: [{ type: "at", data: { qq: "10000" } }, { type: "text", data: { text: "compatibility" } }] }));
  await vi.waitFor(() => expect(received).toHaveBeenCalledOnce());
  expect(received.mock.calls[0]?.[0]).toMatchObject({ channel: "qq", chatType: "group", senderId: "30000", chatId: "20000", text: "compatibility", mentions: [{ userId: "10000", isBot: true }] });
  const result = await manager.send({ channel: "qq", chatType: "group", targetId: "20000", replyContext: { messageId: "123", mentionUserId: "30000" }, parts: [{ kind: "text", text: "reply" }] });
  expect(result.outcome).toBe("sent");
  expect(actions.filter((a) => a.action === "send_group_msg")).toHaveLength(1);
  expect(actions.find((a) => a.action === "send_group_msg")?.params.message).toMatchObject([{ type: "reply", data: { id: "123" } }, { type: "at", data: { qq: "30000" } }, { type: "text", data: { text: " " } }, { type: "text", data: { text: "reply" } }]);
  const probe = wire.find(value => value.kind === "response" && value.payload?.moduleId === "qfca");
  const minor = Math.min(probe.payload.apiSupport.maxMinor, 1);
  const initialize = wire.find(value => value.method === "initialize");
  expect(initialize.apiVersion.minor).toBe(minor);
  expect(wire.filter(value => value.method === "hello")).toHaveLength(minor === 1 ? 2 : 1);
  const binding = { driverId: "onebot", accountId: "10000" };
  if (minor === 1) {
    expect(initialize.payload.driverBindings).toEqual([binding]);
    expect(await manager.listDrivers()).toEqual([binding]);
    expect(await manager.getDriverStatus(binding)).toMatchObject({ available: true, connectionEpoch: 1 });
    expect(await manager.getDriverCapabilities(binding)).toMatchObject({ capabilities: expect.arrayContaining([
      expect.objectContaining({ id: "messaging", available: true, operations: [{ name: "send" }] })]) });
    expect(await manager.invoke({ ...binding, capabilityId: "messaging", capabilityVersion: 1, operation: "send",
      input: { operationId: "typed-invoke", runtimeEpoch: 1, connectionEpoch: 1, selfId: "10000",
        conversation: { type: "group", groupId: "20000" }, parts: [{ kind: "text", text: "typed" }] } })).toMatchObject({ ok: true, value: { outcome: "sent" } });
    expect(actions.filter(a => a.action === "send_group_msg")).toHaveLength(2);
    const delivery = wire.find(value => value.event === "driver-event" && value.payload.event === "message.received");
    expect(wire.filter(value => value.method === "ackDelivery" && value.payload.deliveryId === delivery.payload.deliveryId)).toHaveLength(1);
    expect(wire.some(value => value.method === "ackInbound")).toBe(false);
  } else {
    expect(initialize.payload).not.toHaveProperty("driverBindings");
    expect(await manager.listDrivers()).toEqual([]);
    expect(wire.filter(value => value.method === "ackInbound")).toHaveLength(1);
  }
  expect(wire.slice(wire.indexOf(initialize)).every(value => value.apiVersion.minor === minor)).toBe(true);
  manager.updateAccessPolicy({ ...config.config, configRevision: 2, allowedGroupIds: [] });
  socket.send(JSON.stringify({ self_id: 10000, post_type: "message", message_type: "group", message_id: 124, group_id: 20000, user_id: 30000, time: 1700000001, message: [{ type: "at", data: { qq: "10000" } }, { type: "text", data: { text: "revoked" } }] }));
  await new Promise((resolve) => setTimeout(resolve, 40)); expect(received).toHaveBeenCalledOnce();
  await manager.stop(); await exited; expect(manager.getState().phase).toBe("stopped");
}, 10_000);

it.skipIf(!candidateEntry)("preserves a near-limit normalized chat payload and ACK over real QFCA child IPC", async () => {
  if (!candidateEntry || !isAbsolute(candidateEntry)) throw new Error("QFCA_ENTRY must be an absolute reviewed candidate entry");
  const child = fork(new URL("../../../scripts/verify/qq-module/qfca-ipc-boundary-child.cjs", import.meta.url), [candidateEntry],
    { execArgv: [], env: {}, stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "advanced" });
  const exited = new Promise<void>(resolve => child.once("exit", () => resolve()));
  const sent: unknown[] = [];
  const completed: unknown[] = [];
  const runtime = new QqModuleRuntime({
    postMessage: message => { sent.push(message); child.send(message as object); },
    onMessage: listener => {
      const receive = (value: unknown) => {
        // Fixture-only completion marker is not part of the QQ wire protocol.
        if (value && typeof value === "object" && "kind" in value && value.kind === "fixture-completed") completed.push(value);
        else listener(value);
      };
      child.on("message", receive); return () => { child.removeListener("message", receive); };
    },
    onExit: listener => { child.on("exit", listener); return () => { child.removeListener("exit", listener); }; },
    onError: listener => { child.on("error", listener); return () => { child.removeListener("error", listener); }; },
    terminate: async () => { child.kill(); await exited; },
  }, 1, 2500);
  try {
    expect(await runtime.negotiate()).toBe(true);
    const minor = runtime.apiVersion.minor;
    const binding = { driverId: "onebot", accountId: "10000" };
    await runtime.request("initialize", { ...configuration(), ...(minor === 1 ? { driverBindings: [binding] } : {}) });
    await runtime.request("start", {});
    const payload = { ...inbound("near_limit_ipc"), attachments: Array.from({ length: 8 }, (_, i) => ({
      kind: "file" as const, mediaId: "fixture_" + i, caption: "x".repeat(i < 7 ? 32768 : 0),
    })) };
    const legacy = { kind: "event", apiVersion: { major: 1, minor: 0 }, instanceId: runtime.instanceId, runtimeEpoch: 1, event: "inbound", payload };
    payload.attachments[7].caption = "x".repeat(QQ_CONTRACT_LIMITS.maxJsonBytes - 64 - Buffer.byteLength(JSON.stringify(legacy)));
    expect(validateEnvelope(legacy)).toBe(true);
    const events: QqEvent[] = [];
    runtime.onEvent(event => { if (event.event === "inbound" || event.event === "driver-event") events.push(event); });
    child.send({ kind: "fixture-inbound", payload });
    await vi.waitFor(() => expect(events).toHaveLength(1), { timeout: 2500 });
    await runtime.request("ping", {});
    expect(completed).toHaveLength(0);
    const event = events[0];
    expect(event.apiVersion.minor).toBe(minor);
    if (minor === 1) {
      expect(event).toMatchObject({ event: "driver-event", payload: { ...binding, event: "message.received", payload } });
      if (event.event !== "driver-event") throw new Error("Expected driver delivery");
      expect(Buffer.byteLength(JSON.stringify(event))).toBeGreaterThan(QQ_CONTRACT_LIMITS.maxJsonBytes);
      expect(Buffer.byteLength(JSON.stringify(event))).toBeLessThanOrEqual(QQ_CONTRACT_LIMITS.maxDriverDeliveryBytes);
      await runtime.request("ackDelivery", { deliveryId: event.payload.deliveryId, outcome: "accepted" });
      expect(sent.filter(message => (message as { method?: string }).method === "ackDelivery")).toHaveLength(1);
    } else {
      expect(event).toEqual(legacy);
      await runtime.request("ackInbound", { eventId: payload.eventId, outcome: "accepted" });
    }
    // Require settlement before stop can release an unacknowledged delivery,
    // and much sooner than the module's 30-second delivery timeout.
    await vi.waitFor(() => expect(completed).toEqual([{ kind: "fixture-completed", eventId: payload.eventId }]), { timeout: 2500 });
    await runtime.request("stop", {});
    expect(runtime.isClosed).toBe(false);
    expect(events).toHaveLength(1);
  } finally { await runtime.close(); }
}, 10_000);
