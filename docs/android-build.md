# Android 打包流程

面向：需要出 APK 的人。把 `dist/` 打进 APK（Capacitor 7 + Android WebView），页面与浏览器版完全一致，原生侧只处理返回键和导出落盘。

## 结论先看

| 项 | 值 |
|---|---|
| 产物 | `android/app/build/outputs/apk/debug/Silverhalide-<版本>.apk`，约 **6 MB** |
| 包名 / 应用名 | `com.silverhalide.app` / Silverhalide |
| 一条命令 | `npm run android:sync && cd android && ./gradlew assembleDebug` |
| 硬性要求 | **JDK 21** + Android SDK 35 + Gradle 8.11.1 |
| 终端用户依赖 | 无；minSdk 23（Android 6.0+） |

## 1. 前置依赖

### 1.1 依赖清单

出包前这些必须齐备。**JDK 21 是硬门槛**，其余缺了按 1.3 装。

| 依赖 | 要求 | 用途 | 验证命令 |
|---|---|---|---|
| Node.js | 18+（本机 22） | 构建前端、生成图标 | `node -v` |
| npm 依赖 | 已 `npm install` | vite / Capacitor CLI / @capacitor/assets | `npx cap --version` |
| **JDK** | **21**（17 不可用） | 编译 Android 原生代码 | `java -version` |
| Android SDK | `platforms;android-35`<br>`build-tools;35.0.0` | 编译、打包 APK | `ls $ANDROID_HOME/platforms` |
| platform-tools | 含 `adb` | 安装到真机 | `adb version` |
| Gradle | 8.11.1 | 驱动 Android 构建 | `gradle --version` |

为什么必须 JDK 21：Capacitor 7 生成的 `android/app/capacitor.build.gradle` 写死
`sourceCompatibility JavaVersion.VERSION_21`，用 JDK 17 会报 `Unsupported class file major version`。

### 1.2 仓库里已就绪的部分

这些不需要装，`npm install` 后即可用：

- `android/` 原生工程（已生成，包含 `gradlew`、`variables.gradle`、图标与启动屏资源）
- Capacitor 插件：`@capacitor/app`、`@capacitor/filesystem`、`@capacitor/share`
- `capacitor.config.ts`（包名、应用名、边到边配置）

### 1.3 安装步骤

**① Node.js**

```bash
node -v   # 需 >= 18
```

本机 PATH 上的 Node 若过旧（当前是 v14），`~/.local/nodejs` 下已有可用的 22.x，前置到 PATH 即可：

```bash
export PATH=/c/Users/Administrator/.local/nodejs/node-v22.19.0-win-x64:$PATH
```

**② npm 依赖**

```bash
npm install
```

**③ JDK 21**

```bash
# 方式 A：winget（网络可解析 winget 源时）
winget install EclipseAdoptium.Temurin.21.JDK

# 方式 B：镜像直下（winget 不可用时；国内推荐清华 Adoptium 镜像）
#   https://mirrors.tuna.tsinghua.edu.cn/Adoptium/21/jdk/x64/windows/
#   取 OpenJDK21U-jdk_x64_windows_hotspot_*.zip，解压到任意目录
```

**④ Android SDK 命令行工具**

本机没有 Android Studio 时，只装命令行工具即可（约 130 MB）：

```bash
# https://dl.google.com/android/repository/commandlinetools-win-13114758_latest.zip
# 解压后必须整理成 <SDK>/cmdline-tools/latest/bin，否则 sdkmanager 找不到自身路径
```

先接受许可协议（交互式，全部输 `y`）：

```bash
sdkmanager --licenses
```

再装必需组件。包名含分号，**必须加引号**，否则会被 shell 截断：

```bash
sdkmanager --install "platform-tools" "platforms;android-35" "build-tools;35.0.0"
```

> Windows 上 `sdkmanager` 是 `.bat`，Git Bash 里需套一层：
> `cmd //c "C:\path\to\sdk\cmdline-tools\latest\bin\sdkmanager.bat --licenses"`

**⑤ Gradle 8.11.1**

`gradlew` 首次运行会自动下载，但 `services.gradle.org` 国内常连接重置。可预先用镜像下载后直接用：

```bash
# https://mirrors.cloud.tencent.com/gradle/gradle-8.11.1-all.zip
# 解压后：<gradle>/gradle-8.11.1/bin/gradle
```

（可选）装 Android Studio 则上述 ④⑤ 都自带，`npm run android:open` 直接打开工程。

### 1.4 配置环境变量

```bash
export JAVA_HOME=<JDK21 解压目录>          # 例：.../jdk-21.0.13.1+2
export ANDROID_HOME=<SDK 目录>             # 含 platforms/、build-tools/、platform-tools/
export PATH=$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH
```

SDK 路径也可写进 `android/local.properties`（已 gitignore），**必须用正斜杠或转义反斜杠**：

```properties
sdk.dir=C:/path/to/sdk
```

本机已装好的工具链可直接复用：

```bash
export JAVA_HOME=C:/Users/Administrator/.local/android-toolchain/jdk21/jdk-21.0.13.1+2
export ANDROID_HOME=C:/Users/Administrator/.local/android-toolchain/sdk
GRADLE=C:/Users/Administrator/.local/android-toolchain/gradle/gradle-8.11.1/bin/gradle
```

### 1.5 前置自检

装完先跑一遍，全部有输出再进入下一步：

```bash
node -v                                   # v18+ 
npx cap --version                         # Capacitor CLI 7.x
java -version                             # 21.x
ls "$ANDROID_HOME/platforms"              # android-35
ls "$ANDROID_HOME/build-tools"            # 35.0.0
adb version                               # platform-tools 正常
```

## 2. 一键出包

```bash
npm install

# 构建前端 + 同步到 android/ 工程
npm run android:sync

# 出 debug APK
cd android
./gradlew assembleDebug          # Windows: gradlew.bat assembleDebug
```

产物：`android/app/build/outputs/apk/debug/Silverhalide-0.1.2.apk`

产物名由 [android/app/build.gradle](../android/app/build.gradle) 的 `applicationVariants` 统一生成
`Silverhalide-<版本>.apk`（版本取自 `versionName`），与 Windows 安装包 `Silverhalide-Setup-<版本>.exe` 保持一致。
`assembleDebug` / `assembleRelease` 执行前会自动删除同目录下的旧版本 APK，只保留当前版本。

安装到真机：

```bash
adb devices                      # 先确认设备已连接
adb install -r android/app/build/outputs/apk/debug/Silverhalide-0.1.2.apk
```

校验产物（`aapt` 在 `build-tools/35.0.0/` 下）：

```bash
aapt dump badging android/app/build/outputs/apk/debug/Silverhalide-0.1.2.apk | grep -E "^package|application-label"
# package: name='com.silverhalide.app' ... / application-label:'Silverhalide'
```

## 3. 改完代码后的最短路径

```bash
npm run android:sync && cd android && ./gradlew assembleDebug --no-daemon
```

`android:sync` = `vite build` + `cap sync android`，会重新拷贝 `dist/`、更新插件与 `capacitor.config.json`。
**只改 Web 代码必须走这一步**，否则 APK 里还是旧产物。只改原生代码（`android/`）时直接跑 Gradle 即可。

## 4. 常用命令

| 命令 | 作用 |
|---|---|
| `npm run android:sync` | 构建前端并同步到 `android/` |
| `npm run android:open` | 用 Android Studio 打开工程 |
| `npm run android:icons` | 重新生成图标（传统 mipmap + 自适应前景） |
| `npm run android:assets` | 生成启动屏后再生成图标 |
| `./gradlew clean` | 清理构建中间产物 |

## 5. 图标与启动屏

- 图形与桌面安装包同源：暗底圆角 + 琥珀片基 + 3:2 成像窗 + 上下两排齿孔
- 生成脚本 [scripts/make-android-icons.mjs](../scripts/make-android-icons.mjs)，纯 Node 绘制，无图像依赖
- 传统图标（Android 7 及以下）用完整图；自适应图标（Android 8+）**前景只画琥珀片基**并预缩放到 72/108dp 安全区，成像窗与齿孔留透明，由 `values/ic_launcher_background.xml` 的 `#141414` 透出
- 因此 `mipmap-anydpi-v26/ic_launcher*.xml` 里**不要**再加 `inset`，否则图标会偏小
- 启动屏素材在 `resources/`，改动后跑 `npm run android:assets`

## 6. 应用信息

| 项 | 值 |
|---|---|
| 包名 | `com.silverhalide.app` |
| 应用名 | Silverhalide |
| 配置 | [capacitor.config.ts](../capacitor.config.ts) |

`adjustMarginsForEdgeToEdge: 'auto'` 用于 Android 15 强制边到边时给 WebView 留安全边距。改包名需要同时改 `capacitor.config.ts`、`android/app/build.gradle` 的 `applicationId` / `namespace`，以及 `android/app/src/main/java/` 下的包目录。

## 7. 导出落盘

WebView 没有下载管理器，`file-saver` 的 blob 下载不会落盘。按运行环境分流（[src/lib/save.ts](../src/lib/save.ts)）：

- **浏览器**：`file-saver` 正常下载
- **Android 壳**：渲染结果先写入应用缓存（[src/lib/nativeSave.ts](../src/lib/nativeSave.ts)），再交给自定义原生插件
  [`GallerySaverPlugin`](../android/app/src/main/java/com/silverhalide/app/GallerySaverPlugin.java) 通过 MediaStore
  **直接写进系统相册**（`Pictures/Silverhalide`），不弹分享面板
- 相册写入依赖 Android 原生 MediaStore：Android 10（API 29）起应用写自己的图片**无需权限**；Android 9 及以下需要
  `WRITE_EXTERNAL_STORAGE` 运行时权限（已在 Manifest 用 `maxSdkVersion="28"` 声明，插件内按需申请）
- 原生插件不可用（旧安装包）或写入失败时，自动退回系统分享面板，保证仍能导出
- 移动端批量导出固定逐张（不提供 ZIP 选择），桌面端仍可选择「逐张保存到文件夹 / 打包为 ZIP」

## 8. 常见问题

**`gradlew` 卡在下载 / 连接重置**
`services.gradle.org` 国内常不通。预先下载 `gradle-8.11.1-all.zip` 并解压，直接用 `path/to/gradle-8.11.1/bin/gradle assembleDebug --no-daemon` 替代 `gradlew`。

**`Unsupported class file major version`**
JDK 版本不对，换成 21。

**`SDK location not found`**
`android/local.properties` 缺少 `sdk.dir`，或 `ANDROID_HOME` 未导出。

**构建成功但界面没变**
忘了 `npm run android:sync`，APK 里还是旧的 `assets/public`。

**release 包**

当前只配了 debug 签名。正式包需要先在 `android/app/build.gradle` 里加 `signingConfigs` 并在 `buildTypes.release` 引用，然后：

```bash
./gradlew assembleRelease
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

keystore 与密码不要提交进仓库（`.gitignore` 已挡 `*.jks` / `*.keystore`）。
