import type { ProviderCapability } from "./types";
import { isOpenCodeGoEndpoint } from "../../../shared/opencode-go";
import {
  activeOpenCodeGoInstallationId,
  createProviderSessionToken,
  type ProviderSessionKind,
} from "./session-identity";

export { isOpenCodeGoEndpoint } from "../../../shared/opencode-go";

const OPENCODE_GO_USER_AGENT = "Cyrene-Agent";
const OPENCODE_GO_SESSION_HEADER = "x-opencode-session";
const OPENCODE_GO_SESSION_PREFIX = "ses_";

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
  options: { sessionKind?: ProviderSessionKind; installationId?: string } = {},
): Record<string, string> {
  const headers: Record<string, string> = {};
  const openCodeGoEndpoint = isOpenCodeGoEndpoint(baseUrl);
  const userAgent = capability.userAgent ?? (openCodeGoEndpoint ? OPENCODE_GO_USER_AGENT : undefined);
  const sessionHeader = capability.sessionHeader ?? (openCodeGoEndpoint ? OPENCODE_GO_SESSION_HEADER : undefined);
  const sessionPrefix = capability.sessionIdPrefix ?? (openCodeGoEndpoint ? OPENCODE_GO_SESSION_PREFIX : "");
  if (userAgent) headers["User-Agent"] = userAgent;
  if (sessionHeader) {
    const normalizedSessionId = sessionId?.trim();
    const kind = options.sessionKind ?? (normalizedSessionId ? "conversation" : "auxiliary");
    const digest = createProviderSessionToken({
      installationId: options.installationId ?? activeOpenCodeGoInstallationId(),
      kind,
      seed: normalizedSessionId,
    });
    headers[sessionHeader] = `${sessionPrefix}${digest}`;
  }
  return headers;
}
