import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAsrConfig } from "../asr/asr-config";
import { claimExternalSpeechInput, endTurn, handleAudioFrame, onTtsDone, startCall, stopCall } from "./call-manager";

vi.mock("electron", () => ({ BrowserWindow: class {}, ipcMain: { on: vi.fn() } }));
vi.mock("../tts/tts-dispatcher", () => ({ synthesizeByEngine: vi.fn() }));
vi.mock("../services/llm/llm-client", () => ({ createLlmClient: vi.fn() }));
vi.mock("../orchestrator/vendors", () => ({ resolveTransport: vi.fn() }));

describe.each(["minimax", "mossland"] as const)("%s 通话批量转写", engine => {
  const request = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", request.mockReset().mockImplementation(async () => Response.json({ text: "" })));
    setAsrConfig(() => ({ engine, apiKey: "test-key" }));
    startCall();
    handleAudioFrame(Buffer.alloc(32_000));
  });

  afterEach(() => {
    stopCall();
    setAsrConfig(() => null);
    vi.unstubAllGlobals();
  });

  it.each([
    ["挂断", stopCall],
    ["插件接管", claimExternalSpeechInput],
    ["重启监听", onTtsDone],
  ] as const)("%s时丢弃本轮录音，不发起识别请求", (_, discard) => {
    discard();
    expect(request).not.toHaveBeenCalled();
  });

  it("正常结束本轮时只上传一次录音", async () => {
    await endTurn();
    expect(request).toHaveBeenCalledOnce();
    const form = request.mock.calls[0][1]!.body as FormData;
    expect((form.get("file") as File).size).toBe(32_044);
  });
});
