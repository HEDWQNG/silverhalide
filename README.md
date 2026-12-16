# Silverhalide · 创意胶片边框与拼图

纯前端本地图像处理工具（支持 **macOS 原生 `.app`、iPhone PWA、Windows `.exe`、Android `.apk` 与浏览器**）：
- **胶片边框与方形白框**：批量导入本地照片（每种边框单次最多选择 10 张；Mac / iPhone 原生支持直接导入 `.heic` 原图）→ 裁剪 → 双层光学柔边齿孔边框（支持齿孔边缘柔化度滑块微调，可选齿孔样式 1 / 2，其中 135 黑边 / XPan 黑边默认样式 2；齿孔类边框支持 HDF 高光柔化、胶片光晕（可选 CineStill 800T 红晕 / PHOENIXⅡ 200 黄晕）、胶片颗粒风格化；135 黑边 / XPan 黑边的成像区默认开启「胶片边缘仿真」，可逐图关闭） / 大师方形白框 → 导出。
- **相机相框**：成图 = 原图区块 + 相机区块（竖图左右分栏、横图上下分栏，原图区块可关闭）；相机区块以原图的模糊画面为背景（可选**线性拖影**或**高斯模糊**，强度可调），中央嵌一台相机（首批 FUJIFILM X-E5 / Nikon Z f / RICOH GR，屏幕里显示照片），下方两行白字显示相机名与焦段 · 光圈 · 快门 · ISO。机型按照片 EXIF 自动匹配（可手动切换）；相机名默认读照片 EXIF，与焦段 / 光圈 / 快门 / ISO 四项一样可逐项显隐、可编辑。
- **135片条**：至少 3 张照片、单次最多选择 10 张，按顺序排成一条 35mm 片条（黑色片基 + 上下两排完整齿孔），进入独立编辑页：支持整条齿孔样式 1 / 2；竖图默认按竖视图顺时针转 90° 放进画幅，可逐张切换横 / 竖视图；每张图默认打开「胶片边缘仿真」（画幅边缘轻微起伏、柔化与随机缺口，可关闭），并可逐项开启 HDF 高光柔化、胶片光晕、胶片颗粒风格化，应用至其他图片。拼接长图预览固定片高、横向滚动，点缩略图或格子切换当前选中图；截取图居中显示选中图、两侧各露出相邻图的一段（两侧保留宽度 0–50% 可调，首尾相连默认勾选、可取消），每张图可拖动 / 缩放调整 3:2 取景；既能导出整条拼接长图，也能只导出当前选中图的截取图，或按当前顺序批量导出全部截取图（按源图像素、长边封顶 16384，失败自动降档重试；竖视图截取图导出时转回竖图，文件名加 `-p`）。
- **Color Walk 海报**：单张照片 → 自动提取主色渐变 → EXIF 拍摄日期/设备排版 → 导出海报；竖图初始按成品比例不超过 9:16（分割比例最低 20:80，仍超出时居中裁剪原图）自动布局。
- **拼图 Tab · 宫格拼图**：支持**任意数量照片**拼图，内置 4 / 6 / 9 宫格等大网格与大小混排主流模板、主流画布比例（`1:1` / `3:4` / `4:3` / `9:16` / `16:9` / `2:3` / `3:2`）、边距/间距/圆角/底色调节，支持格内拖拽平移、滚轮/滑块缩放与两格互换。
- **拼图 Tab · 长拼图（横图拼竖屏）**：专为「把 3 张（或多张）横屏照片竖着拼成一张竖屏长图在手机上全屏观看」打造，内置电影宽银幕黑底（`2.35:1`）、手机满屏三连（`16:9`）、相机白框（`3:2`）与原图无裁切长拼预设，亦支持左右横向长卷。
- **拼图入口**：顶部「拼图」Tab 先进入宫格拼图 / 长拼图两张方式卡片，点击卡片直接选照片并进入编辑页；照片顺序直接在预览区拖动调整。
- **全屏编辑**：拼图预览区「清空」右侧提供全屏编辑，只保留画布并铺满屏幕，右上角 × 或 Esc 退出，适合手机上调长图构图。
- **应用内更新**：Windows 桌面版与 Android App 在入口页右上角显示当前版本号，点击即可检查 GitHub 最新版 → 下载 → sha256 校验 → 安装（Windows 静默安装并自动重开；Android 交给系统安装器，由用户点「安装」，首次需在系统设置里允许「安装未知应用」，且要求更新包与已安装版本签名一致）；macOS 点击版本号直接用系统浏览器打开发布页；浏览器与 iPhone PWA 不显示入口。
图片全程本地处理，无后端。

## 下载链接

https://github.com/HEDWQNG/silverhalide/releases


## 开发

需要 Node 18+（本机可用 `~/.local/nodejs/node-v22.19.0-win-x64`；冒烟脚本用到全局 `WebSocket`，需 Node 22+）。

```bash
npm install
npm run dev      # 开发服务器
npm test         # vitest 单测（模板几何/裁剪数学/Color Walk 排版与 EXIF/相机相框设置与 EXIF 拍摄参数）
npm run build    # 类型检查 + 生产构建（dist/）
npm run preview  # 预览生产构建
```

### 手机远程预览（非局域网、非 USB）

```bash
npm run phone:dev
```

该命令会在 `127.0.0.1:5177` 启动 Vite，并通过 Cloudflare Quick Tunnel 暴露为临时 HTTPS 地址，
终端里会打印形如 `https://*.trycloudflare.com` 的手机访问地址（支持热更新，关闭终端即失效）。
需要本机可执行 `cloudflared`：可放入 `.tmp-tools/cloudflared.exe`、加入 PATH 或设置 `CLOUDFLARED_BIN`；
Windows 下推荐使用 Node 22 运行。遇到 Cloudflare Quick Tunnel 临时限流（429）时脚本会自动重试。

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

齿孔形态/边缘过渡的可视检查（输出到 `.tmp-shots/`，同样支持可选调试端口；含入口页、编辑页、应用至其他图片与相机相框编辑页的整页截图，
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
