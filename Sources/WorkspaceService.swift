import Cocoa
import Foundation

final class WorkspaceService: @unchecked Sendable {
    static let skippedNames: Set<String> = [".git", "node_modules", "target", ".build", ".DS_Store"]
    static let maxReadBytes = 2 * 1024 * 1024
    static let maxSearchFileBytes = 1 * 1024 * 1024
    static let maxTreeEntries = 2000

    private let stateLock = NSLock()
    private var _activeRootURL: URL?

    private var activeProcess: Process?
    private var activeRunId: String?
    private var activeRunStopped = false
    private var runCounter = 0
    private let runnerQueue = DispatchQueue(label: "dev.lattice.runner", qos: .userInitiated)
    private let fsQueue = DispatchQueue(label: "dev.lattice.fs", qos: .userInitiated)

    var activeRootPath: String? {
        stateLock.lock()
        defer { stateLock.unlock() }
        return _activeRootURL?.path
    }

    func setActiveRoot(path: String) throws -> URL {
        let url = try validateDirectory(path: path)
        stateLock.lock()
        _activeRootURL = url
        stateLock.unlock()
        return url
    }

    private func validateDirectory(path: String) throws -> URL {
        let expanded = (path as NSString).expandingTildeInPath
        let url = URL(fileURLWithPath: expanded).standardizedFileURL.resolvingSymlinksInPath()
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else {
            throw NSError(domain: "LatticeWorkspace", code: 404, userInfo: [
                NSLocalizedDescriptionKey: "Folder does not exist: \(path)"
            ])
        }
        return url
    }

    // MARK: - Path Safety

    func resolveSafePath(_ rawPath: String) throws -> (url: URL, root: URL, relativePath: String) {
        stateLock.lock()
        let root = _activeRootURL
        stateLock.unlock()

        guard let rootURL = root else {
            throw NSError(domain: "LatticeWorkspace", code: 400, userInfo: [
                NSLocalizedDescriptionKey: "No workspace folder is currently open."
            ])
        }

        let trimmed = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidateURL: URL
        if trimmed.isEmpty {
            candidateURL = rootURL
        } else if trimmed.hasPrefix("/") || trimmed.hasPrefix("~") {
            let expanded = (trimmed as NSString).expandingTildeInPath
            candidateURL = URL(fileURLWithPath: expanded)
        } else {
            candidateURL = rootURL.appendingPathComponent(trimmed)
        }

        let resolved = resolveSymlinksEvenIfMissing(candidateURL)
        let rootPath = rootURL.path
        let targetPath = resolved.path

        guard targetPath == rootPath || targetPath.hasPrefix(rootPath == "/" ? "/" : rootPath + "/") else {
            throw NSError(domain: "LatticeWorkspace", code: 403, userInfo: [
                NSLocalizedDescriptionKey: "Access denied: path is outside the active workspace."
            ])
        }

        let rel: String
        if targetPath == rootPath {
            rel = ""
        } else {
            let prefixLen = rootPath == "/" ? 1 : rootPath.count + 1
            rel = String(targetPath.dropFirst(prefixLen))
        }

        return (resolved, rootURL, rel)
    }

    private func resolveSymlinksEvenIfMissing(_ url: URL) -> URL {
        let standardized = url.standardizedFileURL
        let fm = FileManager.default
        if fm.fileExists(atPath: standardized.path) {
            return standardized.resolvingSymlinksInPath()
        }

        var missingComponents: [String] = []
        var cursor = standardized
        while !fm.fileExists(atPath: cursor.path) {
            let last = cursor.lastPathComponent
            let parent = cursor.deletingLastPathComponent()
            if parent.path == cursor.path {
                break
            }
            missingComponents.append(last)
            cursor = parent
        }

        var resolved = cursor.resolvingSymlinksInPath()
        for component in missingComponents.reversed() {
            resolved.appendPathComponent(component)
        }
        return resolved.standardizedFileURL
    }

    // MARK: - Open Folder

    @MainActor
    func openFolder(window: NSWindow?, path: String?, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        if let rawPath = path, !rawPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            do {
                let url = try setActiveRoot(path: rawPath)
                completion(.success([
                    "canceled": false,
                    "path": url.path,
                    "name": url.lastPathComponent
                ]))
            } catch {
                completion(.failure(error))
            }
            return
        }

        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.canCreateDirectories = true
        panel.prompt = "Open"
        panel.message = "Choose a workspace folder for Lattice"
        if let current = activeRootPath {
            panel.directoryURL = URL(fileURLWithPath: current)
        }

        let handler: (NSApplication.ModalResponse) -> Void = { [weak self] response in
            guard let self else { return }
            if response == .OK, let url = panel.url {
                do {
                    let resolved = try self.setActiveRoot(path: url.path)
                    completion(.success([
                        "canceled": false,
                        "path": resolved.path,
                        "name": resolved.lastPathComponent
                    ]))
                } catch {
                    completion(.failure(error))
                }
            } else {
                completion(.success(["canceled": true]))
            }
        }

        if let window {
            panel.beginSheetModal(for: window, completionHandler: handler)
        } else {
            panel.begin(completionHandler: handler)
        }
    }

    // MARK: - Directory Listing

    func listTree(path: String?, depth: Int, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        fsQueue.async { [weak self] in
            guard let self else { return }
            do {
                let targetPath = path ?? ""
                let resolved = try self.resolveSafePath(targetPath)
                var isDir: ObjCBool = false
                guard FileManager.default.fileExists(atPath: resolved.url.path, isDirectory: &isDir), isDir.boolValue else {
                    throw NSError(domain: "LatticeWorkspace", code: 404, userInfo: [
                        NSLocalizedDescriptionKey: "Directory not found: \(resolved.relativePath)"
                    ])
                }

                let effectiveDepth = depth == 0 ? 100 : max(1, depth)
                var counter = 0
                let entries = try self.readDirectoryEntries(
                    dirURL: resolved.url,
                    rootURL: resolved.root,
                    remainingDepth: effectiveDepth,
                    entryCounter: &counter
                )

                completion(.success([
                    "path": resolved.url.path,
                    "rootPath": resolved.root.path,
                    "entries": entries
                ]))
            } catch {
                completion(.failure(error))
            }
        }
    }

    private func readDirectoryEntries(
        dirURL: URL,
        rootURL: URL,
        remainingDepth: Int,
        entryCounter: inout Int
    ) throws -> [[String: Any]] {
        let fm = FileManager.default
        let keys: [URLResourceKey] = [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey, .nameKey]
        let contents = try fm.contentsOfDirectory(
            at: dirURL,
            includingPropertiesForKeys: keys,
            options: []
        )

        struct ItemInfo {
            let url: URL
            let name: String
            let isDir: Bool
            let size: Int
        }

        var items: [ItemInfo] = []
        items.reserveCapacity(contents.count)

        for itemURL in contents {
            let name = itemURL.lastPathComponent
            if Self.skippedNames.contains(name) {
                continue
            }
            let values = try? itemURL.resourceValues(forKeys: Set(keys))
            let isDir = values?.isDirectory ?? false
            let size = isDir ? 0 : (values?.fileSize ?? 0)
            items.append(ItemInfo(url: itemURL, name: name, isDir: isDir, size: size))
        }

        items.sort { lhs, rhs in
            if lhs.isDir != rhs.isDir {
                return lhs.isDir && !rhs.isDir
            }
            return lhs.name.localizedCaseInsensitiveCompare(rhs.name) == .orderedAscending
        }

        var result: [[String: Any]] = []
        let rootPath = rootURL.path

        for item in items {
            if entryCounter >= Self.maxTreeEntries {
                break
            }
            entryCounter += 1

            let itemPath = item.url.standardizedFileURL.path
            let rel: String
            if itemPath == rootPath {
                rel = ""
            } else {
                let prefixLen = rootPath == "/" ? 1 : rootPath.count + 1
                rel = itemPath.count > prefixLen ? String(itemPath.dropFirst(prefixLen)) : item.name
            }

            var dict: [String: Any] = [
                "name": item.name,
                "path": itemPath,
                "relativePath": rel,
                "isDirectory": item.isDir,
                "size": item.size
            ]

            if item.isDir {
                if remainingDepth > 1 && entryCounter < Self.maxTreeEntries {
                    let children = (try? readDirectoryEntries(
                        dirURL: item.url,
                        rootURL: rootURL,
                        remainingDepth: remainingDepth - 1,
                        entryCounter: &entryCounter
                    )) ?? []
                    dict["children"] = children
                } else {
                    dict["children"] = []
                }
            }

            result.append(dict)
        }

        return result
    }

    // MARK: - Read / Write / File Ops

    func readFile(path: String, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        fsQueue.async { [weak self] in
            guard let self else { return }
            do {
                let resolved = try self.resolveSafePath(path)
                var isDir: ObjCBool = false
                guard FileManager.default.fileExists(atPath: resolved.url.path, isDirectory: &isDir), !isDir.boolValue else {
                    throw NSError(domain: "LatticeWorkspace", code: 404, userInfo: [
                        NSLocalizedDescriptionKey: "File not found: \(path)"
                    ])
                }

                // Opening a FIFO/device would block the serial fsQueue forever;
                // only regular files can be read as text.
                let fileValues = try? resolved.url.resourceValues(forKeys: [.isRegularFileKey])
                guard fileValues?.isRegularFile == true else {
                    throw NSError(domain: "LatticeWorkspace", code: 400, userInfo: [
                        NSLocalizedDescriptionKey: "Not a regular file: \(path)"
                    ])
                }

                let attrs = try FileManager.default.attributesOfItem(atPath: resolved.url.path)
                let fileSize = (attrs[.size] as? NSNumber)?.intValue ?? 0
                let handle = try FileHandle(forReadingFrom: resolved.url)
                defer { try? handle.close() }

                let data = try handle.read(upToCount: Self.maxReadBytes) ?? Data()
                let truncated = fileSize > Self.maxReadBytes

                if Self.looksBinary(data) {
                    completion(.success([
                        "path": resolved.url.path,
                        "relativePath": resolved.relativePath,
                        "name": resolved.url.lastPathComponent,
                        "content": "",
                        "isBinary": true,
                        "truncated": truncated,
                        "size": fileSize
                    ]))
                    return
                }

                guard let text = Self.decodeUTF8AllowingPartialSuffix(data, truncated: truncated) else {
                    completion(.success([
                        "path": resolved.url.path,
                        "relativePath": resolved.relativePath,
                        "name": resolved.url.lastPathComponent,
                        "content": "",
                        "isBinary": true,
                        "truncated": truncated,
                        "size": fileSize
                    ]))
                    return
                }

                completion(.success([
                    "path": resolved.url.path,
                    "relativePath": resolved.relativePath,
                    "name": resolved.url.lastPathComponent,
                    "content": text,
                    "isBinary": false,
                    "truncated": truncated,
                    "size": fileSize
                ]))
            } catch {
                completion(.failure(error))
            }
        }
    }

    func writeFile(path: String, content: String, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        fsQueue.async { [weak self] in
            guard let self else { return }
            do {
                let resolved = try self.resolveSafePath(path)
                let parent = resolved.url.deletingLastPathComponent()
                try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
                guard let data = content.data(using: .utf8) else {
                    throw NSError(domain: "LatticeWorkspace", code: 400, userInfo: [
                        NSLocalizedDescriptionKey: "Failed to encode content as UTF-8."
                    ])
                }
                try data.write(to: resolved.url, options: .atomic)
                completion(.success([
                    "path": resolved.url.path,
                    "relativePath": resolved.relativePath,
                    "bytesWritten": data.count
                ]))
            } catch {
                completion(.failure(error))
            }
        }
    }

    func createFile(path: String, content: String, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        fsQueue.async { [weak self] in
            guard let self else { return }
            do {
                let resolved = try self.resolveSafePath(path)
                if FileManager.default.fileExists(atPath: resolved.url.path) {
                    throw NSError(domain: "LatticeWorkspace", code: 409, userInfo: [
                        NSLocalizedDescriptionKey: "Path already exists: \(resolved.relativePath)"
                    ])
                }
                let parent = resolved.url.deletingLastPathComponent()
                try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
                let data = content.data(using: .utf8) ?? Data()
                try data.write(to: resolved.url, options: .atomic)
                completion(.success([
                    "path": resolved.url.path,
                    "relativePath": resolved.relativePath
                ]))
            } catch {
                completion(.failure(error))
            }
        }
    }

    func createFolder(path: String, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        fsQueue.async { [weak self] in
            guard let self else { return }
            do {
                let resolved = try self.resolveSafePath(path)
                if FileManager.default.fileExists(atPath: resolved.url.path) {
                    throw NSError(domain: "LatticeWorkspace", code: 409, userInfo: [
                        NSLocalizedDescriptionKey: "Path already exists: \(resolved.relativePath)"
                    ])
                }
                try FileManager.default.createDirectory(at: resolved.url, withIntermediateDirectories: true)
                completion(.success([
                    "path": resolved.url.path,
                    "relativePath": resolved.relativePath
                ]))
            } catch {
                completion(.failure(error))
            }
        }
    }

    func renamePath(path: String, newPath: String, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        fsQueue.async { [weak self] in
            guard let self else { return }
            do {
                let src = try self.resolveSafePath(path)
                let dst = try self.resolveSafePath(newPath)
                guard FileManager.default.fileExists(atPath: src.url.path) else {
                    throw NSError(domain: "LatticeWorkspace", code: 404, userInfo: [
                        NSLocalizedDescriptionKey: "Source path not found: \(src.relativePath)"
                    ])
                }
                if src.url.path == src.root.path {
                    throw NSError(domain: "LatticeWorkspace", code: 403, userInfo: [
                        NSLocalizedDescriptionKey: "Cannot rename workspace root."
                    ])
                }
                if FileManager.default.fileExists(atPath: dst.url.path) {
                    throw NSError(domain: "LatticeWorkspace", code: 409, userInfo: [
                        NSLocalizedDescriptionKey: "Destination already exists: \(dst.relativePath)"
                    ])
                }
                try FileManager.default.createDirectory(at: dst.url.deletingLastPathComponent(), withIntermediateDirectories: true)
                try FileManager.default.moveItem(at: src.url, to: dst.url)
                completion(.success([
                    "oldPath": src.url.path,
                    "newPath": dst.url.path,
                    "relativePath": dst.relativePath
                ]))
            } catch {
                completion(.failure(error))
            }
        }
    }

    func trashPath(path: String, completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void) {
        fsQueue.async { [weak self] in
            guard let self else { return }
            do {
                let resolved = try self.resolveSafePath(path)
                if resolved.url.path == resolved.root.path {
                    throw NSError(domain: "LatticeWorkspace", code: 403, userInfo: [
                        NSLocalizedDescriptionKey: "Cannot trash the active workspace root."
                    ])
                }
                guard FileManager.default.fileExists(atPath: resolved.url.path) else {
                    throw NSError(domain: "LatticeWorkspace", code: 404, userInfo: [
                        NSLocalizedDescriptionKey: "Path not found: \(resolved.relativePath)"
                    ])
                }
                try FileManager.default.trashItem(at: resolved.url, resultingItemURL: nil)
                completion(.success([
                    "path": resolved.url.path
                ]))
            } catch {
                completion(.failure(error))
            }
        }
    }

    // MARK: - Native Swift Search

    func searchFiles(
        query: String,
        path: String?,
        mode: String,
        caseSensitive: Bool,
        maxResults: Int,
        completion: @escaping @Sendable (Result<[String: Any], Error>) -> Void
    ) {
        fsQueue.async { [weak self] in
            guard let self else { return }
            do {
                let resolved = try self.resolveSafePath(path ?? "")
                let limit = max(1, min(maxResults, 1000))
                let normalizedMode = (mode == "filename" || mode == "content") ? mode : "all"
                let includeFilenames = normalizedMode == "all" || normalizedMode == "filename"
                let includeContent = (normalizedMode == "all" || normalizedMode == "content") && !query.isEmpty
                let compareOptions: String.CompareOptions = caseSensitive ? [] : [.caseInsensitive]

                var matchedFiles: [[String: Any]] = []
                var contentMatches: [[String: Any]] = []
                var truncated = false

                let fm = FileManager.default
                let rootPath = resolved.root.path
                let keys: [URLResourceKey] = [.isDirectoryKey, .fileSizeKey, .isSymbolicLinkKey]

                guard let enumerator = fm.enumerator(
                    at: resolved.url,
                    includingPropertiesForKeys: keys,
                    options: []
                ) else {
                    throw NSError(domain: "LatticeWorkspace", code: 500, userInfo: [
                        NSLocalizedDescriptionKey: "Unable to enumerate directory."
                    ])
                }

                for case let fileURL as URL in enumerator {
                    let name = fileURL.lastPathComponent
                    if Self.skippedNames.contains(name) {
                        enumerator.skipDescendants()
                        continue
                    }

                    let values = try? fileURL.resourceValues(forKeys: Set(keys))
                    if values?.isSymbolicLink == true {
                        if values?.isDirectory == true {
                            enumerator.skipDescendants()
                        }
                        continue
                    }
                    if values?.isDirectory == true {
                        continue
                    }

                    let fullPath = fileURL.standardizedFileURL.path
                    let prefixLen = rootPath == "/" ? 1 : rootPath.count + 1
                    let rel = fullPath.count > prefixLen ? String(fullPath.dropFirst(prefixLen)) : name

                    if includeFilenames {
                        if query.isEmpty || rel.range(of: query, options: compareOptions) != nil {
                            if matchedFiles.count < limit {
                                matchedFiles.append([
                                    "name": name,
                                    "path": fullPath,
                                    "relativePath": rel
                                ])
                            } else {
                                truncated = true
                            }
                        }
                    }

                    if includeContent && contentMatches.count < limit {
                        let size = values?.fileSize ?? 0
                        if size > 0 && size <= Self.maxSearchFileBytes {
                            if let data = try? Data(contentsOf: fileURL),
                               !Self.looksBinary(data),
                               let text = String(data: data, encoding: .utf8) {
                                var lineNum = 0
                                text.enumerateLines { line, stop in
                                    lineNum += 1
                                    if let range = line.range(of: query, options: compareOptions) {
                                        let col = line.distance(from: line.startIndex, to: range.lowerBound) + 1
                                        let trimmedPreview = line.trimmingCharacters(in: .whitespaces)
                                        let preview = trimmedPreview.count > 240
                                            ? String(trimmedPreview.prefix(240)) + "..."
                                            : trimmedPreview
                                        contentMatches.append([
                                            "path": fullPath,
                                            "relativePath": rel,
                                            "line": lineNum,
                                            "column": col,
                                            "preview": preview
                                        ])
                                        if contentMatches.count >= limit {
                                            truncated = true
                                            stop = true
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (normalizedMode == "filename" && matchedFiles.count >= limit) ||
                       (normalizedMode == "content" && contentMatches.count >= limit) ||
                       (normalizedMode == "all" && matchedFiles.count >= limit && contentMatches.count >= limit) {
                        truncated = true
                        break
                    }
                }

                completion(.success([
                    "query": query,
                    "files": matchedFiles,
                    "matches": contentMatches,
                    "truncated": truncated
                ]))
            } catch {
                completion(.failure(error))
            }
        }
    }

    // MARK: - Command Runner

    func runCommand(
        command: String,
        cwd: String?,
        onStarted: @escaping @Sendable (_ runId: String, _ command: String, _ cwd: String) -> Void,
        onOutput: @escaping @Sendable (_ runId: String, _ stream: String, _ chunk: String) -> Void,
        onExit: @escaping @Sendable (_ runId: String, _ exitCode: Int32, _ durationMs: Int, _ stopped: Bool) -> Void,
        onError: @escaping @Sendable (_ error: Error) -> Void
    ) {
        let trimmedCmd = command.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedCmd.isEmpty else {
            onError(NSError(domain: "LatticeRunner", code: 400, userInfo: [
                NSLocalizedDescriptionKey: "Command cannot be empty."
            ]))
            return
        }

        runnerQueue.async { [weak self] in
            guard let self else { return }

            // Stop existing running process if any
            if let existing = self.activeProcess, existing.isRunning {
                self.activeRunStopped = true
                self.terminateProcessTree(existing)
            }

            let workingDir: String
            if let cwd, !cwd.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let expanded = (cwd as NSString).expandingTildeInPath
                var isDir: ObjCBool = false
                if FileManager.default.fileExists(atPath: expanded, isDirectory: &isDir), isDir.boolValue {
                    workingDir = expanded
                } else {
                    onError(NSError(domain: "LatticeRunner", code: 404, userInfo: [
                        NSLocalizedDescriptionKey: "Working directory does not exist: \(cwd)"
                    ]))
                    return
                }
            } else if let root = self.activeRootPath {
                workingDir = root
            } else {
                workingDir = FileManager.default.homeDirectoryForCurrentUser.path
            }

            self.runCounter += 1
            let runId = "run-\(self.runCounter)"
            let startTime = Date()

            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/bin/zsh")
            process.arguments = ["-lc", trimmedCmd]
            process.currentDirectoryURL = URL(fileURLWithPath: workingDir)

            var env = ProcessInfo.processInfo.environment
            if env["TERM"] == nil {
                env["TERM"] = "xterm-256color"
            }
            process.environment = env

            let stdoutPipe = Pipe()
            let stderrPipe = Pipe()
            process.standardOutput = stdoutPipe
            process.standardError = stderrPipe

            self.activeProcess = process
            self.activeRunId = runId
            self.activeRunStopped = false

            let pipeGroup = DispatchGroup()
            pipeGroup.enter()
            pipeGroup.enter()

            // Pipe reads can split a multi-byte UTF-8 character across chunks;
            // decode through a per-stream buffer that holds back a partial
            // trailing character for the next chunk instead of mangling it.
            let stdoutDecoder = UTF8StreamDecoder()
            stdoutPipe.fileHandleForReading.readabilityHandler = { handle in
                let data = handle.availableData
                if data.isEmpty {
                    handle.readabilityHandler = nil
                    let tail = stdoutDecoder.finish()
                    if !tail.isEmpty { onOutput(runId, "stdout", tail) }
                    pipeGroup.leave()
                } else {
                    let chunk = stdoutDecoder.append(data)
                    if !chunk.isEmpty { onOutput(runId, "stdout", chunk) }
                }
            }

            let stderrDecoder = UTF8StreamDecoder()
            stderrPipe.fileHandleForReading.readabilityHandler = { handle in
                let data = handle.availableData
                if data.isEmpty {
                    handle.readabilityHandler = nil
                    let tail = stderrDecoder.finish()
                    if !tail.isEmpty { onOutput(runId, "stderr", tail) }
                    pipeGroup.leave()
                } else {
                    let chunk = stderrDecoder.append(data)
                    if !chunk.isEmpty { onOutput(runId, "stderr", chunk) }
                }
            }

            process.terminationHandler = { [weak self] proc in
                pipeGroup.notify(queue: self?.runnerQueue ?? .global()) {
                    let elapsedMs = Int(Date().timeIntervalSince(startTime) * 1000.0)
                    let stopped = self?.activeRunStopped ?? false
                    if self?.activeRunId == runId {
                        self?.activeProcess = nil
                        self?.activeRunId = nil
                        self?.activeRunStopped = false
                    }
                    onExit(runId, proc.terminationStatus, elapsedMs, stopped)
                }
            }

            do {
                try process.run()
                onStarted(runId, trimmedCmd, workingDir)
            } catch {
                stdoutPipe.fileHandleForReading.readabilityHandler = nil
                stderrPipe.fileHandleForReading.readabilityHandler = nil
                self.activeProcess = nil
                self.activeRunId = nil
                self.activeRunStopped = false
                onError(error)
            }
        }
    }

    /// All descendant PIDs of `pid` (breadth-first), via the system pgrep.
    /// Must be called on runnerQueue: it briefly waits for pgrep to finish.
    private func descendantPIDs(of pid: Int32) -> [Int32] {
        var result: [Int32] = []
        var seen: Set<Int32> = [pid]
        var queue: [Int32] = [pid]
        while !queue.isEmpty {
            let parent = queue.removeFirst()
            let probe = Process()
            probe.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
            probe.arguments = ["-P", String(parent)]
            let outPipe = Pipe()
            probe.standardOutput = outPipe
            probe.standardError = Pipe()
            guard (try? probe.run()) != nil else { return result }
            let data = outPipe.fileHandleForReading.readDataToEndOfFile()
            probe.waitUntilExit()
            guard let text = String(data: data, encoding: .utf8) else { continue }
            for line in text.split(separator: "\n", omittingEmptySubsequences: true) {
                let trimmed = line.trimmingCharacters(in: .whitespaces)
                if let child = Int32(trimmed), !seen.contains(child) {
                    seen.insert(child)
                    result.append(child)
                    queue.append(child)
                }
            }
        }
        return result
    }

    /// SIGTERM the whole process tree (shell + children such as dev servers,
    /// which would otherwise survive as orphans holding their port), then
    /// SIGKILL after a grace period. Must be called on runnerQueue.
    private func terminateProcessTree(_ process: Process) {
        let pid = process.processIdentifier
        let descendants = descendantPIDs(of: pid)
        for child in descendants.reversed() {
            kill(child, SIGTERM)
        }
        process.terminate()

        runnerQueue.asyncAfter(deadline: .now() + 1.5) {
            for child in descendants where kill(child, 0) == 0 {
                kill(child, SIGKILL)
            }
            if process.isRunning {
                kill(pid, SIGKILL)
            }
        }
    }

    func stopCommand(runId: String?, completion: @escaping @Sendable (_ stoppedRunId: String) -> Void) {
        runnerQueue.async { [weak self] in
            guard let self else { return }
            let targetId = runId?.isEmpty == false ? runId! : (self.activeRunId ?? "")
            guard let proc = self.activeProcess, proc.isRunning else {
                completion(targetId)
                return
            }
            if let requested = runId, !requested.isEmpty, let current = self.activeRunId, requested != current {
                completion(requested)
                return
            }

            self.activeRunStopped = true
            self.terminateProcessTree(proc)

            completion(self.activeRunId ?? targetId)
        }
    }

    /// Synchronous shutdown for app termination: the async stopCommand above
    /// may never run once the app starts exiting, stranding the command.
    /// Call from the main thread only (blocks briefly on runnerQueue).
    func shutdown() {
        runnerQueue.sync { [weak self] in
            guard let self else { return }
            if let proc = activeProcess, proc.isRunning {
                activeRunStopped = true
                terminateProcessTree(proc)
            }
        }
    }

    // MARK: - Helpers

    /// Incremental UTF-8 decoder for pipe output: holds back up to 3 trailing
    /// bytes when they could be the start of a character split across chunks.
    private final class UTF8StreamDecoder: @unchecked Sendable {
        private let lock = NSLock()
        private var pending = Data()

        func append(_ data: Data) -> String {
            lock.lock()
            defer { lock.unlock() }
            pending.append(data)
            if let text = String(data: pending, encoding: .utf8) {
                pending.removeAll()
                return text
            }
            for holdback in 1...3 where holdback < pending.count {
                let end = pending.count - holdback
                if let text = String(data: Data(pending.prefix(end)), encoding: .utf8) {
                    pending = Data(pending.suffix(holdback))
                    return text
                }
            }
            // Genuinely invalid UTF-8: fall back to lossy decoding as before.
            let text = String(decoding: pending, as: UTF8.self)
            pending.removeAll()
            return text
        }

        func finish() -> String {
            lock.lock()
            defer { lock.unlock() }
            let text = String(decoding: pending, as: UTF8.self)
            pending.removeAll()
            return text
        }
    }

    private static func looksBinary(_ data: Data) -> Bool {
        let sampleCount = min(data.count, 8192)
        if sampleCount == 0 { return false }
        for i in 0..<sampleCount {
            if data[i] == 0 {
                return true
            }
        }
        return false
    }

    private static func decodeUTF8AllowingPartialSuffix(_ data: Data, truncated: Bool) -> String? {
        if let str = String(data: data, encoding: .utf8) {
            return str
        }
        if truncated && data.count > 3 {
            for trim in 1...3 {
                if let str = String(data: data.dropLast(trim), encoding: .utf8) {
                    return str
                }
            }
        }
        return nil
    }
}
