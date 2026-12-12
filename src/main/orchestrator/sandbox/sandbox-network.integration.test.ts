import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { connect } from "node:net";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

vi.mock("../../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  LogTag: { Runtime: "Runtime" },
}));
vi.mock("../../permission", () => ({ getCurrentLevel: () => "read-only" }));

const enabled = process.env.CYRENE_REAL_SRT_TEST === "1";
const suite = enabled ? describe : describe.skip;

suite("SRT Linux network boundary", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cyrene-srt-network-"));
  const proxyRequests: string[] = [];
  const server = createServer();
  let sandbox: typeof import("./sandbox-exec");

  beforeAll(async () => {
    server.on("connect", (request, client, head) => {
      proxyRequests.push(request.url ?? "");
      const [host, rawPort] = (request.url ?? "").split(":");
      const upstream = connect(Number(rawPort), host, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on("error", () => client.destroy());
      client.on("error", () => upstream.destroy());
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("proxy did not bind");
    const proxy = `http://127.0.0.1:${address.port}`;
    process.env.CYRENE_SANDBOX_ALLOWED_DOMAINS = "example.com";
    if (process.env.CYRENE_SRT_TEST_PARENT_PROXY !== "0") {
      process.env.CYRENE_SANDBOX_HTTP_PROXY = proxy;
      process.env.CYRENE_SANDBOX_HTTPS_PROXY = proxy;
    }
    sandbox = await import("./sandbox-exec");
    await sandbox.initSandbox();
  });

  afterAll(async () => {
    await sandbox?.resetSandbox();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(cwd, { recursive: true, force: true });
    delete process.env.CYRENE_REAL_SRT_TEST;
    delete process.env.CYRENE_SRT_TEST_PARENT_PROXY;
    delete process.env.CYRENE_SANDBOX_ALLOWED_DOMAINS;
    delete process.env.CYRENE_SANDBOX_DENIED_DOMAINS;
    delete process.env.CYRENE_SANDBOX_HTTP_PROXY;
    delete process.env.CYRENE_SANDBOX_HTTPS_PROXY;
    delete process.env.CYRENE_SANDBOX_NO_PROXY;
  });

  function runCurl(wrapped: { ok: true; argv: string[]; env: NodeJS.ProcessEnv }): Promise<{ status: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      const child = spawn(wrapped.argv[0], wrapped.argv.slice(1), {
        cwd,
        env: { ...process.env, ...wrapped.env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (bytes) => { stdout += bytes; });
      child.stderr.on("data", (bytes) => { stderr += bytes; });
      child.on("close", (status) => resolve({ status, stdout, stderr }));
      child.on("error", (error) => resolve({ status: null, stdout, stderr: `${stderr}${error.message}` }));
    });
  }

  it("allows an allowlisted domain through DNS and the parent proxy, then denies an unlisted domain", async () => {
    const allowed = await sandbox.wrapWithSandbox("curl -fsS --max-time 20 https://example.com", cwd);
    expect(allowed).toMatchObject({ ok: true });
    if (!allowed.ok) throw new Error(allowed.detail);
    const success = await runCurl(allowed);
    expect(success.status, `${success.stderr}\nproxy=${proxyRequests.join(",")}\nargv=${allowed.argv.join(" ")}`).toBe(0);
    expect(success.stdout).toContain("Example Domain");
    expect(proxyRequests).toContain("example.com:443");

    process.env.CYRENE_SANDBOX_ALLOWED_DOMAINS = "example.org";
    const denied = await sandbox.wrapWithSandbox("curl -fsS --max-time 20 https://example.com", cwd);
    expect(denied).toMatchObject({ ok: true });
    if (!denied.ok) throw new Error(denied.detail);
    const proxyCallsBeforeDeny = proxyRequests.length;
    const blocked = await runCurl(denied);
    expect(blocked.status).not.toBe(0);
    expect(blocked.stderr).toMatch(/blocked|403|denied|not allowed/i);
    expect(proxyRequests).toHaveLength(proxyCallsBeforeDeny);
  }, 60_000);
});
