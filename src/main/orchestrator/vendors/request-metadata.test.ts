import { describe, expect, it } from "vitest";
import { providerMetadataHeaders } from "./request-metadata";
import type { ProviderCapability } from "./types";

const base: ProviderCapability = {
  id: "opencode-go",
  displayName: "OpenCode Go",
  transport: "openai",
  baseUrl: "https://opencode.ai/inference/go/openai/v1",
  authStyle: "bearer",
  defaultModel: "kimi-k3",
  supportsTools: true,
  supportsThinking: true,
  thinkingField: "reasoning_content",
  cacheStrategy: "none",
  testStrategy: "text",
  userAgent: "Cyrene-Agent",
  sessionHeader: "x-opencode-session",
  sessionIdPrefix: "ses_",
};

describe("providerMetadataHeaders", () => {
  it("sends a stable opaque session ID and explicit user agent", () => {
    const first = providerMetadataHeaders(base, "conversation-a");
    const same = providerMetadataHeaders(base, "conversation-a");
    const other = providerMetadataHeaders(base, "conversation-b");
    expect(first["User-Agent"]).toBe("Cyrene-Agent");
    expect(first["x-opencode-session"]).toMatch(/^ses_[a-f0-9]{32}$/);
    expect(same).toEqual(first);
    expect(other["x-opencode-session"]).not.toBe(first["x-opencode-session"]);
  });

  it("still supplies a deterministic auxiliary session when callers have no conversation", () => {
    expect(providerMetadataHeaders(base)["x-opencode-session"]).toMatch(/^ses_[a-f0-9]{32}$/);
  });

  it("does not add session headers for providers that do not opt in", () => {
    expect(providerMetadataHeaders({ ...base, sessionHeader: undefined }, "conversation-a"))
      .toEqual({ "User-Agent": "Cyrene-Agent" });
  });

  it("recognizes OpenCode Go from a custom provider URL", () => {
    const custom: ProviderCapability = {
      ...base,
      id: "unknown",
      displayName: "自定义供应商",
      baseUrl: "",
      userAgent: undefined,
      sessionHeader: undefined,
      sessionIdPrefix: undefined,
    };
    const headers = providerMetadataHeaders(custom, "conversation-a", "https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(headers["User-Agent"]).toBe("Cyrene-Agent");
    expect(headers["x-opencode-session"]).toMatch(/^ses_[a-f0-9]{32}$/);
  });

  it("does not infer OpenCode metadata from unrelated or lookalike endpoints", () => {
    const custom: ProviderCapability = {
      ...base,
      userAgent: undefined,
      sessionHeader: undefined,
      sessionIdPrefix: undefined,
    };
    expect(providerMetadataHeaders(custom, "conversation-a", "https://opencode.ai/api/v1")).toEqual({});
    expect(providerMetadataHeaders(custom, "conversation-a", "https://opencode.ai.evil.test/inference/go/openai/v1")).toEqual({});
  });
});
