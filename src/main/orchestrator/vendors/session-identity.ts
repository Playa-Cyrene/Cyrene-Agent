import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export type ProviderSessionKind = "conversation" | "auxiliary" | "connection-test";

interface PersistedSessionIdentity {
  version: 1;
  installationId: string;
}

const IDENTITY_FILE_NAME = "opencode-go-session-identity.json";
const INSTALLATION_ID_PATTERN = /^[a-f0-9]{64}$/;

let activeInstallationId: string | null = null;

function createInstallationId(): string {
  return randomBytes(32).toString("hex");
}

function readInstallationId(filePath: string): string | null {
  let content: string;
  try {
    content = readFileSync(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const value = JSON.parse(content) as Partial<PersistedSessionIdentity>;
    if (value.version === 1 && typeof value.installationId === "string"
      && INSTALLATION_ID_PATTERN.test(value.installationId)) return value.installationId;
  } catch {
    // 内容损坏时由调用方原子替换；读取权限或 I/O 错误则继续向上抛出。
  }
  return null;
}

function atomicWriteIdentity(filePath: string, installationId: string): void {
  const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const value: PersistedSessionIdentity = { version: 1, installationId };
  try {
    writeFileSync(temporaryPath, JSON.stringify(value), { encoding: "utf8", mode: 0o600, flag: "wx" });
    try {
      renameSync(temporaryPath, filePath);
    } catch (error) {
      // Windows 不允许 rename 覆盖已有文件；若另一调用已写入有效身份则复用它。
      const existing = readInstallationId(filePath);
      if (existing) return;
      rmSync(filePath, { force: true });
      renameSync(temporaryPath, filePath);
      if (readInstallationId(filePath) !== installationId) throw error;
    }
  } finally {
    rmSync(temporaryPath, { force: true });
  }
}

/** 读取或创建当前 userData 目录的随机安装标识。 */
export function loadOrCreateOpenCodeGoInstallationId(userDataPath: string): string {
  mkdirSync(userDataPath, { recursive: true });
  const filePath = path.join(userDataPath, IDENTITY_FILE_NAME);
  const existing = readInstallationId(filePath);
  if (existing) return existing;

  const installationId = createInstallationId();
  atomicWriteIdentity(filePath, installationId);
  return readInstallationId(filePath) ?? installationId;
}

/**
 * 在用户数据目录迁移完成后注入持久化安装身份。
 * 持久化失败时仍使用仅本进程有效的随机值，避免退回到跨安装共享的固定会话。
 */
export function initializeOpenCodeGoSessionIdentity(userDataPath: string): string {
  try {
    activeInstallationId = loadOrCreateOpenCodeGoInstallationId(userDataPath);
  } catch (error) {
    activeInstallationId = createInstallationId();
    console.warn("[OpenCode Go] 会话安装标识持久化失败，本次运行使用临时随机标识:", error);
  }
  return activeInstallationId;
}

export function activeOpenCodeGoInstallationId(): string {
  activeInstallationId ??= createInstallationId();
  return activeInstallationId;
}

/** 生成只用于上游路由的稳定、不可逆会话标识。 */
export function createProviderSessionToken(input: {
  installationId: string;
  kind: ProviderSessionKind;
  seed?: string;
}): string {
  const material = JSON.stringify({
    version: 1,
    installationId: input.installationId,
    kind: input.kind,
    seed: input.seed?.trim() || "default",
  });
  return createHash("sha256").update(material).digest("hex").slice(0, 32);
}
