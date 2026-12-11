; Silverhalide · 创意胶片边框 —— NSIS 安装脚本（.NET Framework 4.8 + WebView2 宿主）
;
; 体积目标：安装包约 2MB，安装后约 2.5MB。远小于 Electron 版的 109MB/311MB。
; 运行时依赖：.NET Framework 4.8（Win10 1903+ / Win11 自带）与 WebView2 Runtime
; （Win11 自带；Win10 若缺失由安装包引导下载）。
;
; 构建：makensis /DAPP_VERSION=0.1.2 /DOUT_DIR=... setup.nsi
; 由 scripts/package-desktop.mjs 调用，不要手工传参以外的路径。

Unicode true
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "WordFunc.nsh"

; ---- 版本与路径（由构建脚本通过 /D 传入，缺省值仅供本地直跑） ----
!ifndef APP_VERSION
  !define APP_VERSION "0.1.2"
!endif
!ifndef OUT_DIR
  !define OUT_DIR "..\desktop\out"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "..\build\icon.ico"
!endif

!define APP_NAME "Silverhalide"
!define APP_EXE "Silverhalide.exe"
!define APP_PUBLISHER "Silverhalide"
!define APP_ID "Silverhalide"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"

Name "${APP_NAME}"
OutFile "..\release\Silverhalide-Setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "Software\${APP_ID}" "InstallDir"
RequestExecutionLevel user
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "Silverhalide · 创意胶片边框"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "© ${APP_PUBLISHER}"

; ---- 界面 ----
!define MUI_ABORTWARNING
!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即运行 ${APP_NAME}"

!define MUI_WELCOMEPAGE_TITLE "${APP_NAME} · 创意胶片边框"
!define MUI_WELCOMEPAGE_TEXT "本程序将安装 ${APP_NAME} 到你的电脑。$\r$\n$\r$\n纯本地图片处理：导入 → 裁剪 → 套边框 → 导出，全程不上传。$\r$\n$\r$\n需要 .NET Framework 4.8 与 WebView2 运行时（Windows 11 已自带）。"

!define MUI_DIRECTORYPAGE_TEXT_TOP "选择 ${APP_NAME} 的安装位置。$\r$\n$\r$\n默认装到当前用户目录，不需要管理员权限。"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

; ---- 运行时依赖检查 ----
; .NET Framework 4.8：Release 值 >= 528040
!macro CheckDotNet
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $0 == ""
    ReadRegDWORD $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${EndIf}
  ${If} $0 < 528040
    ${If} ${Cmd} `MessageBox MB_YESNO|MB_ICONEXCLAMATION ".NET Framework 4.8 未安装，本程序无法运行。$\r$\n$\r$\n是否现在打开下载页面？" IDYES`
      ExecShell "open" "https://dotnet.microsoft.com/download/dotnet-framework/net48"
    ${EndIf}
  ${EndIf}
!macroend

; WebView2 Runtime：优先查 64 位，再查 32 位
!macro CheckWebView2
  SetRegView 64
  ReadRegStr $1 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $1 == ""
    ReadRegStr $1 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  SetRegView lastused
  ${If} $1 == ""
    ${If} ${Cmd} `MessageBox MB_YESNO|MB_ICONEXCLAMATION "未检测到 WebView2 运行时，本程序无法显示界面。$\r$\n$\r$\n是否现在打开下载页面？" IDYES`
      ExecShell "open" "https://developer.microsoft.com/microsoft-edge/webview2/"
    ${EndIf}
  ${EndIf}
!macroend

; ---- 安装 ----
Section "主程序" SEC_MAIN
  SetOutPath "$INSTDIR"
  SetOverwrite on

  ; 先关掉可能正在运行的旧实例，避免文件占用。旧宿主可能不在 $INSTDIR（便携运行），
  ; 所以无条件执行；便携宿主由本安装器启动后会自行退出，这里直接结束它也避免单实例竞态。
  ; 注意：不能加 /T——安装器是宿主拉起的子进程，杀进程树会把安装器自己杀掉。
  ExecWait '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXE}"' $2

  ; taskkill 返回后进程未必已完全退出、文件也未必解锁：目标目录里有旧 exe 时轮询到可写为止
  ; （最长约 10 秒）。以追加方式打开一次即验证写权限，成功说明旧进程已经放开 exe。
  ${If} ${FileExists} "$INSTDIR\${APP_EXE}"
    StrCpy $R0 0
    ${Do}
      ClearErrors
      FileOpen $R1 "$INSTDIR\${APP_EXE}" a
      ${IfNot} ${Errors}
        FileClose $R1
        ${Break}
      ${EndIf}
      ${If} $R0 >= 50
        ${IfNot} ${Silent}
          MessageBox MB_OK|MB_ICONSTOP "Silverhalide 仍在运行，无法覆盖文件。$\r$\n请手动退出应用后重新安装。"
        ${EndIf}
        SetErrorLevel 2
        Abort
      ${EndIf}
      Sleep 200
      IntOp $R0 $R0 + 1
    ${Loop}
  ${EndIf}

  File "${OUT_DIR}\${APP_EXE}"
  File "${OUT_DIR}\Silverhalide.ico"
  File "${OUT_DIR}\Microsoft.Web.WebView2.Core.dll"
  File "${OUT_DIR}\Microsoft.Web.WebView2.WinForms.dll"
  File "${OUT_DIR}\WebView2Loader.dll"

  SetOutPath "$INSTDIR\dist"
  File /r "${OUT_DIR}\dist\*.*"

  ; 快捷方式
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\Silverhalide.ico"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\uninstall.exe"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\Silverhalide.ico"

  ; 卸载信息（控制面板/设置里可见）
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME} · 创意胶片边框"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\Silverhalide.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $3 $4 $5
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" $3

  WriteRegStr HKCU "Software\${APP_ID}" "InstallDir" "$INSTDIR"

  WriteUninstaller "$INSTDIR\uninstall.exe"

  !insertmacro CheckDotNet
  !insertmacro CheckWebView2
SectionEnd

; ---- 静默更新回调 ----
; 静默安装成功：拉起新版本（向导模式由完成页的「立即运行」负责，避免重复启动）。
; 便携运行时 $INSTDIR 里原本没有 exe，安装过程不会 taskkill 旧宿主；宿主在拉起安装器后
; 约 400ms 自行退出。这里再等 1.5 秒，确保单实例互斥已释放，避免新进程把旧窗口拉到前台
; 后自己退出、最终留下「应用没了」。
Function .onInstSuccess
  ${If} ${Silent}
    Sleep 1500
    Exec '"$INSTDIR\${APP_EXE}"'
  ${EndIf}
FunctionEnd

; 静默安装失败：拉起安装目录里现有的 exe，不能把用户留在「应用没了」的状态。
; 同样等 1.5 秒，避免旧宿主尚未退出时单实例互斥把新进程顶掉。
; 便携运行（$INSTDIR 原本没有 exe）时给一条可操作提示：原 exe 还在用户下载的位置。
Function .onInstFailed
  ${If} ${Silent}
    ${If} ${FileExists} "$INSTDIR\${APP_EXE}"
      Sleep 1500
      Exec '"$INSTDIR\${APP_EXE}"'
    ${Else}
      MessageBox MB_OK|MB_ICONSTOP "更新未完成，原来的应用没有被改动。$\r$\n请重新运行你原来的 Silverhalide.exe。"
    ${EndIf}
  ${EndIf}
FunctionEnd

; ---- 卸载 ----
Section "Uninstall"
  ExecWait '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXE}"' $2

  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\Silverhalide.ico"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\uninstall.exe"

  RMDir /r "$INSTDIR\dist"
  RMDir "$INSTDIR"

  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  Delete "$DESKTOP\${APP_NAME}.lnk"

  ; WebView2 用户数据（缓存/本地存储）
  RMDir /r "$LOCALAPPDATA\Silverhalide"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\${APP_ID}"
SectionEnd
