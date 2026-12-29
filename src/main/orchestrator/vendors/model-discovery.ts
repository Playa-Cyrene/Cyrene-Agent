import type { Transport } from "./types";
import { isOpenCodeGoEndpoint } from "./request-metadata";

export interface ModelDiscoveryRequest {
  provider: string;
  baseUrl: string;
  apiKey: string;
  explicitTransport?: Transport | "auto";
}

export type ModelDiscoveryResult =
  | { ok: true; models: string[] }
  | { ok: false; error: "invalid_request" | "unsupported" | "network" | "invalid_response" | "empty_model_list" | `HTTP_${number}` };

interface OpenCodeGoModelEntry {
  id?: unknown;
  type?: unknown;
  cost?: { text?: { input?: { price?: unknown } } };
  go?: { monthly_usage?: unknown };
}

/**
 * The public models directory is shared between OpenCode and other harnesses.
 * Free contributor models are only available inside the OpenCode client, so a
 * harness refresh must not add them to its selectable list.
 */
function isExternallyUsable(entry: OpenCodeGoModelEntry): boolean {
  const free = entry.cost?.text?.input?.price === 0;
  return !(free && entry.go?.monthly_usage === null);
}

export function parseOpenCodeGoModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { data?: unknown }).data)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const candidate of (payload as { data: unknown[] }).data) {
    if (!candidate || typeof candidate !== "object") continue;
    const entry = candidate as OpenCodeGoModelEntry;
    if (entry.type !== "chat" || typeof entry.id !== "string") continue;
    const id = entry.id.trim();
    if (!id || seen.has(id) || !isExternallyUsable(entry)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function discoveryUrl(baseUrl: string): URL | null {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" || url.username || url.password || !isOpenCodeGoEndpoint(baseUrl)) return null;
    url.pathname = "/inference/go/v1/models";
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export async function discoverOpenCodeGoModels(
  input: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelDiscoveryResult> {
  if (!input || typeof input !== "object") return { ok: false, error: "invalid_request" };
  const request = input as Partial<ModelDiscoveryRequest>;
  if (typeof request.provider !== "string"
    || typeof request.baseUrl !== "string"
    || typeof request.apiKey !== "string"
    || (request.explicitTransport !== undefined && typeof request.explicitTransport !== "string")) {
    return { ok: false, error: "invalid_request" };
  }
  const transport = request.explicitTransport ?? "openai";
  if (transport !== "openai") return { ok: false, error: "unsupported" };
  const url = discoveryUrl(request.baseUrl);
  if (!url) return { ok: false, error: "unsupported" };

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "Cyrene-Agent",
        ...(request.apiKey.trim() ? { Authorization: `Bearer ${request.apiKey.trim()}` } : {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, error: "network" };
  }
  if (!response.ok) return { ok: false, error: `HTTP_${response.status}` };

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, error: "invalid_response" };
  }
  const models = parseOpenCodeGoModelIds(payload);
  return models.length > 0 ? { ok: true, models } : { ok: false, error: "empty_model_list" };
}
