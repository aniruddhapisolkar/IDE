import Cocoa
import Foundation
import WebKit

@MainActor
final class Bridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?
    weak var window: NSWindow?

    let workspace = WorkspaceService()
    let aiClient = AIClient()
    var onThemeChanged: ((String) -> Void)?

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "lattice",
              let body = message.body as? [String: Any],
              let type = body["type"] as? String else {
            return
        }

        let reqId = body["id"] as? String ?? ""
        let payload = body["payload"] as? [String: Any] ?? [:]

        handleMessage(id: reqId, type: type, payload: payload)
    }

    // MARK: - Dispatch Outgoing Events

    nonisolated private static func serializeEnvelope(
        id: String?,
        type: String,
        ok: Bool,
        payload: [String: Any],
        error: String?
    ) -> String? {
        var envelope: [String: Any] = [
            "id": id ?? NSNull(),
            "type": type,
            "ok": ok,
            "payload": payload
        ]
        if let error {
            envelope["error"] = error
        }

        guard JSONSerialization.isValidJSONObject(envelope),
              let data = try? JSONSerialization.data(withJSONObject: envelope, options: []),
              var json = String(data: data, encoding: .utf8) else {
            return nil
        }

        json = json
            .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
        return json
    }

    nonisolated func sendToJS(id: String?, type: String, ok: Bool, payload: [String: Any], error: String? = nil) {
        guard let json = Self.serializeEnvelope(id: id, type: type, ok: ok, payload: payload, error: error) else {
            return
        }
        DispatchQueue.main.async { [weak self] in
            self?.evalEnvelopeJSON(json)
        }
    }

    private func evalEnvelopeJSON(_ json: String) {
        guard let webView else { return }
        let script = "if (typeof window.latticeReceive === 'function') { window.latticeReceive(\(json)); }"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    nonisolated private func replyAsync(id: String?, type: String, result: Result<[String: Any], Error>) {
        switch result {
        case .success(let payload):
            sendToJS(id: id, type: type, ok: true, payload: payload)
        case .failure(let error):
            sendToJS(id: id, type: type, ok: false, payload: [:], error: error.localizedDescription)
        }
    }

    func emitMenuAction(_ action: String) {
        sendToJS(id: nil, type: "menuAction", ok: true, payload: ["action": action])
    }

    private func replyAIDisabled(id: String, type: String) {
        sendToJS(id: id, type: type, ok: false, payload: [:], error: "AI features are off. Enable them in Settings (⌘,).")
    }

    // MARK: - Message Router

    private func handleMessage(id: String, type: String, payload: [String: Any]) {
        switch type {
        case "appReady":
            handleAppReady(id: id)

        case "startWindowDrag":
            if let event = NSApp.currentEvent, event.type == .leftMouseDown {
                window?.performDrag(with: event)
            }

        case "openFolder":
            let requestedPath = payload["path"] as? String
            workspace.openFolder(window: window, path: requestedPath) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    switch result {
                    case .success(var data):
                        let canceled = (data["canceled"] as? Bool) ?? false
                        if !canceled, let openedPath = data["path"] as? String {
                            let updated = self.aiClient.recordOpenedFolder(path: openedPath)
                            data["recentFolders"] = updated.recentFolders
                        }
                        self.sendToJS(id: id, type: "folderOpened", ok: true, payload: data)
                    case .failure(let error):
                        self.sendToJS(id: id, type: "folderOpened", ok: false, payload: [:], error: error.localizedDescription)
                    }
                }
            }

        case "listTree":
            let path = payload["path"] as? String
            let depth = (payload["depth"] as? Int) ?? (payload["depth"] as? Double).map { Int($0) } ?? 1
            workspace.listTree(path: path, depth: depth) { [weak self] result in
                self?.replyAsync(id: id, type: "treeList", result: result)
            }

        case "readFile":
            let path = payload["path"] as? String ?? ""
            workspace.readFile(path: path) { [weak self] result in
                self?.replyAsync(id: id, type: "fileContent", result: result)
            }

        case "writeFile":
            let path = payload["path"] as? String ?? ""
            let content = payload["content"] as? String ?? ""
            workspace.writeFile(path: path, content: content) { [weak self] result in
                self?.replyAsync(id: id, type: "fileSaved", result: result)
            }

        case "createFile":
            let path = payload["path"] as? String ?? ""
            let content = payload["content"] as? String ?? ""
            workspace.createFile(path: path, content: content) { [weak self] result in
                self?.replyAsync(id: id, type: "fileCreated", result: result)
            }

        case "createFolder":
            let path = payload["path"] as? String ?? ""
            workspace.createFolder(path: path) { [weak self] result in
                self?.replyAsync(id: id, type: "folderCreated", result: result)
            }

        case "renamePath":
            let path = payload["path"] as? String ?? ""
            let newPath = payload["newPath"] as? String ?? ""
            workspace.renamePath(path: path, newPath: newPath) { [weak self] result in
                self?.replyAsync(id: id, type: "pathRenamed", result: result)
            }

        case "trashPath":
            let path = payload["path"] as? String ?? ""
            workspace.trashPath(path: path) { [weak self] result in
                self?.replyAsync(id: id, type: "pathTrashed", result: result)
            }

        case "searchFiles":
            let query = payload["query"] as? String ?? ""
            let path = payload["path"] as? String
            let mode = payload["mode"] as? String ?? "all"
            let caseSensitive = payload["caseSensitive"] as? Bool ?? false
            let maxResults = (payload["maxResults"] as? Int) ?? (payload["maxResults"] as? Double).map { Int($0) } ?? 200
            workspace.searchFiles(
                query: query,
                path: path,
                mode: mode,
                caseSensitive: caseSensitive,
                maxResults: maxResults
            ) { [weak self] result in
                self?.replyAsync(id: id, type: "searchResults", result: result)
            }

        case "runCommand":
            let command = payload["command"] as? String ?? ""
            let cwd = payload["cwd"] as? String
            workspace.runCommand(
                command: command,
                cwd: cwd,
                onStarted: { [weak self] runId, cmd, workingDir in
                    DispatchQueue.main.async {
                        self?.sendToJS(id: id, type: "commandStarted", ok: true, payload: [
                            "runId": runId,
                            "command": cmd,
                            "cwd": workingDir
                        ])
                    }
                },
                onOutput: { [weak self] runId, stream, chunk in
                    DispatchQueue.main.async {
                        self?.sendToJS(id: id, type: "commandOutput", ok: true, payload: [
                            "runId": runId,
                            "stream": stream,
                            "chunk": chunk
                        ])
                    }
                },
                onExit: { [weak self] runId, exitCode, durationMs, stopped in
                    DispatchQueue.main.async {
                        self?.sendToJS(id: id, type: "commandExit", ok: true, payload: [
                            "runId": runId,
                            "exitCode": Int(exitCode),
                            "durationMs": durationMs,
                            "stopped": stopped
                        ])
                    }
                },
                onError: { [weak self] error in
                    DispatchQueue.main.async {
                        // Same fields as a normal exit, so the UI never renders
                        // "exit undefined" for a command that never started.
                        self?.sendToJS(id: id, type: "commandExit", ok: false, payload: [
                            "exitCode": -1,
                            "durationMs": 0,
                            "stopped": false
                        ], error: error.localizedDescription)
                    }
                }
            )

        case "stopCommand":
            let runId = payload["runId"] as? String
            workspace.stopCommand(runId: runId) { [weak self] stoppedRunId in
                DispatchQueue.main.async {
                    self?.sendToJS(id: id, type: "commandStopped", ok: true, payload: [
                        "runId": stoppedRunId,
                        "stopped": true
                    ])
                }
            }

        case "sendChat":
            guard aiClient.loadSettings().aiEnabled else {
                replyAIDisabled(id: id, type: "chatError")
                return
            }
            let chatId = payload["chatId"] as? String
            let message = payload["message"] as? String ?? ""
            let model = payload["model"] as? String
            let workspacePath = (payload["workspacePath"] as? String) ?? workspace.activeRootPath
            let contextFiles = payload["contextFiles"] as? [[String: Any]] ?? []

            aiClient.sendChat(
                requestId: id,
                chatId: chatId,
                message: message,
                modelOverride: model,
                workspacePath: workspacePath,
                contextFiles: contextFiles,
                onStarted: { [weak self] resolvedChatId, title, resolvedModel, createdAt in
                    DispatchQueue.main.async {
                        self?.sendToJS(id: id, type: "chatStarted", ok: true, payload: [
                            "chatId": resolvedChatId,
                            "title": title,
                            "model": resolvedModel,
                            "createdAt": createdAt
                        ])
                    }
                },
                onDelta: { [weak self] resolvedChatId, delta in
                    DispatchQueue.main.async {
                        self?.sendToJS(id: id, type: "chatDelta", ok: true, payload: [
                            "chatId": resolvedChatId,
                            "delta": delta
                        ])
                    }
                },
                onDone: { [weak self] resolvedChatId, title, content, resolvedModel, stopped in
                    DispatchQueue.main.async {
                        guard let self else { return }
                        self.sendToJS(id: id, type: "chatDone", ok: true, payload: [
                            "chatId": resolvedChatId,
                            "title": title,
                            "content": content,
                            "model": resolvedModel,
                            "stopped": stopped
                        ])
                        self.aiClient.listChats(folder: nil) { [weak self] listResult in
                            if case .success(let chats) = listResult {
                                DispatchQueue.main.async {
                                    self?.sendToJS(id: nil, type: "chatsList", ok: true, payload: ["chats": chats])
                                }
                            }
                        }
                    }
                },
                onError: { [weak self] resolvedChatId, errMessage in
                    DispatchQueue.main.async {
                        var errPayload: [String: Any] = ["error": errMessage]
                        if let resolvedChatId, !resolvedChatId.isEmpty {
                            errPayload["chatId"] = resolvedChatId
                        }
                        self?.sendToJS(id: id, type: "chatError", ok: false, payload: errPayload, error: errMessage)
                    }
                }
            )

        case "stopChat":
            guard aiClient.loadSettings().aiEnabled else {
                replyAIDisabled(id: id, type: "chatStopped")
                return
            }
            let chatId = payload["chatId"] as? String
            aiClient.stopChat(chatId: chatId) { [weak self] stoppedChatId in
                DispatchQueue.main.async {
                    self?.sendToJS(id: id, type: "chatStopped", ok: true, payload: [
                        "chatId": stoppedChatId,
                        "stopped": true
                    ])
                }
            }

        case "listChats":
            guard aiClient.loadSettings().aiEnabled else {
                replyAIDisabled(id: id, type: "chatsList")
                return
            }
            let folder = payload["folder"] as? String
            aiClient.listChats(folder: folder) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    switch result {
                    case .success(let chats):
                        self.sendToJS(id: id, type: "chatsList", ok: true, payload: ["chats": chats])
                    case .failure(let error):
                        self.sendToJS(id: id, type: "chatsList", ok: false, payload: [:], error: error.localizedDescription)
                    }
                }
            }

        case "loadChat":
            guard aiClient.loadSettings().aiEnabled else {
                replyAIDisabled(id: id, type: "chatLoaded")
                return
            }
            let chatId = payload["chatId"] as? String ?? ""
            aiClient.loadChat(chatId: chatId) { [weak self] result in
                self?.replyAsync(id: id, type: "chatLoaded", result: result)
            }

        case "deleteChat":
            guard aiClient.loadSettings().aiEnabled else {
                replyAIDisabled(id: id, type: "chatDeleted")
                return
            }
            let chatId = payload["chatId"] as? String ?? ""
            aiClient.deleteChat(chatId: chatId) { [weak self] result in
                self?.replyAsync(id: id, type: "chatDeleted", result: result)
            }

        case "listModels":
            guard aiClient.loadSettings().aiEnabled else {
                replyAIDisabled(id: id, type: "models")
                return
            }
            aiClient.listModels { [weak self] result in
                switch result {
                case .success(let models):
                    self?.sendToJS(id: id, type: "models", ok: true, payload: ["models": models])
                case .failure(let error):
                    self?.sendToJS(id: id, type: "models", ok: false, payload: [:], error: error.localizedDescription)
                }
            }

        case "getSettings":
            let settings = aiClient.loadSettings()
            onThemeChanged?(settings.theme)
            sendToJS(id: id, type: "settings", ok: true, payload: settings.toDictionary())

        case "saveSettings":
            let updated = aiClient.saveSettings(payload: payload)
            onThemeChanged?(updated.theme)
            sendToJS(id: id, type: "settings", ok: true, payload: updated.toDictionary())

        default:
            sendToJS(id: id, type: "error", ok: false, payload: [:], error: "Unknown message type: \(type)")
        }
    }

    private func handleAppReady(id: String) {
        let settings = aiClient.loadSettings()
        onThemeChanged?(settings.theme)
        sendToJS(id: id, type: "settings", ok: true, payload: settings.toDictionary())

        if settings.aiEnabled {
            aiClient.listChats(folder: nil) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    if case .success(let chats) = result {
                        self.sendToJS(id: nil, type: "chatsList", ok: true, payload: ["chats": chats])
                    } else {
                        self.sendToJS(id: nil, type: "chatsList", ok: true, payload: ["chats": []])
                    }
                }
            }
        }

        let lastFolder = settings.lastFolder.trimmingCharacters(in: .whitespacesAndNewlines)
        if !lastFolder.isEmpty {
            var isDir: ObjCBool = false
            if FileManager.default.fileExists(atPath: lastFolder, isDirectory: &isDir), isDir.boolValue {
                if let rootURL = try? workspace.setActiveRoot(path: lastFolder) {
                    sendToJS(id: nil, type: "folderOpened", ok: true, payload: [
                        "canceled": false,
                        "path": rootURL.path,
                        "name": rootURL.lastPathComponent,
                        "recentFolders": settings.recentFolders
                    ])
                    workspace.listTree(path: rootURL.path, depth: 1) { [weak self] treeResult in
                        if case .success(let treePayload) = treeResult {
                            DispatchQueue.main.async {
                                self?.sendToJS(id: nil, type: "treeList", ok: true, payload: treePayload)
                            }
                        }
                    }
                }
            }
        }
    }
}
