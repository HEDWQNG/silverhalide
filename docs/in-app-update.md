# 应用内更新入口（Android / Windows / macOS）· 可行性评估

> 分支：`feature_oliver_20261210_in_app_update` ｜ 日期：2026-12-10 ｜ 范围：仅评估，不含实现
> 需求原文：在安卓 / Windows / macOS 应用中新增一个更新入口，点击后在应用内完成更新。

## 0. 结论

**三端都能做，但"在应用内完成"的成色不一样；其中安卓有一处必须先动的硬卡点（签名）。**

| 平台 | 应用内能走到哪一步 | 可行性 | 难度 | 关键卡点 | 估时 |
|---|---|---|---|---|---|
| Windows | 下载 → 校验 → 静默安装 → 自动重启，**全程一键，无系统弹窗** | 可行 | 低 | 无（只需补版本资源 + NSIS 静默安装后拉起） | 1.5 人日 |
| Android | 下载 → 校验 → 拉起系统安装器 → 用户点"安装" → 可自动重启。**系统安装确认框绕不过** | 可行（前提：换固定签名） | 中 | ①当前 APK 是每次 CI 随机 debug 密钥签的，换版本装不上 ②需加安装未知应用权限 + FileProvider | 2 人日 |
| macOS | 下载 → 校验 → 解压 → 替换自身 .app → 自动重启，**全程一键** | 可行 | 中高 | 现有产物只有 DMG（需补 zip 资产）；无签名/公证 → 不能用 Sparkle，得自研替换逻辑；替换失败要能降级 | 2 人日 |

- **总评**：不需要后端、不需要应用商店、不需要付费签名，纯"GitHub Release + 各端几十到几百行原生代码"就能闭环，技术上没有走不通的地方。
- **唯一的地基问题**：三端的"当前版本号"今天根本没有统一真源（`package.json` / `Info.plist` / `build.gradle` / NSIS 参数四处各写一遍），更新功能的第一件事是把版本注入做成一条流水线。
- **建议落地顺序**：Windows（最简单，先把桥和 UI 跑通）→ Android（卡点在签名/CI，先解决签名再写插件）→ macOS（自研替换，风险最集中）。
- **安卓的额外代价**：换成固定 release 签名后，**老用户必须卸载重装一次**（debug 签名与 release 签名不兼容，系统拒绝覆盖安装）。这是唯一"要跟用户交代"的成本。

## 1. 现状事实（决定可行性的几条）

### 1.1 四个运行壳，一套前端

| 壳 | 技术 | 前端来源 | 现有原生能力 | 关键代码 |
|---|---|---|---|---|
| 浏览器 / iPhone PWA | 纯 Web + Service Worker | HTTPS + 缓存 | 无原生桥 | `public/sw.js` |
| Windows | .NET Framework 4.8 + WebView2 的 WinForms 宿主 | `SetVirtualHostNameToFolderMapping`（`https://app.local` → `dist/`） | 只做外链转系统浏览器 + 下载通道 + 冒烟自检 | `desktop/MainForm.cs:120`、`:132`、`:151` |
| macOS | Swift + AppKit + WKWebView（`swiftc` 直编，无 Xcode 工程） | 自定义 `app://silverhalide/` scheme handler | 只做"导出落盘"一条桥（`messageHandlers.silverhalideSave`） | `macos/main.swift:185`、`:186` |
| Android | Capacitor 7 + WebView（`https://localhost`） | 打包进 APK 的 `assets/public` | 自定义相册保存插件 `GallerySaver`、返回键 | `android/.../GallerySaverPlugin.java`、`src/App.tsx:95` |

结论：三端各有一套"壳"，但**已经有成熟的加桥范式**（Windows 走 WebMessage、macOS 走 `WKScriptMessageHandler`、Android 走 Capacitor 插件），更新功能可以照着长，不需要引入新架构。

### 1.2 版本号现在散在四处

| 位置 | 当前值 | 谁在读 |
|---|---|---|
| `package.json:4` | `0.3.3` | CI 定 Release tag（`.github/workflows/build-all.yml:161`）、NSIS 版本（`scripts/package-desktop.mjs`） |
| `macos/Info.plist:12` | `0.3.3` | macOS 应用自身版本 |
| `android/app/build.gradle` | `versionName "0.3.3"` / `versionCode 8` | APK 版本 |
| `desktop/out/*.exe` | **没有版本资源** | —（`scripts/build-desktop.mjs:40` 的 csc 参数里没有版本信息，`desktop/Silverhalide.Desktop.csproj` 也没设 `AssemblyVersion`；而打包线其实走的是 `build-desktop.mjs`，csproj 只是遗留） |

Windows 端"当前版本"今天只能从安装器写进注册表的 `DisplayVersion` 反查（`desktop/setup.nsi:130`），这在"用户手删目录 / 便携运行"时会失真 → **更新功能必须先补 exe 版本资源**。

### 1.3 发布链路已经够用了（实测）

`main` 每次推送 / 打 `v*` tag 都会重建三端并发布 Release（`.github/workflows/build-all.yml:145`）。实测 `GET /repos/HEDWQNG/silverhalide/releases/latest` 返回：

| 资产 | 大小 | 说明 |
|---|---|---|
| `Silverhalide-0.3.3.apk` | 10.4 MB | `assembleDebug` 产物（见 §3.2） |
| `Silverhalide-macOS.dmg` | 6.5 MB | **文件名不带版本号** |
| `Silverhalide-Setup-0.3.3.exe` | 6.1 MB | 文件名带版本号 |

两个决定性事实：
1. **API 直接给了 `digest: sha256:...`**，可以在应用内做完整性校验，不用自己做签名体系。
2. 资产**命名规则不统一**（一个带版本、一个不带）→ 更新逻辑必须按"扩展名 + tag_name"识别，不能靠文件名解析版本。

### 1.4 前端今天没有"关于/更新"这类落点

- 全局没有任何版本号展示（`src/` 里没有版本常量，`index.html` 也没有）。
- `src/lib/platform.ts` 只有 `isNativeApp()`（判定 Capacitor），**Windows / macOS 壳判定为 false** → 更新入口的显隐需要一个新判定（`window.chrome?.webview` / `window.webkit?.messageHandlers?.silverhalideSave` / `Capacitor.isNativePlatform()`）。
- 现成的对话框样式可复用：`src/components/ConfirmDialog.tsx` + `.confirm-overlay/.confirm-dialog`（`src/index.css`），不需要新设计语言。

### 1.5 三端的"公信状态"= 可行性的核心变量

| 平台 | 当前签名状态 | 对更新的影响 |
|---|---|---|
| Windows | **完全不签名**（CI 里没有 signtool 步骤），安装器 per-user 装到 `%LOCALAPPDATA%\Programs\Silverhalide`（`desktop/setup.nsi:37`） | 无影响：应用自己下载的文件不带 Mark-of-the-Web，不触发 SmartScreen；安装目录当前用户可写 |
| macOS | **ad-hoc 签名**（`make mac` 里 `codesign --force --deep --sign -`，`Makefile:67`），无公证 | 影响大：Sparkle 这类成熟方案按签名身份校验更新，ad-hoc 没有 Team ID，**官方路径走不通**；且产物只有 DMG，替换逻辑要自研 |
| Android | **debug 签名**（CI 无 keystore，`./gradlew assembleDebug`，`build-all.yml:136`） | **阻塞级**：Android 要求覆盖安装的 APK 与已装版本签名一致，debug keystore 是每台机器/每次 CI 首次构建时随机生成的 → 新版本装不上（详见 §3.2） |

## 2. 方案总览

### 2.1 架构（一次性把"检查 / 下载 / 安装"三段拆清）

```
┌──────────────────────── 前端（三端共用同一份 dist） ────────────────────────┐
│  Header「v0.3.3」按钮  →  UpdateDialog（当前版本 / 最新版本 / 说明 / 进度）  │
│                              │                                              │
│                     src/lib/update/                                         │
│        ┌─────────────── 壳能力探测（getShell） ───────────────┐              │
│        │  无壳（浏览器/PWA）→ 只做"打开发布页"提示，不显示入口    │              │
│        └───────────────┬─────────────┬─────────────┬────────┘              │
└────────────────────────┼─────────────┼─────────────┼───────────────────────┘
                         │ WebMessage  │ WKScript    │ Capacitor Plugin
                         │ (postMessage)│ MessageHandler│ AppUpdater
                 ┌───────▼──────┐ ┌────▼────────┐ ┌─▼──────────────┐
                 │ Windows 宿主  │ │ macOS 宿主   │ │ Android 插件   │
                 │ C#           │ │ Swift       │ │ Java           │
                 └───────┬──────┘ └────┬────────┘ └─┬──────────────┘
                         │             │            │
                         └──────┬──────┴────────────┘
                                ▼
                  ① 取更新元数据（update.json，API 兜底）
                  ② 下载对应资产 → 校验 sha256 → 落临时目录
                  ③ 平台各自的安装动作（见 §2.5）
```

关键取舍：**网络与文件全部放原生侧做，前端只传"检查/开始更新"两个意图**。原因：三端 WebView 的 origin 各不相同（`app://`、`https://app.local`、`https://localhost`），跨域 fetch 三端行为不一，而原生侧本来就是各自平台的"亲儿子"。

### 2.2 版本与元数据的单一真源

1. **`package.json.version` 是唯一真源**。三端构建时注入：
   - Windows：`build-desktop.mjs` 生成一个 `desktop/AssemblyVersion.cs`（`[assembly: AssemblyVersion/AssemblyFileVersion/AssemblyInformationalVersion]`）随 csc 一起编；`setup.nsi` 继续用 `/DAPP_VERSION`。
   - macOS：`Makefile` 用 `PlistBuddy` 把 `package.json.version` 写进 `Info.plist`（替换手改的 0.3.3）。
   - Android：`build.gradle` 的 `versionName` 由 `package.json` 生成（`versionCode` 建议用 `MAJOR*10000+MINOR*100+BUILD` 自动算，别手改）。
   - 前端：Vite `define` 注入 `__APP_VERSION__`，供 UI 显示与"当前是否最新"的本地初判。

2. **更新元数据 `update.json`**（建议放进现有 Pages 发布，`https://hedwqng.github.io/silverhalide/update.json`，CI 每次发版时生成）：

```json
{
  "version": "0.3.4",
  "publishedAt": "2026-12-20T10:00:00Z",
  "notes": "新增 135 胶片条批量导出…",
  "files": {
    "windows": { "url": "https://github.com/.../Silverhalide-Setup-0.3.4.exe", "sha256": "...", "size": 6096789 },
    "macos":   { "url": "https://github.com/.../Silverhalide-macOS-0.3.4.zip", "sha256": "...", "size": 6200000 },
    "android": { "url": "https://github.com/.../Silverhalide-0.3.4.apk", "sha256": "...", "size": 10500000 }
  }
}
```

- 为什么还要 `update.json`：GitHub API 未认证是 **60 次/小时/IP** 限流，且国内网络对 `api.github.com` 的可达性不稳定；静态 json 挂在 Pages 上更稳、更快、无鉴权。
- 兜底：`update.json` 拉不到 → 退回 `api.github.com/repos/HEDWQNG/silverhalide/releases/latest`（读 `tag_name` + `assets[].digest`）。
- 校验：一律比对 **sha256**（`update.json` 的字段 / API 的 `digest`），下载后不一致直接丢弃并提示重试。这一条能把"下到半截的包"和"被中间层篡改的包"挡在安装之前。

### 2.3 更新入口的 UI（复用现有样式）

- **落点**：入口页 header 右侧（`src/components/EntryPage.tsx` 的 `header__controls`）加一个小号文字按钮 `v0.3.3`，**仅在三个原生壳里渲染**；点开是 `UpdateDialog`（沿用 `.confirm-overlay` / `.confirm-dialog` 的皮肤）。
- **状态**：`idle → checking → up-to-date / available(版本号+体积+更新说明) → downloading(进度条) → installing → error(可重试 / 打开发布页)`。
- **自动检查**：应用启动后 3 秒静默查一次，有新版只在按钮上打一个圆点角标，**不弹窗**（这个应用的主路径是"赶紧处理照片"，不该被更新打断）。手动再查 24 小时节流。
- **失败兜底**：任何一步失败都能「打开发布页」——三端壳都已把外链交给系统浏览器（`desktop/MainForm.cs:139`、`macos/main.swift:243`），Android 需补一条 `Intent.ACTION_VIEW`（现在 WebView 里的外链会在应用内打开，需要显式拦）。

### 2.4 安装时序（三段）

```
Windows（一键，无弹窗）
  前端「立即更新」→ 宿主 HttpClient 下载 Setup.exe → 校验 sha256
    → Process.Start("Setup.exe /S")  → 安装器 taskkill 本进程、覆盖 exe+dist
    → NSIS .onInstSuccess 里（Silent 分支）Exec 新 exe → 用户看到应用重新打开

Android（系统安装确认框绕不过）
  前端「立即更新」→ 插件下载 APK 到 cache/update → 校验 sha256
    → 未授权「安装未知应用」→ startActivity(ACTION_MANAGE_UNKNOWN_APP_SOURCES)
    → FileProvider 出 content:// → Intent.ACTION_VIEW(application/vnd.android.package-archive)
    → 系统安装器确认 → 安装完成后可（AlarmManager 预排）自动重启

macOS（一键，靠辅助脚本替换自身）
  前端「立即更新」→ Swift URLSession 下载 zip → 校验 sha256 → ditto 解压到临时目录
    → 写一个 /bin/sh 辅助脚本：等本进程退出 → 替换 /Applications/Silverhalide.app
      → xattr -cr → open 新 app
    → 本进程 NSApp.terminate
```

三处限制要提前跟产品对齐：
- **Android 的确认框是系统强制的**，除非是设备管理员/系统应用，任何应用都做不到真静默安装。
- **macOS 替换要求对 `/Applications` 有写权限**（管理员账户拖进去的 app 一般可写；普通账户 / 从 DMG 直接运行（只读卷）→ 必须降级成"打开 DMG 手动装"）。
- **Windows 的 `/S` 静默安装靠 NSIS 脚本支持**，现有 `setup.nsi` 是 MUI 向导页 + `MUI_FINISHPAGE_RUN`（`:55`），静默模式下不会自动拉起，需要补一段 `.onInstSuccess`。

## 3. 分平台可行性详评

### 3.1 Windows：可行，且是最省事的一端

- **下载**：宿主持有 .NET Framework 4.8 的 `HttpClient`（TLS 1.2 默认可用），直接拉 `update.json` 与安装器，进度用 `WebMessage` 回推前端。
- **安装**：直接跑现有 NSIS 安装器 `/S`。它已经会 `taskkill` 旧进程（`setup.nsi:109`）、覆盖 exe 与 `dist/`、更新卸载表项里的 `DisplayVersion`（`:130`），per-user 安装不需要提权（`RequestExecutionLevel user`，`:39`）——这几条正好是"应用内更新"最需要的。
- **重启**：给 NSIS 加 `Function .onInstSuccess` + `${If} ${Silent}` 分支 `Exec "$INSTDIR\Silverhalide.exe"`；或在宿主里先拉起一个 `cmd /c start "" /wait Setup.exe /S` 再自毁，两者取其一（前者更干净）。
- **要补的窟窿**：exe 没有版本资源（§1.2），"当前版本"必须从 exe 自己读（`AssemblyInformationalVersion`），不能依赖注册表。
- **降级路径**：替换安装器等于重装，用户数据（WebView2 的 `%LOCALAPPDATA%\Silverhalide\WebView2`）不动，`dist` 覆盖不影响 IndexedDB 里的观片台记录。
- **风险**：安装器未签名但由应用自己下载 → 无 SmartScreen；若用户手动从浏览器下载则会看到"未知发布者"，这是现状问题，不是更新功能引入的。

### 3.2 Android：可行，但签名是必须先解决的地基

**硬卡点（阻塞）**：发布物是 `assembleDebug`（`build-all.yml:136`），`android/app/build.gradle` 里没有任何 `signingConfigs` → Gradle 用默认 debug 签名。debug keystore 在**首次构建时随机生成**，而 GitHub Actions 每次都是全新 runner（CI 里没有恢复任何 keystore）→ **每次发版的 APK 签名都不同**。

后果：`adb install -r` / 应用内覆盖安装都会报 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`（签名不一致），用户只能先卸载——而"应用内更新"最忌讳的就是让用户卸载。

必须做的三件事：
1. 生成一把固定的 release keystore（或直接用同一把 debug keystore 长期保存），作为 CI Secret 注入，`build.gradle` 配 `signingConfigs.release`，改产 `assembleRelease`。
2. 发布资产名统一（现在 `Silverhalide-<versionName>.apk` 规整，保留即可）。
3. 老版本（debug 签名）用户 → 首次必须卸载重装，**这一条只能靠发版说明交代**；或者干脆借这次发一版新包名/重装引导。

搞定签名之后，其余都是标准动作：
- 权限：加 `<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />`（现在只有 `INTERNET` 与旧的读写权限，`AndroidManifest.xml`）。
- FileProvider：**已经存在**（`AndroidManifest.xml` 里的 `androidx.core.content.FileProvider`，authorities `${applicationId}.fileprovider`），且 `file_paths.xml` 里 `cache-path path="."` 已经覆盖缓存目录——把 APK 下到 `context.getCacheDir()/update/` 就能直接出 `content://`，不需要改 provider 配置。
- 未知来源授权：API 26+ 的 `canRequestPackageInstalls()` 为 false 时跳 `ACTION_MANAGE_UNKNOWN_APP_SOURCES`（带包名）让用户开一次，之后一劳永逸。
- 安装：`Intent(ACTION_VIEW)` + `setDataAndType(uri, "application/vnd.android.package-archive")` + `FLAG_GRANT_READ_URI_PERMISSION`；API 30+ 建议在 manifest 加 `<queries>` 声明该 intent，避免 `resolveActivity` 返回 null 的误判。
- 重启（可选）：安装前用 `AlarmManager` 预排一个 `PendingIntent` 拉起自身——包被替换时进程会被杀，"装完自动回到应用"就得靠这一手。
- 国产 ROM（MIUI/EMUI/ColorOS）会额外再弹一次"风险应用确认"，属于系统行为，只能文案上提前告知。

### 3.3 macOS：可行，但必须自研，不要指望 Sparkle

- **不能用 Sparkle 的原因**：本应用是 `codesign --sign -` 的 ad-hoc 签名（`Makefile:67`），没有 Developer ID / Team ID，也没有公证；Sparkle 2 的更新校验按签名身份做一致性检查，这种场景不在其支持面内，且要额外引入一个几 MB 的二进制框架，与"2MB 级安装包"的取舍相悖。
- **自研替换的可行性**：不复杂，也是业界常见做法（Sparkle 内部同样套路）：
  1. `URLSession` 下载 zip（**需要 CI 新增一个 zip 资产**——现在只有 DMG，而 DMG 要 `hdiutil attach` 再拷贝，多一层和挂载点只读的坑；zip 用 `ditto -c -k --keepParent` 出，配 `ditto -x -k` 解）。
  2. 校验 sha256 → 解到 `~/Library/Caches/Silverhalide/update/<ver>/Silverhalide.app`。
  3. 起 `/bin/sh` 辅助脚本：`while pgrep -x Silverhalide; do sleep 0.3; done` → `rm -rf "$TARGET"` → `ditto` 覆盖 → `xattr -cr` → `open`。主进程随即 `NSApp.terminate`。
  4. 目标路径取 `Bundle.main.bundleURL`；**若不可写**（在 `/Applications` 且账号非管理员、或直接跑在 DMG 只读卷里），直接降级为"打开发布页 / 挂载 DMG 手装"，并给一句人话解释。
- **下载的文件不会被 Gatekeeper 拦**：隔离属性（quarantine）是浏览器/LaunchServices 打的，应用自己用 `URLSession` 落的文件没有这个标记，替换后 `open` 不会弹"未验证开发者"。
- **要注意的边界**：替换过程中应用图标/启动服务（LaunchServices）缓存偶尔会滞后；替换失败必须回滚（先 `mv` 旧包到临时位，成功再删）。
- **工作量集中点**：这段 Swift（约 200~300 行）+ 一个 CI 的 zip 产出步骤 + 三处真机验证（/Applications 可写、从 DMG 直接运行、升级后设置与 IndexedDB 不丢）。

### 3.4 三端共同的部分

| 事项 | 做法 | 为什么 |
|---|---|---|
| 壳能力探测 | `getShell(): 'web' \| 'capacitor' \| 'wv2' \| 'wkwebview'` | 现有 `isNativeApp()` 只认 Capacitor，Windows/macOS 会被误判成浏览器 |
| 版本注入 | 构建期写入三端二进制 + 前端常量 | 避免"页面版本"与"安装包版本"打架 |
| 进度回传 | Windows `PostWebMessageAsJson` / macOS `evaluateJavaScript` / Android `notifyListeners` | 三端已有同构范式，照抄 |
| 完整性 | 下载后必算 sha256，与元数据比对 | 唯一的安全闸门（无签名体系时的最低保障） |
| 失败兜底 | 统一「打开发布页」 | 外链三端已能交给系统浏览器 |

## 4. 风险与对策

| # | 风险 | 影响 | 对策 |
|---|---|---|---|
| 1 | 安卓 debug 签名跨版本不一致 | **更新功能直接失效**（装不上） | 先换固定 keystore + `assembleRelease`；老用户一次性卸载重装 |
| 2 | macOS 替换自身失败（权限 / 只读卷 / 中途崩溃） | 用户手上没有可用 app | 旧包先 `mv` 备份、失败回滚；不可写时直接降级为手动安装 |
| 3 | Windows 静默安装后不自动重启 | 用户以为"点了没反应" | NSIS `.onInstSuccess` + Silent 分支 `Exec`；UI 上也提示"应用将重启" |
| 4 | GitHub 在国内可达性差 / API 限流 | 检查更新失败率高 | `update.json` 走 Pages（稳）；保留 GitHub API 兜底；必要时再加 Gitee 镜像地址（仓库已有 Gitee 远端） |
| 5 | 下载中断 / 半截包 | 装了坏包 → 应用打不开 | sha256 校验 + 落盘后原子改名 + 失败重试 |
| 6 | 用户点"更新"时正在编辑图片 | 数据丢失观感差 | 更新前提示"当前编辑内容会保留"（三端都是替换静态资源，store 在 IndexedDB/内存里，重启不丢导出设置） |
| 7 | 三套原生代码维护成本 | 长期负担 | 逻辑只留"检查/下载/安装"三件事，版本与元数据格式统一，避免各写一套 |

## 5. 实施计划（建议按此顺序）

| 阶段 | 内容 | 产出 | 估时 |
|---|---|---|---|
| P0 地基 | 版本单一真源（4 处收敛）+ `update.json` 生成 + 资产命名规范（zip / apk / exe 一律带版本） | CI 改动 + 构建脚本 | 0.5 人日 |
| P1 Windows | 版本资源 + WebMessage 桥 + 下载校验 + `/S` 安装 + 静默重启 | `desktop/UpdateService.cs` 等 | 1.5 人日 |
| P2 Android | 固定 release 签名 + `AppUpdaterPlugin`（检查/下载/校验/安装/授权跳转）+ 外链改系统浏览器 | 插件 + gradle + CI secret | 2 人日 |
| P3 macOS | zip 资产 + Swift 自研更新器（辅助脚本替换 + 回滚 + 降级）+ `WKScriptMessageHandler` 桥 | `macos/Updater.swift` 等 | 2 人日 |
| P4 前端 | `src/lib/update/`（壳探测 + 服务 + 状态机）+ `UpdateDialog` + header 入口 + 单测（纯函数：版本比较、资产挑选、sha 比对） | 组件 + vitest | 1.5 人日 |
| — | 三端真机联调（含降级路径） | 验收清单 | 1 人日 |
| | | **合计** | **~8.5 人日** |

**最小可用（不想一次做满）**：只做 P0 + P4 + 三端"下载并调起系统安装程序/打开发布页"，约 2 人日。代价是 macOS 上"应用内完成"退化为"下载 + 手动拖"，不满足需求原文。

## 6. 待核实事项（真机/环境相关，不影响"能做"的结论）

| # | 待核实 | 为什么不确定 | 怎么验 |
|---|---|---|---|
| 1 | 两个历史版本 APK 的签名是否真的不同 | 本机无 JDK/网络直连 GitHub，无法拉包比对；判断依据是 CI 无 keystore + AGP 默认 debug 行为 | `keytool -printcert -jarfile Silverhalide-0.3.2.apk` 与 `-0.3.3.apk` 对比 SHA256 |
| 2 | macOS `/Applications` 写入权限覆盖面 | 取决于用户是否管理员、是否从 DMG 直接运行 | 真机：标准用户 + 管理员各测一次替换与降级 |
| 3 | NSIS `/S` 静默安装 + `.onInstSuccess` 拉起 | 现有脚本走 MUI 向导，静默分支未验证 | Windows 真机跑一次 `/S`，看是否自动重开 |
| 4 | 国产 ROM 的二次确认弹窗 | MIUI/EMUI 等有额外"风险应用"拦截 | 小米/华为真机各测一次安装链路 |
| 5 | `update.json` 挂 Pages 的缓存策略 | Pages 默认带 CDN 缓存，`update.json` 必须能及时刷新 | 发布后立即请求，确认拿到新版本（必要时加查询串/`Cache-Control` 由 Pages 控制） |
| 6 | GitHub 在目标用户网络下的可达性 | 无用户侧数据 | 抽样；必要时启用已存在的 Gitee 镜像 |

## 7. 明确不做 / 边界

- **iPhone PWA 不做更新入口**：Service Worker 已自带"缓存优先 + 后台更新"（`public/sw.js`），刷新即最新，没有"安装包"概念。
- **不做应用商店 / 不接 Play In-App Updates**：本项目不走商店分发，Google 的 `AppUpdateManager` 用不上。
- **不做差分更新 / 增量包**：10MB 级别的包，差分的收益远小于维护成本。
- **不引入代码签名体系（Windows 证书 / Apple Developer ID）**：那是发布成本问题，不是更新功能的必要前提；本轮只做 sha256 完整性校验。
- **不做灰度 / 强制更新**：无后端，最多在 `update.json` 里留一个 `minSupported` 字段的扩展位。
