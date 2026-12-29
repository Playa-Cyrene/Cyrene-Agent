import { beforeEach, expect, it, vi } from "vitest";
import { GmailService } from "../../email/gmail-service";
import type { GmailAuthService } from "../../email/gmail-auth-service";
import { registerGmailTools } from "./gmail-tools";
import type { ToolDefinition } from "./registry/tool-registry";
import type { ToolContext } from "./registry/tool-context";

const { drafts, tools, messages } = vi.hoisted(() => ({
  drafts: { get: vi.fn(), update: vi.fn(), send: vi.fn() },
  messages: { get: vi.fn() },
  tools: new Map<string, ToolDefinition>(),
}));
vi.mock("electron", () => ({ dialog: {} }));
vi.mock("../../user-choice", () => ({ requestUserChoice: vi.fn() }));
vi.mock("./email-tools", () => ({ getSmtpSenderIdentity: vi.fn() }));
vi.mock("./registry/tool-registry", () => ({
  toolRegistry: { register: (tool: ToolDefinition) => tools.set(tool.id, tool) },
}));
vi.mock("@googleapis/gmail", () => ({ gmail: () => ({ users: { drafts, messages } }) }));

const headers = [
  { name: "From", value: "alias@example.test" },
  { name: "Reply-To", value: "reply@example.test" },
  { name: "To", value: "to@example.test" },
  { name: "Cc", value: "copy@example.test" },
  { name: "Bcc", value: "private@example.test" },
  { name: "Subject", value: "Original" },
  { name: "In-Reply-To", value: "<message@example.test>" },
];
const body = "--X\r\nContent-Type: text/html\r\n\r\n<b>原文</b>\r\n--X\r\nContent-Disposition: attachment; filename=test.txt\r\n\r\nKEEP\r\n--X--\r\n";
const attachment = { partId: "1", filename: "test.txt", mimeType: "text/plain", body: { data: Buffer.from("KEEP").toString("base64url") } };
const payload = {
  headers, mimeType: "multipart/mixed",
  parts: [{ partId: "0", mimeType: "text/html", body: { data: Buffer.from("<b>原文</b>").toString("base64url") } }, attachment],
};
const raw = Buffer.from(headers.map(h => h.name + ": " + h.value).join("\r\n")
  .replace("Original", "Original\r\n continuation") + "\r\nContent-Type: multipart/mixed; boundary=X\r\n\r\n" + body).toString("base64url");

beforeEach(() => {
  vi.clearAllMocks();
  drafts.get.mockImplementation(({ format }) => ({ data: { id: "draft", message: {
    id: "message", threadId: "thread", ...(format === "raw" ? { raw } : { payload }),
  } } }));
  messages.get.mockResolvedValue({ data: { id: "message", payload } });
  drafts.update.mockResolvedValue({ data: { id: "draft" } });
  registerGmailTools(new GmailService({ getAuthorizedClient: vi.fn() } as unknown as GmailAuthService));
});

function update(patch: Record<string, unknown>) {
  return tools.get("gmail_manage_drafts")!.execute({ draftId: "draft", operation: "update", ...patch }, {} as ToolContext);
}

function outgoing() {
  expect(drafts.send).not.toHaveBeenCalled();
  expect(drafts.update).toHaveBeenCalledOnce();
  const { message } = drafts.update.mock.calls[0][0].requestBody;
  expect(message.threadId).toBe("thread");
  return Buffer.from(message.raw, "base64url").toString();
}

it("只修改折行主题，保留原收件人、发件别名、回复链和完整 MIME 正文", async () => {
  await update({ subject: "Replacement" });
  const mime = outgoing();
  expect(mime).toContain("Subject: Replacement");
  expect(mime).not.toMatch(/Original|continuation/);
  for (const h of headers.filter(h => h.name !== "Subject")) expect(mime).toContain(h.value);
  expect(mime).toContain("Content-Type: multipart/mixed; boundary=X");
  expect(mime.slice(mime.indexOf("\r\n\r\n") + 4)).toBe(body);
  expect(messages.get).not.toHaveBeenCalled();
});

it("允许带引号的邮箱本地部分", async () => {
  await update({ to: ['"john doe"@example.test'] });
  expect(outgoing()).toContain('To: <"john doe"@example.test>');
});

it("明确清空主题和抄送时保留省略的收件人及正文", async () => {
  await update({ subject: "", cc: [], bcc: ["next@example.test"] });
  const mime = outgoing();
  expect(mime).not.toMatch(/Original|continuation|copy@example.test|private@example.test/);
  expect(mime).toContain("Bcc: next@example.test");
  expect(mime).toContain("To: to@example.test");
  expect(mime.endsWith(body)).toBe(true);
});

it("只修改正文时保留原有信头和附件", async () => {
  await update({ bodyMarkdown: "Changed" });
  const mime = outgoing();
  for (const h of headers) expect(mime).toContain(h.value);
  expect(mime).toContain("Changed");
  expect(mime).toContain("test.txt");
  expect(mime).toContain(Buffer.from("KEEP").toString("base64"));
  expect(mime).not.toContain("boundary=X");
});

it("显式清空正文和附件时不删除收件人", async () => {
  await update({ bodyMarkdown: "", attachmentRefs: [] });
  const mime = outgoing();
  expect(mime).toContain("To: to@example.test");
  expect(mime).not.toMatch(/原文|test\.txt|KEEP/);
});

it.each([
  { ...attachment, headers: [{ name: "Content-ID", value: "<logo>" }] },
  { mimeType: "image/png", body: { attachmentId: "picture" } },
])("无法保留内嵌或无名附件时不覆盖草稿 %j", async part => {
  drafts.get.mockResolvedValueOnce({ data: { message: { id: "message", raw } } })
    .mockResolvedValueOnce({ data: { message: { id: "message", payload: {
      parts: [part],
    } } } });
  expect(await update({ bodyMarkdown: "Changed" })).toContain("无法原样保留");
  expect(drafts.update).not.toHaveBeenCalled();
});

it("原文与附件信息版本不一致时不覆盖草稿", async () => {
  drafts.get.mockResolvedValueOnce({ data: { id: "draft", message: { id: "older", raw } } });
  expect(await update({ bodyMarkdown: "Changed" })).toContain("草稿已更改");
  expect(drafts.update).not.toHaveBeenCalled();
});

it.each([{}, { to: null }, { to: ["Bob"] }, { cc: ["valid@example.test", "Bob"] },
  { cc: [1] }, { subject: null }, { attachmentRefs: [] }])(
  "拒绝会意外清空字段的请求 %j", async patch => {
    expect(await update(patch)).toContain("[错误]");
    expect(drafts.update).not.toHaveBeenCalled();
  },
);

it("Gmail 未提供完整原文时不替换草稿", async () => {
  drafts.get.mockResolvedValueOnce({ data: { id: "draft", message: { raw: "invalid" } } });
  expect(await update({ subject: "Changed" })).toContain("[错误]");
  expect(drafts.update).not.toHaveBeenCalled();
});
