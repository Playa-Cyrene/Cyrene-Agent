/**
 * 空间动态（moments）仓储（worker 侧）：moment_posts / moment_comments / moment_reactions 的全部 SQL。
 *
 * 设计：行级写入 + JSON 载荷。posts 的 seq 是稳定插入序——feed 排序在
 * createdAt 同毫秒时按 seq 倒序（与旧 JSON 数组序等价）。reactions 的
 * (post_id, actor, type) 主键就是"只能 insert/remove"的唯一性不变量。
 *
 * 校验、行为开关、反应任务幂等全部留在主进程 store（JS 读模型），
 * DB 只承担持久化与级联删除事务。旧 moments.json（v2）启动时一次性
 * 只读导入，源文件保留。
 */

import fs from "node:fs";
import path from "node:path";
import { ConversationDatabase } from "./conversation-database";
import { ConversationStoreError } from "./conversation-store-error";
import type { MomentComment, MomentPost, MomentReaction } from "../../shared/moments-types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

type LegacyMoments = { posts?: unknown; comments?: unknown; reactions?: unknown };

class LegacyMomentConflict extends Error {}

// 迁移等待重试期间，用户仍能删除动态或取消点赞。删除与标记必须同事务提交。
function ensurePendingDeletes(database: ConversationDatabase): void {
  database.db.exec("CREATE TABLE IF NOT EXISTS legacy_moment_deletes (entry_key TEXT PRIMARY KEY)");
}

function rememberPendingDelete(database: ConversationDatabase, key: string[]): void {
  if (database.db.prepare("SELECT version FROM schema_migrations WHERE version=105").get()) return;
  ensurePendingDeletes(database);
  database.db.prepare("INSERT OR IGNORE INTO legacy_moment_deletes(entry_key) VALUES(?)").run(JSON.stringify(key));
}

/** 旧版会在写迁移标记前提交整批动态，只有与旧内容一致的行才能当作已导入。 */
function alreadyImported(row: Record<string, unknown> | undefined, payload: string | number): boolean {
  if (!row) return false;
  if (row.payload !== payload) throw new LegacyMomentConflict();
  return true;
}

function importLegacyRows(database: ConversationDatabase, legacy: LegacyMoments): void {
  const db = database.db;
  ensurePendingDeletes(database);
  const deleted = new Set(db.prepare("SELECT entry_key FROM legacy_moment_deletes").all().map(row => row.entry_key));
  const deletedPost = (id: string) => deleted.has(JSON.stringify([id]));
  const findPost = db.prepare("SELECT post_json AS payload FROM moment_posts WHERE id=?");
  const insertPost = db.prepare("INSERT INTO moment_posts(id,seq,created_at,post_json) VALUES(?,?,?,?)");
  let seq = Number(db.prepare("SELECT COALESCE(MAX(seq),0) AS seq FROM moment_posts").get()!.seq);
  for (const post of Array.isArray(legacy.posts) ? legacy.posts : []) {
    if (!isRecord(post) || typeof post.id !== "string") continue;
    if (deletedPost(post.id)) continue;
    const payload = JSON.stringify(post);
    if (alreadyImported(findPost.get(post.id), payload)) continue;
    insertPost.run(post.id, ++seq, Number(post.createdAt) || 0, payload);
  }

  const findComment = db.prepare("SELECT comment_json AS payload FROM moment_comments WHERE id=?");
  const insertComment = db.prepare(`INSERT INTO moment_comments(id,post_id,author,reply_to,source_task_id,created_at,comment_json)
    VALUES(?,?,?,?,?,?,?)`);
  for (const comment of Array.isArray(legacy.comments) ? legacy.comments : []) {
    if (!isRecord(comment) || typeof comment.id !== "string" || typeof comment.postId !== "string") continue;
    if (deletedPost(comment.postId)) continue;
    const payload = JSON.stringify(comment);
    if (alreadyImported(findComment.get(comment.id), payload)) continue;
    insertComment.run(
      comment.id, comment.postId, String(comment.author ?? ""),
      typeof comment.replyTo === "string" ? comment.replyTo : null,
      typeof comment.sourceTaskId === "string" ? comment.sourceTaskId : null,
      Number(comment.createdAt) || 0, payload,
    );
  }

  const findReaction = db.prepare("SELECT created_at AS payload FROM moment_reactions WHERE post_id=? AND actor=? AND type='like'");
  const insertReaction = db.prepare("INSERT INTO moment_reactions(post_id,actor,type,created_at) VALUES(?,?,'like',?)");
  const seenLikes = new Set<string>();
  for (const reaction of Array.isArray(legacy.reactions) ? legacy.reactions : []) {
    if (!isRecord(reaction) || typeof reaction.postId !== "string" || typeof reaction.actor !== "string") continue;
    // 旧导入对源文件里的重复点赞只保留第一条。
    const key = JSON.stringify([reaction.postId, reaction.actor]);
    if (deletedPost(reaction.postId) || deleted.has(key) || seenLikes.has(key)) continue;
    seenLikes.add(key);
    const createdAt = Number(reaction.createdAt) || 0;
    if (alreadyImported(findReaction.get(reaction.postId, reaction.actor), createdAt)) continue;
    insertReaction.run(reaction.postId, reaction.actor, createdAt);
  }
}

export function importMoments(database: ConversationDatabase): void {
  const marked = database.db.prepare("SELECT version FROM schema_migrations WHERE version=105");
  if (marked.get()) return;

  const filePath = path.join(database.userDataRoot, "moments.json");
  let legacy: LegacyMoments | undefined;
  try {
    const candidate: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!isRecord(candidate) || Array.isArray(candidate)) throw new Error("旧动态文件格式无效");
    legacy = candidate;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("[conversation-store] 旧 moments.json 读取失败，下次启动重试:", error);
      return;
    }
  }

  try {
    database.transaction(() => {
      if (marked.get()) return;
      if (legacy) importLegacyRows(database, legacy);
      database.db.prepare("INSERT INTO schema_migrations VALUES(105)").run();
      database.db.exec("DROP TABLE IF EXISTS legacy_moment_deletes");
    });
  } catch (error) {
    if (!(error instanceof LegacyMomentConflict)) throw error;
    console.warn("[conversation-store] 旧动态与数据库存在同键不同内容，已回滚本次导入并保留 moments.json，下次启动重试");
  }
}

export function runMomentsCommand(database: ConversationDatabase, method: string, args: any[]): unknown {
  const db = database.db;
  if (method === "moments.loadAll") {
    const posts = (db.prepare("SELECT post_json FROM moment_posts ORDER BY created_at, seq").all() as Array<{ post_json: string }>)
      .map((row) => JSON.parse(row.post_json) as MomentPost);
    const comments = (db.prepare("SELECT comment_json FROM moment_comments ORDER BY created_at, id").all() as Array<{ comment_json: string }>)
      .map((row) => JSON.parse(row.comment_json) as MomentComment);
    const reactions = (db.prepare("SELECT post_id,actor,type,created_at FROM moment_reactions ORDER BY created_at").all() as Array<{
      post_id: string; actor: string; type: string; created_at: number;
    }>).map((row) => ({ postId: row.post_id, actor: row.actor, type: "like" as const, createdAt: row.created_at }));
    return { posts, comments, reactions };
  }
  if (method === "moments.nextSeq") {
    return Number((db.prepare("SELECT MAX(seq) AS max FROM moment_posts").get() as { max: number | null }).max ?? 0) + 1;
  }
  if (method === "moments.insertPost") {
    const post = args[0] as MomentPost;
    const seq = args[1] as number;
    return database.transaction(() => {
      db.prepare("INSERT INTO moment_posts(id,seq,created_at,post_json) VALUES(?,?,?,?)")
        .run(post.id, seq, post.createdAt, JSON.stringify(post));
      return null;
    });
  }
  if (method === "moments.deletePost") {
    const postId = args[0] as string;
    return database.transaction(() => {
      const removed = db.prepare("DELETE FROM moment_posts WHERE id=?").run(postId);
      if (removed.changes > 0) rememberPendingDelete(database, [postId]);
      db.prepare("DELETE FROM moment_comments WHERE post_id=?").run(postId);
      db.prepare("DELETE FROM moment_reactions WHERE post_id=?").run(postId);
      return null;
    });
  }
  if (method === "moments.insertComment") {
    const comment = args[0] as MomentComment;
    return database.transaction(() => {
      db.prepare(`INSERT INTO moment_comments(id,post_id,author,reply_to,source_task_id,created_at,comment_json)
   VALUES(?,?,?,?,?,?,?)`).run(
        comment.id, comment.postId, comment.author,
        comment.replyTo ?? null, comment.sourceTaskId ?? null,
        comment.createdAt, JSON.stringify(comment),
      );
      return null;
    });
  }
  if (method === "moments.insertReaction") {
    const reaction = args[0] as MomentReaction;
    return database.transaction(() => {
      db.prepare("INSERT INTO moment_reactions(post_id,actor,type,created_at) VALUES(?,?,?,?)")
        .run(reaction.postId, reaction.actor, reaction.type, reaction.createdAt);
      return null;
    });
  }
  if (method === "moments.deleteReaction") {
    const [postId, actor, type] = args as [string, string, string];
    return database.transaction(() => {
      const removed = db.prepare("DELETE FROM moment_reactions WHERE post_id=? AND actor=? AND type=?").run(postId, actor, type);
      if (type === "like" && removed.changes > 0) rememberPendingDelete(database, [postId, actor]);
      return null;
    });
  }
  throw new ConversationStoreError("CONVERSATION_DATABASE_UNKNOWN_COMMAND");
}
