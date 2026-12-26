import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationDatabase } from "./conversation-database";
import { importMoments, runMomentsCommand } from "./conversation-moments-repository";

const post = { id: "p1", text: "动态", createdAt: 1 };
const comment = { id: "c1", postId: "p1", author: "user", content: "评论", createdAt: 2 };
const reaction = { postId: "p1", actor: "user", type: "like", createdAt: 3 };
const legacy = { posts: [post], comments: [comment], reactions: [reaction] };

describe("旧动态迁移恢复", () => {
  let root: string;
  let db: ConversationDatabase;
  let file: string;
  const marker = () => db.db.prepare("SELECT version FROM schema_migrations WHERE version=105").get();
  const feed = () => runMomentsCommand(db, "moments.loadAll", []);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cyrene-moments-migrate-"));
    file = path.join(root, "moments.json");
    fs.writeFileSync(file, JSON.stringify(legacy));
    db = new ConversationDatabase(root);
  });

  afterEach(() => {
    db.db.close();
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("标记写入失败时回滚全部动态，重启后可完整迁移", () => {
    db.db.exec(`CREATE TRIGGER reject_105 BEFORE INSERT ON schema_migrations WHEN NEW.version=105
      BEGIN SELECT RAISE(ABORT,'injected marker failure'); END`);
    expect(() => importMoments(db)).toThrow("injected marker failure");
    expect(marker()).toBeUndefined();
    expect(feed()).toEqual({ posts: [], comments: [], reactions: [] });
    db.db.exec("DROP TRIGGER reject_105");
    db.db.close();
    db = new ConversationDatabase(root);
    importMoments(db);
    expect(feed()).toEqual(legacy);
    expect(marker()).toBeDefined();
  });

  it("恢复旧版已提交全部数据但缺少标记的数据库", () => {
    // 旧版对同一人的重复点赞只保存第一条。
    fs.writeFileSync(file, JSON.stringify({ ...legacy, reactions: [reaction, { ...reaction, createdAt: 8 }] }));
    runMomentsCommand(db, "moments.insertPost", [post, 1]);
    runMomentsCommand(db, "moments.insertComment", [comment]);
    runMomentsCommand(db, "moments.insertReaction", [reaction]);
    db.db.close();
    db = new ConversationDatabase(root);
    importMoments(db);
    expect(feed()).toEqual(legacy);
    expect(marker()).toBeDefined();
  });

  it("已存在同 ID 不同内容时保留数据库和旧文件，让其他数据库请求继续", () => {
    const old = { ...legacy, posts: [{ ...post, id: "to-roll-back" }, post] };
    fs.writeFileSync(file, JSON.stringify(old));
    const current = { ...post, text: "当前内容" };
    runMomentsCommand(db, "moments.insertPost", [current, 1]);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    importMoments(db);
    expect(warning).toHaveBeenCalled();
    expect(feed()).toEqual({ posts: [current], comments: [], reactions: [] });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(old);
    expect(marker()).toBeUndefined();
  });

  it("冲突后删除动态，重启重试时不恢复该动态及评论、点赞，其他记录仍能导入", () => {
    const other = { ...post, id: "p2" };
    fs.writeFileSync(file, JSON.stringify({ ...legacy, posts: [post, other] }));
    runMomentsCommand(db, "moments.insertPost", [{ ...post, text: "当前内容" }, 1]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    importMoments(db);
    expect(marker()).toBeUndefined();
    runMomentsCommand(db, "moments.deletePost", [post.id]);
    db.db.close();
    db = new ConversationDatabase(root);
    importMoments(db);
    expect(feed()).toEqual({ posts: [other], comments: [], reactions: [] });
    expect(marker()).toBeDefined();
    expect(db.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='legacy_moment_deletes'").get()).toBeUndefined();
  });

  it("读取失败期间取消的点赞在重启补迁后仍然取消", () => {
    runMomentsCommand(db, "moments.insertPost", [post, 1]);
    runMomentsCommand(db, "moments.insertReaction", [reaction]);
    fs.writeFileSync(file, "{");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    importMoments(db);
    runMomentsCommand(db, "moments.deleteReaction", [post.id, reaction.actor, "like"]);
    db.db.close();
    db = new ConversationDatabase(root);
    fs.writeFileSync(file, JSON.stringify(legacy));
    importMoments(db);
    expect(feed()).toEqual({ ...legacy, reactions: [] });
    expect(marker()).toBeDefined();
  });

  it("旧文件暂时无法读取时保留重试机会，期间新增的动态可以共存", () => {
    fs.unlinkSync(file);
    fs.mkdirSync(file);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    importMoments(db);
    expect(marker()).toBeUndefined();
    const current = { id: "new", text: "新的动态", createdAt: 4 };
    runMomentsCommand(db, "moments.insertPost", [current, 1]);
    fs.rmdirSync(file);
    fs.writeFileSync(file, JSON.stringify(legacy));
    importMoments(db);
    expect(feed()).toEqual({ ...legacy, posts: [post, current] });
    expect(marker()).toBeDefined();
  });
});
