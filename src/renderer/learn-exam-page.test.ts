// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LearnExamAnswerValue, LearnExamView } from "../shared/learn-exam";
import { LearnExamPanel } from "./react/features/chat/components/LearnExamPanel";

const exam: LearnExamView = {
  examId: "exam-123e4567-e89b-12d3-a456-426614174000",
  conversationId: "conversation-a",
  title: "极限基础测试",
  subject: "数学",
  durationMinutes: 40,
  totalPoints: 10,
  questions: [{
    id: "q1", type: "single_choice", prompt: "当 x 趋近于 0 时，哪个是无穷小量？", points: 10,
    learningObjective: "极限", options: [{ id: "a", label: "1/x" }, { id: "b", label: "x" }],
  }],
  answers: {}, activeQuestionId: "q1", flaggedQuestionIds: [], status: "draft", createdAt: 1, updatedAt: 1,
};

const fillBlankExam: LearnExamView = {
  ...exam,
  questions: [{ ...exam.questions[0], type: "fill_blank", blankCount: 3 }],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("LearnExamPanel page workflow", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  function renderExam(onAnswerChange: (id: string, value: LearnExamAnswerValue | null) => Promise<boolean>, onSubmit: () => void, view = exam) {
    return act(async () => {
      root.render(createElement(LearnExamPanel, { exam: view, onAnswerChange, onNavigationChange: vi.fn(), onSubmit, onRetry: vi.fn() }));
    });
  }

  const option = (index: number) => host.querySelectorAll<HTMLInputElement>('input[type="radio"]')[index]!;
  const nextOrSubmit = () => host.querySelector<HTMLButtonElement>(".learn-exam-panel__footer .is-primary")!;
  const confirm = () => host.querySelector<HTMLButtonElement>(".learn-exam-panel__modal .is-primary")!;
  const click = (element: HTMLElement) => act(async () => element.click());
  const typeText = (input: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const autosave = () => act(async () => { await vi.advanceTimersByTimeAsync(450); });

  it("renders a single-question exam and flushes the latest answer before submission", async () => {
    const order: string[] = [];
    const saveAnswer = vi.fn(async (questionId: string, answer: LearnExamAnswerValue | null) => {
      order.push(`save:${questionId}:${answer?.value ?? ""}`);
      return true;
    });
    const submitted = deferred<void>();
    const submit = vi.fn(() => { order.push("submit"); return submitted.promise; });

    await renderExam(saveAnswer, submit);
    expect(host.textContent).toContain("第 1 题 / 共 1 题");

    await click(option(1));
    await click(nextOrSubmit());
    await click(confirm());

    expect(saveAnswer).toHaveBeenCalledWith("q1", { value: "b" });
    expect(order).toEqual(["save:q1:b", "submit"]);
    expect(submit).toHaveBeenCalledOnce();
    expect(nextOrSubmit().disabled).toBe(true);
    expect(option(0).disabled).toBe(true);
    await act(async () => submitted.resolve());
  });

  it("retries a failed autosave on every confirmation until it succeeds", async () => {
    const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
    const submit = vi.fn();
    await renderExam(save, submit);
    await click(option(1));
    await autosave();
    expect(host.textContent).toContain("答案保存失败");

    await click(nextOrSubmit());
    await click(confirm());
    expect(submit).not.toHaveBeenCalled();
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("答案保存失败");
    await click(confirm());
    expect(save.mock.calls).toEqual(Array(3).fill(["q1", { value: "b" }]));
    expect(submit).toHaveBeenCalledOnce();
  });

  it.each([true, false])("waits for the in-flight autosave (saved=%s) and ignores duplicate confirmations", async (saved) => {
    const pending = deferred<boolean>();
    const save = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(true);
    const submit = vi.fn();
    await renderExam(save, submit);
    await click(option(0));
    await autosave();
    await click(nextOrSubmit());
    await act(async () => { confirm().click(); confirm().click(); });
    expect(save).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
    expect(confirm().disabled).toBe(true);

    await act(async () => pending.resolve(saved));
    expect(submit).toHaveBeenCalledTimes(saved ? 1 : 0);
    if (!saved) {
      await click(confirm());
      expect(save).toHaveBeenCalledTimes(2);
      expect(submit).toHaveBeenCalledOnce();
    }
  });

  it.each([true, false])("keeps a newer edit while an older save finishes (saved=%s)", async (saved) => {
    const first = deferred<boolean>();
    const latest = deferred<boolean>();
    const save = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise);
    const submit = vi.fn();
    await renderExam(save, submit);
    await click(option(0));
    await autosave();
    await click(option(1));
    // Navigation and answer saves both return full exam snapshots to the page.
    await renderExam(save, submit, { ...exam, updatedAt: 2, answers: { q1: { value: "a" } } });
    expect(option(1).checked).toBe(true);
    await click(nextOrSubmit());
    await click(confirm());
    expect(save).toHaveBeenCalledOnce();

    await act(async () => first.resolve(saved));
    expect(save).toHaveBeenLastCalledWith("q1", { value: "b" });
    expect(host.textContent).not.toContain("答案保存失败");
    expect(submit).not.toHaveBeenCalled();
    await act(async () => latest.resolve(true));
    expect(submit).toHaveBeenCalledOnce();
  });

  it("only retries the failed answer when confirming a multi-question exam again", async () => {
    const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const submit = vi.fn();
    await renderExam(save, submit, { ...exam, questions: [...exam.questions, { ...exam.questions[0], id: "q2" }] });
    await click(option(0));
    await click(nextOrSubmit());
    await click(option(1));
    await click(nextOrSubmit());
    await click(confirm());
    expect(submit).not.toHaveBeenCalled();
    await click(confirm());
    expect(save.mock.calls).toEqual([["q1", { value: "a" }], ["q2", { value: "b" }], ["q1", { value: "a" }]]);
    expect(submit).toHaveBeenCalledOnce();
  });

  it("keeps a cleared answer across a rejected save and a stale snapshot", async () => {
    const view: LearnExamView = {
      ...exam, questions: [{ ...exam.questions[0], type: "essay" }], answers: { q1: { value: "旧答案" } },
    };
    const save = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(true);
    const submit = vi.fn();
    await renderExam(save, submit, view);
    const input = host.querySelector("textarea")!;
    await typeText(input, "");
    await click(nextOrSubmit());
    await click(confirm());
    expect(submit).not.toHaveBeenCalled();
    await renderExam(save, submit, { ...view, updatedAt: 2 });
    expect(input.value).toBe("");
    await click(confirm());
    expect(save.mock.calls).toEqual([["q1", null], ["q1", null]]);
    expect(submit).toHaveBeenCalledOnce();
  });

  it.each([
    { index: 0, expected: ["答案", "", ""] },
    { index: 2, expected: ["", "", "答案"] },
  ])("submits a partially answered question with only blank $index filled", async ({ index, expected }) => {
    const save = vi.fn().mockResolvedValue(true);
    const submit = vi.fn();
    await renderExam(save, submit, fillBlankExam);
    await typeText(host.querySelectorAll("input")[index], "答案");
    await click(nextOrSubmit());
    await click(confirm());
    expect(save.mock.calls).toStrictEqual([["q1", { value: expected }]]);
    expect(submit).toHaveBeenCalledOnce();
  });

  it("reads legacy null blanks and saves them as empty strings on the next edit", async () => {
    const save = vi.fn().mockResolvedValue(true);
    const answers = JSON.parse('{"q1":{"value":[null,null,"末空"]}}');
    await renderExam(save, vi.fn(), { ...fillBlankExam, answers });
    expect(host.textContent).toContain("1/1 已作答");
    await typeText(host.querySelectorAll("input")[1], "新答案");
    await autosave();
    expect(save).toHaveBeenCalledWith("q1", { value: ["", "新答案", "末空"] });
  });
});
