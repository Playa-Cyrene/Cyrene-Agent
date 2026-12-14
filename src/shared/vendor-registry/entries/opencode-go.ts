// OpenCode Go（多模型订阅网关）的注册表条目。
// Go 套餐通过 OpenAI 兼容入口统一转发模型；请求必须携带稳定会话头和客户端身份。
import { defineVendor } from "../define-vendor";
import type { ModelCatalogItem, RuleMetadata } from "../model-types";

const MODEL_LIST_EVIDENCE: RuleMetadata = {
  status: "supported",
  evidence: {
    kind: "official",
    url: "https://opencode.ai/inference/go/v1/models",
    checkedAt: "2026-12-03",
    transports: ["openai"],
  },
};

const samplingUnknown = {
  feature: "sampling",
  transport: "openai",
  note: "现有采样白名单未覆盖该型号。",
} as const;

const structuredOutputUnknown = {
  feature: "structuredOutput",
  transport: "openai",
  note: "官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。",
} as const;

const OPENCODE_ONLY_NOTE = "OpenCode 文档限定免费聊天模型仅在 OpenCode 客户端内使用；其他 Harness 即使携带 Go 密钥也会收到 HTTP 403。";
const GLOBAL_REGION_NOTE = "需在 Go 工作区隐私设置中将 Regions 设为 Global 后使用。";
const TRAINING_ENDPOINT_NOTE = "需在 Go 工作区允许使用会训练请求数据的付费端点后使用。";

function catalogItem(model: string, vision: boolean, structuredOutput: boolean, externallyAvailable = true, note?: string): ModelCatalogItem {
  const noteText = externallyAvailable ? note : OPENCODE_ONLY_NOTE;
  return {
    model,
    recommendedFor: externallyAvailable ? (vision ? ["chat", "vision"] : ["chat"]) : [],
    ...(noteText ? { note: noteText } : {}),
    unknownCapabilities: [
      samplingUnknown,
      ...(structuredOutput ? [] : [structuredOutputUnknown]),
    ],
  };
}

const STRUCTURED_OUTPUT_MODEL = /^(?:deepseek-v4\.1-flash|deepseek-v4-pro|glm-5\.3(?:-flash)?|grok-4\.7|muse-spark-1\.[23]-contributor|gpt-[56](?:\.6)?-luna|claude-haiku-5-5|kimi-k3(?:\.1-pro)?|beam-contributor|qwen3\.8-(?:max|flash)|gemini-4-argon|qwen4-max|hy4-flash)$/i;

export const OPENCODE_GO_REGISTRY = defineVendor({
  capability: {
    id: "opencode-go",
    displayName: "OpenCode Go",
    // 官方为所有 Go 文本模型提供统一 OpenAI Chat Completions 入口。
    transport: "openai",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    authStyle: "bearer",
    defaultModel: "deepseek-v4.1-flash",
    supportsTools: true,
    supportsThinking: true,
    thinkingField: "reasoning_content",
    cacheStrategy: "auto",
    testStrategy: "text",
    // 官方 Go 网关还提供 Responses/Anthropic 协议；本预设固定使用 OpenCode 当前
    // 推荐且声明统一的 Chat Completions 入口，避免跨协议能力错配。
    supportedTransports: ["openai"],
    // 网关接受省略 tool_choice；部分底层模型只允许 auto。
    toolChoiceModes: ["auto", "omit"],
    // Go 的滥用防护要求客户端使用自身身份，而不是通用 SDK/HTTP 库名称。
    userAgent: "Cyrene-Agent",
    // OpenCode 用该头稳定会话路由和提示缓存。
    sessionHeader: "x-opencode-session",
    sessionIdPrefix: "ses_",
  },
  presetDefaults: {
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    transport: "openai",
    defaultVisionModel: "deepseek-v4.1-flash",
  },
  // /v1/models 当前全部 29 个 type=chat 型号；首项与运行时默认保持一致。
  // 默认选用价格较低且支持视觉/工具/结构化输出的 DeepSeek V4.1 Flash。
  models: [
    catalogItem("deepseek-v4.1-flash", true, true, true, GLOBAL_REGION_NOTE),
    catalogItem("kimi-k3", true, true),
    catalogItem("deepseek-v4-pro", false, true, true, GLOBAL_REGION_NOTE),
    catalogItem("glm-5.3", false, true),
    catalogItem("grok-4.7", true, true),
    catalogItem("muse-spark-1.2-contributor", true, true, true, TRAINING_ENDPOINT_NOTE),
    catalogItem("muse-spark-1.3-contributor", true, true, true, TRAINING_ENDPOINT_NOTE),
    catalogItem("glm-5.3-flash", true, true),
    catalogItem("gpt-5.6-luna", true, true),
    catalogItem("gpt-6-luna", true, true),
    catalogItem("claude-haiku-5-5", true, true),
    catalogItem("hy3", false, false),
    catalogItem("hy4-preview", false, false),
    catalogItem("mimo-v2.6-flash", true, false),
    catalogItem("mimo-v2.6-pro", true, false),
    catalogItem("minimax-m3", true, false),
    catalogItem("minimax-m3.1-flash", true, false),
    catalogItem("step-5", true, false),
    catalogItem("beam-contributor", false, true, false),
    catalogItem("qwen3.8-max", true, true),
    catalogItem("qwen3.8-flash", true, true),
    catalogItem("qwen3.7-plus", true, false),
    catalogItem("kimi-k3.1-pro", true, true),
    catalogItem("iceman-contributor-free", false, false, false),
    catalogItem("gemini-4-argon", true, true),
    catalogItem("hy4", true, false),
    catalogItem("hy4-flash", true, true),
    catalogItem("qwen4-max", true, true),
    catalogItem("longcat-2.5", true, false, true, GLOBAL_REGION_NOTE),
  ],
  shortName: "OpenCode Go",
  reasoningRules: [
    // 档位来自 https://opencode.ai/inference/go/v1/models。包含 none 的型号映射为
    // supportsDisable=true；固定推理型号不发送 reasoning_effort。
    { modelPattern: /^(?:deepseek-v4\.1-flash|glm-5\.3(?:-flash)?|kimi-k3\.1-pro)$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "high", "max"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^deepseek-v4-pro$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["high", "max"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^grok-4\.7$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^muse-spark-1\.[23]-contributor$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["minimal", "low", "medium", "high", "xhigh"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^gpt-[56](?:\.6)?-luna$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { modelPattern: /^(?:claude-haiku-5-5|beam-contributor|minimax-m3\.1-flash)$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^hy3$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "high"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { modelPattern: /^hy4(?:-preview|-flash)?$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["high"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { modelPattern: /^kimi-k3$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["max"],
      defaultEffort: "max",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^gemini-4-argon$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^qwen3\.8-(?:max|flash)$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "xhigh"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^qwen4-max$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "high", "xhigh"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^(?:mimo-v2\.6-(?:flash|pro)|minimax-m3|qwen3\.7-plus|iceman-contributor-free|longcat-2\.5|step-5)$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "fixed-on",
      requestStyle: "none",
      supportsDisable: false,
    } },
  ],
  structuredOutputRules: [
    {
      id: "opencode-go-json-schema",
      transport: "openai",
      modelPattern: STRUCTURED_OUTPUT_MODEL,
      tier: "A",
      mode: "provider_json_schema",
      verification: "official",
      metadata: MODEL_LIST_EVIDENCE,
    },
  ],
});
