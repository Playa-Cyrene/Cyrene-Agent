import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConversationDatabase } from "./conversation-database";
import { readConversationPage } from "./conversation-projection-pages";

let root: string;
let database: ConversationDatabase;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "cyrene-page-index-"));
  database = new ConversationDatabase(root);
});
afterEach(() => {
  database.close();
  fs.rmSync(root, { recursive: true, force: true });
});

function append(n: number) {
  database.append("chat", { id: `user-${n}`, turnId: `turn-${n}`, at: n, kind: "user", revision: 1, payload: { text: String(n) } });
}

it("reads the audit once for 400 messages and reuses the page index after restarting", () => {
  database.transaction(() => {
    for (let n = 1; n <= 400; n++) append(n);
  });
  const scan = vi.spyOn(database, "entries");
  const first = readConversationPage(database, "chat", null, 100);
  expect(first.messages[0].content).toBe("301");
  expect(first.nextBefore).toBe(300);
  for (const before of [300, 200, 100]) {
    const page = readConversationPage(database, "chat", before, 100);
    expect(page.messages).toHaveLength(100);
    expect(page.messages[0].content).toBe(String(before - 99));
  }
  expect(scan).toHaveBeenCalledTimes(1);

  database.close();
  database = new ConversationDatabase(root);
  const afterRestart = vi.spyOn(database, "entries");
  expect(readConversationPage(database, "chat", 2, 2).messages.map(m => m.content)).toEqual(["1", "2"]);
  expect(afterRestart).not.toHaveBeenCalled();

  database.db.prepare("UPDATE conversation_page_messages SET message_json='{' WHERE position=0").run();
  expect(readConversationPage(database, "chat", 1, 1).messages[0].content).toBe("1");
  expect(afterRestart).toHaveBeenCalledTimes(1);
});

it("serves canonical messages when saving the index fails, then retries", () => {
  append(1);
  database.db.exec(`CREATE TRIGGER fail_cache BEFORE INSERT ON conversation_page_messages
    BEGIN SELECT RAISE(ABORT,'CACHE_WRITE_FAILED'); END`);
  expect(readConversationPage(database, "chat", null, 1).messages[0].content).toBe("1");
  expect(database.db.prepare("SELECT * FROM conversation_page_index").all()).toEqual([]);
  database.db.exec("DROP TRIGGER fail_cache");
  const scan = vi.spyOn(database, "entries");
  readConversationPage(database, "chat", null, 1);
  readConversationPage(database, "chat", null, 1);
  expect(scan).toHaveBeenCalledTimes(1);
});
