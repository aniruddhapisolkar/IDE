import Foundation

struct AppSettings: Codable {
    /// AI integrations are opt-in: a fresh install is a plain editor.
    var aiEnabled: Bool
    var provider: String
    var apiBaseUrl: String
    var apiKey: String
    var model: String
    var theme: String
    var fontSize: Int
    var lastFolder: String
    var recentFolders: [String]
    var runCommand: String

    static let defaultSettings = AppSettings(
        aiEnabled: false,
        provider: "",
        apiBaseUrl: "",
        apiKey: "",
        model: "",
        theme: "dark",
        fontSize: 13,
        lastFolder: "",
        recentFolders: [],
        runCommand: ""
    )

    func toDictionary() -> [String: Any] {
        [
            "aiEnabled": aiEnabled,
            "provider": provider,
            "apiBaseUrl": apiBaseUrl,
            "apiKey": apiKey,
            "model": model,
            "theme": theme,
            "fontSize": fontSize,
            "lastFolder": lastFolder,
            "recentFolders": recentFolders,
            "runCommand": runCommand
        ]
    }
}

struct ChatMessageRecord: Codable {
    var id: String
    var role: String
    var content: String
    var timestamp: String

    func toDictionary() -> [String: Any] {
        [
            "id": id,
            "role": role,
            "content": content,
            "timestamp": timestamp
        ]
    }
}

struct ChatThreadRecord: Codable {
    var id: String
    var title: String
    var folder: String
    var model: String
    var createdAt: String
    var updatedAt: String
    var messages: [ChatMessageRecord]

    func toFullDictionary() -> [String: Any] {
        [
            "id": id,
            "title": title,
            "folder": folder,
            "model": model,
            "createdAt": createdAt,
            "updatedAt": updatedAt,
            "messages": messages.map { $0.toDictionary() }
        ]
    }

    func toSummaryDictionary() -> [String: Any] {
        let lastContent = messages.last?.content ?? ""
        let singleLine = lastContent
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let preview = singleLine.count > 120 ? String(singleLine.prefix(120)) + "..." : singleLine
        return [
            "id": id,
            "title": title,
            "folder": folder,
            "model": model,
            "createdAt": createdAt,
            "updatedAt": updatedAt,
            "messageCount": messages.count,
            "preview": preview
        ]
    }
}

final class AIClient: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let ioQueue = DispatchQueue(label: "dev.lattice.ai", qos: .userInitiated)
    private let stateLock = NSLock()

    private let baseDirURL: URL
    private let settingsURL: URL
    private let chatsDirURL: URL

    private var urlSession: URLSession!

    private struct ActiveStream {
        let chatId: String
        let title: String
        let model: String
        let requestId: String
        var task: URLSessionDataTask?
        var statusCode: Int = 200
        var isJSONResponse: Bool = false
        var lineBuffer: Data = Data()
        var rawResponseData: Data = Data()
        var accumulatedContent: String = ""
        var stoppedByUser: Bool = false
        var finalized: Bool = false
        let onDelta: @Sendable (String) -> Void
        let onDone: @Sendable (_ content: String, _ stopped: Bool) -> Void
        let onError: @Sendable (_ message: String) -> Void
    }

    private var activeStream: ActiveStream?

    override init() {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let baseDir = home.appendingPathComponent(".lattice", isDirectory: true)
        AIClient.migrateLegacyData(in: home, to: baseDir)
        self.baseDirURL = baseDir
        self.settingsURL = baseDir.appendingPathComponent("settings.json")
        self.chatsDirURL = baseDir.appendingPathComponent("chats", isDirectory: true)
        super.init()

        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 120
        config.timeoutIntervalForResource = 600
        self.urlSession = URLSession(configuration: config, delegate: self, delegateQueue: nil)

        ensureDirectories()
    }

    private func ensureDirectories() {
        try? FileManager.default.createDirectory(at: baseDirURL, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: chatsDirURL, withIntermediateDirectories: true)
        // settings.json holds the API key: keep it owner-only even for files
        // written before this restriction existed.
        if FileManager.default.fileExists(atPath: settingsURL.path) {
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: settingsURL.path)
        }
    }

    /// Carries settings and chats over from the app's previous name, once.
    private static func migrateLegacyData(in home: URL, to baseDir: URL) {
        let fm = FileManager.default
        let legacy = home.appendingPathComponent(".optimize", isDirectory: true)
        guard !fm.fileExists(atPath: baseDir.path),
              fm.fileExists(atPath: legacy.path) else { return }
        try? fm.copyItem(at: legacy, to: baseDir)
    }

    // MARK: - Settings

    func loadSettings() -> AppSettings {
        stateLock.lock()
        defer { stateLock.unlock() }
        return readSettingsLocked()
    }

    private func readSettingsLocked() -> AppSettings {
        ensureDirectories()
        guard let data = try? Data(contentsOf: settingsURL),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            let defaults = AppSettings.defaultSettings
            writeSettingsLocked(defaults)
            return defaults
        }

        var settings = AppSettings.defaultSettings
        if let v = json["aiEnabled"] as? Bool {
            settings.aiEnabled = v
        } else if let v = json["aiEnabled"] as? NSNumber {
            settings.aiEnabled = v.boolValue
        }
        if let v = json["provider"] as? String { settings.provider = v }
        if let v = json["apiBaseUrl"] as? String { settings.apiBaseUrl = v }
        if let v = json["apiKey"] as? String { settings.apiKey = v }
        if let v = json["model"] as? String { settings.model = v }
        if let v = json["theme"] as? String, v == "dark" || v == "light" { settings.theme = v }
        if let v = json["fontSize"] as? Int { settings.fontSize = max(11, min(20, v)) }
        else if let v = json["fontSize"] as? Double { settings.fontSize = max(11, min(20, Int(v))) }
        if let v = json["lastFolder"] as? String { settings.lastFolder = v }
        if let v = json["recentFolders"] as? [String] { settings.recentFolders = v }
        if let v = json["runCommand"] as? String { settings.runCommand = v }
        return settings
    }

    private func writeSettingsLocked(_ settings: AppSettings) {
        ensureDirectories()
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(settings) {
            try? data.write(to: settingsURL, options: .atomic)
            // The atomic write replaces the file, resetting permissions.
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: settingsURL.path)
        }
    }

    func saveSettings(payload: [String: Any]) -> AppSettings {
        stateLock.lock()
        defer { stateLock.unlock() }

        var settings = readSettingsLocked()
        if let v = payload["aiEnabled"] as? Bool {
            settings.aiEnabled = v
        } else if let v = payload["aiEnabled"] as? NSNumber {
            settings.aiEnabled = v.boolValue
        }
        if let v = payload["provider"] as? String {
            settings.provider = v.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let v = payload["apiBaseUrl"] as? String {
            settings.apiBaseUrl = v.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let v = payload["apiKey"] as? String {
            settings.apiKey = v
        }
        if let v = payload["model"] as? String {
            // An explicit empty string clears the model; partial saves that
            // omit the key entirely leave it untouched.
            settings.model = v.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let v = payload["theme"] as? String, v == "dark" || v == "light" {
            settings.theme = v
        }
        if let v = payload["fontSize"] as? Int {
            settings.fontSize = max(11, min(20, v))
        } else if let v = payload["fontSize"] as? Double {
            settings.fontSize = max(11, min(20, Int(v)))
        }
        if let v = payload["lastFolder"] as? String {
            settings.lastFolder = v
        }
        if let v = payload["recentFolders"] as? [String] {
            var seen = Set<String>()
            var deduped: [String] = []
            for folder in v where !folder.isEmpty && !seen.contains(folder) {
                seen.insert(folder)
                deduped.append(folder)
                if deduped.count >= 10 { break }
            }
            settings.recentFolders = deduped
        }
        if let v = payload["runCommand"] as? String {
            settings.runCommand = v
        }

        writeSettingsLocked(settings)
        return settings
    }

    func recordOpenedFolder(path: String) -> AppSettings {
        stateLock.lock()
        defer { stateLock.unlock() }

        var settings = readSettingsLocked()
        settings.lastFolder = path
        var recents = settings.recentFolders.filter { $0 != path && !$0.isEmpty }
        recents.insert(path, at: 0)
        if recents.count > 10 {
            recents = Array(recents.prefix(10))
        }
        settings.recentFolders = recents
        writeSettingsLocked(settings)
        return settings
    }

    // MARK: - Chat Persistence

    private func sanitizeChatId(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        guard trimmed.unicodeScalars.allSatisfy({ allowed.contains($0) }) else {
            return nil
        }
        return trimmed
    }

    private func chatFileURL(for chatId: String) -> URL? {
        guard let safe = sanitizeChatId(chatId) else { return nil }
        return chatsDirURL.appendingPathComponent("\(safe).json")
    }

    private func readChatThread(chatId: String) -> ChatThreadRecord? {
        guard let url = chatFileURL(for: chatId),
              let data = try? Data(contentsOf: url) else {
            return nil
        }
        return try? JSONDecoder().decode(ChatThreadRecord.self, from: data)
    }

    private func saveChatThread(_ thread: ChatThreadRecord) {
        ensureDirectories()
        guard let url = chatFileURL(for: thread.id) else { return }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted]
        if let data = try? encoder.encode(thread) {
            try? data.write(to: url, options: .atomic)
        }
    }

    func listChats(folder: String?, completion: @escaping @Sendable (Result<[[String: Any]], Error>) -> Void) {
        ioQueue.async { [weak self] in
            guard let self else { return }
            self.ensureDirectories()
            let files = (try? FileManager.default.contentsOfDirectory(
                at: self.chatsDirURL,
                includingPropertiesForKeys: nil,
                options: [.skipsHiddenFiles]
            )) ?? []

            var threads: [ChatThreadRecord] = []
            for file in files where file.pathExtension.lowercased() == "json" {
                if let data = try? Data(contentsOf: file),
                   let record = try? JSONDecoder().decode(ChatThreadRecord.self, from: data) {
                    if let folderFilter = folder?.trimmingCharacters(in: .whitespacesAndNewlines),
                       !folderFilter.isEmpty,
                       record.folder != folderFilter {
                        continue
                    }
                    threads.append(record)
                }
            }

            threads.sort { $0.updatedAt > $1.updatedAt }
            completion(.success(threads.map { $0.toSummaryDictionary() }))
        }
    }

    func loadChat(chatId: String, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        ioQueue.async { [weak self] in
            guard let self else { return }
            guard let thread = self.readChatThread(chatId: chatId) else {
                completion(.failure(NSError(domain: "LatticeAI", code: 404, userInfo: [
                    NSLocalizedDescriptionKey: "Chat not found: \(chatId)"
                ])))
                return
            }
            completion(.success(thread.toFullDictionary()))
        }
    }

    func deleteChat(chatId: String, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        ioQueue.async { [weak self] in
            guard let self else { return }
            guard let url = self.chatFileURL(for: chatId) else {
                completion(.failure(NSError(domain: "LatticeAI", code: 400, userInfo: [
                    NSLocalizedDescriptionKey: "Invalid chatId."
                ])))
                return
            }
            if FileManager.default.fileExists(atPath: url.path) {
                do {
                    try FileManager.default.removeItem(at: url)
                } catch {
                    completion(.failure(error))
                    return
                }
            }
            completion(.success([
                "chatId": chatId,
                "deleted": true
            ]))
        }
    }

    // MARK: - Chat Streaming

    func sendChat(
        requestId: String,
        chatId: String?,
        message: String,
        modelOverride: String?,
        workspacePath: String?,
        contextFiles: [[String: Any]],
        onStarted: @escaping @Sendable (_ chatId: String, _ title: String, _ model: String, _ createdAt: String) -> Void,
        onDelta: @escaping @Sendable (_ chatId: String, _ delta: String) -> Void,
        onDone: @escaping @Sendable (_ chatId: String, _ title: String, _ content: String, _ model: String, _ stopped: Bool) -> Void,
        onError: @escaping @Sendable (_ chatId: String?, _ error: String) -> Void
    ) {
        let trimmedMessage = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedMessage.isEmpty else {
            onError(chatId, "Message cannot be empty.")
            return
        }

        ioQueue.async { [weak self] in
            guard let self else { return }

            // Cancel any existing active chat stream cleanly
            self.cancelActiveStreamIfNeeded()

            let settings = self.loadSettings()
            guard settings.aiEnabled else {
                onError(chatId, "AI features are off. Enable them in Settings (⌘,).")
                return
            }

            let chosenModel: String
            if let override = modelOverride?.trimmingCharacters(in: .whitespacesAndNewlines), !override.isEmpty {
                chosenModel = override
            } else {
                let configured = settings.model.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !configured.isEmpty else {
                    onError(chatId, "No model configured. Open Settings (⌘,) to choose a provider and model.")
                    return
                }
                chosenModel = configured
            }

            let nowISO = Self.isoTimestamp()
            let resolvedChatId: String
            var thread: ChatThreadRecord

            if let existingId = chatId,
               let safeId = self.sanitizeChatId(existingId),
               var existing = self.readChatThread(chatId: safeId) {
                resolvedChatId = safeId
                existing.model = chosenModel
                existing.updatedAt = nowISO
                if existing.folder.isEmpty, let wp = workspacePath, !wp.isEmpty {
                    existing.folder = wp
                }
                thread = existing
            } else {
                resolvedChatId = (chatId.flatMap { self.sanitizeChatId($0) }) ?? UUID().uuidString.lowercased()
                let title = Self.makeChatTitle(from: trimmedMessage)
                thread = ChatThreadRecord(
                    id: resolvedChatId,
                    title: title,
                    folder: workspacePath ?? settings.lastFolder,
                    model: chosenModel,
                    createdAt: nowISO,
                    updatedAt: nowISO,
                    messages: []
                )
            }

            let userMsg = ChatMessageRecord(
                id: "msg-\(UUID().uuidString.lowercased().prefix(8))",
                role: "user",
                content: trimmedMessage,
                timestamp: nowISO
            )
            thread.messages.append(userMsg)
            thread.updatedAt = nowISO
            self.saveChatThread(thread)

            onStarted(resolvedChatId, thread.title, chosenModel, thread.createdAt)

            guard let endpointURL = Self.normalizedCompletionsURL(from: settings.apiBaseUrl) else {
                onError(resolvedChatId, "No API base URL set. Open Settings (⌘,) to add one.")
                return
            }

            var apiMessages: [[String: String]] = []
            var systemParts: [String] = [
                "You are Lattice, a concise, accurate software engineering assistant inside a local macOS code editor."
            ]
            if let wp = workspacePath, !wp.isEmpty {
                systemParts.append("Active workspace: \(wp)")
            }
            if !contextFiles.isEmpty {
                var ctx = "Attached workspace file context:\n"
                for file in contextFiles {
                    let label = (file["relativePath"] as? String)
                        ?? (file["path"] as? String)
                        ?? "file"
                    let content = (file["content"] as? String) ?? ""
                    ctx += "\n--- \(label) ---\n\(content)\n"
                }
                systemParts.append(ctx)
            }
            apiMessages.append([
                "role": "system",
                "content": systemParts.joined(separator: "\n\n")
            ])

            for m in thread.messages {
                apiMessages.append([
                    "role": m.role,
                    "content": m.content
                ])
            }

            let bodyObj: [String: Any] = [
                "model": chosenModel,
                "messages": apiMessages,
                "stream": true
            ]

            guard let bodyData = try? JSONSerialization.data(withJSONObject: bodyObj) else {
                onError(resolvedChatId, "Failed to encode chat completion request.")
                return
            }

            var request = URLRequest(url: endpointURL)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("text/event-stream, application/json", forHTTPHeaderField: "Accept")
            let apiKey = settings.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
            if !apiKey.isEmpty {
                request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
            }
            request.httpBody = bodyData

            let titleCopy = thread.title
            let streamState = ActiveStream(
                chatId: resolvedChatId,
                title: titleCopy,
                model: chosenModel,
                requestId: requestId,
                task: nil,
                onDelta: { delta in
                    onDelta(resolvedChatId, delta)
                },
                onDone: { [weak self] content, stopped in
                    self?.persistAssistantReply(chatId: resolvedChatId, content: content)
                    onDone(resolvedChatId, titleCopy, content, chosenModel, stopped)
                },
                onError: { errMsg in
                    onError(resolvedChatId, errMsg)
                }
            )

            self.stateLock.lock()
            self.activeStream = streamState
            let task = self.urlSession.dataTask(with: request)
            self.activeStream?.task = task
            self.stateLock.unlock()

            task.resume()
        }
    }

    func stopChat(chatId: String?, completion: @escaping @Sendable (_ stoppedChatId: String) -> Void) {
        ioQueue.async { [weak self] in
            guard let self else { return }
            self.stateLock.lock()
            guard let current = self.activeStream else {
                self.stateLock.unlock()
                completion(chatId ?? "")
                return
            }
            if let requested = chatId, !requested.isEmpty, requested != current.chatId {
                self.stateLock.unlock()
                completion(requested)
                return
            }
            self.activeStream?.stoppedByUser = true
            let stoppedId = current.chatId
            let task = current.task
            self.stateLock.unlock()

            task?.cancel()
            completion(stoppedId)
        }
    }

    /// Synchronous cancel for app termination (the async stopChat may never
    /// run once the app starts exiting).
    func shutdown() {
        cancelActiveStreamIfNeeded()
    }

    private func cancelActiveStreamIfNeeded() {
        stateLock.lock()
        let task = activeStream?.task
        activeStream?.stoppedByUser = true
        stateLock.unlock()
        task?.cancel()
    }

    private func persistAssistantReply(chatId: String, content: String) {
        // Callers run on URLSession delegate threads, while every other chat
        // file read/write (send, list, load, delete) runs on ioQueue. Saving
        // here too keeps read-modify-write cycles from clobbering each other.
        ioQueue.async { [weak self] in
            guard let self else { return }
            guard !content.isEmpty, var thread = readChatThread(chatId: chatId) else { return }
            let nowISO = Self.isoTimestamp()
            let assistantMsg = ChatMessageRecord(
                id: "msg-\(UUID().uuidString.lowercased().prefix(8))",
                role: "assistant",
                content: content,
                timestamp: nowISO
            )
            thread.messages.append(assistantMsg)
            thread.updatedAt = nowISO
            saveChatThread(thread)
        }
    }

    // MARK: - URLSessionDataDelegate

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        stateLock.lock()
        if activeStream?.task?.taskIdentifier == dataTask.taskIdentifier {
            if let http = response as? HTTPURLResponse {
                activeStream?.statusCode = http.statusCode
                let contentType = (http.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
                activeStream?.isJSONResponse = contentType.contains("application/json")
            }
        }
        stateLock.unlock()
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        var deltaEvents: [String] = []
        var deltaHandler: (@Sendable (String) -> Void)?
        var doneTrigger: ((String, Bool) -> Void)?

        stateLock.lock()
        guard var stream = activeStream, stream.task?.taskIdentifier == dataTask.taskIdentifier else {
            stateLock.unlock()
            return
        }

        if stream.statusCode >= 400 || stream.isJSONResponse {
            stream.rawResponseData.append(data)
            activeStream = stream
            stateLock.unlock()
            return
        }

        stream.lineBuffer.append(data)
        while let newlineRange = stream.lineBuffer.firstRange(of: Data([0x0A])) {
            let lineData = stream.lineBuffer.subdata(in: stream.lineBuffer.startIndex..<newlineRange.lowerBound)
            stream.lineBuffer.removeSubrange(stream.lineBuffer.startIndex...newlineRange.lowerBound)

            if let line = String(data: lineData, encoding: .utf8) {
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.hasPrefix("data:") {
                    let payloadStr = String(trimmed.dropFirst(5)).trimmingCharacters(in: .whitespaces)
                    if payloadStr == "[DONE]" {
                        if !stream.finalized {
                            stream.finalized = true
                            doneTrigger = stream.onDone
                        }
                    } else if let delta = Self.extractDeltaContent(fromJSONLine: payloadStr), !delta.isEmpty {
                        stream.accumulatedContent += delta
                        deltaEvents.append(delta)
                    }
                }
            }
        }

        deltaHandler = stream.onDelta
        let finalContent = stream.accumulatedContent
        let stopped = stream.stoppedByUser
        activeStream = stream
        stateLock.unlock()

        if let deltaHandler {
            for delta in deltaEvents {
                deltaHandler(delta)
            }
        }
        if let doneTrigger {
            doneTrigger(finalContent, stopped)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        stateLock.lock()
        guard var stream = activeStream, stream.task?.taskIdentifier == task.taskIdentifier else {
            stateLock.unlock()
            return
        }

        // Flush any remaining partial line in buffer
        var flushedDelta: String?
        if !stream.lineBuffer.isEmpty, stream.statusCode < 400, !stream.isJSONResponse {
            if let line = String(data: stream.lineBuffer, encoding: .utf8) {
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.hasPrefix("data:") {
                    let payloadStr = String(trimmed.dropFirst(5)).trimmingCharacters(in: .whitespaces)
                    if payloadStr != "[DONE]",
                       let delta = Self.extractDeltaContent(fromJSONLine: payloadStr),
                       !delta.isEmpty {
                        stream.accumulatedContent += delta
                        flushedDelta = delta
                    }
                }
            }
            stream.lineBuffer.removeAll()
        }

        let alreadyFinalized = stream.finalized
        stream.finalized = true
        activeStream = nil
        stateLock.unlock()

        if let flushedDelta {
            stream.onDelta(flushedDelta)
        }

        if alreadyFinalized {
            return
        }

        if let nsErr = error as NSError? {
            if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled && stream.stoppedByUser {
                stream.onDone(stream.accumulatedContent, true)
                return
            }
            if stream.stoppedByUser {
                stream.onDone(stream.accumulatedContent, true)
                return
            }
            stream.onError(nsErr.localizedDescription)
            return
        }

        if stream.statusCode >= 400 {
            let errMessage = Self.extractAPIError(data: stream.rawResponseData, statusCode: stream.statusCode)
            stream.onError(errMessage)
            return
        }

        if stream.isJSONResponse && !stream.rawResponseData.isEmpty {
            if let content = Self.extractNonStreamingContent(from: stream.rawResponseData) {
                if !content.isEmpty {
                    stream.onDelta(content)
                }
                stream.onDone(content, false)
            } else {
                let errMessage = Self.extractAPIError(data: stream.rawResponseData, statusCode: stream.statusCode)
                stream.onError(errMessage)
            }
            return
        }

        stream.onDone(stream.accumulatedContent, stream.stoppedByUser)
    }

    // MARK: - Models

    /// Lists the models a base URL exposes, so the picker never goes stale.
    func listModels(completion: @escaping @Sendable (Result<[String], Error>) -> Void) {
        let settings = loadSettings()
        guard let url = Self.modelsURL(from: settings.apiBaseUrl) else {
            completion(.failure(NSError(domain: "LatticeAI", code: 400, userInfo: [
                NSLocalizedDescriptionKey: "Set an API base URL first."
            ])))
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let apiKey = settings.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        if !apiKey.isEmpty {
            request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        }

        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error {
                completion(.failure(error))
                return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 200
            let body = data ?? Data()
            guard status < 400 else {
                completion(.failure(NSError(domain: "LatticeAI", code: status, userInfo: [
                    NSLocalizedDescriptionKey: Self.extractAPIError(data: body, statusCode: status)
                ])))
                return
            }

            var ids: [String] = []
            if let obj = try? JSONSerialization.jsonObject(with: body) as? [String: Any] {
                if let list = obj["data"] as? [[String: Any]] {
                    ids = list.compactMap { $0["id"] as? String }
                } else if let list = obj["models"] as? [[String: Any]] {
                    ids = list.compactMap { ($0["id"] as? String) ?? ($0["name"] as? String) }
                } else if let list = obj["models"] as? [String] {
                    ids = list
                }
            }
            completion(.success(ids.filter { !$0.isEmpty }.sorted()))
        }.resume()
    }

    // MARK: - Helpers

    static func normalizedCompletionsURL(from rawBase: String) -> URL? {
        var base = rawBase.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !base.isEmpty else { return nil }
        while base.hasSuffix("/") {
            base.removeLast()
        }

        if base.hasSuffix("/chat/completions") {
            return URL(string: base)
        }

        // Perplexity serves completions straight off its bare host
        // (https://api.perplexity.ai/chat/completions) with no /v1 prefix;
        // the generic bare-host rule below would 404 there.
        if let url = URL(string: base),
           url.host()?.lowercased() == "api.perplexity.ai",
           url.path.isEmpty || url.path == "/" {
            return URL(string: base + "/chat/completions")
        }

        // An API root already ends in a version segment (/v1, /v1beta) or in
        // "openai" (Gemini's compatibility path); a bare host does not.
        let lastSegment = base.split(separator: "/").last.map(String.init) ?? ""
        let isAPIRoot = lastSegment.range(of: #"^v\d+[a-z]*$"#, options: .regularExpression) != nil
            || lastSegment == "openai"

        return URL(string: isAPIRoot ? base + "/chat/completions" : base + "/v1/chat/completions")
    }

    static func modelsURL(from rawBase: String) -> URL? {
        guard let completions = normalizedCompletionsURL(from: rawBase) else { return nil }
        let full = completions.absoluteString
        if full.hasSuffix("/chat/completions") {
            return URL(string: String(full.dropLast("/chat/completions".count)) + "/models")
        }
        return URL(string: full + "/models")
    }

    private static func extractDeltaContent(fromJSONLine jsonStr: String) -> String? {
        guard let data = jsonStr.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = obj["choices"] as? [[String: Any]],
              let first = choices.first else {
            return nil
        }

        if let delta = first["delta"] as? [String: Any] {
            if let content = delta["content"] as? String {
                return content
            }
            if let reasoning = delta["reasoning_content"] as? String, !reasoning.isEmpty {
                return reasoning
            }
        }
        if let message = first["message"] as? [String: Any],
           let content = message["content"] as? String {
            return content
        }
        if let text = first["text"] as? String {
            return text
        }
        return nil
    }

    private static func extractNonStreamingContent(from data: Data) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = obj["choices"] as? [[String: Any]],
              let first = choices.first else {
            return nil
        }
        if let msg = first["message"] as? [String: Any],
           let content = msg["content"] as? String {
            return content
        }
        if let text = first["text"] as? String {
            return text
        }
        return nil
    }

    private static func extractAPIError(data: Data, statusCode: Int) -> String {
        if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let errDict = obj["error"] as? [String: Any],
               let msg = errDict["message"] as? String, !msg.isEmpty {
                return "HTTP \(statusCode): \(msg)"
            }
            if let errStr = obj["error"] as? String, !errStr.isEmpty {
                return "HTTP \(statusCode): \(errStr)"
            }
            if let msg = obj["message"] as? String, !msg.isEmpty {
                return "HTTP \(statusCode): \(msg)"
            }
        }
        let raw = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !raw.isEmpty {
            return "HTTP \(statusCode): \(String(raw.prefix(300)))"
        }
        return "HTTP \(statusCode) from model endpoint."
    }

    private static func makeChatTitle(from text: String) -> String {
        let singleLine = text
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if singleLine.isEmpty { return "New Chat" }
        if singleLine.count <= 48 { return singleLine }
        return String(singleLine.prefix(45)) + "..."
    }

    private static func isoTimestamp() -> String {
        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime]
        return fmt.string(from: Date())
    }
}
