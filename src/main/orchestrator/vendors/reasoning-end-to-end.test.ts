// reasoning 透传到真实 adapter buildRequest 的契约测试（用户第三轮修订 #5）。
//
// 原则：
//   - 不做字符串扫描（不 grep "reasoning" src/main/index.ts）
//   - 不抽 buildVendorConfig helper
//   - 不 mock main/index
//   - 改走真实 adapter 调用路径：构造符合 VendorConfig 形状的 fake cfg，
//     调 adapter.buildRequest，断言 JSON body

import { describe, expect, test } from "vitest";
import { OpenAICompatAdapter } from "./openai-adapter";
import { AnthropicAdapter } from "./anthropic-adapter";
import { ResponsesAdapter } from "./responses-adapter";
import { getCapabilityOrOpenAI } from "./capabilities";
import type { ProviderCapability, VendorConfig } from "./types";
import type { ReasoningPreference } from "../../../shared/reasoning";
import type { ManualReasoningConfig } from "../../../shared/manual-reasoning";

const chatgptCap: ProviderCapability = {
  id: "chatgpt",
  displayName: "ChatGPT（OpenAI）",
  transport: "openai",
  baseUrl: "https://api.openai.com/v1",
  authStyle: "bearer",
  defaultModel: "gpt-5.6",
  supportsTools: true,
  supportsThinking: true,
  thinkingField: "reasoning_content",
  cacheStrategy: "auto",
  testStrategy: "text",
};

const claudeCap: ProviderCapability = {
  id: "claude",
  displayName: "Claude（Anthropic）",
  transport: "anthropic",
  baseUrl: "https://api.anthropic.com/v1",
  authStyle: "x-api-key",
  defaultModel: "claude-sonnet-5",
  supportsTools: true,
  supportsThinking: true,
  thinkingField: "thinking",
  cacheStrategy: "cache_control",
  testStrategy: "text",
  disabled: true,
};

const geminiCap: ProviderCapability = {
  id: "gemini",
  displayName: "Gemini（Google）",
  transport: "openai",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  authStyle: "bearer",
  defaultModel: "gemini-3.8-flash",
  supportsTools: true,
  supportsThinking: true,
  thinkingField: "reasoning_content",
  cacheStrategy: "auto",
  testStrategy: "text",
};

const mimoCap: ProviderCapability = {
  id: "mimo",
  displayName: "MiMo（小米）",
  transport: "openai",
  baseUrl: "https://api.xiaomimimo.com/v1",
  authStyle: "bearer",
  defaultModel: "mimo-v2.5-pro",
  supportsTools: true,
  supportsThinking: true,
  thinkingField: "reasoning_content",
  cacheStrategy: "auto",
  testStrategy: "text",
  visionBaseUrl: "https://api.xiaomimimo.com/v1",
};

test("豆包托管 glm-5.3 的实际请求保留强制思考与 high 档位", () => {
  const cap = getCapabilityOrOpenAI("豆包（火山方舟）");
  const adapter = new OpenAICompatAdapter("doubao", cap);
  const model = "glm-5.3";
  const http = adapter.buildRequest(
    { model, messages: [{ role: "user", content: "hi" }] },
    cfgOf(cap, { model, reasoning: { mode: "off" } }),
  );
  const body = JSON.parse(http.body);
  expect(body.thinking).toEqual({ type: "enabled" });
  expect(body.reasoning_effort).toBe("high");
  expect(body.enable_thinking).toBeUndefined();
});

function cfgOf(
  cap: ProviderCapability,
  overrides: Partial<VendorConfig> & { model?: string; reasoning?: ReasoningPreference },
): VendorConfig {
  return {
    provider: cap.displayName,
    baseUrl: cap.baseUrl,
    model: overrides.model ?? cap.defaultModel,
    apiKey: "sk-test",
    ...(overrides.reasoning ? { reasoning: overrides.reasoning } : {}),
  };
}

describe("手动推理规则进入实际请求", () => {
  const manual: ManualReasoningConfig = {
    style: "openai-effort", supportedEfforts: ["low", "high"], defaultEffort: "high", supportsDisable: true,
  };
  const request = { model: "custom-unknown-model", messages: [{ role: "user" as const, content: "hi" }] };

  test("未知模型的 OpenAI 兼容请求发送所选强度", () => {
    const adapter = new OpenAICompatAdapter("chatgpt", chatgptCap);
    const http = adapter.buildRequest(request, {
      ...cfgOf(chatgptCap, { model: request.model, reasoning: { mode: "on", effort: "high" } }),
      manualReasoning: manual,
    });
    expect(JSON.parse(http.body).reasoning_effort).toBe("high");
  });

  test("未知模型的 Responses 请求使用嵌套推理字段", () => {
    const adapter = new ResponsesAdapter("chatgpt", chatgptCap);
    const http = adapter.buildRequest(request, {
      ...cfgOf(chatgptCap, { model: request.model, reasoning: { mode: "on", effort: "high" } }),
      manualReasoning: manual,
    });
    expect(JSON.parse(http.body).reasoning).toEqual({ effort: "high" });
  });

  test("自定义片段在协议转换后进入 Responses 请求", () => {
    const adapter = new ResponsesAdapter("chatgpt", chatgptCap);
    const http = adapter.buildRequest(request, {
      ...cfgOf(chatgptCap, { model: request.model, reasoning: { mode: "on", effort: "max" } }),
      manualReasoning: {
        style: "custom", supportedEfforts: ["high", "max"], defaultEffort: "high", supportsDisable: true,
        customBodies: {
          high: { reasoning: { effort: "high" } },
          max: { reasoning: { effort: "max" } },
          off: { reasoning: { effort: "none" } },
        },
      },
    });
    expect(JSON.parse(http.body).reasoning).toEqual({ effort: "max" });
  });
});

describe("G1 OpenAI chatgpt + reasoning 透传", () => {
  const adapter = new OpenAICompatAdapter("chatgpt", chatgptCap);

  test("gpt-5.6 + {mode:'on', effort:'high'} → body.reasoning_effort === 'high'", () => {
    const http = adapter.buildRequest(
      { model: "gpt-5.6", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-5.6", reasoning: { mode: "on", effort: "high" } }),
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect(body.reasoning_effort).toBe("high");
  });

  test("gpt-5.6 + 旧 auto 偏好 → body.reasoning_effort=medium", () => {
    const http = adapter.buildRequest(
      { model: "gpt-5.6", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-5.6", reasoning: { mode: "auto" } }),
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect(body.reasoning_effort).toBe("medium");
  });

  // 官方：Terra 支持 none；Sol 只列 low/medium/high/xhigh/max，不支持 none。
  test("gpt-6.1-terra + off → reasoning_effort=none", () => {
    const http = adapter.buildRequest(
      { model: "gpt-6.1-terra", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-6.1-terra", reasoning: { mode: "off" } }),
    );
    expect(JSON.parse(http.body).reasoning_effort).toBe("none");
  });

  test("gpt-6.1-terra 经 Responses + {mode:'on', effort:'xhigh'} → reasoning.effort=xhigh", () => {
    const responses = new ResponsesAdapter("chatgpt", chatgptCap);
    const http = responses.buildRequest(
      { model: "gpt-6.1-terra", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-6.1-terra", reasoning: { mode: "on", effort: "xhigh" } }),
    );
    expect(JSON.parse(http.body).reasoning).toEqual({ effort: "xhigh" });
  });

  test("gpt-6.1-sol + off → 不发送 none，回到默认 medium", () => {
    const http = adapter.buildRequest(
      { model: "gpt-6.1-sol", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-6.1-sol", reasoning: { mode: "off" } }),
    );
    expect(JSON.parse(http.body).reasoning_effort).toBe("medium");
  });

  // 官方推理指南：GPT-6.2 Astra / Sol 收到 effort=none 会拒绝请求；迁移指南要求 none / minimal 改用 low。
  // 同一档案从别的模型切过来时，已保存的「关闭 / 最低」只降到 low，不升到默认 medium。
  test.each([
    ["gpt-6.2-astra", { mode: "off" }, "low"],
    ["gpt-6.2-sol", { mode: "off" }, "low"],
    ["gpt-6.2-sol", { mode: "on", effort: "minimal" }, "low"],
    ["gpt-6.2-sol", { mode: "auto" }, "medium"],
    ["gpt-6.2-sol", undefined, "medium"],
  ] as const)("%s + %j → reasoning_effort=%s（不发送 none）", (model, reasoning, expected) => {
    const http = adapter.buildRequest(
      { model, messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model, ...(reasoning ? { reasoning } : {}) }),
    );
    expect(JSON.parse(http.body).reasoning_effort).toBe(expected);
  });

  test("gpt-6.2-sol 经 Responses + 已保存的 off → reasoning.effort=low", () => {
    const responses = new ResponsesAdapter("chatgpt", chatgptCap);
    const http = responses.buildRequest(
      { model: "gpt-6.2-sol", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-6.2-sol", reasoning: { mode: "off" } }),
    );
    expect(JSON.parse(http.body).reasoning).toEqual({ effort: "low" });
  });

  // GPT-6.3 Astra 只支持 low~max：已保存的「关闭 / 最低」降到 low，不发送 none。
  test.each([
    [{ mode: "off" }, "low"],
    [{ mode: "on", effort: "minimal" }, "low"],
    [{ mode: "on", effort: "max" }, "max"],
    [undefined, "medium"],
  ] as const)("gpt-6.3-astra + %j → reasoning_effort=%s", (reasoning, expected) => {
    const http = adapter.buildRequest(
      { model: "gpt-6.3-astra", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-6.3-astra", ...(reasoning ? { reasoning } : {}) }),
    );
    expect(JSON.parse(http.body).reasoning_effort).toBe(expected);
  });

  // 从 GPT-6.2 切过来的档案可能还存着 proMode:true；6.3 不支持 pro mode，请求里不能带 mode:"pro"。
  test("gpt-6.3-astra 经 Responses + 已保存的 pro mode → 只发送 effort", () => {
    const responses = new ResponsesAdapter("chatgpt", chatgptCap);
    const http = responses.buildRequest(
      { model: "gpt-6.3-astra", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-6.3-astra", reasoning: { mode: "on", effort: "high", proMode: true } }),
    );
    expect(JSON.parse(http.body).reasoning).toEqual({ effort: "high" });
  });

  test("邻近反例：未声明低档回退的 gpt-6.1-sol 收到 minimal 仍回到默认 medium", () => {
    const http = adapter.buildRequest(
      { model: "gpt-6.1-sol", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-6.1-sol", reasoning: { mode: "on", effort: "minimal" } }),
    );
    expect(JSON.parse(http.body).reasoning_effort).toBe("medium");
  });

  test("gpt-6.2-sol 经 Responses + pro mode → reasoning:{effort, mode:'pro'}", () => {
    const responses = new ResponsesAdapter("chatgpt", chatgptCap);
    const http = responses.buildRequest(
      { model: "gpt-6.2-sol", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-6.2-sol", reasoning: { mode: "on", effort: "high", proMode: true } }),
    );
    expect(JSON.parse(http.body).reasoning).toEqual({ effort: "high", mode: "pro" });
  });

  test("gpt-4o + reasoning=auto → body 中无 reasoning_effort（非推理模型）", () => {
    const http = adapter.buildRequest(
      { model: "gpt-4o", messages: [{ role: "user", content: "hi" }] },
      cfgOf(chatgptCap, { model: "gpt-4o", reasoning: { mode: "auto" } }),
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect("reasoning_effort" in body).toBe(false);
  });
});

describe("G2 Claude + reasoning 透传", () => {
  const adapter = new AnthropicAdapter("claude", claudeCap);

  test("claude-sonnet-5 + {mode:'on', effort:'xhigh'} → body.output_config.effort === 'xhigh' 且 thinking.type === 'adaptive'", () => {
    const http = adapter.buildRequest(
      { model: "claude-sonnet-5", messages: [{ role: "user", content: "hi" }], maxTokens: 100 },
      cfgOf(claudeCap, { model: "claude-sonnet-5", reasoning: { mode: "on", effort: "xhigh" } }),
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect((body.output_config as Record<string, unknown>).effort).toBe("xhigh");
    expect((body.thinking as Record<string, unknown>).type).toBe("adaptive");
  });

  // Claude Haiku 5.5 官方约束（核验 2026-10-08）：只接受自适应思考；关闭思考仅在 high 及以下合法，
  // xhigh/max 下关闭返回 400。下面验证实际请求体满足这些约束。
  const haikuBody = (reasoning?: ReasoningPreference) => {
    const http = adapter.buildRequest(
      { model: "claude-haiku-5-5", messages: [{ role: "user", content: "hi" }], maxTokens: 100 },
      cfgOf(claudeCap, { model: "claude-haiku-5-5", ...(reasoning ? { reasoning } : {}) }),
    );
    return JSON.parse(http.body) as Record<string, unknown>;
  };

  test("claude-haiku-5-5 + {mode:'on', effort:'max'} → 自适应思考且发送所选档位", () => {
    const body = haikuBody({ mode: "on", effort: "max" });
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect((body.output_config as Record<string, unknown>).effort).toBe("max");
  });

  test("claude-haiku-5-5 未设置档位 → 自适应思考 + 默认 medium，不发 budget_tokens", () => {
    const body = haikuBody();
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect((body.output_config as Record<string, unknown>).effort).toBe("medium");
  });

  test("claude-haiku-5-5 + off → thinking.disabled 且不带 effort（避免 xhigh/max 下关闭的 400）", () => {
    const body = haikuBody({ mode: "off" });
    expect(body.thinking).toEqual({ type: "disabled" });
    expect((body.output_config as Record<string, unknown> | undefined)?.effort).toBeUndefined();
  });

  // 官方 effort / 思考文档（核验 2026-11-01）：Fable 5.1 / Fable 5 / Opus 5.5 / Sonnet 5.5 发送
  // thinking:{type:"disabled"} 返回 400；Opus 5 只在 high 及以下接受关闭；Opus 5.5 默认 medium。
  const claudeBody = (model: string, reasoning?: ReasoningPreference) => JSON.parse(adapter.buildRequest(
    { model, messages: [{ role: "user", content: "hi" }], maxTokens: 100 },
    cfgOf(claudeCap, { model, ...(reasoning ? { reasoning } : {}) }),
  ).body) as Record<string, unknown>;

  test.each(["claude-fable-5-1", "claude-fable-5", "claude-opus-5-5", "claude-sonnet-5-5"])("%s + off → 仍发送自适应思考，不发 disabled", (model) => {
    const body = claudeBody(model, { mode: "off" });
    expect(body.thinking).toEqual({ type: "adaptive" });
  });

  // Fable 5.2、Opus 5.6 和 Sonnet 5.6 对所有账户校验思考块前缀，自适应思考还要带上 drop_block，见 anthropic-adapter。
  test.each(["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6"])("%s + off → 仍发送自适应思考，并让服务端丢弃失效的思考块", (model) => {
    const body = claudeBody(model, { mode: "off" });
    expect(body.thinking).toEqual({ type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
  });

  test.each(["claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-6"])("%s 未设置档位 → 默认 medium；所选 xhigh 照常发送", (model) => {
    expect((claudeBody(model).output_config as Record<string, unknown>).effort).toBe("medium");
    expect((claudeBody(model, { mode: "on", effort: "xhigh" }).output_config as Record<string, unknown>).effort).toBe("xhigh");
  });

  test.each(["claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"])("%s 未设置档位 → 默认 high", (model) => {
    expect((claudeBody(model).output_config as Record<string, unknown>).effort).toBe("high");
  });

  test("claude-opus-5 + off → thinking.disabled 且不带 effort（服务端取默认 high，避开 xhigh/max 下关闭的 400）", () => {
    const body = claudeBody("claude-opus-5", { mode: "off" });
    expect(body.thinking).toEqual({ type: "disabled" });
    expect((body.output_config as Record<string, unknown> | undefined)?.effort).toBeUndefined();
  });

  test.each(["claude-opus-4-6", "claude-sonnet-4-6"])("%s 不支持 xhigh：所选 xhigh 收敛到默认 high，max 照常发送", (model) => {
    expect((claudeBody(model, { mode: "on", effort: "xhigh" }).output_config as Record<string, unknown>).effort).toBe("high");
    expect((claudeBody(model, { mode: "on", effort: "max" }).output_config as Record<string, unknown>).effort).toBe("max");
  });
});

describe("kimi-k3.1-pro 请求体", () => {
  const kimiCap: ProviderCapability = {
    id: "kimi",
    displayName: "Kimi（月之暗面）",
    transport: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    authStyle: "bearer",
    defaultModel: "kimi-k2.7-code",
    supportsTools: true,
    supportsThinking: true,
    thinkingField: "thinking",
    cacheStrategy: "prompt_cache_key",
    testStrategy: "text",
  };
  const adapter = new OpenAICompatAdapter("kimi", kimiCap);
  // 官方：始终开启思考、无法关闭；reasoning_effort 仅 low/high/max；temperature/top_p 为固定值不应传入。
  const bodyOf = (model: string, reasoning?: ReasoningPreference) => JSON.parse(adapter.buildRequest(
    { model, messages: [{ role: "user", content: "hi" }] },
    cfgOf(kimiCap, { model, ...(reasoning ? { reasoning } : {}) }),
  ).body) as Record<string, unknown>;

  test.each(["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"])("%s 未设置档位 → reasoning_effort=high，且不发 temperature / top_p", (model) => {
    const body = bodyOf(model);
    expect(body.reasoning_effort).toBe("high");
    expect("temperature" in body).toBe(false);
    expect("top_p" in body).toBe(false);
  });

  test("kimi-k3.1-pro + {mode:'on', effort:'max'} → reasoning_effort=max", () => {
    expect(bodyOf("kimi-k3.1-pro", { mode: "on", effort: "max" }).reasoning_effort).toBe("max");
  });

  test("kimi-k3.1-pro + off → 不发送关闭思考，回到默认 high", () => {
    const body = bodyOf("kimi-k3.1-pro", { mode: "off" });
    expect(body.reasoning_effort).toBe("high");
    expect("thinking" in body).toBe(false);
  });

  test("kimi-k3.1-pro + 不支持的 medium → 收敛到默认 high", () => {
    expect(bodyOf("kimi-k3.1-pro", { mode: "on", effort: "medium" }).reasoning_effort).toBe("high");
  });
});

describe.each(["gemini-4-argon", "gemini-4-carbon"])("%s 请求体", (model) => {
  const adapter = new OpenAICompatAdapter("gemini", geminiCap);
  // 官方：thinking_level 仅 low/medium/high，默认 medium；兼容层 reasoning_effort 映射 thinking_level，
  // "none" 关闭思考只写明适用于 2.5 系。下面验证实际请求体不越出这些档位、也不发送采样参数。
  const argonBody = (reasoning?: ReasoningPreference) => {
    const http = adapter.buildRequest(
      { model, messages: [{ role: "user", content: "hi" }] },
      cfgOf(geminiCap, { model, ...(reasoning ? { reasoning } : {}) }),
    );
    return JSON.parse(http.body) as Record<string, unknown>;
  };

  test("+ {mode:'on', effort:'high'} → reasoning_effort=high", () => {
    expect(argonBody({ mode: "on", effort: "high" }).reasoning_effort).toBe("high");
  });

  test("未设置档位 → reasoning_effort=medium，且不发 temperature", () => {
    const body = argonBody();
    expect(body.model).toBe(model);
    expect(body.reasoning_effort).toBe("medium");
    expect("temperature" in body).toBe(false);
  });

  test("+ off → 不发送 none（Gemini 4 未写明可关闭），回到默认 medium", () => {
    expect(argonBody({ mode: "off" }).reasoning_effort).toBe("medium");
  });

  test("+ 不支持的 max → 收敛到默认 medium", () => {
    expect(argonBody({ mode: "on", effort: "max" }).reasoning_effort).toBe("medium");
  });
});

describe.each([
  ["gemini-4-neon", "high"],
  ["gemini-4-hydrogen", "high"],
  ["gemini-helium", "minimal"],
] as const)("%s 请求体", (model, offFallback) => {
  const adapter = new OpenAICompatAdapter("gemini", geminiCap);
  // 三者均不可关闭思考，只有 Helium 支持 minimal。
  const requestBody = (reasoning?: ReasoningPreference) => {
    const http = adapter.buildRequest(
      { model, messages: [{ role: "user", content: "hi" }] },
      cfgOf(geminiCap, { model, ...(reasoning ? { reasoning } : {}) }),
    );
    return JSON.parse(http.body) as Record<string, unknown>;
  };

  test("未设置档位 → reasoning_effort=high，且不发 temperature", () => {
    const body = requestBody();
    expect(body.reasoning_effort).toBe("high");
    expect("temperature" in body).toBe(false);
  });

  test("所选 xhigh 照常发送", () => {
    expect(requestBody({ mode: "on", effort: "xhigh" }).reasoning_effort).toBe("xhigh");
  });

  test("+ off → 使用该型号的回退档位，不发送 none", () => {
    expect(requestBody({ mode: "off" }).reasoning_effort).toBe(offFallback);
  });

  test("仅 Helium 直接发送 minimal", () => {
    expect(requestBody({ mode: "on", effort: "minimal" }).reasoning_effort).toBe(offFallback);
  });

  test("+ 不支持的 max → 收敛到默认 high", () => {
    expect(requestBody({ mode: "on", effort: "max" }).reasoning_effort).toBe("high");
  });
});

describe("qwen4-max 请求体", () => {
  const qwenCap: ProviderCapability = {
    id: "qwen",
    displayName: "Qwen（通义千问）",
    transport: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    authStyle: "bearer",
    defaultModel: "qwen-max",
    supportsTools: true,
    supportsThinking: true,
    thinkingField: "reasoning_content",
    cacheStrategy: "auto",
    testStrategy: "text",
  };
  const adapter = new OpenAICompatAdapter("qwen", qwenCap);
  // 官方：reasoning_effort 支持 low/high/xhigh（默认 high），"none" 关闭思考；不再走 qwen3 的 enable_thinking 开关。
  const qwenBody = (reasoning?: ReasoningPreference) => {
    const http = adapter.buildRequest(
      { model: "qwen4-max", messages: [{ role: "user", content: "hi" }] },
      cfgOf(qwenCap, { model: "qwen4-max", ...(reasoning ? { reasoning } : {}) }),
    );
    return JSON.parse(http.body) as Record<string, unknown>;
  };

  test("未设置档位 → reasoning_effort=high，且不发 enable_thinking", () => {
    const body = qwenBody();
    expect(body.reasoning_effort).toBe("high");
    expect("enable_thinking" in body).toBe(false);
  });

  test("所选 xhigh 照常发送", () => {
    expect(qwenBody({ mode: "on", effort: "xhigh" }).reasoning_effort).toBe("xhigh");
  });

  test("+ off → reasoning_effort=none 关闭思考", () => {
    expect(qwenBody({ mode: "off" }).reasoning_effort).toBe("none");
  });

  test("+ 不支持的 medium → 收敛到默认 high", () => {
    expect(qwenBody({ mode: "on", effort: "medium" }).reasoning_effort).toBe("high");
  });
});

describe("G3 reasoning=undefined（使用滑块默认档）", () => {
  test("mimo mimo-v2.5-pro + reasoning=undefined → 开启 thinking", () => {
    const adapter = new OpenAICompatAdapter("mimo", mimoCap);
    const cfg: VendorConfig = {
      provider: mimoCap.displayName,
      baseUrl: mimoCap.baseUrl,
      model: "mimo-v2.5-pro",
      apiKey: "sk-test",
      // reasoning 缺省
    };
    const http = adapter.buildRequest(
      { model: "mimo-v2.5-pro", messages: [{ role: "user", content: "hi" }] },
      cfg,
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect(body.thinking).toEqual({ type: "enabled" });
    expect("enable_thinking" in body).toBe(false);
  });
});

describe("G4 cfg.reasoning 改动 → JSON body 改动（契约：adapter 必须读 cfg.reasoning）", () => {
  test("MiniMax-M3 旧 auto 落滑块默认关闭，on 与 off 明确发送", () => {
    const miniMaxCap: ProviderCapability = {
      id: "minimax",
      displayName: "MiniMax（稀宇科技）",
      transport: "anthropic",
      baseUrl: "https://api.minimaxi.com/anthropic",
      authStyle: "x-api-key",
      defaultModel: "MiniMax-M3",
      supportsTools: true,
      supportsThinking: true,
      thinkingField: "thinking",
      cacheStrategy: "cache_control",
      testStrategy: "text",
      visionBaseUrl: "https://api.minimaxi.com/v1",
    };
    const adapter = new AnthropicAdapter("minimax", miniMaxCap);

    const baseReq = { model: "MiniMax-M3", messages: [{ role: "user" as const, content: "hi" }], maxTokens: 100 };

    const httpAuto = adapter.buildRequest(baseReq, {
      ...cfgOf(miniMaxCap, { model: "MiniMax-M3", reasoning: { mode: "auto" } }),
    });
    const httpOn = adapter.buildRequest(baseReq, {
      ...cfgOf(miniMaxCap, { model: "MiniMax-M3", reasoning: { mode: "on" } }),
    });
    const httpOff = adapter.buildRequest(baseReq, {
      ...cfgOf(miniMaxCap, { model: "MiniMax-M3", reasoning: { mode: "off" } }),
    });

    const bodyAuto = JSON.parse(httpAuto.body) as Record<string, unknown>;
    const bodyOn = JSON.parse(httpOn.body) as Record<string, unknown>;
    const bodyOff = JSON.parse(httpOff.body) as Record<string, unknown>;

    // 旧 auto 落到统一产品默认关闭
    expect((bodyAuto.thinking as Record<string, unknown>).type).toBe("disabled");
    // on 发 adaptive
    expect((bodyOn.thinking as Record<string, unknown>).type).toBe("adaptive");
    // off 发 disabled
    expect((bodyOff.thinking as Record<string, unknown>).type).toBe("disabled");
  });

  test.each(["MiniMax-M4", "MiniMax-M3.1-Flash"])("%s 思考不可关闭：off 也不发 disabled，档位按选择发送", (model) => {
    const miniMaxCap: ProviderCapability = {
      id: "minimax",
      displayName: "MiniMax（稀宇科技）",
      transport: "anthropic",
      baseUrl: "https://api.minimaxi.com/anthropic",
      authStyle: "x-api-key",
      defaultModel: "MiniMax-M3",
      supportsTools: true,
      supportsThinking: true,
      thinkingField: "thinking",
      cacheStrategy: "cache_control",
      testStrategy: "text",
      visionBaseUrl: "https://api.minimaxi.com/v1",
    };
    const adapter = new AnthropicAdapter("minimax", miniMaxCap);
    // 官方：发送 thinking disabled 或 effort none 返回 400
    const bodyOf = (reasoning: ReasoningPreference) => JSON.parse(adapter.buildRequest(
      { model, messages: [{ role: "user" as const, content: "hi" }], maxTokens: 100 },
      cfgOf(miniMaxCap, { model, reasoning }),
    ).body) as Record<string, unknown>;

    const bodyOff = bodyOf({ mode: "off" });
    expect((bodyOff.thinking as Record<string, unknown> | undefined)?.type).not.toBe("disabled");
    expect(JSON.stringify(bodyOff)).not.toContain("\"none\"");
    expect(JSON.stringify(bodyOf({ mode: "on", effort: "xhigh" }))).toContain("\"xhigh\"");
  });

  describe.each(["MiniMax-M4", "MiniMax-M3.1-Flash"])("%s 走 OpenAI 兼容协议时所选档位进入该协议的字段", (model) => {
    const miniMaxOpenAICap: ProviderCapability = {
      id: "minimax",
      displayName: "MiniMax（稀宇科技）",
      transport: "openai",
      baseUrl: "https://api.minimaxi.com/v1",
      authStyle: "bearer",
      defaultModel: "MiniMax-M3",
      supportsTools: true,
      supportsThinking: true,
      thinkingField: "thinking",
      cacheStrategy: "cache_control",
      testStrategy: "text",
    };
    const request = { model, messages: [{ role: "user" as const, content: "hi" }], maxTokens: 100 };

    // 官方：Chat Completions 的档位字段是顶层 reasoning_effort，省略时按 max 思考
    test.each(["low", "xhigh"] as const)("Chat Completions：%s → 顶层 reasoning_effort", (effort) => {
      const adapter = new OpenAICompatAdapter("minimax", miniMaxOpenAICap);
      const body = JSON.parse(adapter.buildRequest(
        request, cfgOf(miniMaxOpenAICap, { model, reasoning: { mode: "on", effort } }),
      ).body) as Record<string, unknown>;
      expect(body.reasoning_effort).toBe(effort);
      expect(body.output_config).toBeUndefined();
      expect((body.thinking as Record<string, unknown> | undefined)?.type).not.toBe("disabled");
    });

    test("Chat Completions：没有保存档位时发送产品默认 high，而不是让接口按 max 思考", () => {
      const adapter = new OpenAICompatAdapter("minimax", miniMaxOpenAICap);
      const body = JSON.parse(adapter.buildRequest(
        request, cfgOf(miniMaxOpenAICap, { model, reasoning: { mode: "auto" } }),
      ).body) as Record<string, unknown>;
      expect(body.reasoning_effort).toBe("high");
    });

    // Responses 的档位字段是 reasoning.effort；不能退化成 adaptive → minimal
    test.each(["low", "xhigh", "max"] as const)("Responses：%s → reasoning.effort", (effort) => {
      const adapter = new ResponsesAdapter("minimax", { ...miniMaxOpenAICap, transport: "responses" });
      const body = JSON.parse(adapter.buildRequest(
        request, cfgOf(miniMaxOpenAICap, { model, reasoning: { mode: "on", effort } }),
      ).body) as Record<string, unknown>;
      expect(body.reasoning).toEqual({ effort });
      expect(body.output_config).toBeUndefined();
      expect(body.thinking).toBeUndefined();
    });
  });

  test("DeepSeek v4 toggle + on vs off → body.thinking.type 不同", () => {
    const dsCap: ProviderCapability = {
      id: "deepseek",
      displayName: "DeepSeek（深度求索）",
      transport: "openai",
      baseUrl: "https://api.deepseek.com",
      authStyle: "bearer",
      defaultModel: "deepseek-v4-pro",
      supportsTools: true,
      supportsThinking: true,
      thinkingField: "reasoning_content",
      cacheStrategy: "auto",
      testStrategy: "text",
    };
    const adapter = new OpenAICompatAdapter("deepseek", dsCap);

    const baseReq = { model: "deepseek-v4-pro", messages: [{ role: "user" as const, content: "hi" }] };

    const httpOn = adapter.buildRequest(baseReq, {
      ...cfgOf(dsCap, { model: "deepseek-v4-pro", reasoning: { mode: "on", effort: "max" } }),
    });
    const httpOff = adapter.buildRequest(baseReq, {
      ...cfgOf(dsCap, { model: "deepseek-v4-pro", reasoning: { mode: "off" } }),
    });
    const bodyOn = JSON.parse(httpOn.body) as Record<string, unknown>;
    const bodyOff = JSON.parse(httpOff.body) as Record<string, unknown>;

    expect((bodyOn.thinking as Record<string, unknown>).type).toBe("enabled");
    expect(bodyOn.reasoning_effort).toBe("max");
    expect((bodyOff.thinking as Record<string, unknown>).type).toBe("disabled");
  });
});

describe("G5 5+ 关键 capability 形态端到端", () => {
  test("Kimi K2.7-Code + {mode:'on'} → body 中无 thinking（fixed-on + requestStyle=none）", () => {
    const kimiCap: ProviderCapability = {
      id: "kimi",
      displayName: "Kimi（月之暗面）",
      transport: "openai",
      baseUrl: "https://api.moonshot.cn/v1",
      authStyle: "bearer",
      defaultModel: "kimi-k2.7-code",
      supportsTools: true,
      supportsThinking: true,
      thinkingField: "thinking",
      cacheStrategy: "prompt_cache_key",
      testStrategy: "text",
    };
    const adapter = new OpenAICompatAdapter("kimi", kimiCap);
    const http = adapter.buildRequest(
      { model: "kimi-k2.7-code", messages: [{ role: "user", content: "hi" }] },
      cfgOf(kimiCap, { model: "kimi-k2.7-code", reasoning: { mode: "on" } }),
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect("thinking" in body).toBe(false);
  });

  test("Kimi K2.6 + {mode:'on', hasTools} → body.thinking.keep === 'all'", () => {
    const kimiCap: ProviderCapability = {
      id: "kimi",
      displayName: "Kimi（月之暗面）",
      transport: "openai",
      baseUrl: "https://api.moonshot.cn/v1",
      authStyle: "bearer",
      defaultModel: "kimi-k2.6",
      supportsTools: true,
      supportsThinking: true,
      thinkingField: "thinking",
      cacheStrategy: "prompt_cache_key",
      testStrategy: "text",
    };
    const adapter = new OpenAICompatAdapter("kimi", kimiCap);
    const http = adapter.buildRequest(
      {
        model: "kimi-k2.6",
        messages: [{ role: "user", content: "hi" }],
        tools: [{ name: "tool", description: "d", parameters: { type: "object" } }],
      },
      cfgOf(kimiCap, { model: "kimi-k2.6", reasoning: { mode: "on" } }),
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect(body.thinking).toEqual({ type: "enabled", keep: "all" });
  });

  test("Qwen qwen3-max + {mode:'on'} → body.enable_thinking === true 且 body 中无 thinking", () => {
    const qwenCap: ProviderCapability = {
      id: "qwen",
      displayName: "Qwen（通义千问）",
      transport: "openai",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      authStyle: "bearer",
      defaultModel: "qwen-max",
      supportsTools: true,
      supportsThinking: true,
      thinkingField: "reasoning_content",
      cacheStrategy: "auto",
      testStrategy: "text",
    };
    const adapter = new OpenAICompatAdapter("qwen", qwenCap);
    const http = adapter.buildRequest(
      { model: "qwen3-max", messages: [{ role: "user", content: "hi" }] },
      cfgOf(qwenCap, { model: "qwen3-max", reasoning: { mode: "on" } }),
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect(body.enable_thinking).toBe(true);
    expect("thinking" in body).toBe(false);
  });

  test("豆包 seed 2.1 + {mode:'on'} → body.thinking.type=enabled", () => {
    const doubaoCap: ProviderCapability = {
      id: "doubao",
      displayName: "豆包（火山方舟）",
      transport: "openai",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      authStyle: "bearer",
      defaultModel: "doubao-seed-2-1-pro-260628",
      supportsTools: true,
      supportsThinking: true,
      thinkingField: "reasoning_content",
      cacheStrategy: "none",
      testStrategy: "text",
    };
    const adapter = new OpenAICompatAdapter("doubao", doubaoCap);
    const http = adapter.buildRequest(
      { model: "doubao-seed-2-1-pro-260628", messages: [{ role: "user", content: "hi" }] },
      cfgOf(doubaoCap, { model: "doubao-seed-2-1-pro-260628", reasoning: { mode: "on" } }),
    );
    const body = JSON.parse(http.body) as Record<string, unknown>;
    expect("reasoning_effort" in body).toBe(false);
    expect(body.thinking).toEqual({ type: "enabled" });
    expect("enable_thinking" in body).toBe(false);
  });
});
