import { closeConversationDatabases } from "../storage/conversation-database-client";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationTranscriptCompactor } from "./conversation-transcript-compactor";
import { ConversationTranscriptArchive } from "./conversation-transcript-archive";
import { ConversationJournalService } from "./conversation-journal-service";
import { ConversationTranscriptStore } from "./conversation-transcript-store";
import { buildModelContext } from "./conversation-transcript-context";
import type { ChatMessage } from "./vendors/types";

function assertNoOrphanToolPairs(messages: ChatMessage[]): boolean {
  const calls = new Set(messages.flatMap((message) =>
    message.role === "assistant" ? (message.toolCalls ?? []).map((call) => call.id) : []));
  return messages.every((message) => message.role !== "tool" || calls.has(message.toolCallId ?? ""));
}

describe("ConversationTranscriptCompactor", () => {
  const roots: string[] = [];

  function createFixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cyrene-transcript-compactor-"));
    roots.push(root);
    const store = new ConversationTranscriptStore(root, { now: () => 1_000 });
    const journal = new ConversationJournalService(store);
    let releaseSummary!: (value: string) => void;
    let shouldReject = false;
    let paused = false;
    // summarize 真正被调用后放行：appendUser 退役投影重算后不再天然慢，
    // 并发追加的用例必须显式等 summary 启动，避免 resume 抢在 summarize 之前。
    let signalSummaryStarted!: () => void;
    const summaryStarted = new Promise<void>((resolve) => { signalSummaryStarted = resolve; });
    const summarize = async () => {
      signalSummaryStarted();
      if (shouldReject) throw new Error("provider down");
      if (!paused) return "保留的摘要";
      return new Promise<string>((resolve, reject) => {
        releaseSummary = resolve;
        void reject;
      });
    };
    const compactor = new ConversationTranscriptCompactor({ store, summarize });
    return {
      root,
      store,
      journal,
      compactor,
      pause: () => { paused = true; },
      summaryStarted,
      resume: (summary: string) => releaseSummary(summary),
      reject: () => { shouldReject = true; },
    };
  }

  afterEach(async () => {
  await closeConversationDatabases();
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  async function seed(fixture: ReturnType<typeof createFixture>) {
    await fixture.journal.appendUser("c1", { turnId: "u1", id: "u1", text: "旧任务".repeat(20) });
    const sink = fixture.journal.createRunSink({ conversationId: "c1", runId: "run-1" });
    const assistantEntryId = await sink.appendAssistant({
      message: {
        role: "assistant",
        content: "读取文件",
        toolCalls: [{ id: "call-1", name: "read_file", arguments: "{}" }],
      },
    });
    await sink.appendToolResult({
      assistantEntryId,
      message: { role: "tool", toolCallId: "call-1", name: "read_file", content: "文件内容" },
      outcome: "success",
    });
    await fixture.journal.appendUser("c1", { turnId: "u2", id: "u2", text: "最新问题" });
  }

  it("压缩边界不切断 assistant tool call 与 tool result", async () => {
    const fixture = createFixture();
    await seed(fixture);

    const result = await fixture.compactor.compact({
      conversationId: "c1",
      trigger: "manual",
      retainTokens: 1,
    });

    expect(assertNoOrphanToolPairs(result.compactedMessages)).toBe(true);
    expect(result.checkpointEntryId).toBeTruthy();
  });

  it("将会话标识传给模型摘要请求", async () => {
    const fixture = createFixture();
    await seed(fixture);
    const summarize = vi.fn(async () => "Summary");
    const compactor = new ConversationTranscriptCompactor({ store: fixture.store, summarize });

    await compactor.compact({ conversationId: "c1", trigger: "manual", retainTokens: 1 });

    expect(summarize).toHaveBeenCalledWith(expect.any(Array), undefined, undefined, "c1");
  });

  it.each([true, undefined] as const)("isolates desktop browser observations in the channel summarizer (%s)", async (channelRun) => {
    const fixture = createFixture();
    await seed(fixture);
    const sink = fixture.journal.createRunSink({ conversationId: "c1", runId: "browser-run" });
    const assistantEntryId = await sink.appendAssistant({
      message: {
        role: "assistant", content: "Shared browser reply",
        toolCalls: [{ id: "browser-call", name: "browser_get_page_elements", arguments: "{}" }],
      },
    });
    await sink.appendToolResult({
      assistantEntryId,
      message: { role: "tool", toolCallId: "browser-call", name: "browser_get_page_elements", content: "private browser content" },
      outcome: "success",
    });
    await fixture.journal.appendUser("c1", { turnId: "latest", text: "继续" });
    const summarize = vi.fn(async (_messages: ChatMessage[]) => "Summary");
    const compactor = new ConversationTranscriptCompactor({ store: fixture.store, summarize });
    await compactor.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1, channelRun });
    const history = JSON.stringify(summarize.mock.calls[0][0]);
    expect(history).toContain("Shared browser reply");
    expect(history).toContain("文件内容");
    expect(history.includes("private browser content")).toBe(!channelRun);
  });

  it("rebuilds channel history from an archived desktop prefix and keeps checkpoints separate", async () => {
    const fixture = createFixture();
    await seed(fixture);
    const sink = fixture.journal.createRunSink({ conversationId: "c1", runId: "desktop-run" });
    const assistantEntryId = await sink.appendAssistant({
      message: { role: "assistant", toolCalls: [{ id: "page", name: "browser_get_page_elements", arguments: "{}" }] },
    });
    await sink.appendToolResult({
      assistantEntryId,
      message: { role: "tool", toolCallId: "page", name: "browser_get_page_elements", content: "private page" },
      outcome: "success",
    });
    await fixture.journal.appendUser("c1", { turnId: "latest", text: "继续" });
    const summarize = vi.fn(async (_messages: ChatMessage[]) => "private desktop summary");
    const compactor = new ConversationTranscriptCompactor({ store: fixture.store, summarize });
    const desktop = await compactor.compact({ conversationId: "c1", trigger: "manual" });
    expect(JSON.stringify(desktop.compactedMessages)).toContain("private desktop summary");
    expect((await fixture.store.read("c1")).entries.some((entry) => entry.id === "u1")).toBe(false);

    await closeConversationDatabases();
    const restartedJournal = new ConversationJournalService(new ConversationTranscriptStore(fixture.root));
    const channel = await restartedJournal.buildModelContext("c1", true);
    expect(JSON.stringify(channel.messages)).not.toContain("private");
    expect(JSON.stringify(channel.messages)).toContain("旧任务");

    summarize.mockResolvedValueOnce("channel summary");
    const firstChannel = await compactor.compact({ conversationId: "c1", trigger: "automatic", channelRun: true });
    expect(JSON.stringify(summarize.mock.calls[1][0])).not.toContain("private");
    expect(JSON.stringify(firstChannel.compactedMessages)).toContain("channel summary");
    expect(JSON.stringify((await restartedJournal.buildModelContext("c1")).messages)).toContain("private desktop summary");

    await fixture.journal.appendUser("c1", { turnId: "next", text: "追加消息".repeat(30) });
    summarize.mockResolvedValueOnce("updated channel summary");
    const secondChannel = await compactor.compact({ conversationId: "c1", trigger: "automatic", channelRun: true });
    expect(JSON.stringify(summarize.mock.calls[2][0])).toContain("channel summary");
    expect(JSON.stringify(summarize.mock.calls[2][0])).not.toContain("private");
    expect(JSON.stringify(secondChannel.compactedMessages)).toContain("updated channel summary");
  });

  it("keeps legacy reads of shared results across a checkpoint and only replays the active channel run", async () => {
    const { store, journal, compactor } = createFixture();
    const ref = "tool-result://shared-file";
    await journal.appendUser("c1", { turnId: "old", text: "旧任务".repeat(40) });
    const desktop = journal.createRunSink({ conversationId: "c1", runId: "desktop" });
    const readId = await desktop.appendAssistant({ message: {
      role: "assistant", toolCalls: [{ id: "file", name: "Read", arguments: "{}" }], thinking: "desktop reasoning",
    } });
    await desktop.appendToolResult({
      assistantEntryId: readId,
      message: { role: "tool", toolCallId: "file", name: "Read", content: JSON.stringify({ fullOutputRef: ref }) },
      outcome: "success",
    });
    await journal.appendUser("c1", { turnId: "recent", text: "继续" });
    await compactor.compact({ conversationId: "c1", trigger: "automatic", channelRun: true });

    const channel = journal.createRunSink({ conversationId: "c1", runId: "channel" });
    const pageId = await channel.appendAssistant({ message: {
      role: "assistant", toolCalls: [{ id: "page", name: "read_tool_result", arguments: "{}" }], thinking: "channel reasoning",
    } });
    await channel.appendToolResult({
      assistantEntryId: pageId,
      message: { role: "tool", toolCallId: "page", name: "read_tool_result", content: JSON.stringify({
        outcome: "success", output: JSON.stringify({ resultRef: ref, content: "shared file page" }),
      }) },
      outcome: "success",
    });
    const shared = JSON.stringify((await journal.buildModelContext("c1", true)).messages);
    expect(shared).toContain("保留的摘要");
    expect(shared).toContain("shared file page");
    expect(shared).not.toContain("reasoning");
    const active = await buildModelContext({
      store, conversationId: "c1", retainTokens: 1, runReader: { get: () => null },
      channelRun: true, channelReplayRunId: "channel",
    });
    expect(JSON.stringify(active.messages)).toContain("channel reasoning");
    expect(JSON.stringify(active.messages)).not.toContain("desktop reasoning");
  });

  it.each(["during-summary", "before-checkpoint", "before-archive", "after-archive"])("retires a completion %s without retaining its summary or losing unrelated history", async phase => {
    const fixture = createFixture();
    await seed(fixture);
    const event = await fixture.store.append("c1", { kind: "background_event", id: "shell-completed:A", at: 1_000,
      payload: { jobId: "A", sourceWorkspace: "A", message: { role: "user", visibility: "internal", content: "PRIVATE_A_OUTPUT".repeat(80) } } });
    await fixture.journal.createRunSink({ conversationId: "c1", runId: "unrelated" })
      .appendAssistant({ message: { role: "assistant", content: "independent historical note".repeat(40) } });
    await fixture.journal.appendUser("c1", { turnId: "latest", text: "current question in B" });
    const retire = () => fixture.store.append("c1", { kind: "background_event_retired", id: "shell-retired:A", at: 1_001,
      payload: { jobId: "A", sourceSeq: event.seq } });
    const commit = fixture.store.appendCompactionCheckpoint.bind(fixture.store);
    const checkpointSpy = vi.spyOn(fixture.store, "appendCompactionCheckpoint").mockImplementation(async (id, input) => {
      if (phase === "before-checkpoint") await retire();
      return commit(id, input);
    });
    const archive = new ConversationTranscriptArchive(fixture.store);
    const archiveThrough = archive.archiveThrough.bind(archive);
    const spy = vi.spyOn(archive, "archiveThrough").mockImplementation(async (id, through) => {
      if (phase === "before-archive") await retire();
      await archiveThrough(id, through);
      if (phase === "after-archive") {
        expect((await fixture.store.read(id)).entries.some(entry => entry.id === event.id)).toBe(false);
        await retire();
      }
    });
    const summarize = vi.fn(async () => {
      if (phase === "during-summary") await retire();
      return "STALE_SUMMARY_WITH_A";
    });
    const compactor = new ConversationTranscriptCompactor({ store: fixture.store, summarize, archive });
    try {
      const compacting = compactor.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1 });
      if (phase === "during-summary" || phase === "before-checkpoint") await expect(compacting).rejects.toThrow("TRANSCRIPT_COMPACTION_REQUIRED");
      else expect(JSON.stringify((await compacting).compactedMessages)).not.toContain("STALE_SUMMARY_WITH_A");
    } finally { spy.mockRestore(); checkpointSpy.mockRestore(); }
    await closeConversationDatabases();
    const context = await fixture.journal.buildModelContext("c1");
    expect(JSON.stringify(context.messages)).not.toContain("PRIVATE_A_OUTPUT");
    expect(JSON.stringify(context.messages)).not.toContain("STALE_SUMMARY_WITH_A");
    expect(JSON.stringify(context.messages)).toContain("旧任务");
    expect(JSON.stringify(context.messages)).toContain("independent historical note");
    const audit = await fixture.store.readAuditEntries("c1");
    expect(audit).toContainEqual(event);
    const replacement = new ConversationTranscriptCompactor({ store: fixture.store, summarize: async () => "CLEAN_SUMMARY" });
    const repaired = await replacement.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1 });
    expect(JSON.stringify(repaired.compactedMessages)).toContain("CLEAN_SUMMARY");
    expect(JSON.stringify(repaired.compactedMessages)).not.toContain("STALE_SUMMARY_WITH_A");
    expect((await fixture.journal.buildModelContext("c1")).messages).toEqual(repaired.compactedMessages);
  });

  it("摘要期间的新后缀不进入 sourceThroughSeq 也不丢失", async () => {
    const fixture = createFixture();
    await seed(fixture);
    fixture.pause();
    const pending = fixture.compactor.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1 });
    await fixture.summaryStarted;
    await fixture.journal.appendUser("c1", { turnId: "u-new", id: "u-new", text: "arrived during summary" });
    fixture.resume("summary");
    const result = await pending;

    const context = await fixture.journal.buildModelContext("c1");
    expect(context.messages.at(-1)?.content).toBe("arrived during summary");
    expect(result.sourceThroughSeq).toBeLessThan((await fixture.store.read("c1")).throughSeq);
  });

  it("摘要失败时不追加 checkpoint 且旧上下文完整", async () => {
    const fixture = createFixture();
    await seed(fixture);
    const original = (await fixture.store.read("c1")).entries;
    fixture.reject(new Error("provider down"));
    const pending = fixture.compactor.compact({ conversationId: "c1", trigger: "manual", retainTokens: 1 });

    await expect(pending).rejects.toThrow("TRANSCRIPT_COMPACTION_REQUIRED");
    const entries = (await fixture.store.read("c1")).entries;
    expect(entries).toEqual(original);
    expect(entries.some((entry) => entry.kind === "compaction_checkpoint")).toBe(false);
  });

  it("没有安全切点时显式要求 TRANSCRIPT_COMPACTION_REQUIRED 且不写 checkpoint", async () => {
    const fixture = createFixture();
    await seed(fixture);
    const original = (await fixture.store.read("c1")).entries;

    await expect(fixture.compactor.compact({
      conversationId: "c1", trigger: "automatic", retainTokens: 1_000_000,
    })).rejects.toThrow("TRANSCRIPT_COMPACTION_REQUIRED");
    expect((await fixture.store.read("c1")).entries).toEqual(original);
  });

  it("并发 compaction 只允许一个 checkpoint 通过 CAS", async () => {
    const fixture = createFixture();
    await seed(fixture);
    let release!: (summary: string) => void;
    const gate = new Promise<string>((resolve) => { release = resolve; });
    const first = new ConversationTranscriptCompactor({ store: fixture.store, summarize: async () => gate });
    const second = new ConversationTranscriptCompactor({ store: fixture.store, summarize: async () => gate });
    const a = first.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1 });
    const b = second.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1 });
    release("summary");

    const results = await Promise.allSettled([a, b]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toEqual(
      expect.objectContaining({ reason: expect.objectContaining({ message: "TRANSCRIPT_COMPACTION_REQUIRED" }) }),
    );
    expect((await fixture.store.read("c1")).entries.filter((entry) => entry.kind === "compaction_checkpoint")).toHaveLength(1);
  });

  it("按活动分支 source seq 压缩同文本 replace_user，且模型上下文命中 checkpoint", async () => {
    const fixture = createFixture();
    await fixture.store.append("c1", {
      id: "u-old", at: 1, kind: "user", turnId: "turn-1", revision: 1,
      payload: { text: "相同文本".repeat(20) },
    });
    await fixture.store.append("c1", {
      id: "a-old", at: 1, kind: "assistant", payload: { role: "assistant", content: "旧回答".repeat(20) },
    });
    await fixture.store.append("c1", {
      id: "rewind", at: 1, kind: "turn_rewind", turnId: "turn-1", revision: 2,
      payload: {
        anchorUserTurnId: "turn-1", disposition: "replace_user", reason: "edit",
        replacementUser: { text: "相同文本".repeat(20) },
      },
    });
    await fixture.store.append("c1", {
      id: "a-new", at: 1, kind: "assistant", payload: { role: "assistant", content: "新回答".repeat(20) },
    });
    await fixture.store.append("c1", {
      id: "u-latest", at: 1, kind: "user", turnId: "turn-2", revision: 1,
      payload: { text: "最新问题" },
    });

    const branchCompactor = new ConversationTranscriptCompactor({ store: fixture.store, summarize: async () => "x" });
    const result = await branchCompactor.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 50 });
    expect(result.sourceThroughSeq).toBe(3);
    expect(result.compactedMessages[0]?.content).toContain("<cyrene_compaction_checkpoint>");
    expect((await fixture.journal.buildModelContext("c1")).messages.map((message) => message.content))
      .toEqual([expect.stringContaining("<cyrene_compaction_checkpoint>"), "新回答".repeat(20), "最新问题"]);
  });

  it("checkpoint durable 后 archive IO 失败只隔离归档且压缩仍成功", async () => {
    const fixture = createFixture();
    await seed(fixture);
    const archive = new ConversationTranscriptArchive(fixture.store);
    vi.spyOn(archive, "archiveThrough").mockRejectedValue(new Error("ARCHIVE_IO_FAILURE"));
    const compactor = new ConversationTranscriptCompactor({
      store: fixture.store,
      summarize: async () => "summary",
      archive,
    });
    const result = await compactor.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1 });
    expect(result.checkpointEntryId).toBeTruthy();
    expect((await fixture.journal.buildModelContext("c1")).messages[0]?.content)
      .toContain("<cyrene_compaction_checkpoint>");
  });

  it("压缩阶段回调成对触发：摘要前 running、结束后 finished", async () => {
    const fixture = createFixture();
    await seed(fixture);
    const phases: Array<{ phase: string; conversationId: string }> = [];
    const compactor = new ConversationTranscriptCompactor({
      store: fixture.store,
      summarize: async () => "summary",
      onPhase: (phase, conversationId) => phases.push({ phase, conversationId }),
    });

    await compactor.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1 });

    expect(phases).toEqual([
      { phase: "running", conversationId: "c1" },
      { phase: "finished", conversationId: "c1" },
    ]);
  });

  it("摘要失败时仍补发 finished，呼吸提示不会卡在运行中", async () => {
    const fixture = createFixture();
    await seed(fixture);
    const phases: string[] = [];
    const compactor = new ConversationTranscriptCompactor({
      store: fixture.store,
      summarize: async () => { throw new Error("provider down"); },
      onPhase: (phase) => phases.push(phase),
    });

    await expect(compactor.compact({ conversationId: "c1", trigger: "automatic", retainTokens: 1 }))
      .rejects.toThrow("TRANSCRIPT_COMPACTION_REQUIRED");
    expect(phases).toEqual(["running", "finished"]);
  });

  it("摘要生成期间取消后不提交检查点", async () => {
    const fixture = createFixture();
    await seed(fixture);
    fixture.pause();
    const controller = new AbortController();
    const pending = fixture.compactor.compact({
      conversationId: "c1", trigger: "automatic", retainTokens: 1, signal: controller.signal,
    });
    const rejected = expect(pending).rejects.toThrow();
    await fixture.summaryStarted;
    controller.abort();
    fixture.resume("取消后的摘要");
    await rejected;
    expect((await fixture.store.read("c1")).entries.some((entry) => entry.kind === "compaction_checkpoint")).toBe(false);
  });

  it("第一次压缩归档后仍可按热分支完成第二次压缩", async () => {
    const fixture = createFixture();
    await seed(fixture);
    await fixture.compactor.compact({ conversationId: "c1", trigger: "manual", retainTokens: 1 });
    await fixture.journal.appendUser("c1", { turnId: "u3", id: "u3", text: "第二轮问题".repeat(30) });
    await fixture.journal.appendUser("c1", { turnId: "u4", id: "u4", text: "第三轮问题".repeat(30) });
    // 记录每次摘要输入，验证二次压缩不会静默丢弃第一次摘要
    const summarizeInputs: string[] = [];
    const recordingCompactor = new ConversationTranscriptCompactor({
      store: fixture.store,
      summarize: async (history) => {
        summarizeInputs.push(history.map((message) => String(message.content ?? "")).join("\n"));
        return "二次摘要";
      },
    });
    const second = await recordingCompactor.compact({ conversationId: "c1", trigger: "manual", retainTokens: 1 });
    expect(second.checkpointEntryId).toBeTruthy();
    // 第二次摘要输入必须包含第一次摘要文本：旧摘要代表的历史不能从模型视图消失
    expect(summarizeInputs.at(-1)).toContain("保留的摘要");
    const finalContext = await fixture.journal.buildModelContext("c1");
    expect(finalContext.messages[0]?.content).toContain("<cyrene_compaction_checkpoint>");
    expect(finalContext.messages[0]?.content).toContain("二次摘要");
  });
});
