import { describe, expect, test, vi } from "vitest";
import { OpenAICompatAdapter } from "./openai-adapter";
import type { ProviderCapability } from "./types";

const capability: ProviderCapability = {
  id: "test-openai",
  displayName: "Test OpenAI",
  transport: "openai",
  baseUrl: "https://example.test/v1",
  authStyle: "bearer",
  defaultModel: "test-model",
  supportsTools: true,
  supportsThinking: false,
  thinkingField: null,
  cacheStrategy: "none",
  testStrategy: "text",
};

describe("OpenAICompatAdapter", () => {
  test("sends OpenCode Go routing session and client identity headers", () => {
    const adapter = new OpenAICompatAdapter("opencode-go", {
      ...capability,
      id: "opencode-go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      userAgent: "Cyrene-Agent",
      sessionHeader: "x-opencode-session",
      sessionIdPrefix: "ses_",
    });
    const first = adapter.buildRequest({
      model: "kimi-k3",
      sessionId: "conversation-a",
      messages: [{ role: "user", content: "hi" }],
    }, {
      provider: "OpenCode Go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model: "kimi-k3",
      apiKey: "oc_sk_test",
    });
    const second = adapter.buildRequest({
      model: "kimi-k3",
      sessionId: "conversation-a",
      messages: [{ role: "user", content: "again" }],
    }, {
      provider: "OpenCode Go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model: "kimi-k3",
      apiKey: "oc_sk_test",
    });
    expect(first.url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(first.headers["User-Agent"]).toBe("Cyrene-Agent");
    expect(first.headers["x-opencode-session"]).toMatch(/^ses_[a-f0-9]{32}$/);
    expect(second.headers["x-opencode-session"]).toBe(first.headers["x-opencode-session"]);
    expect(JSON.parse(first.body)).not.toHaveProperty("sessionId");
  });

  test("separates conversation, auxiliary and connection-test routing identities", () => {
    const adapter = new OpenAICompatAdapter("opencode-go", {
      ...capability,
      id: "opencode-go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      userAgent: "Cyrene-Agent",
      sessionHeader: "x-opencode-session",
      sessionIdPrefix: "ses_",
    });
    const config = {
      provider: "OpenCode Go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model: "deepseek-v4.1-flash",
      apiKey: "oc_sk_test",
    };
    const messages = [{ role: "user" as const, content: "ping" }];
    const conversation = adapter.buildRequest({ model: config.model, sessionId: "conversation-a", messages }, config);
    const auxiliary = adapter.buildRequest({ model: config.model, messages }, config);
    const connectionTest = adapter.buildRequest({ model: config.model, sessionKind: "connection-test", messages }, config);

    expect(new Set([
      conversation.headers["x-opencode-session"],
      auxiliary.headers["x-opencode-session"],
      connectionTest.headers["x-opencode-session"],
    ]).size).toBe(3);
  });

  test("Gemini 官方旧 Flash 转发后不改变 wire model 或保存偏好，中转站仍可关闭", () => {
    const adapter = new OpenAICompatAdapter("gemini", { ...capability, id: "gemini", supportsThinking: true });
    const model = "gemini-2.5-flash";
    const base = { provider: "gemini", model, apiKey: "k", reasoning: { mode: "off" as const } };
    const request = { model, messages: [{ role: "user" as const, content: "hi" }] };
    const wire = (baseUrl: string) => JSON.parse(adapter.buildRequest(request, { ...base, baseUrl }).body);
    const official = "https://generativelanguage.googleapis.com/v1beta/openai";
    const time = vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 10, 30));
    try {
      expect(wire(official)).toMatchObject({ model, reasoning_effort: "none" });
      time.mockReturnValue(Date.UTC(2026, 11, 1));
      expect(wire(official)).toMatchObject({ model, reasoning_effort: "minimal" });
      expect(wire("https://relay.example/v1")).toMatchObject({ model, reasoning_effort: "none" });
      expect(base.reasoning).toEqual({ mode: "off" });
    } finally {
      time.mockRestore();
    }
  });

  test("derives Kimi prompt_cache_key from stable prompt and tool identity only", () => {
    const adapter = new OpenAICompatAdapter("kimi", { ...capability, cacheStrategy: "prompt_cache_key" });
    const base = {
      model: "kimi-k2.7-code",
      messages: [{ role: "user" as const, content: "this message must not affect cache identity" }],
      tools: [{ name: "read_file", description: "read", parameters: { type: "object" } }],
      promptLayers: { stablePrefix: "stable rules", mode: "code", promptVersion: "v1" },
    };

    const first = adapter.applyCacheHints!(base, { provider: "Kimi", baseUrl: "https://e.test/v1", model: base.model, apiKey: "k" });
    const second = adapter.applyCacheHints!({ ...base, messages: [{ role: "user", content: "different user content" }] }, { provider: "Kimi", baseUrl: "https://e.test/v1", model: base.model, apiKey: "k" });

    expect(first.extraBody?.prompt_cache_key).toMatch(/^cyrene:kimi:[a-f0-9]{16}$/);
    expect(second.extraBody?.prompt_cache_key).toBe(first.extraBody?.prompt_cache_key);
  });

  test("maps structured json_schema requests to response_format", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const schema = {
      type: "object",
      properties: { decision: { type: "string", enum: ["respond"] } },
      required: ["decision"],
      additionalProperties: false,
    };
    const req = adapter.buildRequest({
      model: "m",
      messages: [{ role: "user", content: "hi" }],
      structuredOutput: { mode: "json_schema", name: "action_decision", schema, strict: true },
    }, { provider: "p", baseUrl: "https://e.test/v1", model: "m", apiKey: "k" });

    expect(JSON.parse(req.body).response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "action_decision", strict: true, schema },
    });
  });

  test("maps json_object and prompt-json hints without tools", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const config = { provider: "p", baseUrl: "https://e.test/v1", model: "m", apiKey: "k" };
    const makeBody = (structuredOutput: {
      mode: "json_object";
    } | {
      mode: "prompt_json";
      sendJsonObjectHint: true;
    }) => JSON.parse(adapter.buildRequest({
      model: "m",
      messages: [{ role: "user", content: "hi" }],
      structuredOutput,
    }, config).body);

    expect(makeBody({ mode: "json_object" }).response_format).toEqual({ type: "json_object" });
    expect(makeBody({ mode: "prompt_json", sendJsonObjectHint: true }).response_format)
      .toEqual({ type: "json_object" });
  });

  test("preserves refusal even when finish_reason is stop", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    expect(adapter.parseResponse({
      choices: [{
        message: { role: "assistant", content: null, refusal: "blocked" },
        finish_reason: "stop",
      }],
    })).toMatchObject({
      text: "",
      refusal: "blocked",
      finishReason: "stop",
    });
  });

  test("keeps ordinary native Function Calling on auto", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const req = adapter.buildRequest({
      model: "m", messages: [{ role: "user", content: "搜歌" }],
      tools: [{ name: "music_search", description: "搜索", parameters: { type: "object" } }],
    }, { provider: "p", baseUrl: "https://e.test/v1", model: "m", apiKey: "k" });
    expect(JSON.parse(req.body).tool_choice).toBe("auto");
  });

  test("maps a must-call intent to named OpenAI tool_choice when reasoning is off", () => {
    const adapter = new OpenAICompatAdapter("qwen", { ...capability, id: "qwen" });
    const req = adapter.buildRequest({
      model: "qwen3-7b",
      messages: [{ role: "user", content: "搜歌" }],
      tools: [{ name: "music_search", description: "搜索", parameters: { type: "object" } }],
      toolChoiceIntent: { mode: "must_call", toolName: "music_search" },
    }, { provider: "qwen", baseUrl: "https://e.test/v1", model: "qwen3-7b", apiKey: "sk-test", reasoning: { mode: "off" } });

    expect(JSON.parse(req.body).tool_choice).toEqual({
      type: "function",
      function: { name: "music_search" },
    });
  });

  test("maps must-call intent through the active provider and thinking policy", () => {
    const toolRequest = {
      model: "m",
      messages: [{ role: "user" as const, content: "搜歌" }],
      tools: [{ name: "music_search", description: "搜索", parameters: { type: "object" } }],
      toolChoiceIntent: { mode: "must_call" as const, toolName: "music_search" },
    };
    const deepseek = new OpenAICompatAdapter("deepseek", { ...capability, id: "deepseek" });
    const deepseekBody = JSON.parse(deepseek.buildRequest(toolRequest, {
      provider: "DeepSeek（深度求索）", baseUrl: "https://api.deepseek.com", model: "deepseek-v4-pro",
      apiKey: "k", reasoning: { mode: "on", effort: "high" },
    }).body);
    expect(deepseekBody.tools).toHaveLength(1);
    expect(deepseekBody.tool_choice).toBeUndefined();

    const minimax = new OpenAICompatAdapter("minimax", { ...capability, id: "minimax" });
    const minimaxBody = JSON.parse(minimax.buildRequest(toolRequest, {
      provider: "MiniMax（稀宇科技）", baseUrl: "https://api.minimaxi.com/v1", model: "MiniMax-M3",
      apiKey: "k", reasoning: { mode: "on" },
    }).body);
    expect(minimaxBody.tool_choice).toBe("auto");
  });

  test("maps a required-only provider policy to OpenAI required", () => {
    const adapter = new OpenAICompatAdapter("required-only", {
      ...capability,
      id: "required-only",
      toolChoiceModes: ["required"],
    });
    const req = adapter.buildRequest({
      model: "m", messages: [{ role: "user", content: "搜歌" }],
      tools: [{ name: "music_search", description: "搜索", parameters: { type: "object" } }],
      toolChoiceIntent: { mode: "must_call", toolName: "music_search" },
    }, { provider: "p", baseUrl: "https://e.test/v1", model: "m", apiKey: "k", reasoning: { mode: "off" } });
    expect(JSON.parse(req.body).tool_choice).toBe("required");
  });

  test("preserves user content blocks for direct image attachments", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const request = adapter.buildRequest(
      {
        model: "test-model",
        messages: [
          { role: "system", content: "system" },
          {
            role: "user",
            content: [
              { type: "text", text: "请看图" },
              { type: "image_url", image_url: { url: "data:image/png;base64,abc" } },
            ],
          },
        ],
      },
      {
        provider: "Test OpenAI",
        baseUrl: "https://example.test/v1",
        model: "test-model",
        apiKey: "key",
      },
    );

    const body = JSON.parse(request.body) as { messages: Array<{ role: string; content: unknown }> };
    expect(body.messages[1]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "请看图" },
        { type: "image_url", image_url: { url: "data:image/png;base64,abc" } },
      ],
    });
  });

  test("buildRequest uses Authorization Bearer when authStyle=bearer", () => {
    const adapter = new OpenAICompatAdapter("test-openai", { ...capability, authStyle: "bearer" });
    const req = adapter.buildRequest(
      { model: "m", messages: [{ role: "user", content: "hi" }] },
      { provider: "p", baseUrl: "https://e.test/v1", model: "m", apiKey: "sk-test" },
    );
    expect(req.headers.Authorization).toBe("Bearer sk-test");
    expect(req.headers["x-api-key"]).toBeUndefined();
  });

  test("buildRequest uses x-api-key when authStyle=x-api-key (transport=openai decoupled)", () => {
    const adapter = new OpenAICompatAdapter("test-openai", { ...capability, authStyle: "x-api-key" });
    const req = adapter.buildRequest(
      { model: "m", messages: [{ role: "user", content: "hi" }] },
      { provider: "p", baseUrl: "https://e.test/v1", model: "m", apiKey: "sk-test" },
    );
    expect(req.headers["x-api-key"]).toBe("sk-test");
    expect(req.headers.Authorization).toBeUndefined();
  });

  // ─── 流式 / 非流式 reasoning_content 解析（覆盖 DeepSeek / Qwen / GLM / MiMo / Doubao） ───

  test("parseStreamEvent: delta.reasoning_content → chunk.deltaThinking（DeepSeek/Qwen/GLM/MiMo 流式）", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const chunk = adapter.parseStreamEvent({
      eventType: "data",
      data: JSON.stringify({ choices: [{ delta: { reasoning_content: "我在思考" } }] }),
    });
    expect(chunk?.deltaThinking).toBe("我在思考");
    expect(chunk?.deltaText).toBeUndefined();
  });

  test("parseStreamEvent: delta.content → chunk.deltaText（不影响 reasoning_content）", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const chunk = adapter.parseStreamEvent({
      eventType: "data",
      data: JSON.stringify({ choices: [{ delta: { content: "你好" } }] }),
    });
    expect(chunk?.deltaText).toBe("你好");
    expect(chunk?.deltaThinking).toBeUndefined();
  });

  test("parseStreamEvent: [DONE] 哨兵 → chunk.done=true", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const chunk = adapter.parseStreamEvent({ eventType: "data", data: "[DONE]" });
    expect(chunk?.done).toBe(true);
  });

  test("parseStreamEvent: usage 块（choices 为空但有 usage）→ chunk.usage", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const chunk = adapter.parseStreamEvent({
      eventType: "data",
      data: JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 6 } } }),
    });
    expect(chunk?.usage).toEqual({ input: 10, output: 20, cachedInput: 6 });
  });

  test("parseStreamEvent: usage 与空 delta 同一事件时不会丢失", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const chunk = adapter.parseStreamEvent({
      eventType: "data",
      data: JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 7 } }),
    });
    expect(chunk).toMatchObject({ usage: { input: 3, output: 7 }, finishReason: "stop" });
  });

  test("parseStreamEvent: thinking 兼容字段与协议内 error", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    expect(adapter.parseStreamEvent({
      eventType: "data",
      data: JSON.stringify({ choices: [{ delta: { thinking: "MiniMax thinking" } }] }),
    })?.deltaThinking).toBe("MiniMax thinking");
    expect(adapter.parseStreamEvent({
      eventType: "data",
      data: JSON.stringify({ error: { message: "bad stream" } }),
    })?.error).toBe("bad stream");
  });

  test("parseResponse: 同时返回 reasoning_content 与 content → assistantMessage 双字段", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const resp = adapter.parseResponse({
      choices: [{
        message: {
          role: "assistant",
          content: "最终答案",
          reasoning_content: "思考过程",
        },
        finish_reason: "stop",
      }],
      usage: { prompt_tokens: 5, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 3 } },
    });
    expect(resp.text).toBe("最终答案");
    expect(resp.thinking).toBe("思考过程");
    expect(resp.assistantMessage.thinking).toBe("思考过程");
    expect(resp.assistantMessage.content).toBe("最终答案");
    expect(resp.usage).toEqual({ input: 5, output: 10, cachedInput: 3 });
    expect(resp.finishReason).toBe("stop");
  });

  test("parseResponse: tool_calls 多轮字段映射正确", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const resp = adapter.parseResponse({
      choices: [{
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: "tc1",
            type: "function",
            function: { name: "get_weather", arguments: '{"city":"北京"}' },
          }],
        },
        finish_reason: "tool_calls",
      }],
    });
    expect(resp.toolCalls).toEqual([
      { id: "tc1", name: "get_weather", arguments: '{"city":"北京"}' },
    ]);
    expect(resp.finishReason).toBe("tool_calls");
    expect(resp.assistantMessage.toolCalls).toEqual(resp.toolCalls);
  });

  // ─── 多轮工具调用：appendToolResults + buildRequest 端到端 ───

  test("多轮工具调用：assistant 带 toolCalls → appendToolResults → buildRequest 的 wire messages 顺序与字段完整", () => {
    const adapter = new OpenAICompatAdapter("test-openai", capability);
    const messages = [
      { role: "user" as const, content: "北京天气如何" },
      {
        role: "assistant" as const,
        content: undefined,
        toolCalls: [{ id: "tc1", name: "get_weather", arguments: '{"city":"北京"}' }],
      },
      { role: "tool" as const, toolCallId: "tc1", name: "get_weather", content: "晴 25°C" },
      { role: "user" as const, content: "那上海呢" },
    ];
    const req = adapter.buildRequest(
      { model: "test-model", messages },
      { provider: "Test", baseUrl: "https://e.test/v1", model: "test-model", apiKey: "k" },
    );
    const body = JSON.parse(req.body) as { messages: Array<Record<string, unknown>> };
    expect(body.messages).toHaveLength(4);
    // 第 1 条 user
    expect(body.messages[0]).toEqual({ role: "user", content: "北京天气如何" });
    // 第 2 条 assistant 带 tool_calls（adapter: m.content || null → wire 上是 null）
    expect(body.messages[1]).toEqual({
      role: "assistant",
      content: null,
      tool_calls: [{
        id: "tc1",
        type: "function",
        function: { name: "get_weather", arguments: '{"city":"北京"}' },
      }],
    });
    // 第 3 条 tool 带 tool_call_id 与 name（OpenAI 多轮必须）
    expect(body.messages[2]).toEqual({
      role: "tool",
      tool_call_id: "tc1",
      content: "晴 25°C",
      name: "get_weather",
    });
    // 第 4 条 user 顺序在最后
    expect(body.messages[3]).toEqual({ role: "user", content: "那上海呢" });
  });
});
