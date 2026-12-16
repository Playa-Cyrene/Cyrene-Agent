import * as fs from "fs";
import * as path from "path";
import { memoryStore } from "./memory-store";
import { entityGraph } from "./entity-graph";
import type { L2Memory, ReflectionLog, ConflictLog } from "./memory-types";
import { logger, LogTag } from "../logger";
import { loadObsidianVaultConfig, saveObsidianVaultConfig, isVaultBound } from "./obsidian-vault-config";
import { isImportingMemory } from "./obsidian-sync-flag";

const MANIFEST_FILE = ".cyrene-export-manifest.json";
const L2_DIR = "记忆";
const ENTITY_DIR = "实体";
const REFLECTION_DIR = "回顾";
const CONFLICT_DIR = "冲突";

const L2_STATUS_LABEL: Record<L2Memory["status"], string> = {
  active: "活跃",
  aging: "衰退",
  archived: "归档",
  superseded: "已替代",
  merged: "已合并",
};

export interface ExportResult {
  ok: boolean;
  outputPath?: string;
  fileCount?: number;
  error?: string;
}

interface ExportManifest {
  exportedAt: number;
  files: string[];
}

// ── 工具函数 ──

/** 把任意字符串变成可用的文件名（避免 / \ : * ? " < > |） */
function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[/\\:*?"<>|]/g, "_").trim();
  return cleaned.length > 0 ? cleaned : "_unnamed_";
}

/** ISO 时间字符串，失败回退原数字 */
function formatTime(ts: number | undefined): string {
  if (!ts) return "";
  try {
    return new Date(ts).toISOString();
  } catch {
    return String(ts);
  }
}

/** YAML 转义字符串值 */
function yamlString(value: string): string {
  if (value === "") return '""';
  // 含特殊字符则用双引号包裹并转义
  if (/[:#&*!|>'"%@`{}[\]]/.test(value) || value.includes("\n")) {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return value;
}

/** 把字符串数组格式化成 YAML 行内数组 */
function yamlArray(items: string[]): string {
  if (items.length === 0) return "[]";
  return `[${items.map((i) => yamlString(i)).join(", ")}]`;
}

// ── L2 双链解析 ──

/** 建立 ragId → L2 id 的索引，用于 conflictWith 反查 */
function buildRagIdToL2IdMap(l2List: L2Memory[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const mem of l2List) {
    if (mem.ragId) map.set(mem.ragId, mem.id);
  }
  return map;
}

function uniqueLinkName(base: string, used: Set<string>): string {
  const key = (name: string) => process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() : name;
  let name = base;
  for (let suffix = 2; used.has(key(name)); suffix++) name = `${base}-${suffix}`;
  used.add(key(name));
  return name;
}

/**
 * 建立 L2 id → slug 的索引，用于文件名/wikilink 反查。
 *
 * 同 slug 冲突时自动加 -2/-3 后缀去重，避免：
 *   1. 文件名撞车 → 后写覆盖先写
 *   2. wikilink `[[slug]]` 歧义 → Obsidian 随机解析
 *   3. manifest 漏记旧文件 → 残留
 *
 * 注意：返回的是去重后的 link name，可能与 mem.slug（原始 LLM 输出）不同。
 * frontmatter 仍存原始 mem.slug 作为用户可见标题。
 */
function buildIdToSlugMap(l2List: L2Memory[]): Map<string, string> {
  const map = new Map<string, string>();
  const usedLinkNames = new Set<string>();

  for (const mem of l2List) {
    if (!mem.slug) continue;
    const baseLinkName = sanitizeFileName(mem.slug);
    if (baseLinkName === "_unnamed_") continue; // sanitize 兜底，不值得占用 link name

    map.set(mem.id, uniqueLinkName(baseLinkName, usedLinkNames));
  }

  return map;
}

/** L2 的文件名/wikilink 锚点：优先用 slug，缺失回退到 id */
function l2LinkName(id: string, idToSlug: Map<string, string>): string {
  return sanitizeFileName(idToSlug.get(id) ?? id);
}

/** 实体名作为文件名（不含扩展名），用于 [[双链]] */
function entityLinkName(name: string): string {
  return sanitizeFileName(name);
}

/**
 * 扫描 L2.content，找出其中提到的所有实体名。
 * 用实体图谱里已有的实体（含别名）做匹配，按名称长度倒序避免短名误匹配。
 */
function findEntitiesInContent(
  content: string,
  entityNames: Array<{ name: string; linkName: string }>,
): Array<{ name: string; linkName: string }> {
  const hits: Array<{ name: string; linkName: string }> = [];
  for (const e of entityNames) {
    if (content.includes(e.name)) {
      hits.push(e);
    }
  }
  return hits;
}

// ── 文件内容生成 ──

function buildL2Markdown(
  mem: L2Memory,
  ragIdToL2Id: Map<string, string>,
  idToSlug: Map<string, string>,
  entityHits: Array<{ name: string; linkName: string }>,
): string {
  const lines: string[] = [];

  // frontmatter
  const tags = ["记忆", "片段", mem.status];
  if (mem.isPinned) tags.push("置顶");
  if (mem.isSummary) tags.push("总结");

  lines.push("---");
  lines.push(`id: ${yamlString(mem.id)}`);
  if (mem.slug) lines.push(`slug: ${yamlString(mem.slug)}`);
  if (mem.sourceQuote) lines.push(`sourceQuote: ${yamlString(mem.sourceQuote)}`);
  lines.push(`type: 片段`);
  lines.push(`status: ${L2_STATUS_LABEL[mem.status]}`);
  lines.push(`weight: ${mem.weight}`);
  lines.push(`accessCount: ${mem.accessCount}`);
  lines.push(`isPinned: ${mem.isPinned}`);
  if (mem.isSummary) lines.push(`isSummary: true`);
  lines.push(`createdAt: ${formatTime(mem.createdAt)}`);
  lines.push(`lastAccessedAt: ${formatTime(mem.lastAccessedAt)}`);
  if (mem.sourceConversationId) lines.push(`sourceConversationId: ${yamlString(mem.sourceConversationId)}`);
  if (mem.ragId) lines.push(`ragId: ${yamlString(mem.ragId)}`);
  lines.push(`tags: ${yamlArray(tags)}`);
  lines.push("---");
  lines.push("");

  // 正文
  lines.push(`# ${mem.content.split("\n")[0].slice(0, 60) || "(空记忆)"}`);
  lines.push("");
  lines.push(mem.content);
  lines.push("");

  // 关联段落（这里出现的 [[xxx]] 就是 Obsidian 图谱的边）
  const relations: string[] = [];

  // L2 → L2：subEntryIds（被压缩的原始条目）
  if (mem.subEntryIds && mem.subEntryIds.length > 0) {
    const links = mem.subEntryIds.map((id) => `[[${l2LinkName(id, idToSlug)}]]`).join(" ");
    relations.push(`- 压缩自：${links}`);
  }

  // L2 → L2：supersededBy
  if (mem.supersededBy) {
    relations.push(`- 被替代为：[[${l2LinkName(mem.supersededBy, idToSlug)}]]`);
  }

  // L2 → L2：mergedInto
  if (mem.mergedInto) {
    relations.push(`- 合并入：[[${l2LinkName(mem.mergedInto, idToSlug)}]]`);
  }

  // L2 → L2：conflictWith（ragId 需反查 L2 id）
  if (mem.conflictWith && mem.conflictWith.length > 0) {
    const links: string[] = [];
    for (const ragId of mem.conflictWith) {
      const l2Id = ragIdToL2Id.get(ragId);
      if (l2Id) {
        links.push(`[[${l2LinkName(l2Id, idToSlug)}]]`);
      } else {
        links.push(`(未知 ragId: ${ragId})`);
      }
    }
    if (links.length > 0) relations.push(`- 冲突：${links.join(" ")}`);
  }

  // L2 → 实体：content 中提到的实体
  if (entityHits.length > 0) {
    const links = entityHits.map((e) => `[[${e.linkName}]]`).join(" ");
    relations.push(`- 提及实体：${links}`);
  }

  if (relations.length > 0) {
    lines.push("## 关联");
    lines.push("");
    relations.forEach((r) => lines.push(r));
    lines.push("");
  }

  return lines.join("\n");
}

function buildEntityMarkdown(
  name: string,
  type: string,
  mentionCount: number,
  firstMentionedAt: number,
  lastMentionedAt: number,
  linkedL2Ids: string[],
  idToSlug: Map<string, string>,
): string {
  const lines: string[] = [];
  const typeLabel = entityTypeName(type);

  lines.push("---");
  lines.push(`name: ${yamlString(name)}`);
  lines.push(`type: ${typeLabel}`);
  lines.push(`mentionCount: ${mentionCount}`);
  lines.push(`firstMentionedAt: ${formatTime(firstMentionedAt)}`);
  lines.push(`lastMentionedAt: ${formatTime(lastMentionedAt)}`);
  lines.push(`tags: ${yamlArray(["实体", typeLabel])}`);
  lines.push("---");
  lines.push("");
  lines.push(`# ${name}`);
  lines.push("");
  lines.push(`**类型**：${typeLabel}`);
  lines.push("");
  lines.push(`**提及次数**：${mentionCount}`);
  lines.push("");

  if (linkedL2Ids.length > 0) {
    lines.push("## 出现于");
    lines.push("");
    linkedL2Ids.forEach((id) => lines.push(`- [[${l2LinkName(id, idToSlug)}]]`));
    lines.push("");
  }

  return lines.join("\n");
}

function entityTypeName(type: string): string {
  switch (type) {
    case "person": return "人物";
    case "place": return "地点";
    case "organization": return "组织";
    case "preference": return "偏好";
    case "concept": return "概念";
    default: return type;
  }
}

function buildL0Markdown(l0: {
  preferredName: string;
  occupation: string;
  longTermInterests: string;
  language: string;
  permanentNote: string;
}): string {
  const lines: string[] = [];
  lines.push("---");
  lines.push(`type: 画像`);
  lines.push(`preferredName: ${yamlString(l0.preferredName)}`);
  lines.push(`occupation: ${yamlString(l0.occupation)}`);
  lines.push(`language: ${yamlString(l0.language)}`);
  lines.push(`tags: ${yamlArray(["画像", "L0"])}`);
  lines.push("---");
  lines.push("");
  lines.push("# 用户画像");
  lines.push("");
  if (l0.preferredName) {
    lines.push(`**称呼**：${l0.preferredName}`);
    lines.push("");
  }
  if (l0.occupation) {
    lines.push(`**职业**：${l0.occupation}`);
    lines.push("");
  }
  if (l0.longTermInterests) {
    lines.push("## 长期兴趣");
    lines.push("");
    lines.push(l0.longTermInterests);
    lines.push("");
  }
  if (l0.permanentNote) {
    lines.push("## 备注");
    lines.push("");
    lines.push(l0.permanentNote);
    lines.push("");
  }
  return lines.join("\n");
}

function buildL1Markdown(l1: {
  recentGoals: string;
  recentPreferences: string;
  currentProject: string;
  generatedAt: number;
  roundCount: number;
}): string {
  const lines: string[] = [];
  lines.push("---");
  lines.push(`type: 近况`);
  lines.push(`generatedAt: ${formatTime(l1.generatedAt)}`);
  lines.push(`roundCount: ${l1.roundCount}`);
  lines.push(`tags: ${yamlArray(["近况", "L1"])}`);
  lines.push("---");
  lines.push("");
  lines.push("# 近期状态");
  lines.push("");
  if (l1.recentGoals) {
    lines.push("## 近期目标");
    lines.push("");
    lines.push(l1.recentGoals);
    lines.push("");
  }
  if (l1.recentPreferences) {
    lines.push("## 近期偏好");
    lines.push("");
    lines.push(l1.recentPreferences);
    lines.push("");
  }
  if (l1.currentProject) {
    lines.push("## 当前项目");
    lines.push("");
    lines.push(l1.currentProject);
    lines.push("");
  }
  return lines.join("\n");
}

function buildReflectionMarkdown(log: ReflectionLog): string {
  const typeLabel =
    log.type === "compression" ? "片段压缩"
    : log.type === "l0_update" ? "画像更新"
    : log.type === "l1_update" ? "近况更新"
    : log.type;

  const lines: string[] = [];
  lines.push("---");
  lines.push(`id: ${yamlString(log.id)}`);
  lines.push(`type: ${typeLabel}`);
  lines.push(`createdAt: ${formatTime(log.createdAt)}`);
  lines.push(`tags: ${yamlArray(["回顾", typeLabel])}`);
  lines.push("---");
  lines.push("");
  lines.push(`# ${typeLabel}`);
  lines.push("");
  lines.push(`**时间**：${new Date(log.createdAt).toLocaleString()}`);
  lines.push("");
  lines.push("## 摘要");
  lines.push("");
  lines.push(log.summary);
  if (log.details) {
    lines.push("");
    lines.push("## 详情");
    lines.push("");
    lines.push(log.details);
  }
  lines.push("");
  return lines.join("\n");
}

function buildConflictMarkdown(log: ConflictLog, idToSlug: Map<string, string>): string {
  const lines: string[] = [];
  lines.push("---");
  lines.push(`id: ${yamlString(log.id)}`);
  lines.push(`status: ${log.status}`);
  lines.push(`sourceL2Id: ${yamlString(log.sourceL2Id)}`);
  lines.push(`targetL2Id: ${yamlString(log.targetL2Id)}`);
  lines.push(`createdAt: ${formatTime(log.createdAt)}`);
  lines.push(`confidence: ${log.confidence}`);
  lines.push(`detector: ${log.detector}`);
  lines.push(`tags: ${yamlArray(["冲突", log.status])}`);
  lines.push("---");
  lines.push("");
  lines.push(`# 冲突记录`);
  lines.push("");
  lines.push(`**状态**：${log.status}`);
  lines.push(`**检测器**：${log.detector}`);
  lines.push(`**置信度**：${log.confidence}`);
  lines.push("");
  lines.push("## 原因");
  lines.push("");
  lines.push(log.reason);
  lines.push("");
  lines.push("## 涉及记忆");
  lines.push("");
  lines.push(`- 源：[[${l2LinkName(log.sourceL2Id, idToSlug)}]]`);
  lines.push(`- 目标：[[${l2LinkName(log.targetL2Id, idToSlug)}]]`);
  lines.push("");
  return lines.join("\n");
}

const NOTE_DIRS = [L2_DIR, ENTITY_DIR, REFLECTION_DIR, CONFLICT_DIR];

function isExportNote(name: unknown): name is string {
  if (name === "画像.md" || name === "近况.md") return true;
  if (typeof name !== "string") return false;
  const [dir, file, ...rest] = name.split("/");
  return NOTE_DIRS.includes(dir) && rest.length === 0 && !!file && !/[\\:\0]/.test(file) && file.endsWith(".md");
}

function readManifest(file: string): Set<string> {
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

/** 同步提交，避免两次自动/手动导出在检查归属与写入清单之间交错。 */
function commitVaultExport(root: string, notes: Map<string, string>): void {
  const manifestPath = path.join(root, MANIFEST_FILE);
  const owned = readManifest(manifestPath);
  for (const dir of NOTE_DIRS) {
    const stat = fs.lstatSync(path.join(root, dir), { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error(`导出目录不可用：${dir}`);
  }

  // 旧版清单可能同时列出 React.md 与 react.md，按实际路径只处理一次。
  const previous = new Map<string, string>();
  for (const name of new Set([...owned, ...notes.keys()])) {
    const file = path.join(root, name);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) continue;
    const actual = fs.realpathSync.native(file);
    if (!stat.isFile() || (!owned.has(name) && !previous.has(actual))) {
      throw new Error(`为保留已有文件，已停止导出。请移走同名文件或选择其他文件夹：${name}`);
    }
    if (owned.has(name)) previous.set(actual, name);
  }
  const pending = new Map(notes);
  const replace: string[] = [];
  for (const [file, name] of previous) {
    if (notes.has(name) && fs.readFileSync(file, "utf8") === notes.get(name)) pending.delete(name);
    else replace.push(name);
  }

  for (const dir of NOTE_DIRS) fs.mkdirSync(path.join(root, dir), { recursive: true });
  // 暂存目录不在“记忆”监听范围内。原目录保持不动，回流仍监听同一目录。
  const stage = fs.mkdtempSync(path.join(root, ".cyrene-export-"));
  const backups = new Map<string, string>();
  const created = new Map<string, string>();
  let keepBackup = false;
  try {
    const manifest: ExportManifest = { exportedAt: Date.now(), files: [...notes.keys()] };
    const stagedManifest = path.join(stage, MANIFEST_FILE);
    fs.writeFileSync(stagedManifest, JSON.stringify(manifest, null, 2), "utf8");
    const staged = new Map<string, string>();
    for (const [name, content] of pending) {
      const file = path.join(stage, `new-${staged.size}`);
      fs.writeFileSync(file, content, "utf8");
      staged.set(name, file);
    }

    for (const name of replace) {
      const file = path.join(root, name);
      const backup = path.join(stage, "previous", name);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.renameSync(file, backup);
      backups.set(file, backup);
    }
    for (const [name, source] of staged) {
      const file = path.join(root, name);
      // 预检后才出现的用户文件也不能覆盖。
      fs.copyFileSync(source, file, fs.constants.COPYFILE_EXCL);
      created.set(file, source);
    }
    fs.renameSync(stagedManifest, manifestPath);
  } catch (error) {
    for (const [file, source] of created) {
      try {
        const stat = fs.lstatSync(file, { throwIfNoEntry: false });
        if (!stat) continue;
        // 只撤销本次落地且未被编辑的笔记，保留同步盘或编辑器刚写入的内容。
        if (stat.isFile() && fs.readFileSync(file).equals(fs.readFileSync(source))) fs.unlinkSync(file);
        else keepBackup = true;
      } catch { keepBackup = true; }
    }
    for (const [file, backup] of backups) {
      try {
        fs.copyFileSync(backup, file, fs.constants.COPYFILE_EXCL);
      } catch { keepBackup = true; }
    }
    if (keepBackup) throw new Error(`导出失败，未能完全恢复。请保留并检查备份目录：${stage}`, { cause: error });
    throw error;
  } finally {
    if (!keepBackup) {
      try { fs.rmSync(stage, { recursive: true, force: true }); } catch (err) {
        logger.warn(LogTag.Cyrene, `[obsidian-export] 清理暂存目录失败：${String(err)}`);
      }
    }
  }
}

// ── 主导出函数 ──

/**
 * 把当前记忆库导出为 Obsidian vault。
 *
 * @param outputDir 用户指定的输出目录（vault 根目录）
 * @returns 导出结果
 */
export async function exportMemoryToObsidianVault(outputDir: string): Promise<ExportResult> {
  try {
    // 收齐数据并生成全部笔记后才触碰上次导出。
    const notes = new Map<string, string>();
    function addNote(name: string, content: string) {
      if (notes.has(name)) throw new Error(`多条导出记录使用了相同文件名：${name}`);
      notes.set(name, content);
    }
    const [l0, l1, l2List, reflectionLogs, conflictLogs] = await Promise.all([
      memoryStore.getL0(),
      memoryStore.getL1(),
      memoryStore.getAllL2(),
      memoryStore.getReflectionLogs(),
      memoryStore.getConflictLogs(),
    ]);

    const ragIdToL2Id = buildRagIdToL2IdMap(l2List);
    const idToSlug = buildIdToSlugMap(l2List);

    addNote("画像.md", buildL0Markdown(l0));
    addNote("近况.md", buildL1Markdown(l1));

    // 准备实体名索引（含别名）
    let entityData: { entities: Array<{ id: string; name: string; type: string; aliases: string[]; mentionCount: number; firstMentionedAt: number; lastMentionedAt: number }>; relations: unknown[] } = { entities: [], relations: [] };
    try {
      entityData = entityGraph.load();
    } catch {
      // entity-graph 在非 electron 环境可能不可用
    }

    const entityNames: Array<{ name: string; linkName: string }> = [];
    const usedEntityNames = new Set<string>();
    const entities = entityData.entities.map((e) => ({
      ...e, linkName: uniqueLinkName(entityLinkName(e.name), usedEntityNames),
    }));
    for (const e of entities) {
      entityNames.push({ name: e.name, linkName: e.linkName });
      for (const alias of e.aliases) {
        entityNames.push({ name: alias, linkName: e.linkName }); // 别名也指向主实体文件
      }
    }
    // 按名称长度倒序，避免短名先匹配
    entityNames.sort((a, b) => b.name.length - a.name.length);

    // 写 L2 条目
    for (const mem of l2List) {
      const entityHits = findEntitiesInContent(mem.content, entityNames);
      // 去重：同一个实体可能多次出现，且别名和主名都匹配
      const seenLinkNames = new Set<string>();
      const uniqueHits = entityHits.filter((h) => {
        if (seenLinkNames.has(h.linkName)) return false;
        seenLinkNames.add(h.linkName);
        return true;
      });

      const md = buildL2Markdown(mem, ragIdToL2Id, idToSlug, uniqueHits);
      const fileName = `${l2LinkName(mem.id, idToSlug)}.md`;
      addNote(`${L2_DIR}/${fileName}`, md);
    }

    // 写实体条目（反向建立 实体 → L2 的链接）
    // 遍历每条 L2，扫 content 找实体，建立 实体名 → L2 id 列表 的映射
    const entityToL2Ids = new Map<string, string[]>();
    for (const mem of l2List) {
      const hits = findEntitiesInContent(mem.content, entityNames);
      for (const hit of hits) {
        const arr = entityToL2Ids.get(hit.linkName) ?? [];
        if (!arr.includes(mem.id)) arr.push(mem.id);
        entityToL2Ids.set(hit.linkName, arr);
      }
    }

    for (const e of entities) {
      const linkName = e.linkName;
      const linkedL2Ids = entityToL2Ids.get(linkName) ?? [];
      const md = buildEntityMarkdown(
        e.name,
        e.type,
        e.mentionCount,
        e.firstMentionedAt,
        e.lastMentionedAt,
        linkedL2Ids,
        idToSlug,
      );
      const fileName = `${linkName}.md`;
      addNote(`${ENTITY_DIR}/${fileName}`, md);
    }

    // 写回顾日志
    for (const log of reflectionLogs) {
      const md = buildReflectionMarkdown(log);
      const fileName = `${sanitizeFileName(log.id)}.md`;
      addNote(`${REFLECTION_DIR}/${fileName}`, md);
    }

    // 写冲突日志
    for (const log of conflictLogs) {
      const md = buildConflictMarkdown(log, idToSlug);
      const fileName = `${sanitizeFileName(log.id)}.md`;
      addNote(`${CONFLICT_DIR}/${fileName}`, md);
    }

    commitVaultExport(outputDir, notes);

    logger.info(LogTag.Cyrene, `[obsidian-export] exported ${notes.size} files to ${outputDir}`);

    return {
      ok: true,
      outputPath: outputDir,
      fileCount: notes.size,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error(LogTag.Cyrene, `[obsidian-export] failed: ${msg}`);
    return { ok: false, error: msg };
  }
}

// ── 绑定模式（单向同步 PMRS → Obsidian）──

export interface SyncResult {
  ok: boolean;
  vaultPath?: string;
  fileCount?: number;
  error?: string;
  skipped?: boolean; // 未绑定或未开启自动同步时跳过
}

/**
 * 同步到已绑定的 vault。
 * - 未绑定：返回 { ok: false, skipped: true }
 * - 已绑定：调用 exportMemoryToObsidianVault，更新 lastSyncAt
 */
export async function syncToBoundVault(): Promise<SyncResult> {
  const config = loadObsidianVaultConfig();
  if (!config.vaultPath) {
    return { ok: false, skipped: true, error: "未绑定 vault" };
  }

  const result = await exportMemoryToObsidianVault(config.vaultPath);
  if (result.ok) {
    saveObsidianVaultConfig({ lastSyncAt: Date.now() });
    return {
      ok: true,
      vaultPath: config.vaultPath,
      fileCount: result.fileCount,
    };
  }
  return { ok: false, error: result.error };
}

// ── 防抖自动同步 ──

let syncTimer: ReturnType<typeof setTimeout> | null = null;
const SYNC_DEBOUNCE_MS = 2000;

/**
 * 记忆写入后调用此函数。
 * 如果已绑定 vault 且开启 autoSync，防抖 2s 后触发同步。
 * 防抖：多次连续写入只触发一次同步。
 * 注意：回流（Obsidian→PMRS）期间会跳过，避免双向循环。
 * （主防御在 memory-store.save() 同步检查标志；此处为兜底。）
 */
export function notifyMemoryChanged(): void {
  if (isImportingMemory()) return; // 回流触发的写入，跳过反向同步
  if (!isVaultBound()) return;
  const config = loadObsidianVaultConfig();
  if (!config.autoSync) return;

  if (syncTimer) {
    clearTimeout(syncTimer);
  }
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncToBoundVault().then((r) => {
      if (r.ok) {
        logger.info(LogTag.Cyrene, `[obsidian-sync] auto-synced ${r.fileCount} files to ${r.vaultPath}`);
      } else if (!r.skipped) {
        logger.warn(LogTag.Cyrene, `[obsidian-sync] auto-sync failed: ${r.error}`);
      }
    });
  }, SYNC_DEBOUNCE_MS);
}
