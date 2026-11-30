// Node launcher for the isolated Electron upgrade harness. Never launch Cyrene.
"use strict";
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { spawnSync } = require("node:child_process");

function runUpgradeChild(executable, args, env = process.env, expectedScenario) {
  // Own the outer directory in Node, not in the Electron process using it.
  const root = fs.mkdtempSync(join(tmpdir(), "qq-upgrade-runner-"));
  const childEnv = { ...env };
  for (const key of Object.keys(childEnv)) {
    if (["TMP", "TEMP", "TMPDIR", "QQ_UPGRADE_RUNNER_ROOT", "ELECTRON_RUN_AS_NODE"].includes(key.toUpperCase())) delete childEnv[key];
  }
  Object.assign(childEnv, { TMP: root, TEMP: root, TMPDIR: root, QQ_UPGRADE_RUNNER_ROOT: root });
  let status = 1;
  try {
    const result = spawnSync(executable, args, { env: childEnv, stdio: "inherit", timeout: 75000, windowsHide: true });
    if (result.error) console.error("UPGRADE_CHILD_FAILED", result.error);
    else if (result.signal) console.error("UPGRADE_CHILD_SIGNAL", result.signal);
    else {
      status = result.status ?? 1;
      if (status === 0 && expectedScenario !== undefined) {
        // An early Electron exit is not proof that the harness finished.
        status = 1;
        if (fs.readFileSync(join(root, "assertions-passed"), "utf8") !== expectedScenario) {
          throw Error("Upgrade assertions did not complete for the requested scenario");
        }
        status = 0;
      }
    }
  } catch (error) {
    console.error("UPGRADE_CHILD_FAILED", error);
  } finally {
    // spawnSync has returned: Electron is no longer using its Chromium profile.
    // Retry transient OS file-release delays, but never hide cleanup failures.
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    } catch (error) {
      console.error("CLEANUP_INCOMPLETE", root, error);
      status = 1;
    }
  }
  return status;
}

if (require.main === module) {
  const electron = require("electron");
  const scenario = process.env.QQ_UPGRADE_SCENARIO || "success";
  const status = runUpgradeChild(electron, ["--headless", "--ozone-platform=headless", join(__dirname, "upgrade-integration-electron.cjs")], process.env, scenario);
  if (status === 0) console.log(`ALL_REAL_UPGRADE_ELECTRON_PASS scenario=${scenario}`);
  process.exitCode = status;
}
module.exports = { runUpgradeChild };
