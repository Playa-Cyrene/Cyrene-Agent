import { expect, it, vi } from "vitest";
import { generateChatWithAiSdk, streamChatWithAiSdk, type ModelRunInput } from "./model-runtime";

vi.mock("./model-factory", () => ({ prepareModelCall: () => ({ tools: {} }) }));
vi.mock("ai", async (importOriginal) => ({
  ...await importOriginal<typeof import("ai")>(),
  streamText: () => ({
    stream: (async function* () {
      yield { type: "text-delta", text: "partial" };
      yield { type: "finish", finishReason: "interrupted" };
    })(),
  }),
  generateText: async () => ({ text: "partial", finishReason: "interrupted" }),
}));

it.each([streamChatWithAiSdk, generateChatWithAiSdk])("rejects interrupted output in %s", async (run) => {
  const input = { adapter: { transport: "openai" }, request: { model: "test" }, timeoutMs: 0 } as ModelRunInput;
  await expect(run(input)).rejects.toMatchObject({ code: "E_MODEL_RESPONSE_PARSE_FAILED" });
});
