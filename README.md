# Silverhalide · 创意胶片边框

纯前端 Web 工具：入口页选择边框 → 批量导入本地图片 → 固定比例裁剪 → 添加胶片齿孔 / 方形白框边框 → 导出。
图片全程本地处理，无后端；支持移动端与 PC。


## 开发

需要 Node 18+（本机可用 `~/.local/nodejs/node-v22.19.0-win-x64`；冒烟脚本用到全局 `WebSocket`，需 Node 22+）。

```bash
npm install
npm run dev      # 开发服务器
npm test         # vitest 单测（模板几何/裁剪数学）
npm run build    # 类型检查 + 生产构建（dist/）
npm run preview  # 预览生产构建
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

三个浏览器脚本（smoke / visual-check / measure-ref）都会使用独立的临时浏览器用户目录，
默认自动分配调试端口，避免复用上一轮残留页面状态。
dev server 默认地址：smoke 为 `http://localhost:5173/`，visual-check 与 measure-ref 为 `http://localhost:5175/`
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
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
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
- 导出落盘按运行环境分流（`src/lib/save.ts`）：浏览器走 file-saver 下载；Android 原生壳先把渲染结果写入
  应用缓存，再拉起系统分享面板（`src/lib/nativeSave.ts`），选「保存到相册」即可。WebView 没有下载管理器，
  所以原生下批量导出固定为 ZIP
- 安卓返回键：编辑页返回入口页，入口页最小化（`src/App.tsx`）
- 原生插件只有 `@capacitor/filesystem`、`@capacitor/share`、`@capacitor/app` 三个，均在用到时才动态加载，
  浏览器包体不受影响

## 已知限制（MVP）

- 不支持 HEIC/HEIF（导入时标记提示）
- 导出无长边封顶：极大图 × 100% 时 canvas 内存开销大，旧款 iOS 设备慎选高比例
- 批量导出为串行渲染；「逐张下载」回退路径需浏览器允许下载多个文件（Chrome/Edge 首次会弹权限提示）
