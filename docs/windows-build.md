# Windows 打包流程

面向：需要出 Windows 安装包的人。把 `dist/` 打进一个 .NET Framework 4.8 + WebView2 的 WinForms 宿主
（不捆绑 Chromium），页面与浏览器版完全一致，安装包约 1.4MB。

## 结论先看

| 项 | 值 |
|---|---|
| 安装包 | `release/Silverhalide-Setup-<版本>.exe`，约 **1.4 MB** |
| 安装后 | 约 **2.3 MB**（`%LOCALAPPDATA%\Programs\Silverhalide`） |
| 技术栈 | .NET Framework 4.8 + WebView2（WinForms 宿主）+ 前端 dist |
| 终端用户依赖 | .NET Framework 4.8（Win10 1903+ 自带）+ WebView2 Runtime（Win11 自带，Win10 多数随 Edge 已具备；缺失时安装包会弹窗引导下载） |

不再使用 Electron。Electron 版安装包 109MB、安装后 311MB，体积几乎全是自带的 Chromium。

Android 侧见 [android-build.md](android-build.md)。

## 前置依赖

### 构建机（装一次，约 30MB）

| 依赖 | 版本 / 位置 | 用途 | 本机状态 |
|---|---|---|---|
| Windows | 10/11 x64 | 编译与打包 | ✅ |
| Node.js | **18+，本机用 22.19.0** | 跑构建脚本 | ✅ `~/.local/nodejs/node-v22.19.0-win-x64` |
| npm 依赖 | `npm install` | Vite 构建前端 | ✅ |
| Roslyn 编译器 | 4.11.0，`<tools>/roslyn/tasks/net472/csc.exe` | 编译 C# 宿主 | ✅ `~/.local/dotnet-tmp` |
| WebView2 SDK | 1.0.2903.40，`<tools>/webview2/` | 托管 DLL + native loader | ✅ 同上目录 |
| NSIS | 3.0.4.1，`makensis.exe` | 打安装包 | ✅ electron-builder 缓存 |
| .NET SDK | —— | **不需要**，别装 | — |

> 本机 PATH 上的 `node` 是 v14，直接 `npm run` 会失败。先切到 Node 22：
> `export PATH="$HOME/.local/nodejs/node-v22.19.0-win-x64:$PATH"`

### 终端用户机器（无需安装，均为系统已有）

| 依赖 | 最低要求 | 说明 |
|---|---|---|
| Windows | 10 1903+ / 11 x64 | — |
| .NET Framework | 4.8（Release ≥ 528040） | Win10 1903+ 与 Win11 自带；安装包会检测，缺失则弹窗引导下载 |
| WebView2 Runtime | 任意近期版本 | Win11 自带；Win10 多数随 Edge 更新已具备；缺失同样弹窗引导 |

用户的机器上**不需要装 Node、不需要装 .NET SDK、不需要装本项目的任何依赖**。

## 首次准备：拉齐工具链（只做一次）

先装前端依赖：

```bash
npm install
```

编译宿主只需要两样东西，解压到同一个工具目录：

```
C:\Users\Administrator\.local\dotnet-tmp\
├── roslyn\tasks\net472\csc.exe                          编译器
└── webview2\
    ├── lib\net462\*.dll                                 托管互操作 DLL
    └── runtimes\win-x64\native\WebView2Loader.dll       native loader
```

从 nuget 全球 CDN 取（本机只有这个域有速度，`aka.ms` / `registry.nuget.org` 主域为 0）：

```bash
TOOLS=~/.local/dotnet-tmp && mkdir -p "$TOOLS" && cd "$TOOLS"

curl -L -o roslyn.nupkg \
  https://globalcdn.nuget.org/packages/microsoft.net.compilers.toolset.4.11.0.nupkg
mkdir -p roslyn && unzip -oq roslyn.nupkg -d roslyn

curl -L -o webview2.nupkg \
  https://globalcdn.nuget.org/packages/microsoft.web.webview2.1.0.2903.40.nupkg
mkdir -p webview2 && unzip -oq webview2.nupkg -d webview2
```

没有 `unzip` 时用 PowerShell：`Expand-Archive -Path roslyn.nupkg -DestinationPath roslyn`（webview2 同理）。

工具目录不在默认位置时，用参数指定：

```bash
node scripts/build-desktop.mjs --tools <工具目录>
node scripts/package-desktop.mjs --makensis <makensis.exe>
```

**NSIS**：默认复用 electron-builder 缓存里的 `makensis.exe`，无需另装：

```
%LOCALAPPDATA%\electron-builder\Cache\nsis-3.0.4.1\nsis-3.0.4.1-w8az6\makensis.exe
```

该缓存不存在时（新机器常见），装一套 NSIS 3.x 后传 `--makensis` 指过去即可。

## 一条命令

```bash
npm run package:win
```

它依次做三件事：

1. `npm run build` —— 前端编译到 `dist/`
2. `node scripts/build-desktop.mjs` —— 编译 C# 宿主并组装到 `desktop/out/`
3. `node scripts/package-desktop.mjs` —— 用 NSIS 打成安装包，并删除 `release/` 下的旧版本安装包（只保留当前版本）

中间想单独跑某一步：

```bash
npm run desktop:build   # 只做 1+2，产出 desktop/out/Silverhalide.exe（可直接双击运行）
npm run build           # 只做前端
```

## 产物结构

`desktop/out/`（会被 `npm run package:win` 打进安装包）：

```
Silverhalide.exe                    20 KB   宿主程序
Silverhalide.ico                             图标
Microsoft.Web.WebView2.Core.dll     590 KB
Microsoft.Web.WebView2.WinForms.dll  38 KB
WebView2Loader.dll                  162 KB
dist/                                       前端产物（约 1.5 MB）
```

安装后额外有 `uninstall.exe`，并写入卸载注册表项、桌面与开始菜单快捷方式。

## 构建产物自检

```bash
mkdir -p .tmp-smoke
SILVERHALIDE_SMOKE=1 SILVERHALIDE_SMOKE_OUT=d:/my/filmHub/.tmp-smoke/r.json \
  desktop/out/Silverhalide.exe
cat .tmp-smoke/r.json
```

期望输出：

```json
{"title":"Silverhalide · 创意胶片边框","rootChildren":1,
 "fileSystemAccess":true,"download":true,"downloadBytes":18}
```

- `rootChildren:1` —— 前端已渲染
- `fileSystemAccess:true` —— `showDirectoryPicker` 可用（「逐张保存到文件夹」依赖它）
- `download:true` —— 导出链路能真实落盘

GUI 程序的 stdout 不可见，所以结果写文件再断言。

## 安装包验证

手动：双击 `release/Silverhalide-Setup-<版本>.exe`，走完向导（可改安装目录），
完成后应出现桌面与开始菜单快捷方式，程序能正常打开入口页。

静默（在 **cmd.exe** 里执行，别用 Git Bash，原因见「常见问题」）：

```cmd
release\Silverhalide-Setup-0.1.2.exe /S
dir "%LOCALAPPDATA%\Programs\Silverhalide"
```

卸载：设置 → 应用 →「Silverhalide」，或直接运行安装目录下的 `uninstall.exe`。

## 关键实现（改代码前必读）

### 为什么不是 file://

`showDirectoryPicker` 只在**安全上下文**暴露。`file://` 不是安全上下文，`https://` 是。
所以宿主用 WebView2 的**虚拟主机名映射**（`app.local` → `dist` 目录），加载
`https://app.local/index.html`。

**不要**改成 `file://` 或 `NavigateToString`，会让「逐张保存到文件夹」失效。
也不要在服务端另起 HTTP 服务 —— 虚拟主机映射已够用，且省掉端口与权限问题。

### 安装目录与用户数据

| 用途 | 路径 |
|---|---|
| 程序 | `%LOCALAPPDATA%\Programs\Silverhalide` |
| WebView2 用户数据 | `%LOCALAPPDATA%\Silverhalide\WebView2` |
| 卸载信息 | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Silverhalide` |

改应用名时这三处要一起改，否则卸载会留下孤儿目录。

## 常见问题

**`Bad text encoding: setup.nsi:1`**
`setup.nsi` 必须带 UTF-8 BOM。用编辑器另存为「UTF-8 with BOM」，或 `printf '\xEF\xBB\xBF'` 补在文件头。

**`unknown variable "SYSTEMROOT\System32\taskkill.exe"`**
NSIS 没有 `$SYSTEMROOT`（那是 MSBuild 的）。用 `$SYSDIR\taskkill.exe`。

**编译报 `CoreWebView2DownloadOperationState` 不存在**
该枚举在 SDK 里叫 `CoreWebView2DownloadState`。

**`winget install Microsoft.DotNet.SDK.8` 卡住 / 装不上**
本机 winget 在非交互环境卡在进度条渲染。本项目本来也不需要 SDK，见上文「首次准备」。

**下载 .NET 资源为 0 速度**
换 `globalcdn.nuget.org`，实测约 2.8 MB/s。

**静默安装装到了奇怪的目录（如 `D:\Silverhalide`）**
NSIS 的 `/D=` 必须是**最后一个参数、不加引号**，且**不能在 Git Bash 里直接传**——
bash 会把反斜杠转义掉，路径随即错乱。正确做法是在 cmd.exe 里执行：

```cmd
Silverhalide-Setup-0.1.2.exe /S /D=C:\Users\Administrator\AppData\Local\Programs\Silverhalide
```

不传 `/D` 则装到默认的 `%LOCALAPPDATA%\Programs\Silverhalide`，这也是最省事的自动化方式。

**重装时没装到默认目录**
`setup.nsi` 里用了 `InstallDirRegKey HKCU "Software\Silverhalide" "InstallDir"`，
安装过一次后路径被记住，之后的安装会沿用上次的位置。要回到默认目录，
先删掉 `HKCU\Software\Silverhalide` 下的 `InstallDir`，或直接卸载重装。

**旧的中文目录 `Programs\银盐` 还在**
应用改名（银盐 → Silverhalide）后安装路径随之变化，旧目录不会被自动清理。
到 `%LOCALAPPDATA%\Programs\银盐` 运行 `uninstall.exe`，再删桌面上的旧快捷方式。

**WebView2 用户数据占空间**
放在 `%LOCALAPPDATA%\Silverhalide\WebView2`，含缓存与本地存储，卸载时会一并删除。
更新前端文件后一般无需清空；若页面行为异常可手动删掉该目录重试。

## 与 Electron 版的差异备忘

| 项 | Electron（已移除） | 现在 |
|---|---|---|
| 安装包 / 安装后 | 109 MB / 311 MB | 1.4 MB / 2.3 MB |
| 运行时 | 自带 Chromium | 复用系统 WebView2 |
| 主进程 | `electron/main.cjs` | `desktop/MainForm.cs` |
| 打包器 | electron-builder | NSIS 脚本 `desktop/setup.nsi` |
| 构建依赖 | npm 装 electron（~285MB） | Roslyn + WebView2 包（~30MB） |

Electron 相关依赖已从 `package.json` 移除。
