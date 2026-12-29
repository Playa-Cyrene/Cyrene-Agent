// OpenCode Go（多模型订阅网关）的注册表条目。
// Go 套餐通过 OpenAI 兼容入口统一转发模型；请求必须携带稳定会话头和客户端身份。
import { defineVendor } from "../define-vendor";
import type { ModelCatalogItem, RuleMetadata } from "../model-types";

function modelListEvidence(checkedAt: string): RuleMetadata {
  return {
    status: "supported",
    evidence: {
      kind: "official",
      url: "https://opencode.ai/inference/go/v1/models",
      checkedAt,
      transports: ["openai"],
    },
  };
}

const MODEL_LIST_EVIDENCE = modelListEvidence("2026-12-30");
// 旧档案仍可按原名请求，不能用新目录的核验日期替代这些型号最后一次出现时的依据。
const PREVIOUS_LIST_EVIDENCE = modelListEvidence("2026-12-03");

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
const LIMITED_REGIONS_NOTE = "部分国家或地区无法使用该型号。";
const HISTORICAL_NOTE = "历史清单保留名称；不改写用户请求。";
const STRUCTURED_OUTPUT_MODEL = /^(?:deepseek-v4\.1-flash(?:-fast)?|deepseek-v4-pro|glm-5\.3(?:-flash|-fast)?|glm-5\.4|grok-4\.7|gpt-(?:5\.6|6)-luna|claude-haiku-5-5|kimi-k3(?:\.1-pro(?:-fast)?|\.2-flash)?|beam-contributor|qwen3\.8-(?:max|flash)|gemini-4-argon|qwen4-max|hy4-flash|step-5|muse-ember-1\.1|subq-savant-1\.[45])$/i;
const MUSE_SPARK_MODEL = /^muse-spark-1\.[23]-contributor$/i;

function catalogItem(model: string, usage: "vision" | "chat" | "client" | "historical", note?: string): ModelCatalogItem {
  const structuredOutput = STRUCTURED_OUTPUT_MODEL.test(model) || MUSE_SPARK_MODEL.test(model);
  return {
    model,
    recommendedFor: usage === "vision" ? ["chat", "vision"] : usage === "chat" ? ["chat"] : [],
    note: usage === "client" ? OPENCODE_ONLY_NOTE : usage === "historical" ? HISTORICAL_NOTE : note,
    unknownCapabilities: [
      samplingUnknown,
      ...(structuredOutput ? [] : [structuredOutputUnknown]),
    ],
  };
}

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
  // 刷新时由服务商决定可选清单。这里登记已核验的能力，历史名称只供已有档案使用。
  models: [
    catalogItem("deepseek-v4.1-flash", "vision", GLOBAL_REGION_NOTE),
    catalogItem("deepseek-v4-pro", "chat", GLOBAL_REGION_NOTE),
    catalogItem("glm-5.3", "chat"),
    catalogItem("grok-4.7", "vision", LIMITED_REGIONS_NOTE),
    catalogItem("glm-5.3-flash", "vision"),
    catalogItem("gpt-5.6-luna", "vision"),
    catalogItem("gpt-6-luna", "vision", LIMITED_REGIONS_NOTE),
    catalogItem("claude-haiku-5-5", "vision"),
    catalogItem("kimi-k3", "vision"),
    catalogItem("mimo-v2.6-flash", "vision"),
    catalogItem("mimo-v2.6-pro", "vision"),
    catalogItem("minimax-m3", "vision"),
    catalogItem("minimax-m3.1-flash", "vision"),
    catalogItem("qwen3.8-max", "vision"),
    catalogItem("qwen3.8-flash", "vision"),
    catalogItem("qwen3.7-plus", "vision"),
    catalogItem("kimi-k3.1-pro", "vision"),
    catalogItem("iceman-contributor-free", "client"),
    catalogItem("gemini-4-argon", "vision"),
    catalogItem("hy4", "vision"),
    catalogItem("qwen4-max", "vision"),
    catalogItem("longcat-2.5", "vision", GLOBAL_REGION_NOTE),
    catalogItem("step-5", "vision"),
    catalogItem("hy4-flash", "vision"),
    catalogItem("beam-contributor", "client"),
    catalogItem("glm-5.4", "vision"),
    catalogItem("minimax-m4", "vision"),
    catalogItem("muse-ember-1.1", "vision", LIMITED_REGIONS_NOTE),
    catalogItem("deepseek-v4.1-flash-fast", "vision"),
    catalogItem("glm-5.3-fast", "chat"),
    catalogItem("kimi-k3.1-pro-fast", "vision"),
    catalogItem("kimi-k3.2-flash", "vision"),
    catalogItem("subq-savant-1.4", "vision", LIMITED_REGIONS_NOTE),
    catalogItem("subq-savant-1.5", "vision", LIMITED_REGIONS_NOTE),
    catalogItem("hy3", "historical"),
    catalogItem("hy4-preview", "historical"),
    catalogItem("muse-spark-1.2-contributor", "historical"),
    catalogItem("muse-spark-1.3-contributor", "historical"),
  ],
  shortName: "OpenCode Go",
  reasoningRules: [
    // 仅当 effort 列表包含 none 时才发送 reasoning_effort: "none"；toggle 不代表接受这一档。
    { modelPattern: /^(?:deepseek-v4\.1-flash(?:-fast)?|glm-5\.3(?:-flash|-fast)?|glm-5\.4|kimi-k3\.2-flash|subq-savant-1\.[45])$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "high", "max"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^kimi-k3\.1-pro(?:-fast)?$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "high", "max"],
      defaultEffort: "max",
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
    { modelPattern: /^muse-ember-1\.1$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["minimal", "low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: MUSE_SPARK_MODEL, metadata: PREVIOUS_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["minimal", "low", "medium", "high", "xhigh"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^gpt-(?:5\.6|6)-luna$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { modelPattern: /^(?:beam-contributor|minimax-m3\.1-flash|step-5)$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^minimax-m4$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "max",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^claude-haiku-5-5$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
    } },
    { modelPattern: /^hy3$/i, metadata: PREVIOUS_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["low", "high"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { modelPattern: /^hy4-preview$/i, metadata: PREVIOUS_LIST_EVIDENCE, capability: {
      control: "effort",
      supportedEfforts: ["high"],
      defaultEffort: "high",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { modelPattern: /^hy4(?:-flash)?$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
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
    { modelPattern: /^(?:mimo-v2\.6-(?:flash|pro)|minimax-m3|qwen3\.7-plus|iceman-contributor-free|longcat-2\.5)$/i, metadata: MODEL_LIST_EVIDENCE, capability: {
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
    {
      id: "opencode-go-muse-spark-json-schema",
      transport: "openai",
      modelPattern: MUSE_SPARK_MODEL,
      tier: "A",
      mode: "provider_json_schema",
      verification: "official",
      metadata: PREVIOUS_LIST_EVIDENCE,
    },
  ],
});
