import Foundation

struct AppSettings: Codable {
    var apiBaseUrl: String
    var apiKey: String
    var model: String
    var theme: String
    var fontSize: Int
    var lastFolder: String
    var recentFolders: [String]
    var runCommand: String

    static let defaultSettings = AppSettings(
        apiBaseUrl: "http://localhost:11434/v1",
        apiKey: "",
        model: "llama3.2",
        theme: "dark",
        fontSize: 13,
        lastFolder: "",
        recentFolders: [],
        runCommand: ""
    )

    func toDictionary() -> [String: Any] {
        [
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
    private let ioQueue = DispatchQueue(label: "dev.optimize.ai", qos: .userInitiated)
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
        self.baseDirURL = home.appendingPathComponent(".optimize", isDirectory: true)
        self.settingsURL = baseDirURL.appendingPathComponent("settings.json")
        self.chatsDirURL = baseDirURL.appendingPathComponent("chats", isDirectory: true)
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
        }
    }

    func saveSettings(payload: [String: Any]) -> AppSettings {
        stateLock.lock()
        defer { stateLock.unlock() }

        var settings = readSettingsLocked()
        if let v = payload["apiBaseUrl"] as? String {
            settings.apiBaseUrl = v.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let v = payload["apiKey"] as? String {
            settings.apiKey = v
        }
        if let v = payload["model"] as? String {
            let trimmed = v.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                settings.model = trimmed
            }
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
                completion(.failure(NSError(domain: "OptimizeAI", code: 404, userInfo: [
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
                completion(.failure(NSError(domain: "OptimizeAI", code: 400, userInfo: [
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
            let chosenModel: String
            if let override = modelOverride?.trimmingCharacters(in: .whitespacesAndNewlines), !override.isEmpty {
                chosenModel = override
            } else if !settings.model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                chosenModel = settings.model
            } else {
                chosenModel = "llama3.2"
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
                onError(resolvedChatId, "Invalid API Base URL: \(settings.apiBaseUrl)")
                return
            }

            var apiMessages: [[String: String]] = []
            var systemParts: [String] = [
                "You are Optimize, a concise, accurate software engineering assistant inside a local macOS workspace IDE."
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

    private func cancelActiveStreamIfNeeded() {
        stateLock.lock()
        let task = activeStream?.task
        activeStream?.stoppedByUser = true
        stateLock.unlock()
        task?.cancel()
    }

    private func persistAssistantReply(chatId: String, content: String) {
        let trimmed = content
        guard !trimmed.isEmpty, var thread = readChatThread(chatId: chatId) else { return }
        let nowISO = Self.isoTimestamp()
        let assistantMsg = ChatMessageRecord(
            id: "msg-\(UUID().uuidString.lowercased().prefix(8))",
            role: "assistant",
            content: trimmed,
            timestamp: nowISO
        )
        thread.messages.append(assistantMsg)
        thread.updatedAt = nowISO
        saveChatThread(thread)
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

    // MARK: - Helpers

    static func normalizedCompletionsURL(from rawBase: String) -> URL? {
        var base = rawBase.trimmingCharacters(in: .whitespacesAndNewlines)
        if base.isEmpty {
            base = "http://localhost:11434/v1"
        }
        while base.hasSuffix("/") {
            base.removeLast()
        }

        let fullString: String
        if base.hasSuffix("/chat/completions") {
            fullString = base
        } else if base.range(of: #"/v\d+$"#, options: .regularExpression) != nil {
            fullString = base + "/chat/completions"
        } else {
            fullString = base + "/v1/chat/completions"
        }
        return URL(string: fullString)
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
