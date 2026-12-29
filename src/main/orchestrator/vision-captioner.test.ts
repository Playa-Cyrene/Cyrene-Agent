import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCaptionVisionConfig } from "./image-router";
import { captionImage, type VisionConfig } from "./vision-captioner";

const OPEN_CODE_GO = "https://opencode.ai/inference/go/openai/v1";
const OTHER_VISION = "https://vision.example.test/v1";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubVisionFetch() {
  const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(JSON.stringify({
    choices: [{ message: { content: "图片说明" } }],
  }), { status: 200, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function sentHeaders(fetchMock: ReturnType<typeof stubVisionFetch>): Headers {
  return new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
}

function routedConfig(settings: Parameters<typeof resolveCaptionVisionConfig>[0]): VisionConfig {
  const route = resolveCaptionVisionConfig(settings);
  if (!route.ok) throw new Error(route.error);
  return route.config;
}

describe("vision captioner routing headers", () => {
  it("adds OpenCode Go headers when a multimodal main model handles a remote image", async () => {
    const config = routedConfig({
      multimodal: true,
      explicitTransport: "openai",
      baseUrl: OPEN_CODE_GO,
      apiKey: "oc_sk_main",
      model: "go-vision-model",
    });
    const fetchMock = stubVisionFetch();

    await expect(captionImage({ url: "https://images.example.test/a.png" }, "描述图片", config))
      .resolves.toBe("图片说明");

    const headers = sentHeaders(fetchMock);
    expect(headers.get("User-Agent")).toBe("Cyrene-Agent");
    expect(headers.get("x-opencode-session")).toMatch(/^ses_[a-f0-9]{32}$/);
  });

  it("adds OpenCode Go headers when a separate Go vision model captions a local image", async () => {
    const config = routedConfig({
      multimodal: false,
      baseUrl: "https://text.example.test/v1",
      apiKey: "text-key",
      model: "text-model",
      vision: { baseUrl: OPEN_CODE_GO, apiKey: "oc_sk_vision", model: "go-vision-model" },
    });
    const fetchMock = stubVisionFetch();

    await expect(captionImage({ base64: "aW1hZ2U=", mime: "image/png" }, "描述图片", config))
      .resolves.toBe("图片说明");

    const headers = sentHeaders(fetchMock);
    expect(headers.get("User-Agent")).toBe("Cyrene-Agent");
    expect(headers.get("x-opencode-session")).toMatch(/^ses_[a-f0-9]{32}$/);
  });

  it("does not leak Go headers when a Go main model delegates captions to another provider", async () => {
    const config = routedConfig({
      multimodal: false,
      baseUrl: OPEN_CODE_GO,
      apiKey: "oc_sk_main",
      model: "text-model",
      vision: { baseUrl: OTHER_VISION, apiKey: "vision-key", model: "other-vision" },
    });
    const fetchMock = stubVisionFetch();

    await expect(captionImage({ url: "https://images.example.test/a.png" }, "描述图片", config))
      .resolves.toBe("图片说明");

    const headers = sentHeaders(fetchMock);
    expect(headers.has("User-Agent")).toBe(false);
    expect(headers.has("x-opencode-session")).toBe(false);
  });
});
