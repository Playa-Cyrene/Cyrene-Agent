// @vitest-environment jsdom

// 阶段② 验收测试：档案编辑区的模型清单组件。
// 覆盖：清单展示与编辑视图不变量（旧档案单元素）、radio 切换默认、
// 增删与"删默认顺位首项"、最后一条禁删、新建档案 presets 预填。
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelSettingsPanel } from "./ModelSettingsPanel";
import { MODEL_PRESETS } from "../../../settings/api/presets";
import { locateSettingsSearchTarget } from "./settings-search-navigation";
import { CUSTOM_ENDPOINT_PROVIDERS } from "../../../../shared/custom-endpoint-state";

// 图标库带浏览器专用资源，jsdom 里统一替换为空组件
vi.mock("@lobehub/icons", () => {
  const make = () => () => null;
  const colored = () => Object.assign(make(), { Color: make() });
  return {
    Anthropic: colored(),
    DeepSeek: colored(),
    Doubao: colored(),
    Gemini: colored(),
    Grok: colored(),
    Minimax: colored(),
    Kimi: colored(),
    OpenAI: colored(),
    Qwen: colored(),
    XiaomiMiMo: colored(),
    Zhipu: colored(),
  };
});

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
});

const PROVIDER = MODEL_PRESETS[0].providerName;

const MULTI_PROFILE = {
  id: "p-multi",
  provider: PROVIDER,
  displayName: "多模型档案",
  baseUrl: "https://example.test/v1",
  model: "glm-x",
  models: ["glm-x", "glm-flash", "glm-mini"],
  apiKey: "sk-test",
};

const OPENCODE_PROFILE = {
  id: "p-opencode",
  provider: "OpenCode Go",
  displayName: "OpenCode Go",
  baseUrl: "https://opencode.ai/inference/go/openai/v1",
  model: "deepseek-v4.1-flash",
  models: ["deepseek-v4.1-flash", "kimi-k3"],
  apiKey: "oc_test",
  explicitTransport: "openai" as const,
};

const CUSTOM_OPENCODE_PROFILE = {
  id: "p-custom-opencode",
  provider: CUSTOM_ENDPOINT_PROVIDERS.cloud,
  displayName: "自定义 OpenCode",
  baseUrl: "https://opencode.ai/inference/go/openai/v1",
  model: "deepseek-v4.1-flash",
  models: ["deepseek-v4.1-flash"],
  apiKey: "oc_test",
  explicitTransport: "openai" as const,
};

const LEGACY_PROFILE = {
  id: "p-legacy",
  provider: PROVIDER,
  displayName: "旧档案",
  baseUrl: "https://example.test/v1",
  model: "old-model",
  apiKey: "sk-test",
};

const roots: Root[] = [];

/** 安装 window.settings mock；saveModelProfile 捕获保存载荷供断言 */
function installSettings(profiles: unknown[], defaultId?: string) {
  const saveModelProfile = vi.fn(async () => ({ added: true, profiles: [], defaultModelProfileId: defaultId }));
  const settings = {
    listModelProfiles: vi.fn(async () => ({ profiles, defaultModelProfileId: defaultId })),
    getConfig: vi.fn(async () => ({})),
    getTimeoutSettings: vi.fn(async () => ({ userChoiceTimeout: 45000, testTimeout: 15000 })),
    getGeneral: vi.fn(async () => ({})),
    saveTimeoutSettings: vi.fn(async () => ({})),
    saveGeneral: vi.fn(async () => ({})),
    saveModelProfile,
    saveConfig: vi.fn(async () => ({})),
    deleteModelProfile: vi.fn(async () => ({})),
    setDefaultModelProfile: vi.fn(async () => ({})),
    testConnection: vi.fn(async () => ({ ok: true })),
    testVision: vi.fn(async () => ({ ok: true })),
    discoverModels: vi.fn(async () => ({ ok: true, models: [] })),
  };
  Object.assign(window, { settings });
  return settings;
}

async function renderPanel(searchTarget?: { id: string }) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => { root.render(createElement(ModelSettingsPanel, { searchTarget })); });
  return host;
}

function listItems(host: ParentNode): HTMLElement[] {
  return Array.from(host.querySelectorAll(".cy-model-list-item"));
}

function rowText(row: HTMLElement): string {
  return row.querySelector("code")?.textContent ?? "";
}

function removeButton(row: HTMLElement): HTMLButtonElement | undefined {
  return row.querySelector<HTMLButtonElement>(".cy-model-list-item__remove");
}

function radioOf(row: HTMLElement): HTMLInputElement | undefined {
  return row.querySelector<HTMLInputElement>("input[type='radio']");
}

/** 在添加行输入模型名并完成配置弹窗（受控输入需走原型 setter 才触发 React 状态更新） */
async function addModel(host: ParentNode, value: string) {
  const input = host.querySelector<HTMLInputElement>(".cy-model-list-add input");
  if (!input) throw new Error("add-row input not found");
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const addButton = Array.from(host.querySelectorAll<HTMLButtonElement>(".cy-model-list-add button"))
    .find((button) => button.getAttribute("aria-label")?.includes("添加"));
  if (!addButton) throw new Error("add button not found");
  await act(async () => { addButton.click(); });
  const dialog = document.querySelector<HTMLElement>("[role='dialog']");
  if (!dialog) throw new Error("model option dialog not found");
  const confirmButton = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => button.textContent?.replace(/\s/g, "") === "添加模型");
  if (!confirmButton) throw new Error("model option confirm button not found");
  await act(async () => { confirmButton.click(); });
}

/** 点击"保存档案"并返回 saveModelProfile 收到的载荷 */
async function saveAndGetPayload(settings: { saveModelProfile: ReturnType<typeof vi.fn> }): Promise<Record<string, unknown>> {
  const saveButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => button.textContent?.replace(/\s/g, "") === "保存档案");
  if (!saveButton) throw new Error("save button not found");
  await act(async () => { saveButton.click(); });
  const calls = settings.saveModelProfile.mock.calls;
  if (!calls.length) throw new Error("saveModelProfile was not called");
  return calls[calls.length - 1][0] as Record<string, unknown>;
}

afterEach(async () => {
  await act(async () => { for (const root of roots) root.unmount(); });
  roots.length = 0;
  document.body.innerHTML = "";
  delete (window as Window & { settings?: unknown }).settings;
  vi.restoreAllMocks();
});

describe("模型设置搜索定位", () => {
  it("首次跳转时等待配置加载，再展开并定位运行参数", async () => {
    const settings = installSettings([], undefined);
    let finishLoading!: (catalog: { profiles: never[] }) => void;
    settings.listModelProfiles.mockImplementationOnce(() => new Promise((resolve) => { finishLoading = resolve; }));
    const id = "settingsPage.modelSettings.requestTimeout";
    const host = await renderPanel({ id });
    expect(host.querySelector(".cy-settings-loading")).not.toBeNull();
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const unavailable = vi.fn();
    const dispose = locateSettingsSearchTarget(host, id, unavailable);
    try {
      await act(async () => { finishLoading({ profiles: [] }); });
      expect(host.querySelector(".cy-model-runtime-section .ant-collapse-header")?.getAttribute("aria-expanded")).toBe("true");
      expect(host.querySelector(`[data-settings-search-id="${id}"]`)?.closest(".cy-model-field")?.classList.contains("cy-settings-search-highlight--item")).toBe(true);
      expect(unavailable).not.toHaveBeenCalled();
      expect(settings.saveTimeoutSettings).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });

  it.each([
    ["requestTimeout", ".cy-model-runtime-section"],
    ["retryCount", ".cy-model-runtime-section"],
    ["userWait", ".cy-model-runtime-section"],
    ["parallel", ".cy-model-runtime-section"],
    ["testTimeout", ".cy-model-runtime-section"],
    ["disableMaxToken", ".cy-model-advanced"],
    ["thinkingOverride", ".cy-model-advanced"],
  ])("搜索 %s 时展开对应面板并完成定位，且不保存配置", async (name, panelSelector) => {
    const settings = installSettings([MULTI_PROFILE], "p-multi");
    const host = await renderPanel();
    const header = () => host.querySelector<HTMLElement>(`${panelSelector} .ant-collapse-header`)!;
    expect(header().getAttribute("aria-expanded")).toBe("false");
    const id = `settingsPage.modelSettings.${name}`;
    const root = roots[roots.length - 1];
    const navigate = () => act(async () => {
      root.render(createElement(ModelSettingsPanel, { searchTarget: { id } }));
    });
    await navigate();
    expect(header().getAttribute("aria-expanded")).toBe("true");
    const otherPanel = panelSelector === ".cy-model-advanced" ? ".cy-model-runtime-section" : ".cy-model-advanced";
    expect(host.querySelector(`${otherPanel} .ant-collapse-header`)?.getAttribute("aria-expanded")).toBe("false");
    const target = host.querySelector<HTMLElement>(`[data-settings-search-id="${id}"]`)!;
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const unavailable = vi.fn();
    const dispose = locateSettingsSearchTarget(host, id, unavailable);
    expect(target.closest(".cy-model-field, .cy-model-switch-row")?.classList.contains("cy-settings-search-highlight--item")).toBe(true);
    expect(unavailable).not.toHaveBeenCalled();
    dispose();

    // 手动收起后再次选择同一搜索结果，也应重新展开。
    await act(async () => { header().click(); });
    expect(header().getAttribute("aria-expanded")).toBe("false");
    await navigate();
    expect(header().getAttribute("aria-expanded")).toBe("true");
    expect(settings.saveConfig).not.toHaveBeenCalled();
    expect(settings.saveGeneral).not.toHaveBeenCalled();
    expect(settings.saveTimeoutSettings).not.toHaveBeenCalled();
    expect(settings.saveModelProfile).not.toHaveBeenCalled();
  });
});

describe("模型清单编辑组件", () => {
  it("在运行设置中默认显示并保存 5 次模型请求重试", async () => {
    const settings = installSettings([], undefined);
    await renderPanel();
    const runtimeHeader = document.querySelector<HTMLElement>(".cy-model-runtime-section .ant-collapse-header");
    expect(runtimeHeader).toBeTruthy();
    await act(async () => { runtimeHeader?.click(); });

    const retryLabel = Array.from(document.querySelectorAll(".cy-model-field"))
      .find((label) => label.querySelector("span")?.textContent === "模型请求重试次数");
    expect(retryLabel).toBeTruthy();
    const saveButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.replace(/\s/g, "") === "保存运行设置");
    expect(saveButton).toBeTruthy();
    await act(async () => { saveButton?.click(); });
    expect(settings.saveConfig).toHaveBeenCalledWith({ modelRequestMaxRetries: 5 });
  });

  it("保留未收录模型的手动推理规则并随档案保存", async () => {
    const manualReasoning = {
      style: "openai-effort",
      supportedEfforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      supportsDisable: true,
    };
    const settings = installSettings([{
      ...LEGACY_PROFILE,
      modelOptions: { "old-model": { contextWindowTokens: 128000, multimodal: true, manualReasoning } },
    }], "p-legacy");
    await renderPanel();

    const payload = await saveAndGetPayload(settings);
    expect(payload.modelOptions).toMatchObject({ "old-model": { manualReasoning } });
  });

  it("多模型档案：清单完整渲染，默认模型行带标记且单选选中", async () => {
    installSettings([MULTI_PROFILE], "p-multi");
    const host = await renderPanel();

    const rows = listItems(host);
    expect(rows.map(rowText)).toEqual(["glm-x", "glm-flash", "glm-mini"]);
    expect(rows[0].classList.contains("is-selected")).toBe(true);
    expect(rows[1].classList.contains("is-selected")).toBe(false);
    expect(rows[0].textContent).toContain("默认");
    expect(rows[1].textContent).not.toContain("默认");
  });

  it("旧档案（无 models）：按编辑视图不变量显示为单元素清单，保存载荷回传单元素列表", async () => {
    const settings = installSettings([LEGACY_PROFILE], "p-legacy");
    const host = await renderPanel();

    const rows = listItems(host);
    expect(rows.map(rowText)).toEqual(["old-model"]);
    expect(rows[0].classList.contains("is-selected")).toBe(true);

    // 单元素清单照常传给主进程；主进程 normalize 剥除后旧档案零变化（阶段①已锁）
    const payload = await saveAndGetPayload(settings);
    expect(payload.model).toBe("old-model");
    expect(payload.models).toEqual(["old-model"]);
  });

  it.each([
    ["gemini-2.5-flash-lite", "gemini-2.5-flash"],
    ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
  ])("保留 Gemini 旧型号 %s，也允许手动添加 %s", async (model, manualModel) => {
    const gemini = MODEL_PRESETS.find((preset) => preset.providerId === "gemini")!;
    const profile = {
      ...LEGACY_PROFILE,
      provider: gemini.providerName,
      baseUrl: gemini.baseUrl,
      model,
    };
    const settings = installSettings([profile], profile.id);
    const host = await renderPanel();
    expect(listItems(host).map(rowText)).toEqual([model]);

    // 不在推荐目录不等于禁止现有用户继续使用或手动配置。
    await addModel(host, manualModel);
    expect(listItems(host).map(rowText)).toEqual([model, manualModel]);
    const payload = await saveAndGetPayload(settings);
    expect(payload.model).toBe(model);
    expect(payload.models).toEqual([model, manualModel]);
  });

  it("切换默认：点击其他行的单选后保存，payload 的默认模型已切换", async () => {
    const settings = installSettings([MULTI_PROFILE], "p-multi");
    const host = await renderPanel();

    const second = listItems(host)[1];
    const radio = radioOf(second);
    if (!radio) throw new Error("radio not found");
    await act(async () => { radio.click(); });

    const payload = await saveAndGetPayload(settings);
    expect(payload.model).toBe("glm-flash");
    expect(payload.models).toEqual(["glm-x", "glm-flash", "glm-mini"]);
  });

  it("增删：添加行入列、重复被拒；删除默认模型时默认顺位首项", async () => {
    const settings = installSettings([MULTI_PROFILE], "p-multi");
    const host = await renderPanel();

    // 添加新模型
    await addModel(host, "glm-new");
    expect(listItems(host).map(rowText)).toEqual(["glm-x", "glm-flash", "glm-mini", "glm-new"]);

    // 重复添加被拒（清单不变）
    await addModel(host, "glm-new");
    expect(listItems(host)).toHaveLength(4);
    expect(document.body.textContent).toContain("该模型已在清单中");

    // 删除默认模型 glm-x → 默认顺位剩余首项 glm-flash
    const firstRow = listItems(host)[0];
    const remove = removeButton(firstRow);
    if (!remove) throw new Error("remove button not found");
    await act(async () => { remove.click(); });

    const rows = listItems(host);
    expect(rows.map(rowText)).toEqual(["glm-flash", "glm-mini", "glm-new"]);
    expect(rows[0].classList.contains("is-selected")).toBe(true);

    const payload = await saveAndGetPayload(settings);
    expect(payload.model).toBe("glm-flash");
    expect(payload.models).toEqual(["glm-flash", "glm-mini", "glm-new"]);
  });

  it("最后一条禁删：单元素清单的移除按钮 disabled", async () => {
    installSettings([LEGACY_PROFILE], "p-legacy");
    const host = await renderPanel();

    const remove = removeButton(listItems(host)[0]);
    expect(remove?.disabled).toBe(true);
  });

  it("OpenCode Go 可从提供商刷新模型并替换写死清单", async () => {
    const settings = installSettings([OPENCODE_PROFILE], "p-opencode");
    settings.discoverModels.mockResolvedValue({
      ok: true,
      models: ["deepseek-v4-pro", "kimi-k3.1-pro", "glm-5.4", "glm-5.3-fast", "kimi-k3.2-flash", "unknown-new-model"],
    });
    const host = await renderPanel();
    const refresh = host.querySelector<HTMLButtonElement>(".cy-model-list-refresh button");
    if (!refresh) throw new Error("OpenCode refresh button not found");
    await act(async () => { refresh.click(); });
    expect(settings.discoverModels).toHaveBeenCalledWith({
      provider: "OpenCode Go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      apiKey: "oc_test",
      explicitTransport: "openai",
    });
    expect(listItems(host).map(rowText)).toEqual([
      "deepseek-v4-pro", "kimi-k3.1-pro", "glm-5.4", "glm-5.3-fast", "kimi-k3.2-flash", "unknown-new-model",
    ]);
    expect(listItems(host)[0].classList.contains("is-selected")).toBe(true);
    const payload = await saveAndGetPayload(settings);
    expect(payload.modelOptions).toMatchObject({
      "deepseek-v4-pro": { multimodal: false },
      "kimi-k3.1-pro": { multimodal: true },
      "glm-5.4": { multimodal: true },
      "glm-5.3-fast": { multimodal: false },
      "kimi-k3.2-flash": { multimodal: true },
      "unknown-new-model": { multimodal: false },
    });
  });

  it("旧自定义供应商指向 OpenCode Go URL 时也可以刷新提供商模型", async () => {
    const settings = installSettings([CUSTOM_OPENCODE_PROFILE], "p-custom-opencode");
    settings.discoverModels.mockResolvedValue({
      ok: true,
      models: ["deepseek-v4-pro", "hy4-flash"],
    });
    const host = await renderPanel();
    const refresh = host.querySelector<HTMLButtonElement>(".cy-model-list-refresh button");
    if (!refresh) throw new Error("custom OpenCode refresh button not found");
    await act(async () => { refresh.click(); });
    expect(settings.discoverModels).toHaveBeenCalledWith(expect.objectContaining({
      provider: CUSTOM_ENDPOINT_PROVIDERS.cloud,
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
    }));
    expect(listItems(host).map(rowText)).toEqual(["deepseek-v4-pro", "hy4-flash"]);
    const payload = await saveAndGetPayload(settings);
    expect(payload.modelOptions).toMatchObject({
      "deepseek-v4-pro": { multimodal: false },
      "hy4-flash": { multimodal: true },
    });
  });

  it("切换档案后丢弃迟到的模型刷新结果", async () => {
    let finishRefresh!: (value: { ok: true; models: string[] }) => void;
    const settings = installSettings([
      OPENCODE_PROFILE,
      { ...OPENCODE_PROFILE, id: "p-other", provider: PROVIDER, displayName: "Other profile", model: "glm-x", models: ["glm-x"] },
    ], "p-opencode");
    settings.discoverModels.mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve as typeof finishRefresh; }));
    const host = await renderPanel();
    const refresh = host.querySelector<HTMLButtonElement>(".cy-model-list-refresh button");
    if (!refresh) throw new Error("OpenCode refresh button not found");
    await act(async () => { refresh.click(); });
    const otherProfile = Array.from(host.querySelectorAll<HTMLButtonElement>(".cy-model-profile"))
      .find((button) => button.textContent?.includes("Other profile"));
    if (!otherProfile) throw new Error("second profile not found");
    await act(async () => { otherProfile.click(); });
    await act(async () => { finishRefresh({ ok: true, models: ["late-model"] }); });
    expect(listItems(host).map(rowText)).toEqual(["glm-x"]);
  });

  it("刷新回包保留同档案中刚修改的模型参数和默认模型", async () => {
    let finishRefresh!: (value: { ok: true; models: string[] }) => void;
    const settings = installSettings([OPENCODE_PROFILE], "p-opencode");
    settings.discoverModels.mockImplementationOnce(() => new Promise((resolve) => {
      finishRefresh = resolve as typeof finishRefresh;
    }));
    const host = await renderPanel();
    const refresh = host.querySelector<HTMLButtonElement>(".cy-model-list-refresh button");
    if (!refresh) throw new Error("OpenCode refresh button not found");
    await act(async () => { refresh.click(); });

    const targetRow = listItems(host).find((row) => rowText(row) === "deepseek-v4.1-flash");
    const edit = targetRow?.querySelector<HTMLButtonElement>(".cy-model-list-item__edit");
    if (!edit) throw new Error("model edit button not found");
    await act(async () => { edit.click(); });

    const dialog = document.querySelector<HTMLElement>("[role='dialog']");
    const contextInput = dialog?.querySelector<HTMLInputElement>("input[type='number']");
    const multimodalSwitch = dialog?.querySelector<HTMLElement>("[role='switch']");
    if (!dialog || !contextInput || !multimodalSwitch) throw new Error("model option controls not found");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setValue?.call(contextInput, "64000");
      contextInput.dispatchEvent(new Event("input", { bubbles: true }));
      multimodalSwitch.click();
    });
    const saveOption = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.replace(/\s/g, "") === "保存修改");
    if (!saveOption) throw new Error("model option save button not found");
    await act(async () => { saveOption.click(); });

    const kimiRow = listItems(host).find((row) => rowText(row) === "kimi-k3");
    const kimiRadio = kimiRow ? radioOf(kimiRow) : undefined;
    if (!kimiRadio) throw new Error("kimi default radio not found");
    await act(async () => { kimiRadio.click(); });

    await act(async () => {
      finishRefresh({ ok: true, models: ["deepseek-v4.1-flash", "kimi-k3"] });
    });
    expect(listItems(host)[1].classList.contains("is-selected")).toBe(true);

    const payload = await saveAndGetPayload(settings);
    expect(payload.model).toBe("kimi-k3");
    expect(payload.modelOptions).toMatchObject({
      "deepseek-v4.1-flash": { contextWindowTokens: 64000, multimodal: false },
    });
  });

  it("刷新期间修改 API Key 会丢弃旧请求结果", async () => {
    let finishRefresh!: (value: { ok: true; models: string[] }) => void;
    const settings = installSettings([OPENCODE_PROFILE], "p-opencode");
    settings.discoverModels.mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve as typeof finishRefresh; }));
    const host = await renderPanel();
    const refresh = host.querySelector<HTMLButtonElement>(".cy-model-list-refresh button");
    const keyInput = Array.from(host.querySelectorAll<HTMLInputElement>("input[type='password']"))[0];
    if (!refresh || !keyInput) throw new Error("refresh controls not found");
    await act(async () => { refresh.click(); });
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setValue?.call(keyInput, "oc_changed");
      keyInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { finishRefresh({ ok: true, models: ["late-model"] }); });
    expect(listItems(host).map(rowText)).toEqual(["deepseek-v4.1-flash", "kimi-k3"]);
  });

  it("新建档案预填：清单 = preset mainModels 去重、默认模型居首", async () => {
    const settings = installSettings([MULTI_PROFILE], "p-multi");
    const host = await renderPanel();

    const draftButton = Array.from(host.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.replace(/\s/g, "").includes("新建模型档案"));
    if (!draftButton) throw new Error("new-profile button not found");
    await act(async () => { draftButton.click(); });

    const preset = MODEL_PRESETS[0];
    const expected = [...new Set(preset.mainModels[0] ? [preset.mainModels[0], ...preset.mainModels] : preset.mainModels)];
    const rows = listItems(host);
    expect(rows.map(rowText)).toEqual(expected);
    expect(rows[0].classList.contains("is-selected")).toBe(true);

    // 新建档案保存时清单随载荷提交
    const payload = await saveAndGetPayload(settings);
    expect(payload.models).toEqual(expected);
    expect(payload.model).toBe(expected[0]);
  });
});
