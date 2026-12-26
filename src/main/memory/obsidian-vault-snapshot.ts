import { createHash } from "node:crypto";
import * as fs from "fs";
import * as path from "path";

export const MANIFEST_FILE = ".cyrene-export-manifest.json";
export const L2_DIR = "记忆";
export const ENTITY_DIR = "实体";
export const REFLECTION_DIR = "回顾";
export const CONFLICT_DIR = "冲突";

export interface ExportManifest {
  exportedAt: number;
  files: string[];
}

export const NOTE_DIRS = [L2_DIR, ENTITY_DIR, REFLECTION_DIR, CONFLICT_DIR];

function isExportNote(name: unknown): name is string {
  if (name === "画像.md" || name === "近况.md") return true;
  if (typeof name !== "string") return false;
  const [dir, file, ...rest] = name.split("/");
  return NOTE_DIRS.includes(dir) && rest.length === 0 && !!file && !/[\\:\0]/.test(file) && file.endsWith(".md");
}

export function readManifest(file: string): Set<string> {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return new Set();
  if (stat.isFile()) {
    const raw = fs.readFileSync(file, "utf8");
    try {
      const data = JSON.parse(raw) as ExportManifest;
      if (Number.isFinite(data?.exportedAt) && Array.isArray(data.files) && data.files.every(isExportNote)) {
        return new Set(data.files);
      }
    } catch {
      // 无法识别归属时保留整个库，不能将已有文件当成可替换的导出物。
    }
  }
  throw new Error(`无法识别原导出清单 ${MANIFEST_FILE}，请检查清单或选择其他文件夹`);
}

// fs.watch 通知可能在同步提交结束后才到达。同一条 L2 可以有多个副本，按文件而非 id 对账。
function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function fileKey(name: string): string {
  return process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() : name;
}

function fileVersion(file: string): string | undefined {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!stat?.isFile()) return;
  // chmod 等元数据操作也会更新 ctime，不能据此认定正文被重新保存。
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}`;
}

// 监听和回滚时文件可能正被编辑器占用。短暂失败重试一次，不能因此丢掉已读到的正文。
function tryFileVersion(file: string): string | undefined {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return fileVersion(file);
    } catch {
      // 仍无法读取时保留内容校验。
    }
  }
  return;
}

// 初始版本可能包含离线编辑，仅用于识别我们恢复的备份。已确认的正文同时核对文件版本和内容。
type VaultFile =
  | { source: "initial"; version: string }
  | { source: "confirmed"; version: string | undefined; hash: string };

interface VaultSnapshot {
  dir: string;
  files: Map<string, VaultFile>;
}

let active: VaultSnapshot | undefined;
const prefix = L2_DIR + "/";

export function watchVaultFiles(dir: string | null): void {
  active = undefined;
  if (!dir) return;
  const files = new Map<string, VaultFile>();
  active = { dir, files };
  // 仅读取清单内的普通文件，不扫描用户的其他笔记。
  let owned: Set<string>;
  try {
    owned = readManifest(path.join(path.dirname(dir), MANIFEST_FILE));
  } catch {
    return; // 损坏的清单会阻止导出，仍允许用户编辑回流。
  }
  for (const name of owned) {
    if (!name.startsWith(prefix)) continue;
    const file = path.join(dir, name.slice(prefix.length));
    const version = tryFileVersion(file);
    if (version) files.set(fileKey(path.basename(file)), { source: "initial", version });
  }
}

/** 监听启动后的首次外部保存即使字节相同也要回流，不能被后续回滚合并掉。 */
export function noteVaultEvent(name: string): void {
  const key = fileKey(name);
  if (active?.files.get(key)?.source === "initial") active.files.delete(key);
}

/** 清单提交后才登记写入版本。回滚保留原基准，避免吞掉备份中尚在防抖的用户编辑。 */
export function prepareVaultSnapshot(dir: string, notes: ReadonlyMap<string, string>) {
  const target = active;
  if (!target || target.dir !== fs.realpathSync.native(dir)) return;
  return {
    // 先采集已落地笔记的版本，清单提交后只切换内存记录，避免再访问文件系统。
    capture() {
      const files = new Map<string, VaultFile>();
      for (const [name, content] of notes) {
        if (!name.startsWith(prefix)) continue;
        const file = name.slice(prefix.length);
        const version = fileVersion(path.join(dir, file));
        if (version) files.set(fileKey(file), { source: "confirmed", version, hash: digest(content) });
      }
      return () => { target.files = files; };
    },
    beforeReplace(file: string) {
      if (path.dirname(file) !== dir) return;
      const key = fileKey(path.basename(file));
      const entry = target.files.get(key);
      // 文件可能已保存而 fs.watch 仍未投递。此时备份含用户编辑，恢复后仍须回流。
      if (entry && fileVersion(file) !== entry.version) target.files.delete(key);
    },
    restored(file: string, backup: string) {
      if (path.dirname(file) !== dir) return;
      const key = fileKey(path.basename(file));
      const entry = target.files.get(key);
      if (!entry) return;
      // 复制备份会产生新版本，只迁移替换前仍有效的记录。
      const hash = entry.source === "confirmed" ? entry.hash : digest(fs.readFileSync(backup, "utf8"));
      target.files.set(key, { source: "confirmed", version: tryFileVersion(file), hash });
    },
  };
}

export function forgetVaultFile(name: string): void {
  active?.files.delete(fileKey(name));
}

/** 导入失败仍允许重试；异步回流结束时不可覆盖中途提交的导出版本。 */
export function prepareVaultImport(name: string, text: string): (() => void) | undefined {
  if (!active) return;
  const { dir, files } = active;
  const key = fileKey(name);
  const hash = digest(text);
  // 在等待入库之前采集版本，避免把等待期间的同内容重存误记成已处理。
  const version = tryFileVersion(path.join(dir, name));
  const entry = files.get(key);
  if (entry?.source === "confirmed" && entry.hash === hash) {
    // 回滚复制后若暂时不能取版本，用首个匹配的延迟通知补齐，不长期按内容去重。
    if (!version) return;
    entry.version ??= version;
    if (entry.version === version) return;
  }
  return () => {
    if (version) files.set(key, { source: "confirmed", version, hash });
    else files.delete(key);
  };
}
