# Silverhalide · 创意胶片边框

纯前端 Web 工具：入口页选择边框 → 批量导入本地图片 → 固定比例裁剪 → 添加胶片齿孔 / 方形白框边框 → 导出。
图片全程本地处理，无后端；支持移动端与 PC。

## 边框模板（胶片物理真实参数，KS-1866 齿孔；方形 1:1 白框）

| 模板 | 成像区域 | 裁剪比例 | 整框导出比例 | 每帧齿孔 | 片基 |
|---|---|---|---|---|---|
| 135 全孔 | 36.75×35mm | 21:20 | 21:20 | 8 | 白（全孔） |
| XPan 全孔 | 65×35mm | 13:7 | 13:7 | 13 | 白（全孔） |
| 135 黑边 | 36×24mm | 3:2 | 38:26（19:13） | 8 | 黑（黑边） |
| XPan 黑边 | 65×24mm | 65:24 | 67:26 | 14 | 黑（黑边） |
| 大师边框1 | 裁剪区 contain（随源图比例） | 源图长短边比 | 1:1 | 无 | 白（白框 + 黑线） |
| 大师边框2 | 裁剪区 contain（随源图比例） | 源图长短边比 | 1:1 | 无 | 白（纯白框） |

胶片模板命名为「格式 × 风格」两轴：全孔 = 成像铺满含齿孔区、白孔叠成像；黑边 = 黑底外裁孔。
全孔模板：无黑边、齿孔区域成像。135 全孔成像 36.75×35mm，比例 1.05:1（21:20，用户指定的
风格化比例）；XPan 全孔 65×35mm（13:7）。黑边模板（135 黑边 / XPan 黑边）：黑色片基，
成像只占中央标准比例区域（整框含左右各 1mm 黑边与上下 1.0mm 黑带，**四边等厚**；孔→画面留黑 ≈0.41mm），
**无边字**——无品牌文案、帧号、条码等任何边缘印刷标记。
黑边整框高 26mm 为**风格化比例**（以 example/ex2.jpg 裁切扫描的可见几何校准为基准，
按用户要求黑带 1.0mm 等于侧黑边、孔→画面留黑 ≈0.41mm），非物理 35mm 片高；
裁剪比例仍锁标准 3:2 / 65:24，与整框导出比例分离。
齿孔为**外裁样式**（参考 example/ex2.jpg）：孔排整体外移，外侧约 2.2mm 落画布外被裁切，
仅露内侧约 0.6mm（0.59mm）——横向顶排孔顶边齐平画布上边界、露直边+外凸弧底，底排镜像；
纵向时左右两列同样在左右边界外裁。齿孔仅落在黑带内、绝不覆盖成像。
黑边孔排**端留黑 >0 且 < 孔宽 1.98mm**（用户要求）：XPan 黑边每排 14 孔，排总长
(14-1)×4.75+1.98 = 63.73mm < 整框宽 67mm，居中后端孔完整，端留黑 1.635mm；
135 黑边每排 8 孔，端留黑 1.385mm。
纵向时孔排沿整框长轴（67mm / 38mm），端留黑与横向一致。

齿孔为 KS-1866 标准孔形（1.98mm 宽 × 2.79mm 高，
竖直侧边平直，上下边为外凸浅圆弧，弧高 0.4mm），间距 4.75mm，白色填充，
孔缘带高斯柔光过渡（σ≈孔宽 0.7%，阴影离屏技巧实现，全浏览器兼容）。
黑边模板通过 `perf.edgeCut`（mm）配置外裁量；缺省走 `edgeMargin` 完整孔形（全齿孔模板）。
四个胶片模板孔形弧度统一为 KS-1866 弧高 0.4mm（黑边外裁只截位置、不改变孔形）。

方形模板（大师边框1 / 大师边框2，参考 example/ex4.jpg；id 仍为 `square-line` / `square-plain`，
即「方形黑线 / 方形白框」两种样式）不走胶片齿孔管线：输出恒 **1:1** 方形，
白底、成像直角（无圆角）、无齿孔无边字；两者唯一区别 = 成像边缘是否有黑色线条。
裁剪锁源图自身比例（不旋转像素）：横向取长:短（≥1）、纵向取短:长（≤1），裁剪面板标题标注该锁定比例。
双滑块按画布边长百分比调节：**长边白框厚度**（窄白边，0–20%，默认 2.4%）与**黑线厚度**（0–2%，默认 0.45%，
大师边框2隐藏该滑块）；宽白边由图片比例自动导出（3:2 成像时约 17.3%）。每张图片独立保存滑块覆盖值，缺省取模板默认。
几何：内窗 = 边长 − 2×窄白边，成像盒 = 内窗 − 2×黑线，成像按裁剪比例 contain 居中于成像盒，
黑线矩形 = 成像外扩黑线厚度；导出边长 = 裁剪区长边 ÷ (1 − 2×(窄白边 + 黑线)%)（大师边框2不计黑线），仍不放大。

## 入口页

- 入口页流式展示全部边框类型：边框名、比例标签（方形标 1:1 输出）、片基样式与示例图。布局始终两栏——
  手机上卡片收紧、舞台随卡片宽度变矮，六种边框两列三行
- 示例图是每种边框各一张的**成品图**（已带边框），直接展示、不再经过渲染管线；
  按模板 id 登记在 `src/components/TemplateGallery.tsx` 的 `SAMPLES`：

  | 边框 | 示例图 |
  |---|---|
  | 135 全孔 | `sample2_film-135.jpg` |
  | XPan 全孔 | `sample1_xpan.jpg` |
  | 135 黑边 | `sample3_film-135-normal.jpg` |
  | XPan 黑边 | `sample4_xpan-normal.jpg` |
  | 大师边框1 | `sample5_square-line.jpg` |
  | 大师边框2 | `sample6_square-plain.jpg` |

  六张样例均为用户提供的成品图静态直出（不合成）；未登记样例的模板卡片舞台留空。

- 页面加载的是 `src/assets/samples/` 下的网页用版本（长边 ≤1440px），六张合计约 1.1MB；
  可用 `scripts/make-sample.mjs` 把参考成品图缩到长边 1440、JPEG 质量 82 生成（原图不覆盖）。
  入口页卡片最大显示宽度约 500 CSS 像素，全尺寸原图会拖慢首屏，部分手机还有单图解码像素上限
- 换示例图：把新的成品图缩到长边 1440 左右放进 `src/assets/samples/`（可用
  `node scripts/make-sample.mjs <输入相对路径> <输出路径>` 生成），并在 `SAMPLES` 里登记；
  新增模板同样要补登记，否则该卡片舞台为空
- 点击卡片选择图片（或把图片直接拖到卡片上），即以该边框发起一批图片并进入编辑页

## 边框、方向与导出

- 默认边框：一批图片全部默认使用入口页所选边框
- 本图边框：每张图片独立保存边框模板（135 全孔 / XPan 全孔 / 135 黑边 / XPan 黑边 / 大师边框1 / 大师边框2），
  在裁剪面板的「本图边框」下拉框里单独切换，选项仅显示边框名（裁剪比例见面板标题与画廊卡片）
- 应用至其他图片：把当前图片的边框与方形滑块覆盖值（长边白框 / 黑线厚度）套用到其余全部图片，**不改各图朝向**；
  源为胶片模板或方形源无覆盖值时清空目标图覆盖值（回落模板默认）；已是该边框的图片保留裁剪，其余按各自朝向重置裁剪框。
  回执只在当前图边框与滑块未再变动时展示，换边框或调滑块后自动失效
- 方向：每张图片独立保存方向——自动按源图长短边识别横/纵（正方形归横向），可在裁剪面板的「本图方向」里单独切换；纵向时齿孔沿左右两侧竖直排列
- 追加导入：编辑页「添加图片」的新图沿用各图一致的边框/方向，各图不一致时回退入口边框/自动方向；
  缩略图角标标出与该默认不同的图片
- 返回入口：保留当前批次，入口页可「继续编辑」；从入口页选新图片会替换当前批次（需确认）
- 导出尺寸：固定 100%（裁剪区原始像素），无缩放滑块、无长边封顶，实时显示导出像素尺寸；
  方形模板输出恒 1:1（边长由裁剪区长边与白边/黑线百分比换算）
- 格式：JPG（画质可调 50%~100%，默认 90%）/ PNG（无损）
- JPG 画质滑块只改变编码压缩率，**不改变输出像素数**：像素尺寸始终等于裁剪区原始像素换算后的整框尺寸
- 批量方式：「逐张保存到文件夹」（File System Access API，桌面 Chromium 系；逐个渲染后写入所选目录）/
  「逐张下载」（浏览器不支持目录选择时的回退，可能需允许“下载多个文件”）/「打包为 ZIP」（原行为）

## 预览

- 效果预览与导出共用同一渲染管线，实时更新
- 「全屏预览」按钮（快捷键：空格）：铺满视口的遮罩层，按更高分辨率重新渲染；按 Esc / 空格、点击空白处或右上角关闭按钮退出
- 空格快捷键：焦点在页面空白处按空格打开全屏；焦点在输入框/按钮等交互元素上时空格保留原生语义，不劫持

## 裁剪

裁剪框锁定模板的裁剪比例，面板标题标注该比例（黑边模板为成像区标准比例，如 3:2 / 65:24，导出画布另含黑边整框比例；
方形模板锁源图自身比例——横向长:短、纵向短:长，导出画布恒 1:1）：

- 拖动框内：平移裁剪范围
- 拖动四角（对角线）或四边：按比例缩放
- 双击：复位为居中最大裁剪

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

### 为什么能做到这么小

| 方案 | 安装包 | 安装后 |
|---|---|---|
| Electron | 109MB | 311MB |
| **.NET Framework 4.8 + WebView2** | **1.4MB** | **2.3MB** |

Electron 的体积几乎全是自带的 Chromium 运行时，压不下去。改用系统已有的 WebView2 后，
产物只剩 20KB 的宿主程序 + 前端文件 + 两个 WebView2 互操作 DLL。

### 关键实现

- 不用本地 HTTP 服务，改用 WebView2 的**虚拟主机名映射**（`app.local` → `dist` 目录）：
  该映射给出的 `https://` 源属于安全上下文，`showDirectoryPicker`（File System Access API）
  与 blob 下载均原样可用，业务代码零改动
- 安装包按当前用户安装（无需管理员），默认 `%LOCALAPPDATA%\Programs\Silverhalide`，可改目录，
  带开始菜单 + 桌面快捷方式与卸载项
- 安装结束会检查 .NET Framework 4.8（Release ≥ 528040）与 WebView2 Runtime，缺失则弹窗引导下载
- 图标资源在 `build/`，打包输出在 `release/`（已 gitignore）
- 未做代码签名：首次运行 SmartScreen 会拦，点「更多信息 → 仍要运行」即可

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
