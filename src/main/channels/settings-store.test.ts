// channels settings-store 单元测试
// 重点验证 safeStorage encrypt/decrypt 边界 + 私有字段保存往返
import { describe, it, expect, beforeEach, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

// Mock electron 的 safeStorage（不需要真 keychain）
const encState = new Map<string, string>(); // plaintext → base64 密文
let encryptCalls = 0;
let decryptCalls = 0;

vi.mock("electron", () => {
  return {
    app: {
      getPath: (_k: string) => os.tmpdir(),
      isReady: () => true,
    },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (plain: string) => {
        encryptCalls++;
        const fake = Buffer.from("ENC(" + plain + ")").toString("base64");
        encState.set(plain, fake);
        return Buffer.from(fake, "base64");
      },
      decryptString: (buf: Buffer) => {
        decryptCalls++;
        const b64 = buf.toString("base64");
        // 反查明文
        for (const [plain, stored] of encState.entries()) {
          if (stored === b64) return plain;
        }
        throw new Error("mock decrypt failed");
      },
    },
  };
});

// 必须在 mock 后 import
// eslint-disable-next-line import/first
import { loadChannelsSettings, saveChannelsSettings } from "./settings-store";
import { qqMigrationDigest } from "../qq-modules/migration-plan";

describe("channels/settings-store", () => {
  beforeEach(() => {
    // 每个测试前清掉磁盘文件（如果存在）
    const p = path.join(os.tmpdir(), "channels-settings.json");
    if (fs.existsSync(p)) fs.unlinkSync(p);
    encState.clear();
    encryptCalls = 0;
    decryptCalls = 0;
  });

  it("loadChannelsSettings: 不存在时返回默认值", () => {
    const cfg = loadChannelsSettings();
    expect(cfg.wechat.enabled).toBe(false);
    expect(cfg.feishu.enabled).toBe(false);
    expect(cfg.qq.enabled).toBe(false);
    expect(cfg.qq.port).toBe(6200);
    expect(cfg.rateLimitPerUser).toBe(10);
  });

  it("encrypts the QQ access token and normalizes numeric allowlists", () => {
    saveChannelsSettings({ qq: {
      enabled: true,
      listenMode: "wsl",
      port: 6200,
      accessToken: "qq-secret",
      allowedPrivateUserIds: [" 10001 ", "bad", "10001"],
      allowedGroupIds: ["20001"],
      groupRequireMention: true,
      groupReplyStyle: "reply-and-mention",
      groupToolPolicy: "off",
      groupMemoryPolicy: "shared-personal",
    } });
    const raw = fs.readFileSync(path.join(os.tmpdir(), "channels-settings.json"), "utf8");
    expect(raw).not.toContain("qq-secret");
    const loaded = loadChannelsSettings();
    expect(loaded.qq.accessToken).toBe("qq-secret");
    expect(loaded.qq.allowedPrivateUserIds).toEqual(["10001"]);
    expect(loaded.qq.allowedGroupIds).toEqual(["20001"]);
  });

  it("saveChannelsSettings + load: 私密字段加密落盘 + 解密还原", () => {
    saveChannelsSettings({
      feishu: {
        enabled: true,
        appId: "cli_test_001",
        appSecret: "my-super-secret",
      },
    });
    // 磁盘上应该是 enc: 前缀密文
    const raw = fs.readFileSync(path.join(os.tmpdir(), "channels-settings.json"), "utf8");
    expect(raw).not.toContain("my-super-secret"); // 明文不落盘
    expect(raw).toContain("cli_test_001"); // 公开字段明文
    expect(raw).toContain('"appSecret": "enc:'); // 私密字段已加密
    // 加载回来：明文还原
    const loaded = loadChannelsSettings();
    expect(loaded.feishu.appId).toBe("cli_test_001");
    expect(loaded.feishu.appSecret).toBe("my-super-secret");
  });

  it("saveChannelsSettings: 不传 secret 不覆盖已有值", () => {
    saveChannelsSettings({ feishu: { enabled: true, appSecret: "secret-1" } });
    // 第二次保存不传 secret
    saveChannelsSettings({ feishu: { enabled: false, appId: "cli_002" } });
    const loaded = loadChannelsSettings();
    expect(loaded.feishu.appSecret).toBe("secret-1"); // 保留
    expect(loaded.feishu.appId).toBe("cli_002");
    expect(loaded.feishu.enabled).toBe(false);
  });

  it("saveChannelsSettings: 传新 secret 覆盖", () => {
    saveChannelsSettings({ feishu: { enabled: true, appSecret: "old" } });
    saveChannelsSettings({ feishu: { enabled: true, appSecret: "new" } });
    const loaded = loadChannelsSettings();
    expect(loaded.feishu.appSecret).toBe("new");
  });

  it("saveChannelsSettings: persists the off tool sandbox", () => {
    saveChannelsSettings({ toolSandbox: "off" });
    expect(loadChannelsSettings().toolSandbox).toBe("off");
  });

  it("migrates the removed safe-only mode to off without elevating permissions", () => {
    fs.writeFileSync(
      path.join(os.tmpdir(), "channels-settings.json"),
      JSON.stringify({ toolSandbox: "safe-only" }),
      "utf8",
    );

    expect(loadChannelsSettings().toolSandbox).toBe("off");
  });

  it("does not rewrite the stored QQ settings or credential envelope when saving another channel", () => {
    const file = path.join(os.tmpdir(), "channels-settings.json");
    saveChannelsSettings({ qq: {
      enabled: true, listenMode: "loopback", port: 6200, accessToken: "synthetic-only",
      allowedPrivateUserIds: ["30000"], allowedGroupIds: [], groupRequireMention: true,
      groupReplyStyle: "reply-and-mention", groupToolPolicy: "off", groupMemoryPolicy: "shared-personal",
    } });
    const before = fs.readFileSync(file), qqBefore = JSON.parse(before.toString()).qq;
    const calls = encryptCalls;
    const saved = saveChannelsSettings({ feishu: { enabled: true, appId: "other-app" }, inboundPort: 3100 });
    const after = fs.readFileSync(file), parsed = JSON.parse(after.toString());
    expect(parsed.qq).toEqual(qqBefore);
    expect(qqMigrationDigest(after)).toBe(qqMigrationDigest(before));
    expect(parsed.feishu.appId).toBe("other-app"); expect(parsed.inboundPort).toBe(3100);
    expect(encryptCalls).toBe(calls);
    expect(saved.qq.accessToken).toBe("synthetic-only");
    expect(loadChannelsSettings().qq.accessToken).toBe("synthetic-only");
  });

  it.each(["synthetic-only", "plain:synthetic-only", "plain:enc:literal-token"])("upgrades a legacy plaintext fixture on an unrelated save without normalizing sparse QQ fields (%s)", stored => {
    const file = path.join(os.tmpdir(), "channels-settings.json");
    const qq = { enabled: true, listenMode: "loopback", accessToken: stored };
    fs.writeFileSync(file, JSON.stringify({ qq }), "utf8");
    const originalDigest = qqMigrationDigest(fs.readFileSync(file));
    const runtime = saveChannelsSettings({ mirrorToDesktop: false });
    const after = JSON.parse(fs.readFileSync(file, "utf8")).qq;
    expect(after).toEqual({ ...qq, accessToken: expect.stringMatching(/^enc:/) });
    expect(encryptCalls).toBe(1);
    const plaintext = stored.startsWith("plain:") ? stored.slice(6) : stored;
    expect(runtime.qq.accessToken).toBe(plaintext);
    expect(loadChannelsSettings().qq.accessToken).toBe(plaintext);
    const upgradedDigest = qqMigrationDigest(fs.readFileSync(file));
    expect(upgradedDigest).not.toBe(originalDigest); // an old exact-envelope preview must be refreshed
    saveChannelsSettings({ inboundPort: 3200 });
    expect(JSON.parse(fs.readFileSync(file, "utf8")).qq).toEqual(after);
    expect(qqMigrationDigest(fs.readFileSync(file))).toBe(upgradedDigest);
    expect(encryptCalls).toBe(1);
    // An actual QQ setting edit still goes through the usual save path.
    saveChannelsSettings({ qq: { ...runtime.qq, port: 6201, accessToken: "synthetic-new-token" } });
    expect(JSON.parse(fs.readFileSync(file, "utf8")).qq.port).toBe(6201);
    expect(qqMigrationDigest(fs.readFileSync(file))).not.toBe(upgradedDigest);
  });

  it.each(["qq-module-migration", "qq-module-adoption"])("preserves an admitted legacy credential envelope while durable %s evidence exists", marker => {
    const file = path.join(os.tmpdir(), "channels-settings.json");
    const qq = { enabled: true, listenMode: "loopback", accessToken: "plain:synthetic-only" };
    fs.writeFileSync(file, JSON.stringify({ qq }), "utf8");
    const digest = qqMigrationDigest(fs.readFileSync(file)), root = path.join(os.tmpdir(), marker);
    fs.mkdirSync(root); // synthetic marker; do not overwrite any existing directory
    try {
      const saved = saveChannelsSettings({ feishu: { enabled: false }, inboundPort: 3200 });
      expect(JSON.parse(fs.readFileSync(file, "utf8")).qq).toEqual(qq);
      expect(qqMigrationDigest(fs.readFileSync(file))).toBe(digest);
      expect(saved.qq.accessToken).toBe("synthetic-only");
      expect(encryptCalls).toBe(0);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it.each(["", "   ", "plain:", "plain:  "])("does not turn a known missing token into an opaque envelope (%j)", accessToken => {
    const file = path.join(os.tmpdir(), "channels-settings.json");
    const qq = { enabled: true, listenMode: "loopback", accessToken };
    fs.writeFileSync(file, JSON.stringify({ qq }), "utf8");
    saveChannelsSettings({ inboundPort: 3200 });
    expect(JSON.parse(fs.readFileSync(file, "utf8")).qq).toEqual(qq);
    expect(encryptCalls).toBe(0);
  });
});
