import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OneBotReverseWsOptions } from "./onebot-reverse-ws";
import type { OneBotActionClient } from "./onebot-action-client";
import type { OneBotMessageEvent } from "./onebot-types";
import type { IncomingMessage, OutgoingMessage } from "../../types";
import { NapCatAdapter } from "./napcat-adapter";
import { QqRoutingAdapter } from "../qq-routing-adapter";

const state = vi.hoisted(() => ({
  server: undefined as undefined | OneBotReverseWsOptions,
  download: vi.fn(),
}));
vi.mock("electron", () => ({ app: { getPath: () => "/synthetic-only-no-files" } }));
vi.mock("../../settings-store", () => ({ loadChannelsSettings: () => ({ qq: {
  enabled: true, listenMode: "loopback", port: 6200, allowedPrivateUserIds: ["1000"],
  allowedGroupIds: [], groupRequireMention: true,
} }) }));
vi.mock("./onebot-media", () => ({
  ONEBOT_STREAM_MIN_VERSION: "4.8.115", versionAtLeast: () => true,
  OneBotMediaManager: class {
    async start() {}
    stop() {}
    downloadSegment(...args: unknown[]) { return state.download(...args); }
  },
}));
vi.mock("./onebot-reverse-ws", async () => {
  const { EventEmitter } = await import("node:events");
  return { OneBotReverseWsServer: class {
    readonly httpServer = new EventEmitter();
    constructor(options: OneBotReverseWsOptions) { state.server = options; }
    async start() { return { host: "127.0.0.1", port: 6200, path: "/fixture", url: "fixture-only", mode: "loopback" }; }
    async stop() { this.httpServer.emit("close"); }
  } };
});
const outgoing: OutgoingMessage = { channel: "qq", chatType: "private", targetId: "1000", parts: [{ kind: "text", text: "reply" }] };
const message = (id: string, kind: "quote" | "image" | "text"): OneBotMessageEvent => ({
  self_id: "9000", post_type: "message", message_type: "private", message_id: id, user_id: "1000",
  message: [
    ...(kind === "quote" ? [{ type: "reply", data: { id: "quoted" } }] : kind === "image" ? [{ type: "image", data: { file: "fixture" } }] : []),
    { type: "text", data: { text: id } },
  ],
});
let routes: QqRoutingAdapter[] = [];
beforeEach(() => { state.server = undefined; state.download.mockReset(); });
afterEach(async () => { await Promise.all(routes.splice(0).map(route => route.shutdown())); });

async function setup() {
  const adapter = new NapCatAdapter(), route = new QqRoutingAdapter(adapter);
  routes.push(route);
  const held = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  state.download.mockImplementation(async () => { entered.resolve(); await held.promise; return { kind: "image", filePath: "synthetic-fixture.png" }; });
  const call = vi.fn(async (method: string) => {
    if (method === "get_login_info") return { user_id: "9000" };
    if (method === "get_version_info") return { app_version: "4.8.115" };
    if (method === "get_msg") {
      entered.resolve(); await held.promise;
      return { sender: { user_id: "1000" }, message: [{ type: "text", data: { text: "quoted text" } }] };
    }
    return { message_id: "sent" };
  });
  const client = { call } as unknown as OneBotActionClient;
  await route.start();
  const server = state.server!;
  await server.onClientConnected(client, { headerSelfId: "9000" });
  return { route, adapter, call, client, server, entered, held };
}

it.each(["quote", "image"] as const)("drains the legacy message already admitted before delayed %s normalization, without admitting another message", async kind => {
  const s = await setup();
  const sendResult = vi.fn();
  const handler = vi.fn(async (incoming: IncomingMessage) => {
    sendResult(await s.route.send(outgoing));
    return null;
  });
  s.route.onMessage = handler;
  const accepted = s.server.onEvent(message("accepted", kind), s.client);
  await s.entered.promise;
  expect(handler).not.toHaveBeenCalled(); // parsing has begun but dispatcher has not.
  const drain = s.route.prepareMigrationStop({ ...s.route.getMigrationIdentity()!, timeoutMs: 1000 });
  let drained = false;
  void drain.then(() => { drained = true; });
  try {
    // No yield between requesting migration and this new frame: admission is
    // already sealed in the real NapCat adapter, not merely at the router callback.
    await s.server.onEvent(message("new-after-drain", kind), s.client);
    expect(kind === "quote" ? s.call.mock.calls.filter(([method]) => method === "get_msg") : state.download.mock.calls).toHaveLength(1);
    expect(handler).not.toHaveBeenCalled();
    expect((await s.route.send(outgoing)).ok).toBe(false);
    expect(drained).toBe(false);
  } finally { s.held.resolve(); await accepted; }
  expect(handler).toHaveBeenCalledOnce();
  expect(handler.mock.calls[0][0]).toMatchObject({ messageId: "accepted", ...(kind === "quote"
    ? { reply: { messageId: "quoted", text: "quoted text" } } : { attachments: [{ kind: "image", filePath: "synthetic-fixture.png" }] }) });
  expect(sendResult).toHaveBeenCalledExactlyOnceWith({ ok: true });
  expect(s.call.mock.calls.filter(([method]) => method === "send_private_msg")).toHaveLength(1);
  expect(await drain).toEqual({ safeToSwitch: true, drained: true, stopped: true });
  expect(s.route.getDriver()).toBe("blocked");
});

it("does not dispatch a delayed admitted message after migration has timed out and the route is closed", async () => {
  const s = await setup();
  const handler = vi.fn(async () => null); s.route.onMessage = handler;
  const accepted = s.server.onEvent(message("held", "quote"), s.client);
  await s.entered.promise;
  try {
    expect(await s.route.prepareMigrationStop({ ...s.route.getMigrationIdentity()!, timeoutMs: 20 })).toMatchObject({ safeToSwitch: false, drained: false, reason: "timeout" });
    expect(s.route.getDriver()).toBe("blocked");
  } finally { s.held.resolve(); await accepted; }
  expect(handler).not.toHaveBeenCalled();
});
