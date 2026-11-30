# Silverhalide 跨平台一键构建 Makefile（macOS Universal .app/.dmg + iPhone PWA + Android APK + Windows EXE）

APP_NAME      := Silverhalide
MAC_APP_DIR   := release/$(APP_NAME).app
MAC_CONTENTS  := $(MAC_APP_DIR)/Contents
MAC_MACOS_DIR := $(MAC_CONTENTS)/MacOS
MAC_RES_DIR   := $(MAC_CONTENTS)/Resources
MAC_BIN       := $(MAC_MACOS_DIR)/$(APP_NAME)
MAC_DMG       := release/$(APP_NAME)-macOS.dmg
DMG_STAGE_DIR := release/.dmg-stage
ANDROID_APK   := release/$(APP_NAME)-Android-debug.apk
PWA_PORT      ?= 4173

UNAME_S       := $(shell uname -s 2>/dev/null || echo Windows_NT)

.PHONY: help install icons build test mac mac-run mac-install mac-dmg iphone pwa-serve android win clean

help:
	@echo ""
	@echo "Silverhalide 跨平台构建与使用命令："
	@echo "  make mac          编译前端并打包 macOS 双架构原生应用 (Apple Silicon + Intel) -> $(MAC_APP_DIR)"
	@echo "  make mac-run      编译并立即启动 macOS 原生应用"
	@echo "  make mac-install  编译并安装到本机 /Applications/$(APP_NAME).app"
	@echo "  make mac-dmg      打包可分享给朋友的 macOS 通用安装包（含 Applications 拖拽快捷方式与安装说明）-> $(MAC_DMG)"
	@echo "  make iphone       编译并启动局域网服务，供 iPhone Safari 打开并「添加到主屏幕」离线使用"
	@echo "  make android      构建 Android 安装包（需 JDK 21 + Android SDK）-> $(ANDROID_APK)"
	@echo "  make win          构建 Windows 安装包（需在 Windows 环境执行，或使用 GitHub Actions 云端自动构建）"
	@echo "  make build        仅构建 Web / PWA 静态产物（dist/，可部署 GitHub Pages / Cloudflare Pages）"
	@echo "  make test         运行全部 Vitest 单元测试"
	@echo "  make clean        清理编译产物（dist/ 与 release/）"
	@echo ""

install:
	@test -d node_modules || npm install

icons: install
	node scripts/make-icon.mjs

build: icons
	npm run build

test: install
	npm test

# 编译 macOS Universal Binary (arm64 + x86_64) 原生 WKWebView 宿主并组装标准 .app 包（免装完整 Xcode）
mac: build
	@echo "正在编译 macOS 双架构原生宿主 (arm64 + x86_64 Universal)..."
	rm -rf "$(MAC_APP_DIR)"
	mkdir -p "$(MAC_MACOS_DIR)" "$(MAC_RES_DIR)"
	swiftc -O -target arm64-apple-macos12.0 \
		-framework Cocoa \
		-framework WebKit \
		-framework UniformTypeIdentifiers \
		macos/main.swift \
		-o "$(MAC_BIN)-arm64"
	swiftc -O -target x86_64-apple-macos12.0 \
		-framework Cocoa \
		-framework WebKit \
		-framework UniformTypeIdentifiers \
		macos/main.swift \
		-o "$(MAC_BIN)-x86_64"
	lipo -create -output "$(MAC_BIN)" "$(MAC_BIN)-arm64" "$(MAC_BIN)-x86_64"
	rm -f "$(MAC_BIN)-arm64" "$(MAC_BIN)-x86_64"
	cp macos/Info.plist "$(MAC_CONTENTS)/Info.plist"
	cp build/AppIcon.icns "$(MAC_RES_DIR)/AppIcon.icns"
	cp -R dist "$(MAC_RES_DIR)/dist"
	codesign --force --deep --sign - "$(MAC_APP_DIR)"
	@echo "✅ macOS Universal 应用已生成 (同时支持 M1~M4 芯片与 Intel Mac): $(MAC_APP_DIR)"
	@lipo -archs "$(MAC_BIN)" | awk '{print "   架构支持: " $$0}'
	@du -sh "$(MAC_APP_DIR)"

mac-run: mac
	open "$(MAC_APP_DIR)"

mac-install: mac
	rm -rf "/Applications/$(APP_NAME).app"
	cp -R "$(MAC_APP_DIR)" "/Applications/$(APP_NAME).app"
	xattr -cr "/Applications/$(APP_NAME).app" 2>/dev/null || true
	@echo "✅ 已安装至 /Applications/$(APP_NAME).app"

mac-dmg: mac
	rm -rf "$(DMG_STAGE_DIR)" "$(MAC_DMG)"
	mkdir -p "$(DMG_STAGE_DIR)"
	cp -R "$(MAC_APP_DIR)" "$(DMG_STAGE_DIR)/$(APP_NAME).app"
	ln -s /Applications "$(DMG_STAGE_DIR)/Applications"
	@printf '%s\n' \
		'Silverhalide (macOS 通用版：支持 Apple M 系列芯片与 Intel Mac)' \
		'================================================================' \
		'' \
		'【安装步骤】' \
		'1. 将左侧的 Silverhalide.app 拖入右侧的 Applications（应用程序）文件夹。' \
		'2. 打开「应用程序」即可启动 Silverhalide。' \
		'' \
		'【重要：给朋友分享 DMG 首次打开提示「已损坏」或「未验证开发者」怎么办？】' \
		'因为本安装包采用开源本地签名（未购买 Apple 每年 99 美元企业公证），' \
		'通过微信、QQ、浏览器下载的文件会被 macOS 自动加上隔离标记。只需任选以下一种方式解除一次即可永久正常打开：' \
		'' \
		'方法一（推荐，一行命令秒解）：' \
		'  打开 Mac 自带的「终端 (Terminal)」，复制粘贴下面这行命令并回车：' \
		'  xattr -cr /Applications/Silverhalide.app' \
		'' \
		'方法二（系统设置放行）：' \
		'  尝试打开一次后，进入「系统设置 -> 隐私与安全性」，拉到底部点击「仍要打开」。' \
		> "$(DMG_STAGE_DIR)/首次打开说明（如遇拦截必看）.txt"
	@printf '%s\n' \
		'#!/bin/bash' \
		'echo "正在为 /Applications/Silverhalide.app 移除 macOS 下载隔离标记..."' \
		'if [ -d "/Applications/Silverhalide.app" ]; then' \
		'  xattr -cr "/Applications/Silverhalide.app"' \
		'  echo "✅ 修复完成！现在可以直接打开 Silverhalide 了。"' \
		'  open "/Applications/Silverhalide.app"' \
		'else' \
		'  echo "⚠️ 请先将 Silverhalide.app 拖入 Applications（应用程序）文件夹后再运行此脚本。"' \
		'fi' \
		> "$(DMG_STAGE_DIR)/解除首次打开拦截.command"
	chmod +x "$(DMG_STAGE_DIR)/解除首次打开拦截.command"
	hdiutil create -volname "$(APP_NAME)" -srcfolder "$(DMG_STAGE_DIR)" -ov -format UDZO "$(MAC_DMG)"
	rm -rf "$(DMG_STAGE_DIR)"
	@echo "✅ 可分享通用 DMG 安装包已生成: $(MAC_DMG)"

# iPhone / iPad PWA 模式：构建后启动局域网服务
iphone: pwa-serve

pwa-serve: build
	node scripts/serve-pwa.mjs $(PWA_PORT)

# Android Capacitor + Gradle 构建 APK
android: build
	@echo "正在检查 Android 构建环境 (JDK 21 + Android SDK)..."
	@if [ -z "$$ANDROID_HOME" ] && [ -z "$$ANDROID_SDK_ROOT" ] && [ ! -d "$$HOME/Library/Android/sdk" ] && [ ! -d "$$HOME/Android/Sdk" ]; then \
		echo "❌ 未检测到 Android SDK（ANDROID_HOME 或 ~/Library/Android/sdk）。"; \
		echo "   方案 1：安装 Android Studio（自带 JDK 21 与 Android SDK）后重试 make android"; \
		echo "   方案 2（免装环境推荐）：推送代码到 GitHub，由 .github/workflows/build-all.yml 自动编译 APK"; \
		exit 1; \
	fi
	@JAVA_VER=$$(java -version 2>&1 | head -n 1 | sed -E 's/.*"([0-9]+)(\.[0-9]+)?.*"/\1/'); \
	if [ "$$JAVA_VER" -lt 17 ] 2>/dev/null; then \
		echo "❌ 当前 Java 版本过低（检测到 Java $$JAVA_VER，Capacitor 7 需要 JDK 17/21，推荐 JDK 21）。"; \
		echo "   Mac 可运行: brew install --cask temurin@21 ，或使用 GitHub Actions 云端自动打包。"; \
		exit 1; \
	fi
	npx cap sync android
	@if [ -z "$$ANDROID_HOME" ] && [ -d "$$HOME/Library/Android/sdk" ]; then \
		export ANDROID_HOME="$$HOME/Library/Android/sdk"; \
	elif [ -z "$$ANDROID_HOME" ] && [ -d "$$HOME/Android/Sdk" ]; then \
		export ANDROID_HOME="$$HOME/Android/Sdk"; \
	fi; \
	cd android && ./gradlew assembleDebug
	mkdir -p release
	cp android/app/build/outputs/apk/debug/*.apk release/
	@echo "✅ Android 安装包已生成至 release/ 目录:"
	@ls -lh release/*.apk

# Windows .NET Framework 4.8 + WebView2 + NSIS 构建安装包
win:
ifeq ($(OS),Windows_NT)
	npm run build
	node scripts/build-desktop.mjs $(if $(WIN_TOOLS),--tools "$(WIN_TOOLS)",)
	node scripts/package-desktop.mjs $(if $(MAKENSIS),--makensis "$(MAKENSIS)",)
else
	@echo "ℹ️  Windows 安装包依赖 Windows 系统自带的 .NET Framework 4.8 程序集与 NSIS，无法在 $(UNAME_S) 本地直接编译。"
	@echo "   👉 推荐方式 1（零配置云端出包）：推送代码到 GitHub，GitHub Actions (.github/workflows/build-all.yml) 会自动在云端 Windows 机器打包 Silverhalide-Setup.exe！"
	@echo "   👉 推荐方式 2（在 Windows 电脑打包）：执行 npm run package:win 或 make win（详见 desktop/tools.md）。"
	@exit 1
endif

clean:
	rm -rf dist release "$(DMG_STAGE_DIR)"
