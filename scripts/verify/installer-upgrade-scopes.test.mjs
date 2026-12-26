// Run on Windows with NSISDIR set. Use real production macros, no registry writes or uninstaller execution.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const installer = fileURLToPath(new URL("../../build/installer/", import.meta.url));
const util = readFileSync(path.join(installer, "nsis-overrides/installUtil.nsh"), "utf8");
const helpers = util.slice(util.indexOf("Function GetInQuotes"), util.indexOf("Var /GLOBAL isTryToKeepShortcuts"));
const skip = process.platform !== "win32" || !process.env.NSISDIR;
for (const scenario of ["same", "missing", "different", "dual", "changed", "malformed"]) {
  test(`scope upgrade with ${scenario} HKCU installation`, { skip }, () => {
    const root = mkdtempSync(path.join(tmpdir(), "cyrene-nsis-scopes-"));
    try {
      const target = path.join(root, "Cyrene");
      mkdirSync(path.join(target, "skills"), { recursive: true });
      writeFileSync(path.join(target, "skills/test.txt"), "keep");
      if (scenario !== "missing") writeFileSync(path.join(target, "uninstall.exe"), "placeholder");
      const script = path.join(root, "test.nsi");
      writeFileSync(script, `Unicode true
Name "Cyrene scope fixture"
OutFile "fixture.exe"
RequestExecutionLevel user
SilentInstall silent
!pragma warning disable 6001
!include "${path.join(installer, "content-preservation.nsh")}"
!include "${path.join(installer, "upgrade-preservation.nsh")}"
!define INSTALL_REGISTRY_KEY "install"
!define UNINSTALL_REGISTRY_KEY "remove"
Var rootKey
Var installationDir
Var uninstallString
Var uninstallerFileName
Var installMode
${helpers}
!macro readReg VAR ROOT_KEY SUB_KEY NAME
  StrCpy \${VAR} ""
  \${If} "\${ROOT_KEY}" == "HKEY_CURRENT_USER"
    !if "\${NAME}" == "InstallLocation"
      StrCpy \${VAR} "$EXEDIR\\${scenario === "different" ? "Other" : "Cyrene"}"
    !else
      StrCpy \${VAR} '"$EXEDIR\\Cyrene\\uninstall.exe" /S'
    !endif
  \${EndIf}
!macroend
Function CheckFirstScope
  !insertmacro CyreneCheckMissingUninstaller
FunctionEnd
Section
  StrCpy $INSTDIR "$EXEDIR\\Cyrene"
  StrCpy $installMode "all"
  StrCpy $rootKey "SHELL_CONTEXT"
  StrCpy $uninstallString "${scenario === "malformed" ? "bad" : ""}"
  StrCpy $installationDir $INSTDIR
  ${scenario === "dual" ? "" : "Call CheckFirstScope"}
  ${scenario === "dual" ? "" : 'StrCpy $rootKey "HKEY_CURRENT_USER"'}
  StrCpy $uninstallerFileName "$INSTDIR\\${scenario === "changed" ? "other" : "uninstall"}.exe"
  !insertmacro CyreneBeforeOldUninstall
SectionEnd
`);
      const command = (file, args) => spawnSync(file, args, { cwd: root, encoding: "utf8", windowsHide: true, timeout: 30000 });
      const compile = command(path.join(process.env.NSISDIR, "Bin/makensis.exe"), ["-INPUTCHARSET", "UTF8", "-V2", script]);
      assert.ifError(compile.error);
      assert.equal(compile.status, 0, compile.stdout + compile.stderr);
      const run = command(path.join(root, "fixture.exe"), ["/S"]);
      assert.equal(run.status, scenario === "same" ? 0 : 2, String(run.error ?? run.stderr));
      const expected = scenario === "same" ? path.join(root, ".Cyrene.content-preserve") : target;
      assert.equal(readFileSync(path.join(expected, "skills/test.txt"), "utf8"), "keep");
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}
