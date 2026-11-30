import Cocoa
import WebKit
import UniformTypeIdentifiers

// MARK: - Custom URL Scheme Handler (app://silverhalide/...)

final class DistSchemeHandler: NSObject, WKURLSchemeHandler {
    private let distDir: URL

    init(distDir: URL) {
        self.distDir = distDir.standardizedFileURL
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        var relPath = url.path
        if relPath.isEmpty || relPath == "/" {
            relPath = "/index.html"
        }
        // Strip leading slash
        while relPath.hasPrefix("/") {
            relPath.removeFirst()
        }

        let candidate = distDir.appendingPathComponent(relPath).standardizedFileURL
        // Security: prevent directory traversal outside dist/
        let rootPrefix = distDir.path.hasSuffix("/") ? distDir.path : distDir.path + "/"
        guard candidate.path == distDir.path || candidate.path.hasPrefix(rootPrefix) else {
            urlSchemeTask.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }

        guard FileManager.default.fileExists(atPath: candidate.path),
              let data = try? Data(contentsOf: candidate) else {
            let resp = HTTPURLResponse(
                url: url,
                statusCode: 404,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "text/plain; charset=utf-8"]
            )!
            urlSchemeTask.didReceive(resp)
            urlSchemeTask.didReceive(Data("Not Found".utf8))
            urlSchemeTask.didFinish()
            return
        }

        let mime = Self.mimeType(for: candidate.pathExtension)
        let headers: [String: String] = [
            "Content-Type": mime,
            "Content-Length": "\(data.count)",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-cache"
        ]
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Synchronous local read; nothing to cancel
    }

    private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "webmanifest": return "application/json; charset=utf-8"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "svg": return "image/svg+xml"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        default:
            if #available(macOS 11.0, *), let utType = UTType(filenameExtension: ext), let m = utType.preferredMIMEType {
                return m
            }
            return "application/octet-stream"
        }
    }
}

// MARK: - Native Export Bridge (window.webkit.messageHandlers.silverhalideSave)

final class SaveBridgeHandler: NSObject, WKScriptMessageHandler {
    weak var hostWindow: NSWindow?
    static let baseTitle = "Silverhalide · 创意胶片边框与拼图"

    static var exportDirectory: URL {
        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Downloads")
        return downloads.appendingPathComponent("Silverhalide", isDirectory: true)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let dict = message.body as? [String: Any],
              let base64 = dict["base64"] as? String,
              let rawName = dict["name"] as? String,
              let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else {
            return
        }

        let safeName = Self.sanitizeFileName(rawName)
        let dir = Self.exportDirectory
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let target = Self.uniqueURL(in: dir, fileName: safeName)
            try data.write(to: target, options: .atomic)
            DispatchQueue.main.async { [weak self] in
                self?.hostWindow?.title = "\(Self.baseTitle)  —  已保存至 下载/Silverhalide/\(target.lastPathComponent)"
                NSDockTile().display()
            }
        } catch {
            DispatchQueue.main.async { [weak self] in
                let alert = NSAlert()
                alert.alertStyle = .warning
                alert.messageText = "导出保存失败"
                alert.informativeText = error.localizedDescription
                if let win = self?.hostWindow {
                    alert.beginSheetModal(for: win)
                } else {
                    alert.runModal()
                }
            }
        }
    }

    private static func sanitizeFileName(_ name: String) -> String {
        let last = (name as NSString).lastPathComponent
        let invalid = CharacterSet(charactersIn: ":/\\?%*|\"<>")
        let cleaned = last.components(separatedBy: invalid).joined(separator: "_").trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? "silverhalide_\(Int(Date().timeIntervalSince1970)).jpg" : cleaned
    }

    private static func uniqueURL(in dir: URL, fileName: String) -> URL {
        let initial = dir.appendingPathComponent(fileName)
        if !FileManager.default.fileExists(atPath: initial.path) {
            return initial
        }
        let ext = (fileName as NSString).pathExtension
        let stem = (fileName as NSString).deletingPathExtension
        var index = 2
        while true {
            let candidateName = ext.isEmpty ? "\(stem)_\(index)" : "\(stem)_\(index).\(ext)"
            let candidate = dir.appendingPathComponent(candidateName)
            if !FileManager.default.fileExists(atPath: candidate.path) {
                return candidate
            }
            index += 1
        }
    }
}

// MARK: - App Delegate & Main Window

final class AppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private let saveHandler = SaveBridgeHandler()

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()

        let distDir = resolveDistDirectory()
        guard FileManager.default.fileExists(atPath: distDir.appendingPathComponent("index.html").path) else {
            let alert = NSAlert()
            alert.alertStyle = .critical
            alert.messageText = "未找到前端资源 dist/index.html"
            alert.informativeText = "请先在项目根目录执行 make mac 重新构建应用。"
            alert.runModal()
            NSApp.terminate(nil)
            return
        }

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(DistSchemeHandler(distDir: distDir), forURLScheme: "app")
        config.userContentController.add(saveHandler, name: "silverhalideSave")
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let rect = NSRect(x: 0, y: 0, width: 1280, height: 860)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = SaveBridgeHandler.baseTitle
        window.minSize = NSSize(width: 900, height: 620)
        window.backgroundColor = NSColor(srgbRed: 20 / 255, green: 20 / 255, blue: 20 / 255, alpha: 1)
        window.appearance = NSAppearance(named: .darkAqua)
        window.center()
        saveHandler.hostWindow = window

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView?.addSubview(webView)
        if ProcessInfo.processInfo.environment["SILVERHALIDE_SMOKE"] != "1" {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }

        webView.load(URLRequest(url: URL(string: "app://silverhalide/index.html")!))
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    private func resolveDistDirectory() -> URL {
        if let res = Bundle.main.resourceURL {
            let bundled = res.appendingPathComponent("dist", isDirectory: true)
            if FileManager.default.fileExists(atPath: bundled.appendingPathComponent("index.html").path) {
                return bundled
            }
        }
        let execDir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        return execDir.appendingPathComponent("dist", isDirectory: true)
    }

    // MARK: WKNavigationDelegate (Smoke self-test + external link guard)

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if url.scheme == "app" || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" {
            decisionHandler(.allow)
        } else {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard ProcessInfo.processInfo.environment["SILVERHALIDE_SMOKE"] == "1" else { return }
        let outPath = ProcessInfo.processInfo.environment["SILVERHALIDE_SMOKE_OUT"]
        // Wait briefly for React to mount #root
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            let js = """
            (() => JSON.stringify({
              title: document.title,
              rootChildren: (document.getElementById('root') || {children: []}).children.length,
              tabs: document.querySelectorAll('.mode-tabs__btn').length
            }))()
            """
            webView.evaluateJavaScript(js) { result, error in
                var exitCode: Int32 = 0
                let jsonString: String
                if let err = error {
                    jsonString = "{\"error\":\"\(err.localizedDescription)\"}"
                    exitCode = 1
                } else if let s = result as? String {
                    jsonString = s
                } else {
                    jsonString = "{\"error\":\"unexpected result\"}"
                    exitCode = 1
                }
                if let path = outPath, !path.isEmpty {
                    try? jsonString.write(toFile: path, atomically: true, encoding: .utf8)
                }
                print("[smoke] \(jsonString)")
                fflush(stdout)
                exit(exitCode)
            }
        }
    }

    // MARK: WKUIDelegate (<input type="file"> & confirm/alert panels)

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        if #available(macOS 11.0, *) {
            panel.allowedContentTypes = [.image, .heic, .heif, .jpeg, .png, .webP, .gif, .bmp, .tiff]
        }
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "确认操作"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { resp in
            completionHandler(resp == .alertFirstButtonReturn)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "提示"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: window) { _ in
            completionHandler()
        }
    }

    // MARK: Menu Bar

    @objc private func openExportFolder() {
        let dir = SaveBridgeHandler.exportDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        NSWorkspace.shared.open(dir)
    }

    @objc private func reloadWebView() {
        webView?.reload()
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "打开导出目录 (下载/Silverhalide)", action: #selector(openExportFolder), keyEquivalent: "o")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "隐藏 Silverhalide", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "退出 Silverhalide", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        // Edit Menu (enables Cmd+C/V/X/A/Z inside inputs)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        // View & Window Menu
        let winMenuItem = NSMenuItem()
        mainMenu.addItem(winMenuItem)
        let winMenu = NSMenu(title: "窗口")
        winMenu.addItem(withTitle: "重新加载界面", action: #selector(reloadWebView), keyEquivalent: "r")
        winMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        winMenuItem.submenu = winMenu

        NSApp.mainMenu = mainMenu
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
