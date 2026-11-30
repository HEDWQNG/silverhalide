# Silverhalide · 创意胶片边框与拼图

纯前端本地图像处理工具（支持 **macOS 原生 `.app`、iPhone PWA、Windows `.exe`、Android `.apk` 与浏览器**）：
- **胶片边框与方形白框**：批量导入本地照片（Mac / iPhone 原生支持直接导入 `.heic` 原图）→ 裁剪 → 双层光学柔边齿孔边框（支持齿孔边缘柔化度滑块微调） / 大师方形白框 → 导出。
- **Color Walk 海报**：单张照片 → 自动提取主色渐变 → EXIF 拍摄日期/设备排版 → 导出海报。
- **宫格拼图（独立 Tab）**：支持**任意数量照片**拼图，内置 4 / 6 / 9 宫格等大网格与大小混排主流模板、主流画布比例（`1:1` / `3:4` / `4:3` / `9:16` / `16:9` / `2:3` / `3:2`）、边距/间距/圆角/底色调节，支持格内拖拽平移、滚轮/滑块缩放与两格互换。
- **长拼图 · 横图拼竖屏（独立 Tab）**：专为「把 3 张（或多张）横屏照片竖着拼成一张竖屏长图在手机上全屏观看」打造，内置电影宽银幕黑底（`2.35:1`）、手机满屏三连（`16:9`）、相机白框（`3:2`）与原图无裁切长拼预设，亦支持左右横向长卷。
图片全程本地处理，无后端。

## macOS 原生应用与 iPhone 使用（Makefile 一键编译）

无需安装庞大的 Xcode.app，仅依赖 macOS Command Line Tools 自带的 `swiftc` 即可编出 **约 2.6MB** 的原生 `Silverhalide.app`（Swift + AppKit + `WKWebView`）：

```bash
make mac          # 一键构建前端并编译出双架构原生 release/Silverhalide.app（同时支持 M1~M4 与 Intel）
make mac-run      # 编译并直接启动 macOS 应用
make mac-install  # 编译并安装到本机 /Applications/Silverhalide.app
make mac-dmg      # 生成可发给朋友的通用安装包 release/Silverhalide-macOS.dmg（含拖拽快捷方式与去拦截脚本）
make iphone       # 构建并启动局域网服务，终端打印局域网地址供 iPhone Safari 打开并「添加到主屏幕」
make android      # 构建 Android APK（需本机具备 JDK 21 + Android SDK，或直接走 GitHub Actions 云端出包）
make win          # 构建 Windows EXE（需在 Windows 下运行，或直接走 GitHub Actions 云端出包）
make test         # 运行全部 Vitest 单元测试
```

- **macOS 分享 `.dmg` 说明**：`make mac-dmg` 编出的是 `arm64 + x86_64` Universal 通用包，M 芯片与 Intel Mac 都能直接安装。因未购买 Apple 每年 $99 开发者公证，朋友通过微信/浏览器下载首次打开若提示「已损坏 / 未验证开发者」，只需双击 DMG 内附带的 `解除首次打开拦截.command`（或在终端执行 `xattr -cr /Applications/Silverhalide.app`）即可永久放行。
- **macOS 导出落盘**：点击导出直接无感保存到系统 `~/Downloads/Silverhalide/` 目录（顶栏菜单 `⌘O` 可一键在 Finder 打开该目录）。
- **iPhone 最简安装（GitHub Pages / HTTPS 永久离线 PWA）**：推送代码到 GitHub 后，`.github/workflows/build-all.yml` 会自动将最新版本部署到 **GitHub Pages**（需在仓库 `Settings → Pages → Source` 选为 `GitHub Actions`）。以后在任何地方用 iPhone Safari 打开该 HTTPS 链接，点底部分享按钮 → **「添加到主屏幕」**，即成为独立全屏 App（断网秒开、导出直接唤起系统面板一键存相册）。局域网内也可随时执行 `make iphone`。
- **云端四端全自动出包（GitHub Actions）**：`.github/workflows/build-all.yml` 会在每次推送或手动触发时，在云端自动并行产出 **macOS Universal `.dmg` + Windows `.exe` + Android `.apk` + GitHub Pages PWA**，无需在本机折腾跨平台编译环境。


## 开发

需要 Node 18+（本机可用 `~/.local/nodejs/node-v22.19.0-win-x64`；冒烟脚本用到全局 `WebSocket`，需 Node 22+）。

```bash
npm install
npm run dev      # 开发服务器
npm test         # vitest 单测（模板几何/裁剪数学/Color Walk 排版与 EXIF）
npm run build    # 类型检查 + 生产构建（dist/）
npm run preview  # 预览生产构建
```

## Color Walk（照片海报）

入口页最后一张卡片是 Color Walk：选单张照片 → 自动取色 → 排版 → 导出图片。照片在本机处理。
入口卡片使用 `src/assets/samples/sample-Colors,Moments.jpg` 成品样图直接展示。

- **自动取色**：`node-vibrant` 从画面提取色板，自动选最暖/最冷两色做渐变；
  也可用色板/取色器手动改，或「随机配色」
- **EXIF**：日期默认取照片 `DateTimeOriginal` 拍摄日期（缺失时用今天），有 EXIF 时可在「今天/拍摄日」间快捷切换；
  日期下方可显示拍摄设备（EXIF `Make` + `Model`），设备名与显隐均可手动调整
- **排版**：标题可留空、日期显示为 `NOVEMBER 30,2026` 格式（可留空隐藏）、分割比例 20%–75%、字号 12–72px
- **裁剪**：默认展示整张照片，提供「原始比例 / 3:2 / 4:3 / 16:9 / 1:1 / 2:1」快捷按钮
  （居中取最大裁剪区域）；也可拖动四边/四角自由裁剪，分割比例变化不会重置裁剪，双击复位整张照片
- **画幅**：照片区完整展示裁剪后的画面，不再二次裁切；
  成品宽高比 = 裁剪区宽高比 × (1 − 分割比例)，输出高度随照片横竖比例动态变化
- **导出图片**：按裁剪区原图宽度取 1000–3000px，高度按上述比例推导（长边上限 4800px），
  复用 `canvasToBlob` + `saveOutput`
- 桌面浏览器下载；Android 原生壳直接写入系统相册
- 点击预览画面或拖入文件可换图；「重置」保留照片，恢复默认标题/日期/设备/分割/字号与自动配色

运行时冒烟（照片导入、取色、EXIF 兜底、排版控件、设备显隐、自由裁剪、动态画幅、PNG 导出、手机布局）：

```bash
node scripts/smoke-colorwalk.mjs http://localhost:5199/
# 可选：保存入口/控制面板截图供人工目检
CW_SHOT=d:/tmp/colorwalk.png node scripts/smoke-colorwalk.mjs http://localhost:5199/
```

## 桌面应用（Windows 安装包）

**安装包 1.4MB，安装后 2.3MB**。技术栈：.NET Framework 4.8 + WebView2 的 WinForms 宿主，
复用系统已有的浏览器内核（Windows 11 自带），不自带 Chromium。

```bash
npm run icon          # 重新生成 build/icon.png 与 build/icon.ico（纯 Node 绘制，无图像依赖）
npm run desktop:build # 构建前端 + 编译宿主 → desktop/out/（可直接运行）
npm run package:win   # 出安装包：release/Silverhalide-Setup-<版本>.exe
```

首次构建前需要准备工具链（Roslyn 编译器 + WebView2 SDK，共约 30MB），见
[desktop/tools.md](desktop/tools.md)。**不需要装 .NET SDK。**

### 自检

```bash
SILVERHALIDE_SMOKE=1 SILVERHALIDE_SMOKE_OUT=d:/tmp/r.json desktop/out/Silverhalide.exe
```

输出 `{"title":...,"rootChildren":1,"fileSystemAccess":true,"download":true,"downloadBytes":18}`。
`fileSystemAccess` 确认 File System Access API 可用，`download` 验证导出链路能真实落盘。
（GUI 程序 stdout 不可见，所以写文件断言。）

运行时冒烟验证（需先 `npm run dev`，依赖本机 Edge；第二个参数可指定 dev server 地址，第三个参数可指定
调试端口，默认自动分配以避开残留实例）：

```bash
node scripts/smoke.mjs
node scripts/smoke.mjs http://localhost:5175/
node scripts/smoke.mjs http://localhost:5175/ 9223
```

齿孔形态/边缘过渡的可视检查（输出到 `.tmp-shots/`，同样支持可选调试端口；含入口页、编辑页与应用至其他图片的整页截图，
以及移动端 `editor-mobile.png` / `entry-mobile.png`）：

```bash
node scripts/visual-check.mjs http://localhost:5175/
node scripts/visual-check.mjs http://localhost:5175/ 9334
```

参考图黑带校准测量（ex2.jpg 像素扫描，报告 band/gap mm 值，同样支持可选调试端口）：

```bash
node scripts/measure-ref.mjs http://localhost:5175/
```

方形白框参考校准测量（ex4.jpg 像素扫描，报告窄白边/宽白边/黑线占边长百分比；ex4 为 1970×1920 近方形扫描，
自检按 ≤3% 偏差容差判定近方形）：

```bash
node scripts/measure-ex4.mjs http://127.0.0.1:5199/
```

截图定量核对（纯 Node 解码 `.tmp-shots/` 截图，无需浏览器）：

```bash
node scripts/measure-shots.mjs
```

浏览器脚本（smoke / smoke-colorwalk / visual-check / measure-ref / measure-ex4）都会使用独立的临时浏览器用户目录，
默认自动分配调试端口，避免复用上一轮残留页面状态。
dev server 默认地址：smoke 与 smoke-colorwalk 为 `http://localhost:5173/`，visual-check 与 measure-ref 为 `http://localhost:5175/`
（本机多 dev server 并存时建议显式传参指定）。

## Android 应用（Capacitor）

Capacitor 7 + Android WebView，把 `dist/` 打进 APK；页面与浏览器版完全一致，原生侧只补返回键与导出落盘。

```bash
npm run android:sync   # 构建前端并同步到 android/ 工程
npm run android:open   # 用 Android Studio 打开工程
```

构建 APK（**需 JDK 21**：Capacitor 7 生成的 `capacitor.build.gradle` 写死了 `JavaVersion.VERSION_21`，
JDK 17 会因 class 版本不支持而失败；另需 Android SDK，含 `platforms;android-35` 与 `build-tools;35.0.0`）：

```bash
npm run android:sync
cd android
./gradlew assembleDebug          # Windows: gradlew.bat assembleDebug
# 产物：android/app/build/outputs/apk/debug/Silverhalide-0.1.2.apk
adb install -r app/build/outputs/apk/debug/Silverhalide-0.1.2.apk
```

- `gradlew` 首次运行会从 `services.gradle.org` 下载 Gradle 发行包；国内该地址可能连接重置，
  可预先下载 `gradle-8.11.1-all.zip` 后解压，直接用解压出的 `bin/gradle assembleDebug` 替代 `gradlew`
- SDK 路径可写在 `android/local.properties` 的 `sdk.dir`（已 gitignore），或设 `ANDROID_HOME` 环境变量

- 包名 `com.silverhalide.app`、应用名「Silverhalide」，配置在 `capacitor.config.ts`；
  `adjustMarginsForEdgeToEdge: 'auto'` 用于 Android 15 强制边到边时给 WebView 留安全边距
- 图标与桌面安装包同源（暗底圆角 + 琥珀片基 + 齿孔）：`npm run android:icons` 用纯 Node 重新生成
  Android 全套。传统 `mipmap-*/ic_launcher*.png` 是完整图；自适应图标（Android 8+）背景取
  `values/ic_launcher_background.xml` 的 `#141414`，前景只画琥珀片基并预缩放到 72/108dp 安全区，
  `mipmap-anydpi-v26/ic_launcher*.xml` 因此不再加 `inset`。启动屏素材在 `resources/`，由
  `npm run android:assets`（内部先跑 `android:icons`）生成到 `android/app/src/main/res`
- 导出落盘按运行环境分流（`src/lib/save.ts`）：浏览器走 file-saver 下载；Android 原生壳把渲染结果先写入应用缓存，
  再由自定义原生插件 `GallerySaverPlugin`（`android/app/src/main/java/com/silverhalide/app/`）通过 MediaStore
  **直接写进系统相册**（`Pictures/Silverhalide`），不再弹分享面板。写入失败或旧安装包没有该插件时退回分享面板。
  Android 10 起写相册无需权限，Android 9 及以下会申请 `WRITE_EXTERNAL_STORAGE`
- 移动端批量导出固定逐张（原生壳逐张存相册），不显示「批量方式」下拉框；桌面端仍可选逐张落盘或打包 ZIP
- 安卓返回键：编辑页/Color Walk 返回入口页，入口页最小化（`src/App.tsx`）
- 原生侧插件：`@capacitor/filesystem`、`@capacitor/share`、`@capacitor/app` 三个官方插件（均在用到时才动态加载，
  浏览器包体不受影响）+ 自定义 `GallerySaver`（只在 Android 工程内注册，无额外 npm 依赖）

## 已知限制（MVP）

- 不支持 HEIC/HEIF（导入时标记提示）
- 导出无长边封顶：极大图 × 100% 时 canvas 内存开销大，旧款 iOS 设备慎选高比例
- 批量导出为串行渲染；「逐张下载」回退路径需浏览器允许下载多个文件（Chrome/Edge 首次会弹权限提示）
- 安卓相册保存依赖 MediaStore：Android 10+ 免权限；Android 9 及以下需授予存储权限，拒绝时退回分享面板
- Color Walk 自动取色取 node-vibrant 的六类主色调，可能只覆盖画面主色；可用色板/取色器手动调整或随机配色
- Color Walk 的拍摄日期/设备依赖照片 EXIF：无 EXIF 或解析失败时日期回退今天、设备为空，可手动填写
- Color Walk 输出高度随裁剪照片比例变化：竖幅照片在相同分割比例下会得到更长的海报；
  为控制画布内存，导出宽度限 1000–3000px、长边上限 4800px
