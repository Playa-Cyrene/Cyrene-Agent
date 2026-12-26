"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join, resolve } = require("node:path");
const { tmpdir } = require("node:os");
const { runUpgradeChild } = require("./upgrade-integration-runner.cjs");

for (const exitCode of [0, 7]) {
  test(`removes a child-owned temporary profile after process exit ${exitCode}`, () => {
    const external = fs.mkdtempSync(join(tmpdir(), "qq-upgrade-runner-observation-"));
    try {
      const report = join(external, "root.txt");
      const fixture = `
        const fs = require("node:fs");
        const { join, resolve } = require("node:path");
        const { tmpdir } = require("node:os");
        const assert = require("node:assert/strict");
        const root = process.env.QQ_UPGRADE_RUNNER_ROOT;
        assert.equal(resolve(tmpdir()), resolve(root));
        fs.writeFileSync(process.env.FIXTURE_REPORT, root);
        const profile = fs.mkdtempSync(join(root, "profile-"));
        const fd = fs.openSync(join(profile, "held-file"), "w");
        fs.writeSync(fd, "synthetic");
        setTimeout(() => {
          assert.ok(fs.existsSync(profile), "parent must not delete a live profile");
          process.exit(Number(process.env.FIXTURE_EXIT));
        }, 100);
      `;
      const result = runUpgradeChild(process.execPath, ["-e", fixture], {
        ...process.env, FIXTURE_REPORT: report, FIXTURE_EXIT: String(exitCode),
      });
      assert.equal(result, exitCode);
      const root = fs.readFileSync(report, "utf8");
      assert.notEqual(resolve(root), resolve(external));
      assert.equal(fs.existsSync(root), false, "parent must remove the temporary directory");
      assert.equal(fs.existsSync(report), true, "unrelated directory must be untouched");
    } finally {
      fs.rmSync(external, { recursive: true, force: true });
    }
  });
}
test("reports a child launch failure", () => {
  const notExecutable = join(tmpdir(), "qq-upgrade-no-executable-" + require("node:crypto").randomUUID());
  assert.equal(runUpgradeChild(notExecutable, []), 1);
});
test("requires the child completion marker for an Electron scenario", () => {
  const fixture = `require("node:fs").writeFileSync(require("node:path").join(process.env.QQ_UPGRADE_RUNNER_ROOT, "assertions-passed"), "success")`;
  assert.equal(runUpgradeChild(process.execPath, ["-e", fixture], process.env, "success"), 0);
  assert.equal(runUpgradeChild(process.execPath, ["-e", ""], process.env, "success"), 1);
});
test("does not report success if profile removal fails", t => {
  const original = fs.rmSync;
  let ownedRoot;
  const mock = t.mock.method(fs, "rmSync", path => {
    ownedRoot = path;
    throw Object.assign(Error("synthetic removal failure"), { code: "EPERM" });
  });
  try {
    assert.equal(runUpgradeChild(process.execPath, ["-e", ""]), 1);
    assert.ok(ownedRoot);
  } finally {
    mock.mock.restore();
    if (ownedRoot) original(ownedRoot, { recursive: true, force: true });
  }
});
