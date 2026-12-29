import { describe, expect, it, vi } from "vitest";
import { discoverOpenCodeGoModels, parseOpenCodeGoModelIds } from "./model-discovery";

describe("OpenCode Go provider model discovery", () => {
  it("returns external chat models and filters video and free-only entries", () => {
    expect(parseOpenCodeGoModelIds({
      data: [
        { id: "deepseek-v4.1-flash", type: "chat", cost: { text: { input: { price: 0.15 } } }, go: { monthly_usage: {} } },
        { id: "kimi-k3", type: "chat", cost: { text: { input: { price: 1 } } }, go: { monthly_usage: {} } },
        { id: "video-model", type: "video" },
        { id: "icy", type: "chat", cost: { text: { input: { price: 0 } } }, go: { monthly_usage: null } },
        { id: "deepseek-v4.1-flash", type: "chat" },
      ],
    })).toEqual(["deepseek-v4.1-flash", "kimi-k3"]);
  });

  it("fetches the models endpoint with client identity without leaking the key in the result", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      data: [
        { id: "deepseek-v4.1-flash", type: "chat" },
        { id: "kimi-k3", type: "chat" },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const result = await discoverOpenCodeGoModels({
      provider: "OpenCode Go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1/",
      apiKey: "secret-key",
      explicitTransport: "openai",
    }, fetchImpl as typeof fetch);

    expect(result).toEqual({ ok: true, models: ["deepseek-v4.1-flash", "kimi-k3"] });
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL("https://opencode.ai/inference/go/v1/models"),
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Bearer secret-key",
          "User-Agent": "Cyrene-Agent",
        }),
      }),
    );
    expect(JSON.stringify(result)).not.toContain("secret-key");
  });

  it("rejects malformed IPC payloads before reading string methods", async () => {
    await expect(discoverOpenCodeGoModels({
      provider: "OpenCode Go", baseUrl: "https://opencode.ai/inference/go/openai/v1", apiKey: 42,
    })).resolves.toEqual({ ok: false, error: "invalid_request" });
  });

  it("rejects non-OpenCode endpoints and unsuccessful responses", async () => {
    await expect(discoverOpenCodeGoModels({
      provider: "Custom", baseUrl: "https://example.com/v1", apiKey: "secret",
    })).resolves.toEqual({ ok: false, error: "unsupported" });

    const unauthorized = vi.fn(async () => new Response("no", { status: 401 }));
    await expect(discoverOpenCodeGoModels({
      provider: "OpenCode Go", baseUrl: "https://opencode.ai/inference/go/openai/v1", apiKey: "bad",
    }, unauthorized as typeof fetch)).resolves.toEqual({ ok: false, error: "HTTP_401" });
  });
});
