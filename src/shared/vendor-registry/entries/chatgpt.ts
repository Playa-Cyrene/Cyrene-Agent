// chatgpt（OpenAI）的注册表条目 —— 推理规则自 shared/reasoning.ts、能力自 capabilities.ts 原样迁入。
import { defineVendor, legacyMetadata } from "../define-vendor";

export const CHATGPT_REGISTRY = defineVendor({
  capability: {
    id: "chatgpt",
    displayName: "ChatGPT（OpenAI）",
    // 官方主推 Responses（o 系列完整思考摘要仅此协议有）——默认切换（施工文档关键决策）。
    // 旧档案已固化 explicitTransport，不受默认值影响；仅新建档案/无显式值时生效。
    transport: "responses",
    baseUrl: "https://api.openai.com/v1",
    authStyle: "bearer",
    defaultModel: "",
    supportsTools: true,
    supportsThinking: true,
    thinkingField: "reasoning_content",
    cacheStrategy: "auto",
    testStrategy: "text",
    // 双协议：Chat Completions + Responses（Responses 为官方主推）
    supportedTransports: ["openai", "responses"],
    // 端点级标记：仅 OpenAI 官方端点支持 encrypted reasoning 回放
    responsesEncryptedReasoning: true,
  },
  // 状态栏短名，与 presets 的 shortName "GPT" 对齐（一致性测试校验两侧相等）
  presetDefaults: {
    baseUrl: "https://api.openai.com/v1",
    transport: "responses",
  },
  models: [
    {
      model: "gpt-6.3-astra",
      recommendedFor: ["chat"],
      note: "2026-12 发布的旗舰款；官方只写明经 Responses 调用工具（预设默认），不支持 pro mode。",
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-6.2-astra",
      recommendedFor: ["chat"],
      note: "2026-11 发布的旗舰款；Chat Completions 下不支持工具调用，需走 Responses（预设默认）。",
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-6.2-sol",
      recommendedFor: ["chat"],
      note: "2026-11 发布的日常工作款；Chat Completions 下不支持工具调用，需走 Responses（预设默认）。",
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-6-astra",
      recommendedFor: ["chat"],
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-6.1-sol",
      recommendedFor: ["chat"],
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-6.1-terra",
      recommendedFor: ["chat"],
      note: "2026-10 发布的快速款；Chat Completions 下不支持工具调用，需走 Responses（预设默认）。",
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-6-sol",
      recommendedFor: ["chat"],
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-6-luna",
      recommendedFor: ["chat"],
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-5.6",
      recommendedFor: ["chat"],
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-5.6-terra",
      recommendedFor: ["chat"],
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
    {
      model: "gpt-5.6-luna",
      recommendedFor: ["chat"],
      unknownCapabilities: [
        { feature: "sampling", transport: "responses", note: "现有采样白名单未覆盖该型号。" },
        { feature: "structuredOutput", transport: "responses", note: "预设协议没有专用结构化输出规则，保留提示词 JSON 回退。" },
      ],
    },
  ],
  shortName: "GPT",
  samplingRules: [
    {

      modelPattern: /^(?:gpt-4o(?:-mini)?|gpt-4\.1(?:-(?:mini|nano))?)$/i,
      diversity: true,
      repetition: "openai",
      metadata: legacyMetadata("迁自 src/main/orchestrator/vendors/style-sampling.ts"),
    },
  ],
  structuredOutputRules: [
    {
      id: "openai-structured-output",

      transport: "openai",
      // gpt-6 按家族前缀匹配（已发布型号自动覆盖：astra / sol / luna），
      // 不预测未来小版本号，协议兼容矩阵比 UI 能力表更保守。
      modelPattern: /^(?:gpt-6(?:$|-)|gpt-5(?:\.\d+)?(?:-(?:sol|terra|luna))?|gpt-4\.1(?:$|-)|gpt-4o-mini(?:$|-)|gpt-4o-(?:2024-08-06|2024-11-20)|o[134](?:$|-))/i,
      tier: "A",
      mode: "provider_json_schema",
      verification: "official",
      metadata: legacyMetadata("迁自 src/main/orchestrator/structured-output/profiles.ts"),
    },
    // GPT-6.1 Terra：官方模型页列出 Structured outputs 为已支持；上面的家族规则匹配不到 "gpt-6.1-"。
    // 只覆盖已核实的完整型号名，Responses 协议仍与其他型号一样保留提示词 JSON 回退。
    {
      id: "openai-gpt-6-1-terra-structured-output",
      transport: "openai",
      modelPattern: /^gpt-6\.1-terra$/i,
      tier: "A",
      mode: "provider_json_schema",
      verification: "official",
      metadata: {
        status: "supported",
        evidence: {
          kind: "official",
          url: "https://developers.openai.com/api/docs/models/gpt-6.1-terra",
          checkedAt: "2026-10-28",
          transports: ["openai"],
        },
      },
    },
    // GPT-6.3 Astra：官方模型页列出 Structured outputs 为已支持；家族规则匹配不到 "gpt-6.3-"。
    {
      id: "openai-gpt-6-3-astra-structured-output",
      transport: "openai",
      modelPattern: /^gpt-6\.3-astra$/i,
      tier: "A",
      mode: "provider_json_schema",
      verification: "official",
      metadata: {
        status: "supported",
        evidence: {
          kind: "official",
          url: "https://developers.openai.com/api/docs/models/gpt-6.3-astra",
          checkedAt: "2026-12-12",
          transports: ["openai"],
        },
      },
    },
    // GPT-6.2 Astra / Sol：两个官方模型页都列出 Structured outputs 为已支持；家族规则同样匹配不到 "gpt-6.2-"。
    {
      id: "openai-gpt-6-2-astra-structured-output",
      transport: "openai",
      modelPattern: /^gpt-6\.2-astra$/i,
      tier: "A",
      mode: "provider_json_schema",
      verification: "official",
      metadata: {
        status: "supported",
        evidence: {
          kind: "official",
          url: "https://developers.openai.com/api/docs/models/gpt-6.2-astra",
          checkedAt: "2026-11-18",
          transports: ["openai"],
        },
      },
    },
    {
      id: "openai-gpt-6-2-sol-structured-output",
      transport: "openai",
      modelPattern: /^gpt-6\.2-sol$/i,
      tier: "A",
      mode: "provider_json_schema",
      verification: "official",
      metadata: {
        status: "supported",
        evidence: {
          kind: "official",
          url: "https://developers.openai.com/api/docs/models/gpt-6.2-sol",
          checkedAt: "2026-11-18",
          transports: ["openai"],
        },
      },
    },
  ],
  reasoningRules: [
    // ── chatgpt（OpenAI）──
    // 按具体型号拆分。
    // GPT-6.1 系按完整型号名拆分，都必须排在 /^gpt-6/（Astra 兜底，禁关思考）之前：
    // /^gpt-6-/ 匹配不到 "gpt-6.1-"，不前置会被 Astra 规则误吞。
    // GPT-6.3 Astra（2026-12-11 发布）：推理指南写明只支持 low/medium/high/xhigh/max（不含 none / minimal）
    // → 不可关闭；已保存「关闭 / 最低」的档案与 6.2 一样映射到 low。
    // 推理指南与最新模型指南都写明 GPT-6.3 Astra 不支持 pro mode（迁移时须去掉 mode:"pro"），
    // 不加这条会落到下面的 /^gpt-6/ 兜底规则，错误开放 pro mode。
    // 官方未写明默认档位；defaultEffort 沿用 GPT-6 系的产品默认档 medium。
    { modelPattern: /^gpt-6\.3-astra$/i, modelInferencePattern: /^gpt-6\.3-astra$/i, metadata: {
      status: "supported",
      evidence: {
        kind: "official",
        url: "https://developers.openai.com/api/docs/guides/reasoning",
        checkedAt: "2026-12-12",
        transports: ["openai", "responses"],
      },
    }, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
      lowEffortFallback: "low",
    } },
    // GPT-6.2 Astra / Sol（2026-11 发布）：推理指南写明两者都拒绝 effort=none → 不可关闭；
    // 迁移指南要求把 none / minimal 改为 low，即档位为 low/medium/high/xhigh/max；
    // 因此已保存「关闭 / 最低」的档案映射到 low，不直接升到默认 medium。
    // 指南写明 GPT-6 系支持 pro mode，示例即用 gpt-6.2-sol。
    { modelPattern: /^gpt-6\.2-(?:astra|sol)$/i, modelInferencePattern: /^gpt-6\.2-(?:astra|sol)$/i, metadata: {
      status: "supported",
      evidence: {
        kind: "official",
        url: "https://developers.openai.com/api/docs/guides/reasoning",
        checkedAt: "2026-11-18",
        transports: ["openai", "responses"],
      },
    }, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
      supportsProMode: true,
      lowEffortFallback: "low",
    } },
    // GPT-6.1 Terra（2026-10 发布）：快速款。官方模型页 reasoning.effort 支持
    // none/low/medium(默认)/high/xhigh/max → 可关闭（off → "none"）。
    // 模型页与最新模型指南均未写明 pro mode，保守不开放。
    { modelPattern: /^gpt-6\.1-terra$/i, modelInferencePattern: /^gpt-6\.1-terra$/i, metadata: {
      status: "supported",
      evidence: {
        kind: "official",
        url: "https://developers.openai.com/api/docs/models/gpt-6.1-terra",
        checkedAt: "2026-10-28",
        transports: ["openai", "responses"],
      },
    }, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    // GPT-6.1 Sol（2026-09-29 发布）：GPT-6 Sol 的升级款，定位在旗舰 Astra 之下。
    // 官方模型页 reasoning.effort 只列 low/medium(默认)/high/xhigh/max，最新模型指南也写明
    // Sol 不支持 none → supportsDisable=false（此前沿用 GPT-6 Sol 规则误开了关闭，off 会发出
    // 不被接受的 "none"）。pro mode 沿用指南中 GPT-6 系的通用说明。
    { modelPattern: /^gpt-6\.1-sol$/i, modelInferencePattern: /^gpt-6\.1-sol$/i, metadata: {
      status: "supported",
      evidence: {
        kind: "official",
        url: "https://developers.openai.com/api/docs/models/gpt-6.1-sol",
        checkedAt: "2026-10-28",
        transports: ["openai", "responses"],
      },
    }, capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
      supportsProMode: true,
    } },
    // 其余 gpt-6.1 名称：未逐个核验，沿用 GPT-6.1 Sol 的保守能力（不可关闭）。
    { modelPattern: /^gpt-6\.1/i, modelInferencePattern: /^gpt-6\.1/i, metadata: legacyMetadata("迁自 src/shared/vendor-registry/entries/chatgpt.ts"), capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
      supportsProMode: true,
    } },
    // GPT-6 Sol / Luna（2026-09-22 发布）：Astra 能力下放的日常工作款。官方模型页
    // effort 支持 none/low/medium(默认)/high/xhigh/max —— 与 Astra 不同，可关闭
    // 思考（off → reasoning_effort:"none"）；pro mode 与 GPT-6 系一致支持。
    // 官方限制：Chat Completions 下函数调用仅 effort=none 可用，走 Responses
    // transport 不受限（capability 默认 transport 已是 responses）。
    { modelPattern: /^gpt-6-(?:sol|luna)/i, modelInferencePattern: /^gpt-6-(?:sol|luna)/i, metadata: legacyMetadata("迁自 src/shared/vendor-registry/entries/chatgpt.ts"), capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
      supportsProMode: true,
    } },
    // GPT-6 Astra（2026-09-03 发布）：effort 五档与 5.6 相同，
    // 官方迁移说明明确不支持 none 档 → supportsDisable=false，off 折叠为 on 落
    // defaultEffort；pro mode 与 5.6 一致继续支持（官方迁移指南）。
    // defaultEffort 是 Cyrene 的产品默认档（质量/延迟/成本的平衡点），非官方 API 默认。
    { modelPattern: /^gpt-6/i, modelInferencePattern: /^gpt-6/i, metadata: legacyMetadata("迁自 src/shared/vendor-registry/entries/chatgpt.ts"), capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: false,
      supportsProMode: true,
    } },
    // GPT-5.6 当前 Chat Completions 接受 low/medium/high/xhigh/max
    // （不含 minimal）；supportsDisable=true，off → reasoning_effort:"none"。
    // supportsProMode=true：Responses API 支持 reasoning.mode:"pro"（与 effort 正交）。
    { modelPattern: /^gpt-5\.6/i, modelInferencePattern: /^gpt-5\.6/i, metadata: legacyMetadata("迁自 src/shared/vendor-registry/entries/chatgpt.ts"), capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
      supportsProMode: true,
    } },
    { familyLabel: "gpt-5 系列", modelPattern: /^gpt-5/i, modelInferencePattern: /^gpt-5/i, metadata: legacyMetadata("迁自 src/shared/vendor-registry/entries/chatgpt.ts"), capability: {
      control: "effort",
      supportedEfforts: ["minimal", "low", "medium", "high"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { familyLabel: "o1 系列", modelPattern: /^o1/i, modelInferencePattern: /^o1/i, metadata: legacyMetadata("迁自 src/shared/vendor-registry/entries/chatgpt.ts"), capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { familyLabel: "o3 系列", modelPattern: /^o3/i, modelInferencePattern: /^o3/i, metadata: legacyMetadata("迁自 src/shared/vendor-registry/entries/chatgpt.ts"), capability: {
      control: "effort",
      supportedEfforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
    { familyLabel: "o4 系列", modelPattern: /^o4/i, modelInferencePattern: /^o4/i, metadata: legacyMetadata("迁自 src/shared/vendor-registry/entries/chatgpt.ts"), capability: {
      control: "effort",
      supportedEfforts: ["medium", "high"],
      defaultEffort: "medium",
      requestStyle: "openai-effort",
      supportsDisable: true,
    } },
  ],
});
