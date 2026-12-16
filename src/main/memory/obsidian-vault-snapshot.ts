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

interface VaultSnapshot {
  dir: string;
  hashes: Map<string, string>;
  // 启动时的磁盘内容可能来自离线编辑，仅用于辨认本进程实际恢复过的备份。
  initial: Map<string, { hash: string; restoredAt?: bigint }>;
}

let active: VaultSnapshot | undefined;
const prefix = L2_DIR + "/";

export function watchVaultFiles(dir: string | null): void {
  active = undefined;
  if (!dir) return;
  const initial: VaultSnapshot["initial"] = new Map();
  active = { dir, initial, hashes: new Map() };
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
    try {
      if (fs.lstatSync(file).isFile()) {
        initial.set(fileKey(path.basename(file)), { hash: digest(fs.readFileSync(file, "utf8")) });
      }
    } catch {
      // 暂时不能读取的文件，收到编辑事件时仍按正常流程处理。
    }
  }
}

/** 清单提交后才登记写入版本。回滚保留原基准，避免吞掉备份中尚在防抖的用户编辑。 */
export function prepareVaultSnapshot(dir: string, notes: ReadonlyMap<string, string>) {
  const target = active;
  if (!target || target.dir !== fs.realpathSync.native(dir)) return;
  const hashes = new Map<string, string>();
  for (const [name, content] of notes) {
    if (name.startsWith(prefix)) hashes.set(fileKey(name.slice(prefix.length)), digest(content));
  }
  return {
    commit() {
      target.initial.clear();
      target.hashes = hashes;
    },
    restored(file: string) {
      if (path.dirname(file) !== dir) return;
      const entry = target.initial.get(fileKey(path.basename(file)));
      // 过滤同一次回滚产生的多条通知，之后用户即使重新保存相同正文也需回流。
      if (entry) entry.restoredAt = fs.statSync(file, { bigint: true }).ctimeNs;
    },
  };
}

export function forgetVaultFile(name: string): void {
  active?.hashes.delete(fileKey(name));
  active?.initial.delete(fileKey(name));
}

/** 导入失败仍允许重试；异步回流结束时不可覆盖中途提交的导出版本。 */
export function prepareVaultImport(name: string, text: string): (() => void) | undefined {
  if (!active) return;
  const { dir, initial, hashes } = active;
  const key = fileKey(name);
  const hash = digest(text);
  if (hashes.get(key) === hash) return;
  const entry = initial.get(key);
  if (entry?.restoredAt !== undefined && hash === entry.hash &&
    fs.statSync(path.join(dir, name), { bigint: true }).ctimeNs === entry.restoredAt) return;
  return () => {
    initial.delete(key);
    hashes.set(key, hash);
  };
}
