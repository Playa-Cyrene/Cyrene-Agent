import { reduceTranscriptProjection } from "../orchestrator/conversation-transcript-projection";
import type { ProjectionPage } from "../orchestrator/conversation-journal-service";
import type { ConversationDatabase } from "./conversation-database";

function pageResult(messages: ProjectionPage["messages"], messageCount: number, start: number): ProjectionPage {
  return { messages, messageCount, hasMore: start > 0, nextBefore: start > 0 ? start : null };
}

export function readConversationPage(
  database: ConversationDatabase, id: string, before: number | null, limit: number,
): ProjectionPage {
  const db = database.db;
  const safeBefore = before == null ? null : Math.max(0, Math.trunc(before) || 0);
  const safeLimit = Math.max(1, Math.min(Math.floor(limit) || 1, 200));
  // 一条语句同时读取游标、计数和内容。复合主键只访问本页的位置区间。
  const rows = db.prepare(`
    WITH page AS (
      SELECT p.message_count, MIN(p.message_count, COALESCE(?, p.message_count)) AS page_end
      FROM conversation_page_index p JOIN conversations c ON c.id=p.conversation_id
      WHERE c.id=? AND p.through_seq=c.max_seq
    )
    SELECT page.*, m.message_json FROM page LEFT JOIN conversation_page_messages m
      ON m.conversation_id=? AND m.position>=MAX(0,page.page_end-?) AND m.position<page.page_end
    ORDER BY m.position`).all(safeBefore, id, id, safeLimit);
  if (rows.length) {
    const count = Number(rows[0].message_count);
    const end = Number(rows[0].page_end);
    const start = Math.max(0, end - safeLimit);
    if (end === start) return pageResult([], count, start);
    if (rows.length === end - start && rows[0].message_json !== null) {
      try {
        return pageResult(rows.map(row => JSON.parse(row.message_json as string)), count, start);
      } catch { /* 可重建的分页内容损坏时回到权威日志。 */ }
    }
  }

  // 首次分页或日志有新事实时才重建。使用完整审计投影以保留归档、撤回和展示补丁的语义。
  let fallback: ProjectionPage | undefined;
  try {
    return database.transaction(() => {
      const projection = reduceTranscriptProjection(database.entries(id, true));
      const messageCount = projection.messages.length;
      const end = Math.min(safeBefore ?? messageCount, messageCount);
      const start = Math.max(0, end - safeLimit);
      fallback = pageResult(projection.messages.slice(start, end), messageCount, start);
      db.prepare(`INSERT INTO conversation_page_index(conversation_id,through_seq,message_count) VALUES(?,?,?) ON CONFLICT(conversation_id)
        DO UPDATE SET through_seq=excluded.through_seq,message_count=excluded.message_count`)
        .run(id, projection.throughSeq, messageCount);
      db.prepare("DELETE FROM conversation_page_messages WHERE conversation_id=? AND position>=?").run(id, messageCount);
      const write = db.prepare(`INSERT INTO conversation_page_messages(conversation_id,position,message_json) VALUES(?,?,?) ON CONFLICT(conversation_id,position)
        DO UPDATE SET message_json=excluded.message_json WHERE message_json<>excluded.message_json`);
      projection.messages.forEach((message, position) => write.run(id, position, JSON.stringify(message)));
      return fallback;
    });
  } catch (error) {
    if (!fallback || database.isRetired) throw error;
    // 派生索引写入失败仍可返回本次读到的权威消息，下次分页会重试。
    console.warn("[conversation-storage] failed to cache transcript page index", error);
    return fallback;
  }
}