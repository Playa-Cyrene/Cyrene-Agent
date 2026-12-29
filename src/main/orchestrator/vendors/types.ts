// 厂商工具调用适配层 —— 统一类型
// 调度层（CyreneHarness）只依赖这里的统一结构，绝不出现 if (provider === "xxx")。
// 协议事实来源：docs/vendors/tool-calling-matrix.md

import type { ReasoningPreference } from "../../../shared/reasoning";
import type { ManualReasoningConfig } from "../../../shared/manual-reasoning";
import type { PromptLayerMetadata } from "../prompt-layers";
import type { ProviderCapability, Transport } from "../../../shared/vendor-registry/types";
import type { AssistantContent } from "ai";
import type { GeneratedImageOutput } from "../../../shared/generated-image";
import type { GeneratedImageAttachment } from "../../../shared/generated-image";
import type { ProviderSessionKind } from "./session-identity";

// 厂商能力系类型已迁入 shared/vendor-registry/types（厂商注册表的类型事实源）；
// 此处 re-export 保持既有 import 路径（./types）不变，调用方零改动。
export type {
  Transport,
  AuthStyle,
  ThinkingField,
  CacheStrategy,
  TestStrategy,
  ProviderCapability,
} from "../../../shared/vendor-registry/types";

/** 调度层传入适配器的厂商运行时配置（结构兼容 main/index.ts 的 ModelSettings）。 */
export interface VendorConfig {
  provider: string; // 厂商显示名，如 "MiniMax（稀宇科技）"，与 capability 表的 displayName 对齐
  baseUrl: string;
  model: string;
  apiKey: string;
  /**
   * 用户在 settings UI 显式选择的协议。"auto" 仅作为旧配置兼容输入，运行时不按 URL 推断。
   */
  explicitTransport?: Transport | "auto";
  /**
   * 用户保存的推理偏好。adapter buildRequest 必须透传此字段；
   * 不传时 applyReasoningPreference 缺省按 auto 处理。
   * commit 2 落地后由 ModelSettings 顶层镜像字段填充；commit 1 期间为可选。
   */
  reasoning?: ReasoningPreference;
  /** 当前模型在档案中显式配置的推理规则。 */
  manualReasoning?: ManualReasoningConfig;
  /** 仅主会话调用使用；摘要等辅助请求不读取此配置。 */
  imageGeneration?: { enabled: boolean; model: string };
}

export type OpenAIContentBlock =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatMessageContent = string | OpenAIContentBlock[];

/** 工具结果附带的图片引用。只保存文件名与尺寸，编码数据在组装请求时读取。 */
export interface ToolResultImage {
  fileName: string;
  mediaType: "image/png";
  width: number;
  height: number;
}

/** 统一工具调用描述（项目内部），与 OpenAI/Anthropic wire 格式解耦。 */
export interface ToolCall {
  id: string;
  name: string;
  arguments: string; // JSON 字符串，沿用 OpenAI 习惯
}

/** 只在来源完全匹配时回放；摘要和跨模型请求使用通用消息内容。 */
export interface ModelMessageOrigin {
  transport: Transport;
  provider: string;
  model: string;
  /** 规范化端点的摘要，不保存含认证参数的地址。 */
  endpoint: string;
  /** 高熵凭证的摘要；换账号或密钥后不继续回放旧签名。 */
  credentialScope: string;
}

export interface ProviderReplay {
  version: 1;
  origin: ModelMessageOrigin;
  /** SDK 规范化后的有序内容；与通用内容分开持久化，升级时可独立迁移。 */
  content: Exclude<AssistantContent, string>;
}

/**
 * 通用正文和工具语义是历史事实来源；调度层透传带来源的重放补充数据。
 * 模型执行入口和旧适配器按目标来源投影请求；新版私有内容只在来源匹配时回传。
 */
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: ChatMessageContent;
  /** assistant 上的工具调用（统一结构，OpenAI wire 再转成 tool_calls[].function）。 */
  toolCalls?: ToolCall[];
  /** role:"tool" 的回填锚点（OpenAI: tool_call_id；Anthropic: tool_use_id）。 */
  toolCallId?: string;
  name?: string;
  /** 思考/推理纯文本（reasoning_content / thinking block 抽出来）。 */
  thinking?: string;
  /** 旧历史兼容输入。无来源原始数据不得直接发送给厂商。 */
  rawAssistant?: unknown;
  providerReplay?: ProviderReplay;
  /** role:"tool" 的结果图片引用；由投影层按目标协议转成模型可见的图片。 */
  toolImages?: ToolResultImage[];
  /** 已落盘的模型生成图片引用；编码数据不得出现在此字段。 */
  attachments?: GeneratedImageAttachment[];
  /** 仅供本地 transcript / UI 使用；Adapter 序列化时不得发送。 */
  visibility?: "user" | "internal";
  /** 仅供本地持久化和去重使用；Adapter 序列化时不得发送。 */
  internal?: {
    kind: "run_start" | "state_delta" | "recovery";
    revision: number;
    digest: string;
    id: string;
    runId: string;
    createdAt: number;
  };
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: object; // JSON Schema
}

export type StructuredOutputRequest =
  | {
      mode: "json_schema";
      name: string;
      schema: object;
      strict: boolean;
    }
  | {
      mode: "json_object";
      /** LangChain responseFormat schema; legacy wire adapters ignore it. */
      name?: string;
      schema?: object;
    }
  | {
      mode: "prompt_json";
      sendJsonObjectHint: boolean;
      /** LangChain responseFormat schema; legacy wire adapters ignore it. */
      name?: string;
      schema?: object;
    };

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  /** Stable conversation identity for providers that route by session. */
  sessionId?: string;
  /** Separates conversations from auxiliary calls and connection probes in routing identity. */
  sessionKind?: ProviderSessionKind;
  tools?: ToolSpec[];
  /** Runtime semantic intent; the active Adapter maps it to named/required/any/auto/omitted wire syntax. */
  toolChoiceIntent?: { mode: "must_call"; toolName: string };
  temperature?: number;
  topP?: number;
  frequencyPenalty?: number;
  repetitionPenalty?: number;
  stream?: boolean;
  /** CITA only. Native FC keeps using real tools instead. */
  structuredOutput?: StructuredOutputRequest;
  /**
   * 非流式调用时的 max_tokens 上限（OpenAI wire: `max_tokens`；Anthropic wire 覆盖默认 4096）。
   * 流式时由 adapter 决定是否使用（通常不用--流式靠 finish_reason 判断）。
   */
  maxTokens?: number;
  /** 透传到请求体顶层的厂商扩展字段（如 Kimi 的 prompt_cache_key）。 */
  extraBody?: Record<string, unknown>;
  /** 仅供本地缓存键与诊断使用，Adapter 不得将该字段直接发给厂商。 */
  promptLayers?: PromptLayerMetadata;
  /** 仅主会话可设置；摘要、标题等辅助请求保持缺省关闭。 */
  imageGeneration?: { enabled: boolean; model: string };
}

/**
 * Transport-无关的统一流式事件。
 * Reader 层（createSseReader）把 HTTP body 字节流切分成 StreamEvent 列表；
 * Adapter 层 parseStreamEvent(event) 是纯函数，无状态。
 *
 * - OpenAI 流式：Reader 切出的 eventType 固定为 "data"，data 是 data: {...} 行的 JSON 字符串。
 * - Anthropic 流式：eventType 是事件名（message_start / content_block_delta / message_delta /
 *   message_stop 等），data 是 data: {...} 行的 JSON 字符串。
 */
export interface StreamEvent {
  eventType: string;
  data: string;
}

/**
 * 流式增量块。接口设计比当前需求宽（保留 deltaToolCalls），
 * 但本次两个 adapter 的 parseStreamEvent 实现只解析 deltaText + deltaThinking；
 * 遇到 tool delta 时静默忽略（不报错、不累积）。
 *
 * 未来若 MemoryJudge / 心情观察器想走工具调用，只改 adapter 实现，
 * 不改接口、不改调用方。
 */
export interface StreamChunk {
  deltaText?: string;
  deltaThinking?: string;
  /** Provider-side terminal reason. Usage may still arrive in a later SSE event. */
  finishReason?: string;
  /** A protocol-level error delivered inside an otherwise successful SSE response. */
  error?: string;
  deltaToolCalls?: ToolCall[];
  done?: boolean;
  usage?: { input: number; output: number; cachedInput?: number; cacheCreation?: number };
}

/** 适配器解析后的统一响应，调度层只看这个。 */
export interface ChatResponse {
  /** 要追加进对话的 assistant 消息（保留 thinking / rawAssistant 供下轮回传）。 */
  assistantMessage: ChatMessage;
  text: string;
  thinking?: string;
  /** Provider-declared refusal; it may coexist with a normal-looking finish reason. */
  refusal?: string;
  toolCalls: ToolCall[];
  finishReason: string;
  raw: unknown;
  /** LangChain responseFormat result; absent on the legacy adapter path. */
  structuredValue?: unknown;
  /** API 返回的 token 用量（OpenAI: prompt_tokens/completion_tokens；Anthropic: input_tokens/output_tokens）。
   *  未上报时为 undefined，由调用方兜底。 */
  usage?: { input: number; output: number; cachedInput?: number; cacheCreation?: number };
  /** 主进程临时数据，提交到权威轨迹前必须先落盘并剥离编码。 */
  generatedImages?: GeneratedImageOutput[];
}

export interface HttpRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

export interface ToolExecutionResult {
  toolCall: ToolCall;
  output: string;
}

export interface TestConnectionResult {
  ok: boolean;
  latency: number;
  sample?: string;
  error?: string;
}

/** 调度层只看到这一层接口。 */
export interface ChatVendorAdapter {
  readonly id: string;
  readonly transport: Transport;
  capability: ProviderCapability;
  buildRequest(req: ChatRequest, cfg: VendorConfig): HttpRequest;
  parseResponse(raw: unknown): ChatResponse;
  appendToolResults(messages: ChatMessage[], results: ToolExecutionResult[]): ChatMessage[];
  applyCacheHints?(req: ChatRequest, cfg: VendorConfig): ChatRequest;
  /**
   * 流式 buildRequest：与 buildRequest 同形，但 stream=true 已写进 body。
   * 默认实现：复用 buildRequest（adapter 内部已经按 req.stream 写 body）。
   */
  buildStreamRequest(req: ChatRequest, cfg: VendorConfig): HttpRequest;
  /**
   * 解析一个完整流式事件。纯函数，无状态——状态由调用方持有的 buffer 维护。
   * 返回 null 表示这一事件不产生增量（心跳、注释行、未识别的 event type 等）。
   *
   * 命名严格对齐 StreamEvent：传进来的是 Reader 切完的"一个完整的协议事件"，
   * 不是字节片段（Chunk）。
   */
  parseStreamEvent(event: StreamEvent): StreamChunk | null;
  testConnection(cfg: VendorConfig): Promise<TestConnectionResult>;
}
