import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import plugin from "../../examples/system-status/index.cjs";

function register() {
  const tools = new Map();
  const ipc = new Map();
  plugin.register({
    registerTool: tool => tools.set(tool.id, tool),
    registerIpc: (name, callback) => ipc.set(name, callback),
    log() {},
  });
  return { snapshot: ipc.get("snapshot"), disk: tools.get("system-status_disk") };
}

test("Linux 快照和查询工具读取真实根文件系统", { skip: process.platform !== "linux" }, async () => {
  const { snapshot, disk } = register();
  const stats = await fs.promises.statfs("/");
  const { disks } = await snapshot();
  assert.equal(disks[0]?.name, "/");
  assert.equal(disks[0].totalGb, Math.round(stats.blocks * stats.bsize / 1024 ** 3 * 10) / 10);
  assert.match(await disk.execute({}), /磁盘 \/: 已用/);
});

test("Linux 面板按设备去重，磁盘工具仍可查询同一设备的其他挂载点", { skip: process.platform !== "linux" }, async t => {
  const { snapshot, disk } = register();
  const read = fs.promises.readFile.bind(fs.promises);
  t.mock.method(fs.promises, "readFile", (name, ...args) => name === "/proc/self/mountinfo" ? [
    "54 43 0:38 /@home /home rw - btrfs /dev/nvme0n1p2 rw",
    "43 1 0:38 /@ / rw - btrfs /dev/nvme0n1p2 rw",
    "50 43 0:52 / /tmp rw - tmpfs tmpfs rw",
    "56 43 8:1 / /mnt/archive\\040disk rw - ext4 /dev/sda1 rw",
    "57 43 8:2 / /gone rw - ext4 /dev/sda2 rw",
  ].join("\n") : read(name, ...args));
  const statfs = t.mock.method(fs.promises, "statfs", async (mount) => {
    if (mount === "/gone") throw new Error("unmounted");
    return { blocks: 100, bfree: 25, bavail: 20, bsize: 1024 ** 3 };
  });
  const { disks } = await snapshot();
  assert.deepEqual(disks.map(d => d.name), ["/", "/mnt/archive disk"]);
  assert.equal(disks[0].usedGb, 75);
  assert.match(await disk.execute({ drive: "/home" }), /磁盘 \/home: 已用/);
  assert.equal(statfs.mock.calls.at(-1).arguments[0], "/home");
  assert.match(await disk.execute({ drive: "/mnt/archive disk" }), /剩余 20\.0 GB/);
  assert.match(await disk.execute({ drive: "/gone" }), /无法读取/);
  const calls = statfs.mock.callCount();
  for (const drive of ["/home/subdir", "/tmp", "/not-a-volume"]) {
    assert.match(await disk.execute({ drive }), /无法读取/);
  }
  assert.equal(statfs.mock.callCount(), calls);
});

test("无磁盘数据时不显示虚构盘符，挂载点按文本显示", async () => {
  const html = fs.readFileSync(new URL("../../examples/system-status/ui.html", import.meta.url), "utf8");
  const dom = new JSDOM(html, { runScripts: "outside-only" });
  try {
    dom.window.require = () => ({ ipcRenderer: { invoke: async () => ({}), send() {} } });
    dom.window.eval(dom.window.document.querySelector("script").textContent);
    await Promise.resolve();
    const list = dom.window.document.getElementById("diskList");
    assert.doesNotMatch(list.textContent, /[CDE]:/);
    dom.window.renderSnapshot({ disks: [{ name: "/mnt/<b>data</b>", usedGb: 3, totalGb: 10, percent: 30 }] });
    assert.equal(list.querySelector(".disk-name").textContent, "/mnt/<b>data</b>");
    assert.equal(list.querySelector("b"), null);
  } finally { dom.window.close(); }
});
