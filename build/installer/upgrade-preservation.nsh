!ifndef CYRENE_UPGRADE_PRESERVATION_INCLUDED
!define CYRENE_UPGRADE_PRESERVATION_INCLUDED
!include "FileFunc.nsh"

Var CyreneOldDir
Var CyreneTargetDir
Var CyreneOtherDir
Var CyreneOtherUninstallString
Var CyreneOtherUninstaller
Var CyrenePathCheck
Var CyrenePathParent
Var CyrenePathAttributes
Var CyreneCompareLength
Var CyreneComparePath
Var CyreneOldRoot
Var CyreneTargetRoot
Var CyreneOldUninstallProtected
Var CyreneDeferredUninstaller
Var CyreneFullPathValue
Var CyreneFullPathLength
Var CyrenePathSuffix
Var CyrenePathComponent
Var CyrenePathError

; NSIS 的 GetFullPathName 会查询磁盘，父目录尚不存在时可能置 Errors。
; Win32 API 只规范化字符串；检查返回值及缓冲区长度，不能把截断/失败当作有效路径。
!macro CyreneFullPath SOURCE OUTPUT
  ${If} "${SOURCE}" == ""
    !insertmacro CyreneContentFailure "无法确定空路径"
  ${EndIf}
  Push $0
  Push $1
  System::Call 'kernel32::GetFullPathNameW(w "${SOURCE}", i ${NSIS_MAX_STRLEN}, w .r0, p 0) i.r1'
  StrCpy $CyreneFullPathValue $0
  StrCpy $CyreneFullPathLength $1
  Pop $1
  Pop $0
  ${If} $CyreneFullPathLength <= 0
  ${OrIf} $CyreneFullPathLength >= ${NSIS_MAX_STRLEN}
    !insertmacro CyreneContentFailure "无法规范化路径或路径过长：${SOURCE}"
  ${EndIf}
  StrCpy ${OUTPUT} $CyreneFullPathValue
!macroend

!macro CyreneCanonicalInstallDir SOURCE OUTPUT ROOT
  !insertmacro CyreneFullPath "${SOURCE}" ${OUTPUT}
  ${GetRoot} "${OUTPUT}" ${ROOT}
  ${If} ${OUTPUT} == ${ROOT}
  ${OrIf} ${OUTPUT} == "${ROOT}\"
    !insertmacro CyreneContentFailure "不能把磁盘或共享根目录作为安装目录：${OUTPUT}"
  ${EndIf}
  ; GetFullPathName 可保留用户输入的尾斜杠，比较前去掉，避免嵌套前缀变成双斜杠。
  ${Do}
    StrCpy $CyreneComparePath "${OUTPUT}" 1 -1
    ${If} $CyreneComparePath != "\"
      ${ExitDo}
    ${EndIf}
    StrCpy ${OUTPUT} "${OUTPUT}" -1
  ${Loop}

  ; GetFullPathName 不展开 8.3 别名，直接比较会漏掉真实嵌套目录。
  ; 新目标可能尚不存在，只展开已存在的祖先，再接回未经创建的后缀。
  StrCpy $CyrenePathCheck ${OUTPUT}
  StrCpy $CyrenePathSuffix ""
  ${Do}
    Push $0
    Push $1
    System::Call 'kernel32::GetLongPathNameW(w "$CyrenePathCheck", w .r0, i ${NSIS_MAX_STRLEN}) i.r1 ?e'
    Pop $CyrenePathError
    StrCpy $CyreneFullPathValue $0
    StrCpy $CyreneFullPathLength $1
    Pop $1
    Pop $0
    ${If} $CyreneFullPathLength > 0
      ${If} $CyreneFullPathLength >= ${NSIS_MAX_STRLEN}
        !insertmacro CyreneContentFailure "展开长路径后超出长度限制：${OUTPUT}"
      ${EndIf}
      ; 根祖先自带尾斜杠，后缀已有前导斜杠，不能拼成两个分隔符。
      StrCpy $CyrenePathComponent $CyreneFullPathValue 1 -1
      ${If} $CyrenePathComponent == "\"
      ${AndIf} $CyrenePathSuffix != ""
        StrCpy $CyreneFullPathValue $CyreneFullPathValue -1
        IntOp $CyreneFullPathLength $CyreneFullPathLength - 1
      ${EndIf}
      StrLen $CyreneCompareLength $CyrenePathSuffix
      IntOp $CyreneCompareLength $CyreneCompareLength + $CyreneFullPathLength
      ${If} $CyreneCompareLength >= ${NSIS_MAX_STRLEN}
        !insertmacro CyreneContentFailure "展开长路径后超出长度限制：${OUTPUT}"
      ${EndIf}
      StrCpy ${OUTPUT} "$CyreneFullPathValue$CyrenePathSuffix"
      ${ExitDo}
    ${EndIf}
    ; 只有文件/父目录不存在才可回退祖先；权限或其他错误不能当成可新建目录。
    ${If} $CyrenePathError != 2
    ${AndIf} $CyrenePathError != 3
      !insertmacro CyreneContentFailure "无法确认路径的长文件名：${OUTPUT}（$CyrenePathError）"
    ${EndIf}
    ${GetParent} "$CyrenePathCheck" $CyrenePathParent
    ${If} $CyrenePathParent == ${ROOT}
      StrCpy $CyrenePathParent "$CyrenePathParent\"
    ${EndIf}
    ${If} $CyrenePathParent == ""
    ${OrIf} $CyrenePathParent == $CyrenePathCheck
      !insertmacro CyreneContentFailure "无法找到有效的已存在父目录：${OUTPUT}"
    ${EndIf}
    ${GetFileName} "$CyrenePathCheck" $CyrenePathComponent
    StrCpy $CyrenePathSuffix "\$CyrenePathComponent$CyrenePathSuffix"
    StrCpy $CyrenePathCheck $CyrenePathParent
  ${Loop}
!macroend

; 拒绝路径自身或任何已存在的祖先是重解析点，避免文本路径检查被 junction 绕过。
!macro CyreneRequirePlainPath CONTENT_PATH
  !insertmacro CyreneFullPath "${CONTENT_PATH}" $CyrenePathCheck
  ${Do}
    Push $0
    System::Call 'kernel32::GetFileAttributesW(w "$CyrenePathCheck") i.r0'
    StrCpy $CyrenePathAttributes $0
    Pop $0
    ${If} $CyrenePathAttributes != -1
      IntOp $CyrenePathAttributes $CyrenePathAttributes & 0x400
      ${If} $CyrenePathAttributes != 0
        !insertmacro CyreneContentFailure "重解析路径：${CONTENT_PATH}"
      ${EndIf}
    ${EndIf}
    ${GetParent} "$CyrenePathCheck" $CyrenePathParent
    ${If} $CyrenePathParent == ""
    ${OrIf} $CyrenePathParent == $CyrenePathCheck
      ${ExitDo}
    ${EndIf}
    StrCpy $CyrenePathCheck $CyrenePathParent
  ${Loop}
!macroend

!macro CyreneReadOtherInstallation
  !insertmacro readReg $CyreneOtherUninstallString "HKEY_CURRENT_USER" "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ${If} $CyreneOtherUninstallString == ""
    !ifdef UNINSTALL_REGISTRY_KEY_2
      !insertmacro readReg $CyreneOtherUninstallString "HKEY_CURRENT_USER" "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
    !endif
  ${EndIf}
  !insertmacro readReg $CyreneOtherDir "HKEY_CURRENT_USER" "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $CyreneOtherDir == ""
  ${AndIf} $CyreneOtherUninstallString != ""
      !insertmacro GetInQuotes $CyreneOtherUninstaller "$CyreneOtherUninstallString"
      ${If} $CyreneOtherUninstaller != ""
        Push $CyreneOtherUninstaller
        Call GetFileParent
        Pop $CyreneOtherDir
      ${EndIf}
  ${EndIf}
!macroend

; 上游找不到有效卸载信息时会直接返回；已有安装/目标内容不能因此绕过保护。
!macro CyreneCheckMissingUninstaller
  !insertmacro CyreneCanonicalInstallDir "$INSTDIR" $CyreneTargetDir $CyreneTargetRoot
  !insertmacro CyreneRequirePlainPath "$CyreneTargetDir"
  !insertmacro CyreneRequirePlainPath "$CyreneTargetDir\..\.Cyrene.content-preserve"
  !insertmacro CyreneRequirePlainPath "$CyreneTargetDir\..\.Cyrene.models-preserve"
  !insertmacro CyreneCheckContentStaging "$CyreneTargetDir\..\.Cyrene.content-preserve"
  !insertmacro readReg $CyreneOtherDir "$rootKey" "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $CyreneOtherDir != ""
    !insertmacro CyreneContentFailure "旧卸载信息缺失或无效，无法安全覆盖现有安装：$CyreneOtherDir；$INSTDIR"
  ${EndIf}
  ; all 模式的第二次 HKCU 查询可能没有旧安装；此时第一次卸载已安全恢复 models。
  ; 仅本次流程真实保护成功后允许这些目标内容，不能把普通陈旧注册误认成已迁移。
  ${If} $CyreneOldUninstallProtected != "1"
    ${If} ${FileExists} "$INSTDIR\prompts"
    ${OrIf} ${FileExists} "$INSTDIR\skills"
    ${OrIf} ${FileExists} "$INSTDIR\models"
      ; all 模式的第一次查找只查 HKLM。仅在没有任何机器安装记录，且下一次
      ; HKCU 查找可核实同目录卸载器时，延后到真正调用该卸载器之前保护内容。
      ${If} $installMode == "all"
      ${AndIf} $rootKey == "SHELL_CONTEXT"
      ${AndIf} $uninstallString == ""
        !insertmacro CyreneReadOtherInstallation
        ${If} $CyreneOtherDir != ""
        ${AndIf} $CyreneOtherUninstallString != ""
          !insertmacro GetInQuotes $CyreneOtherUninstaller "$CyreneOtherUninstallString"
          ${If} $CyreneOtherUninstaller != ""
          ${AndIf} ${FileExists} "$CyreneOtherUninstaller"
          ${AndIfNot} ${FileExists} "$CyreneOtherUninstaller\*.*"
            !insertmacro CyreneRequirePlainPath "$CyreneOtherUninstaller"
            !insertmacro CyreneCanonicalInstallDir "$CyreneOtherDir" $CyreneOldDir $CyreneOldRoot
            ${GetParent} "$CyreneOtherUninstaller" $CyreneOtherDir
            !insertmacro CyreneCanonicalInstallDir "$CyreneOtherDir" $CyreneOtherDir $CyreneOldRoot
            ${If} $CyreneOldDir == $CyreneTargetDir
            ${AndIf} $CyreneOtherDir == $CyreneTargetDir
              StrCpy $CyreneDeferredUninstaller $CyreneOtherUninstaller
              ClearErrors
              Return
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}
      !insertmacro CyreneContentFailure "没有有效旧卸载信息，目标已有用户内容：$INSTDIR"
    ${EndIf}
  ${EndIf}
!macroend

; 仅由锁定版本的 installUtil.nsh 调用：此时范围、旧目录和向导最终目标均已确定，
; CHECK_APP_RUNNING 已完成，尚未复制或执行任何旧卸载器。不要移回 .onInit/页面离开钩子。
!macro CyreneBeforeOldUninstall
  ; 外层初始化已释放目录；内层实际调用旧卸载器前再次释放。
  SetOutPath "$TEMP"
  !insertmacro CyreneCanonicalInstallDir "$installationDir" $CyreneOldDir $CyreneOldRoot
  !insertmacro CyreneCanonicalInstallDir "$INSTDIR" $CyreneTargetDir $CyreneTargetRoot

  ${If} $CyreneDeferredUninstaller != ""
    ${If} $rootKey != "HKEY_CURRENT_USER"
    ${OrIf} $CyreneOldDir != $CyreneTargetDir
    ${OrIf} $CyreneDeferredUninstaller != $uninstallerFileName
    ${OrIfNot} ${FileExists} "$uninstallerFileName"
      !insertmacro CyreneContentFailure "当前用户的旧安装信息已变化：$INSTDIR"
    ${EndIf}
    !insertmacro CyreneRequirePlainPath "$uninstallerFileName"
  ${EndIf}

  ; all-users 安装随后还会卸载 HKCU。必须在第一次卸载前排除多目录歧义，
  ; 包括第二个目录为目标祖先但没有 prompts/skills/models 的情况。
  ${If} $installMode == "all"
  ${AndIf} $rootKey == "SHELL_CONTEXT"
    !insertmacro CyreneReadOtherInstallation
    ${If} $CyreneOtherDir != ""
    ${OrIf} $CyreneOtherUninstallString != ""
      !insertmacro CyreneContentFailure "检测到两个安装范围的旧安装：$CyreneOldDir；$CyreneOtherDir。请先分别处理旧安装。"
    ${EndIf}
  ${EndIf}

  !insertmacro CyreneRequirePlainPath "$CyreneOldDir"
  !insertmacro CyreneRequirePlainPath "$CyreneTargetDir"
  !insertmacro CyreneRequirePlainPath "$CyreneOldDir\prompts"
  !insertmacro CyreneRequirePlainPath "$CyreneOldDir\skills"
  !insertmacro CyreneRequirePlainPath "$CyreneOldDir\models"
  !insertmacro CyreneRequirePlainPath "$CyreneTargetDir\..\.Cyrene.content-preserve"
  !insertmacro CyreneRequirePlainPath "$CyreneTargetDir\..\.Cyrene.models-preserve"
  !insertmacro CyreneCheckContentStaging "$CyreneOldDir\..\.Cyrene.content-preserve"
  !insertmacro CyreneCheckContentStaging "$CyreneTargetDir\..\.Cyrene.content-preserve"

  ${If} $CyreneOldDir == $CyreneTargetDir
    Push $INSTDIR
    StrCpy $INSTDIR $CyreneOldDir
    !insertmacro CyrenePreserveContent
    Pop $INSTDIR
  ${Else}
    ${GetRoot} "$CyreneOldDir" $CyreneOldRoot
    ${GetRoot} "$CyreneTargetDir" $CyreneTargetRoot
    ${If} $CyreneOldRoot != $CyreneTargetRoot
      !insertmacro CyreneContentFailure "跨磁盘迁移需先保留旧安装：$CyreneOldDir -> $CyreneTargetDir"
    ${EndIf}
    StrCpy $CyreneComparePath "$CyreneOldDir\"
    StrLen $CyreneCompareLength $CyreneComparePath
    StrCpy $CyreneComparePath "$CyreneTargetDir\" $CyreneCompareLength
    ${If} $CyreneComparePath == "$CyreneOldDir\"
      !insertmacro CyreneContentFailure "新目录位于旧安装内：$CyreneTargetDir"
    ${EndIf}
    StrCpy $CyreneComparePath "$CyreneTargetDir\"
    StrLen $CyreneCompareLength $CyreneComparePath
    StrCpy $CyreneComparePath "$CyreneOldDir\" $CyreneCompareLength
    ${If} $CyreneComparePath == "$CyreneTargetDir\"
      !insertmacro CyreneContentFailure "旧目录位于新安装内：$CyreneOldDir"
    ${EndIf}

    ; 新目录或任一旧/新暂存中已有内容时，不猜测合并顺序，不启动旧卸载器。
    ${If} ${FileExists} "$CyreneTargetDir\prompts"
    ${OrIf} ${FileExists} "$CyreneTargetDir\skills"
    ${OrIf} ${FileExists} "$CyreneTargetDir\models"
    ${OrIf} ${FileExists} "$CyreneOldDir\..\.Cyrene.content-preserve\prompts"
    ${OrIf} ${FileExists} "$CyreneOldDir\..\.Cyrene.content-preserve\skills"
    ${OrIf} ${FileExists} "$CyreneOldDir\..\.Cyrene.models-preserve"
    ${OrIf} ${FileExists} "$CyreneTargetDir\..\.Cyrene.content-preserve\prompts"
    ${OrIf} ${FileExists} "$CyreneTargetDir\..\.Cyrene.content-preserve\skills"
    ${OrIf} ${FileExists} "$CyreneTargetDir\..\.Cyrene.models-preserve"
      !insertmacro CyreneContentFailure "更改目录时发现已有用户内容或暂存：$CyreneTargetDir"
    ${EndIf}
    ClearErrors
    CreateDirectory "$CyreneTargetDir\..\.Cyrene.content-preserve"
    CreateDirectory "$CyreneTargetDir"
    ${If} ${Errors}
      !insertmacro CyreneContentFailure "$CyreneTargetDir"
    ${EndIf}
    !insertmacro CyreneMoveContent "$CyreneOldDir\prompts" "$CyreneTargetDir\..\.Cyrene.content-preserve\prompts"
    !insertmacro CyreneMoveContent "$CyreneOldDir\skills" "$CyreneTargetDir\..\.Cyrene.content-preserve\skills"
    ; 直接放入最终 models，防止同一父目录下的旧卸载器把公共暂存又还原到旧目录。
    !insertmacro CyreneMoveContent "$CyreneOldDir\models" "$CyreneTargetDir\models"
  ${EndIf}
  StrCpy $CyreneOldUninstallProtected "1"
  ClearErrors
!macroend
!endif
