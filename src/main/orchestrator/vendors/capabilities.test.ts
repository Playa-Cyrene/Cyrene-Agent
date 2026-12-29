import { describe, expect, test } from "vitest";
import { PROVIDER_CAPABILITIES, getCapability } from "./capabilities";
import { getAdapterForConfig } from "./index";

describe("PROVIDER_CAPABILITIES — schema smoke", () => {
  test("每条 capability 都有 id 与 displayName，且非空", () => {
    for (const cap of PROVIDER_CAPABILITIES) {
      expect(cap.id, `entry missing id`).toBeTruthy();
      expect(cap.displayName, `entry ${cap.id} missing displayName`).toBeTruthy();
    }
  });

  test("id 唯一（不允许两条 capability 共享同一 id）", () => {
    const ids = PROVIDER_CAPABILITIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("displayName 唯一（不允许两条 capability 共享同一显示名）", () => {
    const names = PROVIDER_CAPABILITIES.map((c) => c.displayName);
    expect(new Set(names).size).toBe(names.length);
  });

  test("MiMo（小米）条目存在且关键字段齐全", () => {
    const mimo = getCapability("MiMo（小米）");
    expect(mimo).toBeDefined();
    expect(mimo?.id).toBe("mimo");
    expect(mimo?.displayName).toBe("MiMo（小米）");
  });

  test("豆包替换火山 AgentPlan，使用官方方舟 Chat Completions 入口", () => {
    expect(getCapability("豆包（火山方舟）")).toMatchObject({
      id: "doubao",
      transport: "openai",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      defaultModel: "doubao-seed-2-1-pro-260628",
    });
    expect(getCapability("火山 AgentPlan（火山引擎）")).toBeUndefined();
    expect(PROVIDER_CAPABILITIES.some((capability) => capability.id === "volcengine")).toBe(false);
  });

  test("OpenCode Go 使用官方网关并声明路由所需的客户端元数据", () => {
    expect(getCapability("OpenCode Go")).toMatchObject({
      id: "opencode-go",
      transport: "openai",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      authStyle: "bearer",
      defaultModel: "deepseek-v4.1-flash",
      userAgent: "Cyrene-Agent",
      sessionHeader: "x-opencode-session",
      sessionIdPrefix: "ses_",
    });
  });
});

describe("PROVIDER_CAPABILITIES — 已知条目存在性回归", () => {
  test("OpenCode Go 预设生成带客户端身份和稳定会话头的真实请求", () => {
    const cfg = {
      provider: "OpenCode Go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model: "kimi-k3",
      apiKey: "oc_sk_test",
    };
    const adapter = getAdapterForConfig(cfg);
    const first = adapter.buildRequest({
      model: cfg.model,
      sessionId: "conversation-a",
      messages: [{ role: "user", content: "ping" }],
    }, cfg);
    const same = adapter.buildRequest({
      model: cfg.model,
      sessionId: "conversation-a",
      messages: [{ role: "user", content: "again" }],
    }, cfg);

    expect(first.url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(first.headers["User-Agent"]).toBe("Cyrene-Agent");
    expect(first.headers["x-opencode-session"]).toMatch(/^ses_[a-f0-9]{32}$/);
    expect(same.headers["x-opencode-session"]).toBe(first.headers["x-opencode-session"]);
  });

  test.each([
    ["kimi-k3.1-pro-fast", "max"],
    ["kimi-k3.2-flash", "high"],
    ["glm-5.3-fast", "high"],
    ["glm-5.4", "high"],
    ["minimax-m4", "max"],
    ["muse-ember-1.1", "medium"],
    ["subq-savant-1.4", "high"],
    ["subq-savant-1.5", "high"],
    ["deepseek-v4.1-flash-fast", "high"],
    ["claude-haiku-5-5", "medium"],
  ])("OpenCode Go 为 %s 发送正确的默认推理档位", (model, effort) => {
    const cfg = {
      provider: "OpenCode Go", baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model, apiKey: "oc_sk_test",
    };
    const request = getAdapterForConfig(cfg).buildRequest({
      model, messages: [{ role: "user", content: "ping" }],
    }, cfg);
    expect(JSON.parse(request.body)).toMatchObject({ model, reasoning_effort: effort });
  });

  test("OpenCode Go URL auto-detection repairs existing custom profiles", () => {
    const cfg = {
      provider: "自定义供应商",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model: "kimi-k3",
      apiKey: "oc_sk_test",
    };
    const adapter = getAdapterForConfig(cfg);
    const request = adapter.buildRequest({
      model: cfg.model,
      sessionId: "conversation-a",
      messages: [{ role: "user", content: "ping" }],
    }, cfg);

    expect(adapter.id).toBe("opencode-go");
    expect(request.headers["User-Agent"]).toBe("Cyrene-Agent");
    expect(request.headers["x-opencode-session"]).toMatch(/^ses_[a-f0-9]{32}$/);

    const generic = getAdapterForConfig({ ...cfg, baseUrl: "https://proxy.test/v1" });
    expect(generic.id).toBe("unknown");
    expect(generic).not.toBe(adapter);
  });

  test("MiniMax 默认使用官方优先的 Anthropic 入口", () => {
    expect(getCapability("MiniMax（稀宇科技）")).toMatchObject({
      transport: "anthropic",
      baseUrl: "https://api.minimaxi.com/anthropic",
      authStyle: "bearer",
      anthropicAuthStyle: "x-api-key",
    });
  });

  test("MiniMax 默认配置生成 Anthropic messages 与 x-api-key 请求", () => {
    const cfg = {
      provider: "MiniMax（稀宇科技）",
      baseUrl: "https://api.minimaxi.com/anthropic",
      model: "MiniMax-M3",
      apiKey: "test-key",
      explicitTransport: "auto" as const,
    };
    const adapter = getAdapterForConfig(cfg);
    const request = adapter.buildRequest(
      { model: cfg.model, messages: [{ role: "user", content: "ping" }] },
      cfg,
    );

    expect(adapter.transport).toBe("anthropic");
    expect(request.url).toBe("https://api.minimaxi.com/anthropic/v1/messages");
    expect(request.headers["x-api-key"]).toBe("test-key");
    expect(request.headers.Authorization).toBeUndefined();
  });

  test.each([
    ["MiniMax（稀宇科技）", "https://api.minimaxi.com/anthropic", "MiniMax-M3"],
    ["DeepSeek（深度求索）", "https://api.deepseek.com/anthropic", "deepseek-v4-pro"],
  ])("%s 的 A口使用 messages 与 x-api-key", (provider, baseUrl, model) => {
    const cfg = { provider, baseUrl, model, apiKey: "test-key", explicitTransport: "anthropic" as const };
    const request = getAdapterForConfig(cfg).buildStreamRequest(
      { model, messages: [{ role: "user", content: "ping" }], stream: true },
      cfg,
    );
    expect(request.url).toBe(`${baseUrl}/v1/messages`);
    expect(request.headers["x-api-key"]).toBe("test-key");
    expect(request.headers.Authorization).toBeUndefined();
    expect(JSON.parse(request.body)).toMatchObject({ stream: true });
  });

  test("既有 provider 的 displayName 都在表中", () => {
    const names = new Set(PROVIDER_CAPABILITIES.map((c) => c.displayName));
    for (const expected of [
      "MiniMax（稀宇科技）",
      "DeepSeek（深度求索）",
      "豆包（火山方舟）",
      "GLM（智谱）",
      "Kimi（月之暗面）",
      "Qwen（通义千问）",
      "ChatGPT（OpenAI）",
      "Claude（Anthropic）",
      "MiMo（小米）",
    ]) {
      expect(names.has(expected), `missing displayName: ${expected}`).toBe(true);
    }
  });
});
