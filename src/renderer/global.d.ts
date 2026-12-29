// Global type augmentations for renderer

import type { ReviewSnapshot, ReviewRestoreOutcome } from "../shared/review-types";
import type { AppUpdateApi } from "../shared/app-update";
import type { PluginManagementApi, PluginPanelApi } from "../shared/plugin-management";
import type { MomentsApi } from "../shared/moments-types";
import type { WorkspaceListResult, WorkspaceReadResult } from "../shared/workspace-files-types";
import type { OpenInAppListResult, OpenInAppOpenResult } from "../shared/open-in-app-types";
import type { SkillSuggestionItem, SkillSuggestionMode } from "../shared/skill-suggestions";

interface SystemApi {
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
}

interface ReviewApi {
  get: (runId: string) => Promise<ReviewSnapshot | null>;
  /** 把本次 Run 修改过的文件恢复到运行前状态 */
  restore: (runId: string) => Promise<ReviewRestoreOutcome>;
}

interface WorkspaceFilesApi {
  /** 列出工作区内某目录的条目（懒加载；隐藏文件已过滤，目录优先排序） */
  list: (sessionId: string, relPath: string) => Promise<WorkspaceListResult>;
  /** 读取工作区内某文件内容（预览用；1MB 上限、二进制拒绝） */
  read: (sessionId: string, relPath: string) => Promise<WorkspaceReadResult>;
}

interface OpenInAppApi {
  /** 探测本机可打开工作区的应用（主进程进程内缓存；不含固定的资源管理器项） */
  listApps: (sessionId: string) => Promise<OpenInAppListResult>;
  /** 执行打开动作：explorer 固定项 + 探测到的应用 id */
  open: (sessionId: string, appId: string) => Promise<OpenInAppOpenResult>;
}

/** 聊天窗口通过 contextBridge 暴露的 window.chat（对应 preload 的 chatApi）。
 *  只声明渲染端实际使用的方法面，完整实现见 src/preload/index.ts。 */
interface ChatWindowApi {
  minimize: () => void;
  close: () => void;
  toggleMaximize: () => void;
  /** 已启用的贴纸列表（主进程返回 { id, src } 结构） */
  getEnabledStickers: () => Promise<Array<{ id: string; src: string }>>;
  /** 重新扫描并读取当前会话模式下可调用的 slash 技能。 */
  getSkillSuggestions: (mode: SkillSuggestionMode) => Promise<SkillSuggestionItem[]>;
  /** 读取本地图片并转为 dataUrl 预览；失败返回 ok=false + error */
  getImagePreview: (filePath: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  /** 通过系统保存对话框导出模型生成的图片。 */
  saveGeneratedImage: (filePath: string, name: string) => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  /** 主进程通用设置（只声明渲染端读取的字段） */
  getGeneralSettings: () => Promise<{
    language?: string;
    currentStyleId?: string;
    ttsEarlyReadSplitEnabled?: boolean;
    ttsEarlyReadSplitMode?: "sentence" | "paragraph";
  }>;
}

/** 设置窗口通过 contextBridge 暴露的 window.settings（对应 preload 的 settingsApi）。
 *  只声明聊天页技能/工具模式面板用到的子集，完整实现见 src/preload/index.ts。 */
interface SettingsWindowApi {
  onSwitchSection?: (callback: (section: string) => void) => (() => void) | void;
  /** 请求主进程打开设置页并定位到指定标签（main 回推 onSwitchSection） */
  openSection?: (section?: string) => Promise<unknown>;
  getSkillCatalog: () => Promise<unknown>;
  getSkillModeOverrides: () => Promise<unknown>;
  /** 重新扫描技能目录；失败返回 ok=false + error */
  rescanSkills: () => Promise<{ ok: boolean; error?: string }>;
  setSkillModeOverride: (skillId: string, mode: string, next: boolean) => Promise<unknown>;
  getToolCatalog: () => Promise<unknown>;
  getToolModeOverrides: () => Promise<unknown>;
  getGeneral: () => Promise<unknown>;
  setToolModeOverride: (toolId: string, mode: string, next: boolean) => Promise<unknown>;
  // MCP 服务器管理（设置页 MCP 面板用）
  addMcpServer: (config: import("./settings/shared/types").McpServerConfigView) => Promise<{ ok: boolean; toolIds?: string[]; error?: string }>;
  removeMcpServer: (serverId: string) => Promise<{ ok: boolean; error?: string }>;
  listMcpServers: () => Promise<Array<{ id: string; name: string; connected: boolean; toolCount: number; toolIds: string[] }>>;
  listMcpServerConfigs: () => Promise<import("./settings/shared/types").McpServerConfigView[]>;
  saveGeneral: (payload: Record<string, unknown>) => Promise<unknown>;
  beginScreenshotHotkeyCapture?: () => Promise<boolean>;
  endScreenshotHotkeyCapture?: () => Promise<boolean>;
  getScreenshotShortcutStatus?: () => Promise<import("../shared/screenshot-shortcut").ScreenshotShortcutStatus>;
  configureScreenshotShortcut?: (request: { accelerator: string; enabled: boolean }) =>
    Promise<import("../shared/screenshot-shortcut").ScreenshotShortcutResult>;
  getPermissionLevel: () => Promise<{ level: string }>;
  setPermissionLevel: (level: string) => Promise<{ ok: boolean; level?: string; error?: string }>;
  openChromeGpu: () => void;
  openCustomStylePrompt: () => Promise<unknown>;
  getDataDir?: () => Promise<string>;
  openDataDir?: () => Promise<{ ok: boolean; error?: string }>;
  channelsGetStatus: () => Promise<unknown>;
  setPetAlwaysOnTop: (value: boolean) => void;
  setPetVisible: (value: boolean) => void;
  setPetZoom: (value: number) => void;
  listModelProfiles: () => Promise<{ profiles: Array<{
    id: string;
    provider: string;
    displayName?: string;
    baseUrl: string;
    model: string;
    apiKey: string;
    explicitTransport?: import("../shared/api-endpoint").ApiTransport;
    reasoning?: import("../shared/reasoning").ReasoningPreference;
    imageGeneration?: { enabled: boolean; model: string };
    contextWindowTokens?: number;
    multimodal?: boolean;
    modelOptions?: Record<string, { contextWindowTokens?: number; multimodal?: boolean }>;
    /** 档案内可切换的模型清单；缺省 = 单模型档案（编辑页按 [model] 展示） */
    models?: string[];
  }>; defaultModelProfileId?: string }>;
  saveModelProfile: (profile: {
    id?: string;
    provider: string;
    displayName?: string;
    baseUrl: string;
    model: string;
    apiKey: string;
    explicitTransport?: import("../shared/api-endpoint").ApiTransport;
    reasoning?: import("../shared/reasoning").ReasoningPreference;
    imageGeneration?: { enabled: boolean; model: string };
    contextWindowTokens?: number;
    multimodal?: boolean;
    modelOptions?: Record<string, { contextWindowTokens?: number; multimodal?: boolean }>;
    models?: string[];
  }) => Promise<{ added: boolean; profiles: unknown[]; defaultModelProfileId?: string }>;
  deleteModelProfile: (id: string) => Promise<unknown>;
  setDefaultModelProfile: (id: string) => Promise<unknown>;
  getConfig: () => Promise<{
    memoryMode?: "vector" | "summary" | "wiki" | "off";
    vision?: { baseUrl: string; apiKey: string; model: string };
    thinkingOverride?: -1 | 0 | 1;
    disableMaxToken?: boolean;
    modelRequestMaxRetries?: number;
  }>;
  saveConfig: (config: Record<string, unknown>) => Promise<unknown>;
  testConnection: (config: {
    provider: string;
    baseUrl: string;
    model: string;
    apiKey: string;
    explicitTransport?: import("../shared/api-endpoint").ApiTransport;
    reasoning?: import("../shared/reasoning").ReasoningPreference;
    manualReasoning?: import("../shared/manual-reasoning").ManualReasoningConfig;
  }) => Promise<{ ok: boolean; latency?: number; sample?: string; error?: string }>;
  previewReasoning: (config: {
    provider: string;
    baseUrl: string;
    model: string;
    apiKey: string;
    explicitTransport?: import("../shared/api-endpoint").ApiTransport;
    reasoning?: import("../shared/reasoning").ReasoningPreference;
    manualReasoning?: import("../shared/manual-reasoning").ManualReasoningConfig;
  }) => Promise<Record<string, unknown>>;
  testVision: (config: { baseUrl: string; apiKey: string; model: string }) => Promise<{ ok: boolean; latency?: number; sample?: string; error?: string }>;
  getTimeoutSettings: () => Promise<import("../shared/timeout-types").TimeoutSettings>;
  saveTimeoutSettings: (config: Partial<import("../shared/timeout-types").TimeoutSettings>) => Promise<import("../shared/timeout-types").TimeoutSettings>;
}

interface GmailWindowApi {
  getStatus: () => Promise<import("../shared/gmail-types").GmailAccountStatus>;
  getClientConfig: () => Promise<import("../shared/gmail-types").GmailClientConfigStatus>;
  saveClientConfig: (clientId: string, clientSecret: string) => Promise<import("../shared/gmail-types").GmailClientConfigStatus>;
  beginAuthorization: () => Promise<{ flowId: string }>;
  waitForAuthorization: (flowId: string) => Promise<import("../shared/gmail-types").GmailAccountStatus>;
  cancelAuthorization: (flowId: string) => Promise<import("../shared/gmail-types").GmailAccountStatus>;
  disconnect: () => Promise<import("../shared/gmail-types").GmailAccountStatus>;
}

interface MailDraftWindowApi {
  update: (card: import("../shared/mail-draft-card").MailDraftCardData) => Promise<{ ok: boolean; card?: import("../shared/mail-draft-card").MailDraftCardData; error?: string }>;
  delete: (card: import("../shared/mail-draft-card").MailDraftCardData) => Promise<{ ok: boolean; status?: "deleted"; error?: string }>;
  send: (card: import("../shared/mail-draft-card").MailDraftCardData) => Promise<{ ok: boolean; status?: import("../shared/mail-draft-card").MailDraftStatus; card?: import("../shared/mail-draft-card").MailDraftCardData; error?: string }>;
  pickAttachments: () => Promise<{ ok: boolean; attachments: import("../shared/mail-draft-card").MailAttachmentRef[] }>;
}

interface BrowserPanelApi {
  getState: () => Promise<import("../shared/browser-panel-types").BrowserPanelState | null>;
  setBounds: (bounds: import("../shared/browser-panel-types").BrowserPanelBounds | null) => Promise<boolean>;
  navigate: (url: string) => Promise<import("../shared/browser-panel-types").BrowserPanelResult>;
  goBack: () => Promise<boolean>;
  goForward: () => Promise<boolean>;
  reload: () => Promise<boolean>;
  stop: () => Promise<boolean>;
  clearCookies: () => Promise<import("../shared/browser-panel-types").BrowserPanelResult>;
  newTab: () => Promise<boolean>;
  openInNewTab: (url: string) => Promise<import("../shared/browser-panel-types").BrowserPanelResult>;
  openExam: (examId: string, conversationId: string) => Promise<boolean>;
  activateTab: (tabId: string) => Promise<boolean>;
  closeTab: (tabId: string) => Promise<boolean>;
  startElementPicker: () => Promise<boolean>;
  cancelElementPicker: () => Promise<boolean>;
  onStateChanged: (callback: (state: import("../shared/browser-panel-types").BrowserPanelState) => void) => () => void;
  onElementSelected: (callback: (element: import("../shared/browser-panel-types").BrowserElementSelection) => void) => () => void;
  onOpenForControl: (callback: () => void) => () => void;
}

declare global {
  interface Window {
    cyrene?: {
      quit: () => void;
    };
    cyreneClipboard?: {
      writeText: (text: string) => Promise<boolean>;
    };
    cyreneAvatar?: {
      get: () => Promise<string | null>;
      upload: () => Promise<boolean>;
      reset: () => Promise<void>;
      onChanged: (callback: () => void) => () => void;
    };
    system?: SystemApi;
    terms?: import("../shared/terms-types").TermsApi;
    news?: import("../shared/news-types").NewsApi;
    review?: ReviewApi;
    workspaceFiles?: WorkspaceFilesApi;
    openInApp?: OpenInAppApi;
    appUpdate?: AppUpdateApi;
    plugins?: PluginManagementApi;
    pluginPanel?: PluginPanelApi;
    moments?: MomentsApi;
    toast?: ToastRendererApi;
    chat?: ChatWindowApi;
    settings?: SettingsWindowApi;
    gmail?: GmailWindowApi;
    mailDrafts?: MailDraftWindowApi;
    browserPanel?: BrowserPanelApi;
    learnExamPage: import("../../shared/learn-exam").LearnExamPageApi;
    memoryPanel?: import("./settings/shared/types").MemoryPanelApi;
    knowledgeBase?: import("../shared/knowledge-base-types").KnowledgeBaseApi;
    tts?: {
      loadSettings: () => Promise<Record<string, unknown>>;
      saveSettings: (patch: Record<string, unknown>) => Promise<unknown>;
    };
    call?: {
      start: () => void;
      sendAudioFrame: (frame: ArrayBuffer) => void;
      turnEnd: () => void;
      ttsDone: () => void;
      stop: () => void;
      onState: (callback: (state: string) => void) => () => void;
      onAsrResult: (callback: (data: { partial?: string; final?: string }) => void) => () => void;
      onTtsAudio: (callback: (data: { base64: string; text?: string }) => void) => () => void;
      onError: (callback: (data: { message: string }) => void) => () => void;
    };
    live2dSpeech?: {
      prepare: () => void;
      startMouth: (durationMs: number) => void;
      stopMouth: () => void;
    };
    cyreneScheduler?: import("./settings/scheduler/types").SchedulerApi;
  }
}

// 注意：静态资源（*.png / *.svg / *.md?raw 等）的 declare module 通配声明
// 不在此文件声明——本文件因类型导入而成为"模块"，模块内的通配声明不参与模块解析。
// 这些声明已移至脚本式的 assets.d.ts。

export {};
