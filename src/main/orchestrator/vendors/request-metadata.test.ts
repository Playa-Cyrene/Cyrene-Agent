import { describe, expect, it } from "vitest";
import { providerMetadataHeaders } from "./request-metadata";
import { createProviderSessionToken } from "./session-identity";
import type { ProviderCapability } from "./types";

const INSTALLATION_A = "a".repeat(64);
const INSTALLATION_B = "b".repeat(64);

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
    const first = providerMetadataHeaders(base, "conversation-a", undefined, { installationId: INSTALLATION_A });
    const same = providerMetadataHeaders(base, "conversation-a", undefined, { installationId: INSTALLATION_A });
    const other = providerMetadataHeaders(base, "conversation-b", undefined, { installationId: INSTALLATION_A });
    expect(first["User-Agent"]).toBe("Cyrene-Agent");
    expect(first["x-opencode-session"]).toMatch(/^ses_[a-f0-9]{32}$/);
    expect(same).toEqual(first);
    expect(other["x-opencode-session"]).not.toBe(first["x-opencode-session"]);
  });

  it("still supplies a deterministic auxiliary session when callers have no conversation", () => {
    const first = providerMetadataHeaders(base, undefined, undefined, { installationId: INSTALLATION_A });
    const same = providerMetadataHeaders(base, undefined, undefined, { installationId: INSTALLATION_A });
    expect(first["x-opencode-session"]).toMatch(/^ses_[a-f0-9]{32}$/);
    expect(same).toEqual(first);
  });

  it("namespaces the same seed by installation and request purpose", () => {
    const conversation = providerMetadataHeaders(base, "same-seed", undefined, {
      installationId: INSTALLATION_A,
      sessionKind: "conversation",
    })["x-opencode-session"];
    const auxiliary = providerMetadataHeaders(base, "same-seed", undefined, {
      installationId: INSTALLATION_A,
      sessionKind: "auxiliary",
    })["x-opencode-session"];
    const connectionTest = providerMetadataHeaders(base, "same-seed", undefined, {
      installationId: INSTALLATION_A,
      sessionKind: "connection-test",
    })["x-opencode-session"];
    const otherInstallation = providerMetadataHeaders(base, "same-seed", undefined, {
      installationId: INSTALLATION_B,
      sessionKind: "conversation",
    })["x-opencode-session"];

    expect(new Set([conversation, auxiliary, connectionTest]).size).toBe(3);
    expect(otherInstallation).not.toBe(conversation);
  });

  it("does not expose the installation or conversation seed in request headers", () => {
    const session = providerMetadataHeaders(base, "private-conversation-id", undefined, {
      installationId: INSTALLATION_A,
    })["x-opencode-session"];

    expect(session).not.toContain(INSTALLATION_A);
    expect(session).not.toContain("private-conversation-id");
    expect(session).toBe(`ses_${createProviderSessionToken({
      installationId: INSTALLATION_A,
      kind: "conversation",
      seed: "private-conversation-id",
    })}`);
  });

  it("does not add session headers for providers that do not opt in", () => {
    expect(providerMetadataHeaders({ ...base, sessionHeader: undefined }, "conversation-a", undefined, { installationId: INSTALLATION_A }))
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
    const headers = providerMetadataHeaders(custom, "conversation-a", "https://opencode.ai/inference/go/openai/v1/chat/completions", { installationId: INSTALLATION_A });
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
    expect(providerMetadataHeaders(custom, "conversation-a", "https://opencode.ai/api/v1", { installationId: INSTALLATION_A })).toEqual({});
    expect(providerMetadataHeaders(custom, "conversation-a", "https://opencode.ai.evil.test/inference/go/openai/v1", { installationId: INSTALLATION_A })).toEqual({});
  });
});
