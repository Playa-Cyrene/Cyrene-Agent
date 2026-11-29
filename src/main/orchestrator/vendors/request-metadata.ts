import { createHash } from "node:crypto";
import type { ProviderCapability } from "./types";

const OPENCODE_GO_USER_AGENT = "Cyrene-Agent";
const OPENCODE_GO_SESSION_HEADER = "x-opencode-session";
const OPENCODE_GO_SESSION_PREFIX = "ses_";

export function isOpenCodeGoEndpoint(baseUrl?: string): boolean {
  if (!baseUrl) return false;
  try {
    const url = new URL(baseUrl);
    return url.hostname.toLowerCase() === "opencode.ai"
      && (url.pathname === "/inference/go" || url.pathname.startsWith("/inference/go/"));
  } catch {
    return false;
  }
}

/**
 * Build optional identity headers declared by a provider.
 *
 * Routing gateways may require a stable session value across every request in
 * one conversation. Hash the local conversation ID so the provider receives a
 * stable opaque route while user-visible identifiers stay local.
 */
export function providerMetadataHeaders(
  capability: ProviderCapability,
  sessionId?: string,
  baseUrl?: string,
): Record<string, string> {
  const headers: Record<string, string> = {};
  const openCodeGoEndpoint = isOpenCodeGoEndpoint(baseUrl);
  const userAgent = capability.userAgent ?? (openCodeGoEndpoint ? OPENCODE_GO_USER_AGENT : undefined);
  const sessionHeader = capability.sessionHeader ?? (openCodeGoEndpoint ? OPENCODE_GO_SESSION_HEADER : undefined);
  const sessionPrefix = capability.sessionIdPrefix ?? (openCodeGoEndpoint ? OPENCODE_GO_SESSION_PREFIX : "");
  if (userAgent) headers["User-Agent"] = userAgent;
  if (sessionHeader) {
    const seed = sessionId?.trim() || "cyrene-auxiliary";
    const digest = createHash("sha256").update(seed).digest("hex").slice(0, 32);
    headers[sessionHeader] = `${sessionPrefix}${digest}`;
  }
  return headers;
}
