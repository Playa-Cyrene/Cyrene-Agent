// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import i18next from "i18next";
import type { MailDraftCardData } from "../../../../../shared/mail-draft-card";
import { MailDraftCard } from "./MailDraftCard";

vi.mock("./ChatMessageList", () => ({ MarkdownContent: ({ content }: { content: string }) => content }));

it("取消编辑只还原本次编辑前的附件和正文，不会把先前移除的文件发出去", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false, addListener() {}, removeListener() {} }));
  await i18next.changeLanguage("zh-CN");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const old = { id: "local:old", name: "old.txt", mimeType: "text/plain", size: 3 };
  const replacement = { ...old, id: "local:new", name: "replacement.txt" };
  const draft: MailDraftCardData = {
    id: "smtp-draft", provider: "smtp", from: "from@example.test", to: ["to@example.test"],
    cc: [], bcc: [], subject: "标题", bodyMarkdown: "正文", status: "draft", attachments: [old],
  };
  const send = vi.fn().mockResolvedValue({ ok: true, status: "sent" });
  vi.stubGlobal("mailDrafts", { send, pickAttachments: async () => ({ ok: true, attachments: [replacement] }) });
  const action = (text: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("footer button")]
    .find(button => button.textContent?.replace(/\s/g, "") === text)!.click());
  const remove = () => act(async () => host.querySelector<HTMLButtonElement>(".cy-mail-draft__attachments button")!.click());
  try {
    await act(async () => root.render(<MailDraftCard card={draft} messageId="m1" />));
    await remove();
    await action("添加附件");
    await act(async () => root.render(<MailDraftCard card={structuredClone(draft)} messageId="m1" />));
    expect(host.textContent).toContain("replacement.txt");
    await action("编辑");
    await remove();
    await act(async () => {
      const body = host.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(body, "取消的改动");
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => root.render(<MailDraftCard card={structuredClone(draft)} messageId="m1" />));
    expect(host.querySelector("textarea")?.value).toBe("取消的改动");
    expect(host.querySelector(".cy-mail-draft__attachments")).toBeNull();
    await action("取消");
    expect(host.textContent).not.toContain("old.txt");
    expect(host.textContent).toContain("replacement.txt");
    expect(send).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>("footer .ant-btn-primary")!.click());
    expect(send).toHaveBeenCalledExactlyOnceWith({ ...draft, attachments: [replacement] });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
