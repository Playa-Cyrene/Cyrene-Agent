import type { AnthropicProvider } from "@ai-sdk/anthropic";
import type { LanguageModel } from "ai";

type AnthropicModel = ReturnType<AnthropicProvider>;
type RuntimeModel = Extract<LanguageModel, { specificationVersion: "v4" }>;
type StreamPart<M extends AnthropicModel | RuntimeModel> =
  Awaited<ReturnType<M["doStream"]>>["stream"] extends ReadableStream<infer Part> ? Part : never;

/** 当前 AI SDK 核心尚不认识 interrupted，沿用模型执行层对 error 的失败处理。 */
function normalizeFinish(reason: Awaited<ReturnType<AnthropicModel["doGenerate"]>>["finishReason"]) {
  return { ...reason, unified: reason.unified === "interrupted" ? "error" as const : reason.unified };
}

export function adaptAnthropicModel(model: AnthropicModel): RuntimeModel {
  return {
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    async doGenerate(options) {
      const result = await model.doGenerate(options);
      return { ...result, finishReason: normalizeFinish(result.finishReason) };
    },
    async doStream(options) {
      const result = await model.doStream(options);
      const stream = result.stream.pipeThrough(new TransformStream<StreamPart<AnthropicModel>, StreamPart<RuntimeModel>>({
        transform(part, controller) {
          // 底层 fetch 已负责活动计时，旧核心不识别 ping。消息起始元数据也不能写入回复历史。
          if (part.type === "ping") return;
          if (part.type === "custom" && part.kind === "anthropic.message_start") return;
          controller.enqueue(part.type === "finish" ? { ...part, finishReason: normalizeFinish(part.finishReason) } : part);
        },
      }));
      return { ...result, stream };
    },
  };
}
