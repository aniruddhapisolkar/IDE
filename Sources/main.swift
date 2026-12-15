import Cocoa
import WebKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private let bridge = Bridge()

    private static let darkCanvasColor = NSColor(
        srgbRed: 0x16 / 255.0,
        green: 0x16 / 255.0,
        blue: 0x18 / 255.0,
        alpha: 1.0
    )
    private static let lightCanvasColor = NSColor(
        srgbRed: 1.0,
        green: 1.0,
        blue: 1.0,
        alpha: 1.0
    )

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenus()
        setupWindow()
        setupWebView()
        loadUI()

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationWillTerminate(_ notification: Notification) {
        // Synchronous: async stops queued here may never run before exit.
        bridge.workspace.shutdown()
        bridge.aiClient.shutdown()
    }

    // MARK: - Window & WebView Setup

    private func setupWindow() {
        let initialRect = NSRect(x: 0, y: 0, width: 1180, height: 780)
        let style: NSWindow.StyleMask = [
            .titled,
            .closable,
            .miniaturizable,
            .resizable,
            .fullSizeContentView
        ]

        let win = NSWindow(
            contentRect: initialRect,
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        win.title = "Lattice"
        win.titleVisibility = .hidden
        win.titlebarAppearsTransparent = true
        win.isMovableByWindowBackground = false
        win.minSize = NSSize(width: 820, height: 540)
        win.backgroundColor = Self.darkCanvasColor
        win.appearance = NSAppearance(named: .darkAqua)
        win.center()
        win.setFrameAutosaveName("LatticeMainWindow")
        win.delegate = self

        self.window = win
    }

    private func setupWebView() {
        let contentController = WKUserContentController()
        contentController.add(bridge, name: "lattice")

        let config = WKWebViewConfiguration()
        config.userContentController = contentController

        let wv = WKWebView(frame: window.contentView?.bounds ?? .zero, configuration: config)
        wv.autoresizingMask = [.width, .height]
        wv.setValue(false, forKey: "drawsBackground")
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.allowsBackForwardNavigationGestures = false

        window.contentView?.addSubview(wv)
        self.webView = wv

        bridge.window = window
        bridge.webView = wv
        bridge.onThemeChanged = { [weak self] theme in
            self?.applyTheme(theme)
        }

        let initialTheme = bridge.aiClient.loadSettings().theme
        applyTheme(initialTheme)
    }

    private func applyTheme(_ theme: String) {
        if theme == "light" {
            window.appearance = NSAppearance(named: .aqua)
            window.backgroundColor = Self.lightCanvasColor
        } else {
            window.appearance = NSAppearance(named: .darkAqua)
            window.backgroundColor = Self.darkCanvasColor
        }
    }

    private func loadUI() {
        if let bundleIndex = Bundle.main.resourceURL?.appendingPathComponent("ui/index.html"),
           FileManager.default.fileExists(atPath: bundleIndex.path) {
            let uiDir = bundleIndex.deletingLastPathComponent()
            webView.loadFileURL(bundleIndex, allowingReadAccessTo: uiDir)
            return
        }

        let cwdIndex = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("Resources/ui/index.html")
        if FileManager.default.fileExists(atPath: cwdIndex.path) {
            let uiDir = cwdIndex.deletingLastPathComponent()
            webView.loadFileURL(cwdIndex, allowingReadAccessTo: uiDir)
            return
        }

        let fallbackHTML = """
        <!doctype html>
        <html>
        <head><meta charset="utf-8"><style>
        body { background:#161618; color:#f2f2f4; font-family:-apple-system,sans-serif; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }
        .msg { text-align:center; color:#8e8e94; font-size:13px; }
        </style></head>
        <body><div class="msg">Lattice UI resources not found (Resources/ui/index.html).</div></body>
        </html>
        """
        webView.loadHTMLString(fallbackHTML, baseURL: nil)
    }

    // MARK: - WKNavigationDelegate / WKUIDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if url.isFileURL || url.scheme == "about" {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "http" || url.scheme == "https" {
            // Remote pages belong in the user's browser, never inside this
            // web view next to the native bridge. Previously anything that
            // was not a clicked link fell through to .allow.
            if navigationAction.navigationType == .linkActivated {
                NSWorkspace.shared.open(url)
            }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.cancel)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url,
           url.scheme == "http" || url.scheme == "https" {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    // MARK: - Native Menu Bar

    private func setupMenus() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenuItem.submenu = appMenu

        appMenu.addItem(withTitle: "About Lattice", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())

        let settingsItem = NSMenuItem(title: "Settings…", action: #selector(menuOpenSettings), keyEquivalent: ",")
        settingsItem.target = self
        appMenu.addItem(settingsItem)
        appMenu.addItem(.separator())

        appMenu.addItem(withTitle: "Hide Lattice", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthersItem = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthersItem.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Lattice", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // File Menu
        let fileMenuItem = NSMenuItem()
        mainMenu.addItem(fileMenuItem)
        let fileMenu = NSMenu(title: "File")
        fileMenuItem.submenu = fileMenu

        let newFileItem = NSMenuItem(title: "New File…", action: #selector(menuNewFile), keyEquivalent: "n")
        newFileItem.target = self
        fileMenu.addItem(newFileItem)

        let openFolderItem = NSMenuItem(title: "Open Folder…", action: #selector(menuOpenFolder), keyEquivalent: "o")
        openFolderItem.target = self
        fileMenu.addItem(openFolderItem)

        let saveFileItem = NSMenuItem(title: "Save File", action: #selector(menuSaveFile), keyEquivalent: "s")
        saveFileItem.target = self
        fileMenu.addItem(saveFileItem)

        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

        // Edit Menu (essential for Cmd+C/V/X/A/Z inside WKWebView)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Edit")
        editMenuItem.submenu = editMenu

        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redoItem = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redoItem.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        let pastePlainItem = editMenu.addItem(withTitle: "Paste and Match Style", action: #selector(NSTextView.pasteAsPlainText(_:)), keyEquivalent: "v")
        pastePlainItem.keyEquivalentModifierMask = [.command, .option, .shift]
        editMenu.addItem(withTitle: "Delete", action: #selector(NSText.delete(_:)), keyEquivalent: "")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        // View Menu
        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "View")
        viewMenuItem.submenu = viewMenu

        let paletteKItem = NSMenuItem(title: "Command Palette", action: #selector(menuCommandPalette), keyEquivalent: "k")
        paletteKItem.target = self
        viewMenu.addItem(paletteKItem)

        let palettePItem = NSMenuItem(title: "Quick Open", action: #selector(menuCommandPalette), keyEquivalent: "p")
        palettePItem.target = self
        viewMenu.addItem(palettePItem)

        viewMenu.addItem(.separator())

        let toggleFilesItem = NSMenuItem(title: "Toggle Files Sidebar", action: #selector(menuToggleFiles), keyEquivalent: "o")
        toggleFilesItem.keyEquivalentModifierMask = [.command, .shift]
        toggleFilesItem.target = self
        viewMenu.addItem(toggleFilesItem)

        let toggleOutputItem = NSMenuItem(title: "Toggle Output Drawer", action: #selector(menuToggleOutput), keyEquivalent: "j")
        toggleOutputItem.target = self
        viewMenu.addItem(toggleOutputItem)

        let aiItem = NSMenuItem(title: "AI Assistant", action: #selector(menuToggleAI), keyEquivalent: "l")
        aiItem.target = self
        viewMenu.addItem(aiItem)

        let runItem = NSMenuItem(title: "Run", action: #selector(menuRunApp), keyEquivalent: "r")
        runItem.target = self
        viewMenu.addItem(runItem)

        viewMenu.addItem(.separator())
        let fullScreenItem = viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreenItem.keyEquivalentModifierMask = [.command, .control]

        // Window Menu
        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenuItem.submenu = windowMenu
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
    }

    // MARK: - Menu Actions

    @objc private func menuOpenSettings() { bridge.emitMenuAction("openSettings") }
    @objc private func menuNewFile() { bridge.emitMenuAction("newFile") }
    @objc private func menuOpenFolder() { bridge.emitMenuAction("openFolder") }
    @objc private func menuSaveFile() { bridge.emitMenuAction("saveFile") }
    @objc private func menuCommandPalette() { bridge.emitMenuAction("commandPalette") }
    @objc private func menuToggleFiles() { bridge.emitMenuAction("toggleFiles") }
    @objc private func menuToggleOutput() { bridge.emitMenuAction("toggleOutput") }
    @objc private func menuToggleAI() { bridge.emitMenuAction("toggleAI") }
    @objc private func menuRunApp() { bridge.emitMenuAction("runApp") }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = AppDelegate()
    app.delegate = delegate
    app.run()
}
