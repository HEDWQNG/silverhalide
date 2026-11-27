# 桌面端构建：工具链准备

桌面宿主是 .NET Framework 4.8 + WebView2 的 WinForms 程序，**不需要装 285MB 的 .NET SDK**。
编译只需要两样东西，都放在同一个工具目录下（默认 `C:\Users\Administrator\.local\dotnet-tmp`，
可用 `node scripts/build-desktop.mjs --tools <目录>` 指定）：

```
<tools>/
├── roslyn/tasks/net472/csc.exe            Roslyn 编译器（C# 12 支持）
├── webview2/lib/net462/                   WebView2 托管 DLL
└── webview2/runtimes/win-x64/native/      WebView2Loader.dll
```

## 一次性准备

两个包都从 nuget 全球 CDN 取（国内可达，实测约 2.8MB/s；`aka.ms` 与 nuget.org 主域在本机为 0 速度）：

```bash
TOOLS=~/.local/dotnet-tmp && mkdir -p "$TOOLS" && cd "$TOOLS"

# 1) Roslyn 编译器工具集（约 21MB）
curl -L -o roslyn.nupkg \
  https://globalcdn.nuget.org/packages/microsoft.net.compilers.toolset.4.11.0.nupkg
mkdir -p roslyn && unzip -oq roslyn.nupkg -d roslyn

# 2) WebView2 SDK（约 8.7MB）
curl -L -o webview2.nupkg \
  https://globalcdn.nuget.org/packages/microsoft.web.webview2.1.0.2903.40.nupkg
mkdir -p webview2 && unzip -oq webview2.nupkg -d webview2
```

`unzip` 若不可用，可用 PowerShell：
`Expand-Archive -Path roslyn.nupkg -DestinationPath roslyn`（`webview2` 同理）。

## 为什么不用官方安装包

| 方案 | 下载量 | 结论 |
|---|---|---|
| `winget install Microsoft.DotNet.SDK.8` | ~285MB | 本机 winget 在非交互环境卡在进度条渲染，装不上 |
| `dotnet-install.ps1` | ~285MB | 需要改执行策略或去 MOTW，属于削弱安全设置，不做 |
| **Roslyn + WebView2 包** | **~30MB** | 直接用系统自带的 .NET Framework 4.8 运行时，产物仅 20KB |

## 运行时依赖（不是构建依赖）

- **.NET Framework 4.8**：Windows 10 1903+ / Windows 11 自带，无需安装
- **WebView2 Runtime**：Windows 11 自带；Windows 10 若缺失，安装包会弹窗引导下载

## 打包

```bash
npm run package:win     # 前端构建 → 编译宿主 → NSIS 出安装包
```

NSIS 复用 electron-builder 缓存里的 `makensis.exe`
（`%LOCALAPPDATA%\electron-builder\Cache\nsis-3.0.4.1\...`），不用另装；换机器时用
`--makensis` 指定，或装一套 NSIS 3.x。
