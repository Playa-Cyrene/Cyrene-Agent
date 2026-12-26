/** Match the official OpenCode Go gateway without accepting lookalike hosts. */
export function isOpenCodeGoEndpoint(baseUrl?: string): boolean {
  if (!baseUrl) return false;
  try {
    const url = new URL(baseUrl);
    return url.protocol === "https:"
      && url.hostname.toLowerCase() === "opencode.ai"
      && (url.pathname === "/inference/go" || url.pathname.startsWith("/inference/go/"));
  } catch {
    return false;
  }
}
