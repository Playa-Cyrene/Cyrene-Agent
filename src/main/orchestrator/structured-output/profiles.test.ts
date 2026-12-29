import { describe, expect, test } from "vitest";
import {
  classifyStructuredOutputEndpoint,
  resolveStructuredOutputProfile,
} from "./profiles";

describe("resolveStructuredOutputProfile", () => {
  test.each([
    ["chatgpt", "gpt-6-astra", "openai", "provider_json_schema"],
    ["chatgpt", "gpt-6.3-astra", "openai", "provider_json_schema"],
    ["chatgpt", "gpt-6.2-astra", "openai", "provider_json_schema"],
    ["chatgpt", "gpt-6.2-sol", "openai", "provider_json_schema"],
    ["chatgpt", "gpt-6.1-terra", "openai", "provider_json_schema"],
    ["chatgpt", "gpt-6-sol", "openai", "provider_json_schema"],
    ["chatgpt", "gpt-6-luna", "openai", "provider_json_schema"],
    ["chatgpt", "gpt-5.6", "openai", "provider_json_schema"],
    ["claude", "claude-sonnet-4-6", "anthropic", "provider_json_schema"],
    ["claude", "claude-haiku-5-5", "anthropic", "provider_json_schema"],
    ["claude", "claude-opus-5-6", "anthropic", "provider_json_schema"],
    ["claude", "claude-sonnet-5-6", "anthropic", "provider_json_schema"],
    ["gemini", "gemini-helium", "openai", "provider_json_schema"],
    ["claude", "claude-fable-5-2", "anthropic", "provider_json_schema"],
    ["claude", "claude-fable-5-1", "anthropic", "provider_json_schema"],
    ["claude", "claude-opus-5-5", "anthropic", "provider_json_schema"],
    ["claude", "claude-opus-5", "anthropic", "provider_json_schema"],
    ["claude", "claude-sonnet-5-5", "anthropic", "provider_json_schema"],
    ["gemini", "gemini-4-neon", "openai", "provider_json_schema"],
    ["gemini", "gemini-4-hydrogen", "openai", "provider_json_schema"],
    ["qwen", "qwen4-max", "openai", "provider_json_schema"],
    ["gemini", "gemini-4-carbon", "openai", "provider_json_schema"],
    ["gemini", "gemini-4-argon", "openai", "provider_json_schema"],
    ["kimi", "kimi-k3", "openai", "provider_json_schema"],
    ["kimi", "kimi-k3.1-pro", "openai", "provider_json_schema"],
    ["kimi", "kimi-k3.1-pro-highspeed", "openai", "provider_json_schema"],
    ["kimi", "kimi-for-coding", "openai", "provider_json_schema"],
    ["doubao", "doubao-seed-2-1-pro-260628", "openai", "provider_json_schema"],
    ["deepseek", "deepseek-flash", "openai", "provider_json_object"],
    ["deepseek", "deepseek-v4-pro", "openai", "provider_json_object"],
    ["qwen", "qwen3.7-plus", "openai", "provider_json_object"],
    ["glm", "glm-5.3", "openai", "provider_json_object"],
    ["glm", "glm-5.2", "openai", "provider_json_object"],
    ["glm", "glm-5.1", "openai", "provider_json_object"],
    ["mimo", "mimo-v2.5-pro", "openai", "provider_json_object"],
    ["mimo", "mimo-v2.6-pro", "openai", "provider_json_object"],
    ["minimax", "MiniMax-M3", "openai", "prompt_json"],
    ["opencode-go", "step-5", "openai", "provider_json_schema"],
    ["opencode-go", "glm-5.4", "openai", "provider_json_schema"],
    ["opencode-go", "glm-5.3-fast", "openai", "provider_json_schema"],
    ["opencode-go", "kimi-k3.2-flash", "openai", "provider_json_schema"],
    ["opencode-go", "muse-ember-1.1", "openai", "provider_json_schema"],
    ["opencode-go", "subq-savant-1.5", "openai", "provider_json_schema"],
    ["opencode-go", "subq-savant-1.6", "openai", "prompt_json"],
    ["opencode-go", "minimax-m4", "openai", "prompt_json"],
    ["opencode-go", "glm-5.4", "responses", "prompt_json"],
  ] as const)("%s/%s resolves to %s", (provider, model, transport, mode) => {
    expect(resolveStructuredOutputProfile({
      provider,
      model,
      transport,
      endpointKind: "official",
    }).mode).toBe(mode);
  });

  test("Gemini 4 Argon rule matches only the verified model name", () => {
    for (const model of ["gemini-3.8-flash", "gemini-4-argon-preview", "gemini-4-flash"]) {
      expect(resolveStructuredOutputProfile({
        provider: "gemini",
        model,
        transport: "openai",
        endpointKind: "official",
      }).mode).toBe("prompt_json");
    }
  });

  test("Kimi K3.1 Pro rule matches only the verified model names", () => {
    for (const model of ["kimi-k3.1", "kimi-k3.1-pro-preview", "kimi-k3.1-flash"]) {
      expect(resolveStructuredOutputProfile({
        provider: "kimi",
        model,
        transport: "openai",
        endpointKind: "official",
      }).mode).toBe("prompt_json");
    }
  });

  test("GPT-6.1 Terra rule matches only the verified model name on Chat Completions", () => {
    for (const [model, transport] of [["gpt-6.1-terra-preview", "openai"], ["gpt-6.1-terra", "responses"]] as const) {
      expect(resolveStructuredOutputProfile({
        provider: "chatgpt",
        model,
        transport,
        endpointKind: "official",
      }).mode).toBe("prompt_json");
    }
  });

  test("GPT-6.2 / 6.3 rules match only the verified model names on Chat Completions", () => {
    for (const [model, transport] of [["gpt-6.2-astra-pro", "openai"], ["gpt-6.2", "openai"], ["gpt-6.2-sol", "responses"], ["gpt-6.3-astra", "responses"], ["gpt-6.3", "openai"]] as const) {
      expect(resolveStructuredOutputProfile({
        provider: "chatgpt",
        model,
        transport,
        endpointKind: "official",
      }).mode).toBe("prompt_json");
    }
  });

  test("custom and local endpoints are permanently prompt_json", () => {
    for (const provider of ["custom", "local", "unknown"]) {
      expect(resolveStructuredOutputProfile({
        provider,
        model: "gpt-5.6",
        transport: "openai",
        endpointKind: provider === "local" ? "local" : "custom",
      })).toMatchObject({
        mode: "prompt_json",
        verification: "contract_required",
        allowCapabilityPromotion: false,
      });
    }
  });

  test("unknown model on a built-in provider falls back conservatively", () => {
    expect(resolveStructuredOutputProfile({
      provider: "chatgpt",
      model: "future-unverified-model",
      transport: "openai",
      endpointKind: "official",
    }).mode).toBe("prompt_json");
  });

  test("Doubao Seed deployment IDs use the A profile regardless of their user-specific suffix", () => {
    expect(resolveStructuredOutputProfile({
      provider: "doubao",
      model: "doubao-seed-user-deployment-abc123",
      transport: "openai",
      endpointKind: "official",
    })).toMatchObject({
      tier: "A",
      mode: "provider_json_schema",
    });
  });

  test("Doubao prefix matching keeps a hyphen boundary", () => {
    expect(resolveStructuredOutputProfile({
      provider: "doubao",
      model: "doubao-seeding-unrelated",
      transport: "openai",
      endpointKind: "official",
    }).mode).toBe("prompt_json");
  });

  test.each([
    "qwen3.7-plus-2026-05-26",
    "qwen3.7-max-2026-06-08",
    "qwen3.6-plus-user-suffix",
    "qwen3.5-plus-user-suffix",
  ])("%s uses the Qwen B profile with an optional deployment suffix", (model) => {
    expect(resolveStructuredOutputProfile({
      provider: "qwen",
      model,
      transport: "openai",
      endpointKind: "official",
    })).toMatchObject({
      tier: "B",
      mode: "provider_json_object",
    });
  });

  test("Qwen family matching keeps a hyphen boundary", () => {
    expect(resolveStructuredOutputProfile({
      provider: "qwen",
      model: "qwen3.7-maximus",
      transport: "openai",
      endpointKind: "official",
    }).mode).toBe("prompt_json");
  });

  test("official profiles do not apply through the wrong transport", () => {
    expect(resolveStructuredOutputProfile({
      provider: "claude",
      model: "claude-sonnet-4-6",
      transport: "openai",
      endpointKind: "official",
    }).mode).toBe("prompt_json");
  });

  test("MiniMax M3 uses its dedicated M tier and evidence-based repair budget", () => {
    expect(resolveStructuredOutputProfile({
      provider: "minimax",
      model: "MiniMax-M3",
      transport: "openai",
      endpointKind: "official",
    })).toMatchObject({
      id: "minimax-m3-adapter",
      tier: "M",
      mode: "prompt_json",
      requestHints: {
        sendJsonObject: true,
        reasoningSplit: true,
      },
      repair: {
        cita: {
          maxAttempts: 2,
          totalBudgetMs: 10_000,
          perAttemptTimeoutMs: 5_500,
        },
        task_router: {
          maxAttempts: 2,
          totalBudgetMs: 12_000,
          perAttemptTimeoutMs: 7_000,
        },
      },
    });
  });

  test("B tier doubles the structured-output time budget for slower providers", () => {
    expect(resolveStructuredOutputProfile({
      provider: "glm",
      model: "glm-4.7",
      transport: "openai",
      endpointKind: "official",
    })).toMatchObject({
      tier: "B",
      repair: {
        cita: {
          maxAttempts: 2,
          totalBudgetMs: 16_000,
          perAttemptTimeoutMs: 8_000,
          minimumRemainingBudgetMs: 500,
        },
        task_router: {
          maxAttempts: 2,
          totalBudgetMs: 20_000,
          perAttemptTimeoutMs: 10_000,
          minimumRemainingBudgetMs: 800,
        },
      },
    });
  });

  test("A tier gives schema-capable providers 2.5x the baseline time budget", () => {
    expect(resolveStructuredOutputProfile({
      provider: "doubao",
      model: "doubao-seed-2-1-pro-260628",
      transport: "openai",
      endpointKind: "official",
    })).toMatchObject({
      tier: "A",
      repair: {
        cita: {
          maxAttempts: 2,
          totalBudgetMs: 20_000,
          perAttemptTimeoutMs: 10_000,
          minimumRemainingBudgetMs: 500,
        },
        task_router: {
          maxAttempts: 2,
          totalBudgetMs: 25_000,
          perAttemptTimeoutMs: 12_500,
          minimumRemainingBudgetMs: 800,
        },
      },
    });
  });

  test.each([
    "kimi-k2.7-code",
    "kimi-k3",
    "kimi-k3.1-pro",
    "kimi-k3.1-pro-highspeed",
    "kimi-for-coding",
  ])("%s gets the slow-thinking Kimi CITA budget", (model) => {
    expect(resolveStructuredOutputProfile({
      provider: "kimi",
      model,
      transport: "openai",
      endpointKind: "official",
    })).toMatchObject({
      tier: "A",
      repair: {
        cita: {
          maxAttempts: 2,
          totalBudgetMs: 40_000,
          perAttemptTimeoutMs: 20_000,
          minimumRemainingBudgetMs: 500,
        },
        task_router: {
          maxAttempts: 2,
          totalBudgetMs: 25_000,
          perAttemptTimeoutMs: 12_500,
          minimumRemainingBudgetMs: 800,
        },
      },
    });
  });

  test("kimi-k2.6 keeps the standard A-tier CITA budget", () => {
    expect(resolveStructuredOutputProfile({
      provider: "kimi",
      model: "kimi-k2.6",
      transport: "openai",
      endpointKind: "official",
    }).repair.cita).toMatchObject({
      totalBudgetMs: 20_000,
      perAttemptTimeoutMs: 10_000,
    });
  });

  test("a custom endpoint never inherits an A profile from its provider label or model name", () => {
    expect(resolveStructuredOutputProfile({
      provider: "chatgpt",
      model: "gpt-5.6",
      transport: "openai",
      endpointKind: "custom",
    })).toMatchObject({
      id: "prompt-json-fallback",
      tier: "D",
      mode: "prompt_json",
      allowCapabilityPromotion: false,
      requestHints: { sendJsonObject: false, reasoningSplit: false },
    });
  });

  test.each([
    ["https://api.openai.com/v1/", "official"],
    ["https://proxy.example.com/v1", "custom"],
    ["http://127.0.0.1:11434/v1", "local"],
  ] as const)("classifies %s as %s", (configuredBaseUrl, endpointKind) => {
    expect(classifyStructuredOutputEndpoint({
      providerId: "chatgpt",
      configuredBaseUrl,
      officialBaseUrl: "https://api.openai.com/v1",
    })).toBe(endpointKind);
  });

  test("recognizes the official Kimi Coding TokenPlan endpoint", () => {
    expect(classifyStructuredOutputEndpoint({
      providerId: "kimi",
      configuredBaseUrl: "https://api.kimi.com/coding/v1",
      officialBaseUrl: "https://api.moonshot.cn/v1",
    })).toBe("official");
  });
});
