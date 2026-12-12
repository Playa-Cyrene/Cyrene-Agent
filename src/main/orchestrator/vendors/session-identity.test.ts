import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activeOpenCodeGoInstallationId,
  initializeOpenCodeGoSessionIdentity,
  loadOrCreateOpenCodeGoInstallationId,
} from "./session-identity";

const roots: string[] = [];

function temporaryRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cyrene-opencode-session-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("OpenCode Go installation identity", () => {
  it("creates once and reuses the persisted installation ID", () => {
    const root = temporaryRoot();
    const first = loadOrCreateOpenCodeGoInstallationId(root);
    const second = loadOrCreateOpenCodeGoInstallationId(root);

    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(second).toBe(first);
    expect(JSON.parse(fs.readFileSync(path.join(root, "opencode-go-session-identity.json"), "utf8")))
      .toEqual({ version: 1, installationId: first });
    expect(fs.readdirSync(root).some(name => name.endsWith(".tmp"))).toBe(false);
    if (process.platform !== "win32") {
      expect(fs.statSync(path.join(root, "opencode-go-session-identity.json")).mode & 0o777).toBe(0o600);
    }
  });

  it("isolates separate userData installations", () => {
    expect(loadOrCreateOpenCodeGoInstallationId(temporaryRoot()))
      .not.toBe(loadOrCreateOpenCodeGoInstallationId(temporaryRoot()));
  });

  it.each([
    ["empty", ""],
    ["invalid JSON", "{"],
    ["invalid shape", JSON.stringify({ version: 1, installationId: "not-a-valid-id" })],
  ])("repairs %s identity data", (_label, content) => {
    const root = temporaryRoot();
    fs.writeFileSync(path.join(root, "opencode-go-session-identity.json"), content);

    const repaired = loadOrCreateOpenCodeGoInstallationId(root);
    expect(repaired).toMatch(/^[a-f0-9]{64}$/);
    expect(loadOrCreateOpenCodeGoInstallationId(root)).toBe(repaired);
  });

  it("activates the persisted identity after startup initialization", () => {
    const root = temporaryRoot();
    expect(initializeOpenCodeGoSessionIdentity(root)).toBe(loadOrCreateOpenCodeGoInstallationId(root));
    expect(activeOpenCodeGoInstallationId()).toBe(initializeOpenCodeGoSessionIdentity(root));
  });

  it("falls back to a stable process-local identity when persistence fails", () => {
    const root = temporaryRoot();
    const notADirectory = path.join(root, "identity-parent");
    fs.writeFileSync(notADirectory, "occupied");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const fallback = initializeOpenCodeGoSessionIdentity(notADirectory);
      expect(fallback).toMatch(/^[a-f0-9]{64}$/);
      expect(activeOpenCodeGoInstallationId()).toBe(fallback);
      expect(fs.readdirSync(root).some(name => name.endsWith(".tmp"))).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });
});
