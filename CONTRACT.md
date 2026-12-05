# Lattice — Swift ↔ JS Bridge Contract (`CONTRACT.md`)

**Version:** 1.0  
**Target:** Pure Swift (`AppKit` + `WebKit`, macOS 13.0+) ↔ Vanilla HTML/CSS/JS (`WKWebView`)  
**Zero external dependencies.**

---

## 1. Transport Envelope

### 1.1 JS → Swift (`WKScriptMessageHandler` named `"lattice"`)

Every message from the web UI to Swift MUST be posted as:

```js
window.webkit.messageHandlers.lattice.postMessage({
  id: "req-1",          // string: unique correlation ID (e.g. crypto.randomUUID())
  type: "readFile",     // string: message type (see §2)
  payload: { ... }      // object: request arguments (use {} if none)
});
```

### 1.2 Swift → JS (`window.latticeReceive`)

Swift dispatches every response, stream chunk, and unsolicited event on the **main thread** using `WKWebView.evaluateJavaScript`:

```js
window.latticeReceive({
  id: "req-1",          // string | null: echoes originating request id, or null for unsolicited events
  type: "fileContent",  // string: response/event type (see §2)
  ok: true,             // boolean: true on success, false on failure
  payload: { ... },     // object: always an object ({} if empty)
  error: undefined      // string (optional): human-readable error message when ok === false
});
```

> **Rule for JSON serialization:** Swift MUST serialize the envelope via `JSONSerialization.data(withJSONObject:)` into UTF-8 JSON and pass it safely into `window.latticeReceive(<json>)` so newlines, quotes, Unicode, and code blocks never break JS evaluation.
>
> **Rule for `window.latticeReceive` registration:** Frontend MUST define `window.latticeReceive = function(msg) { ... }` synchronously before posting `appReady`.

---

## 2. Core Message Types

### 2.1 Lifecycle & Window

#### `appReady` (JS → Swift)
Sent once when the DOM and `window.latticeReceive` are ready.
- **Request `payload`:** `{}`
- **Swift response(s):** Swift immediately sends `settings` (same as `getSettings`) and, only when `aiEnabled` is `true`, `chatsList` (same as `listChats`). If `settings.lastFolder` exists on disk, Swift may also send `folderOpened` and initial `treeList`.

#### `startWindowDrag` (JS → Swift, optional)
Allows dragging the frameless `fullSizeContentView` window from empty titlebar regions.
- **Request `payload`:** `{}`
- **Swift action:** Calls `window.performDrag(with: NSApp.currentEvent)` if an active mouse-down event exists. No response required.

---

### 2.2 Workspace & File System

All file operations MUST be safely scoped to the active workspace folder (or reject path traversal outside it, except `openFolder`). Hidden/heavy directories skipped in tree & search: `.git`, `node_modules`, `target`, `.build`, `.DS_Store`.

#### 1) `openFolder`
Opens a folder picker (`NSOpenPanel`) or switches directly to a specified folder path.
- **JS → Swift (`type: "openFolder"`):**
  ```json
  {
    "path": "/optional/existing/folder/path"
  }
  ```
  If `path` is omitted or empty, Swift presents `NSOpenPanel` (directories only). If the user cancels `NSOpenPanel`, Swift replies with `ok: true, payload: { canceled: true }`.
- **Swift → JS (`type: "folderOpened"`):**
  ```json
  {
    "canceled": false,
    "path": "/Users/name/project",
    "name": "project",
    "recentFolders": ["/Users/name/project", "/Users/name/other"]
  }
  ```
  Swift updates `lastFolder` and `recentFolders` in `~/.lattice/settings.json`.

#### 2) `listTree`
Lists entries inside a directory (supports lazy expansion with `depth: 1`, or deeper listing).
- **JS → Swift (`type: "listTree"`):**
  ```json
  {
    "path": "/Users/name/project/src",
    "depth": 1
  }
  ```
  `path` defaults to the active workspace root if omitted. `depth` defaults to `1` (direct children; `2+` or `0` = recursive up to safety cap of 2,000 entries).
- **Swift → JS (`type: "treeList"`):**
  ```json
  {
    "path": "/Users/name/project/src",
    "rootPath": "/Users/name/project",
    "entries": [
      {
        "name": "Sources",
        "path": "/Users/name/project/Sources",
        "relativePath": "Sources",
        "isDirectory": true,
        "size": 0,
        "children": []
      },
      {
        "name": "main.swift",
        "path": "/Users/name/project/Sources/main.swift",
        "relativePath": "Sources/main.swift",
        "isDirectory": false,
        "size": 4120
      }
    ]
  }
  ```
  Directories are sorted first (case-insensitive alphabetical), then files (case-insensitive alphabetical).

#### 3) `readFile`
Reads a UTF-8 text file safely (binary files or files > 2 MB return `isBinary: true` or `truncated: true`).
- **JS → Swift (`type: "readFile"`):**
  ```json
  {
    "path": "/Users/name/project/Sources/main.swift"
  }
  ```
- **Swift → JS (`type: "fileContent"`):**
  ```json
  {
    "path": "/Users/name/project/Sources/main.swift",
    "relativePath": "Sources/main.swift",
    "name": "main.swift",
    "content": "import Cocoa\n...",
    "isBinary": false,
    "truncated": false,
    "size": 4120
  }
  ```

#### 4) `writeFile`
Writes UTF-8 text content to a file (creating parent directories only within workspace if needed, or overwriting existing file).
- **JS → Swift (`type: "writeFile"`):**
  ```json
  {
    "path": "/Users/name/project/Sources/main.swift",
    "content": "import Cocoa\n..."
  }
  ```
- **Swift → JS (`type: "fileSaved"`):**
  ```json
  {
    "path": "/Users/name/project/Sources/main.swift",
    "relativePath": "Sources/main.swift",
    "bytesWritten": 4128
  }
  ```

#### 5) `searchFiles`
Native Swift substring search across workspace filenames and UTF-8 text file contents (no `ripgrep` dependency).
- **JS → Swift (`type: "searchFiles"`):**
  ```json
  {
    "query": "WKWebView",
    "path": "/Users/name/project",
    "mode": "all",
    "caseSensitive": false,
    "maxResults": 200
  }
  ```
  - `path` (optional): defaults to active workspace root.
  - `mode` (optional): `"all"` (default, searches both file paths and text content), `"filename"`, or `"content"`.
  - If `query` is `""` and `mode === "filename"`, returns up to `maxResults` workspace file paths (useful for `Cmd+K` Command Palette indexing).
- **Swift → JS (`type: "searchResults"`):**
  ```json
  {
    "query": "WKWebView",
    "files": [
      {
        "name": "Bridge.swift",
        "path": "/Users/name/project/Sources/Bridge.swift",
        "relativePath": "Sources/Bridge.swift"
      }
    ],
    "matches": [
      {
        "path": "/Users/name/project/Sources/Bridge.swift",
        "relativePath": "Sources/Bridge.swift",
        "line": 18,
        "column": 12,
        "preview": "let webView: WKWebView"
      }
    ],
    "truncated": false
  }
  ```

#### Additional File Operations (Safe Create / Rename / Trash)
- `createFile`: `{ "path": string, "content"?: string }` → `type: "fileCreated"`, `{ "path": string, "relativePath": string }`
- `createFolder`: `{ "path": string }` → `type: "folderCreated"`, `{ "path": string, "relativePath": string }`
- `renamePath`: `{ "path": string, "newPath": string }` → `type: "pathRenamed"`, `{ "oldPath": string, "newPath": string, "relativePath": string }`
- `trashPath`: `{ "path": string }` → `type: "pathTrashed"`, `{ "path": string }` (uses `FileManager.trashItem`)

---

### 2.3 Command Runner

#### 6) `runCommand`
Executes a shell command via `Process` (`/bin/zsh -lc <command>`) in `cwd` (defaults to active workspace root, or `$HOME` if none) and streams output chunks to the UI.
- **JS → Swift (`type: "runCommand"`):**
  ```json
  {
    "command": "./build.sh",
    "cwd": "/Users/name/project"
  }
  ```
- **Swift → JS Events:**
  1. **Started (`type: "commandStarted"`):**
     ```json
     {
       "runId": "run-1",
       "command": "./build.sh",
       "cwd": "/Users/name/project"
     }
     ```
  2. **Stream Chunk (`type: "commandOutput"`, emitted 0..N times with `id` matching `runCommand`):**
     ```json
     {
       "runId": "run-1",
       "stream": "stdout",
       "chunk": "==> Compiling Swift sources...\n"
     }
     ```
     (`stream` is `"stdout"` or `"stderr"`.)
  3. **Finished (`type: "commandExit"`, emitted once with `id` matching `runCommand`):**
     ```json
     {
       "runId": "run-1",
       "exitCode": 0,
       "durationMs": 1420,
       "stopped": false
     }
     ```

#### 7) `stopCommand`
Terminates the currently running `Process` (SIGTERM, then SIGKILL if needed).
- **JS → Swift (`type: "stopCommand"`):**
  ```json
  {
    "runId": "run-1"
  }
  ```
  (`runId` is optional; if omitted, stops the active command.)
- **Swift → JS (`type: "commandStopped"`):**
  ```json
  {
    "runId": "run-1",
    "stopped": true
  }
  ```
  Followed by `commandExit` with `"stopped": true` when the process terminates.

---

### 2.4 AI Chat & History (`~/.lattice/chats/`)

AI is opt-in. While `aiEnabled` is `false` (the default), every AI message in this section is answered with `ok: false` and the error `AI features are off. Enable them in Settings (⌘,).` The editor, file tree and runner work without it. Any OpenAI-compatible provider works — hosted (OpenRouter, OpenAI, Anthropic's compatibility layer, Google Gemini's `/v1beta/openai`, OpenCode, Groq, …) or local.

Supports any OpenAI-compatible `/v1/chat/completions` endpoint (Ollama, oMLX, LM Studio, OpenAI, etc.) using `URLSession` SSE streaming (`"stream": true`).

#### 8) `sendChat`
Appends the user message to the chat (creating a new chat if `chatId` is omitted/empty), persists to `~/.lattice/chats/<chatId>.json`, and streams the assistant reply.
- **JS → Swift (`type: "sendChat"`):**
  ```json
  {
    "chatId": "optional-uuid",
    "message": "Explain Bridge.swift",
    "model": "optional-model-override",
    "workspacePath": "/Users/name/project",
    "contextFiles": [
      {
        "path": "/Users/name/project/Sources/Bridge.swift",
        "relativePath": "Sources/Bridge.swift",
        "content": "..."
      }
    ]
  }
  ```
- **Swift → JS Events (all carry originating request `id`):**
  1. **Started (`type: "chatStarted"`):**
     ```json
     {
       "chatId": "550e8400-e29b-41d4-a716-446655440000",
       "title": "Explain Bridge.swift",
       "model": "llama3.2",
       "createdAt": "2026-01-01T12:00:00Z"
     }
     ```
  2. **Stream Delta (`type: "chatDelta"`, emitted 0..N times):**
     ```json
     {
       "chatId": "550e8400-e29b-41d4-a716-446655440000",
       "delta": "Here is how "
     }
     ```
  3. **Completed (`type: "chatDone"`, emitted once on normal completion or user stop):**
     ```json
     {
       "chatId": "550e8400-e29b-41d4-a716-446655440000",
       "title": "Explain Bridge.swift",
       "content": "Here is how Bridge.swift works...",
       "model": "llama3.2",
       "stopped": false
     }
     ```
  4. **Error (`type: "chatError"`, or `ok: false` with `type: "chatError"`):**
     ```json
     {
       "chatId": "550e8400-e29b-41d4-a716-446655440000",
       "error": "Connection refused at http://localhost:11434/v1/chat/completions"
     }
     ```

#### 9) `stopChat`
Cancels the active `URLSession` chat request/stream and persists any partial assistant text received so far.
- **JS → Swift (`type: "stopChat"`):**
  ```json
  {
    "chatId": "550e8400-e29b-41d4-a716-446655440000"
  }
  ```
  (`chatId` is optional; if omitted, stops the active stream.)
- **Swift → JS (`type: "chatStopped"`):**
  ```json
  {
    "chatId": "550e8400-e29b-41d4-a716-446655440000",
    "stopped": true
  }
  ```
  (The active `sendChat` stream also finalizes cleanly with `chatDone` and `"stopped": true`.)

#### 10) `listChats`
Lists saved conversations from `~/.lattice/chats/`, sorted by `updatedAt` descending.
- **JS → Swift (`type: "listChats"`):**
  ```json
  {
    "folder": "/optional/workspace/filter"
  }
  ```
- **Swift → JS (`type: "chatsList"`):**
  ```json
  {
    "chats": [
      {
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "title": "Explain Bridge.swift",
        "folder": "/Users/name/project",
        "model": "llama3.2",
        "createdAt": "2026-01-01T12:00:00Z",
        "updatedAt": "2026-01-01T12:02:15Z",
        "messageCount": 4,
        "preview": "Here is how Bridge.swift works..."
      }
    ]
  }
  ```

#### 11) `loadChat`
Loads a full conversation thread from `~/.lattice/chats/<chatId>.json`.
- **JS → Swift (`type: "loadChat"`):**
  ```json
  {
    "chatId": "550e8400-e29b-41d4-a716-446655440000"
  }
  ```
- **Swift → JS (`type: "chatLoaded"`):**
  ```json
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "title": "Explain Bridge.swift",
    "folder": "/Users/name/project",
    "model": "llama3.2",
    "createdAt": "2026-01-01T12:00:00Z",
    "updatedAt": "2026-01-01T12:02:15Z",
    "messages": [
      {
        "id": "msg-1",
        "role": "user",
        "content": "Explain Bridge.swift",
        "timestamp": "2026-01-01T12:00:00Z"
      },
      {
        "id": "msg-2",
        "role": "assistant",
        "content": "Here is how Bridge.swift works...",
        "timestamp": "2026-01-01T12:00:04Z"
      }
    ]
  }
  ```

#### 12) `deleteChat`
Deletes `~/.lattice/chats/<chatId>.json`.
- **JS → Swift (`type: "deleteChat"`):**
  ```json
  {
    "chatId": "550e8400-e29b-41d4-a716-446655440000"
  }
  ```
- **Swift → JS (`type: "chatDeleted"`):**
  ```json
  {
    "chatId": "550e8400-e29b-41d4-a716-446655440000",
    "deleted": true
  }
  ```

---

### 2.5 Settings (`~/.lattice/settings.json`)

#### Settings Schema
```json
{
  "aiEnabled": false,
  "provider": "",
  "apiBaseUrl": "",
  "apiKey": "",
  "model": "",
  "theme": "dark",
  "fontSize": 13,
  "lastFolder": "",
  "recentFolders": [],
  "runCommand": ""
}
```
- `aiEnabled`: boolean, default `false` — AI integrations, chat history and the assistant panel are off unless this is `true`
- `provider`: provider preset id chosen in Settings (`"openrouter"`, `"openai"`, `"anthropic"`, `"google"`, `"opencode"`, `"groq"`, local ids, `"custom"`, …); informational only — the request uses `apiBaseUrl`
- `theme`: `"dark"` | `"light"`
- `fontSize`: integer (`11`–`20`, default `13`)
- `apiBaseUrl`: empty by default. Accepts an API root such as `https://api.openai.com/v1`, `https://generativelanguage.googleapis.com/v1beta/openai` or `http://localhost:11434/v1`, or a full `…/chat/completions` endpoint (e.g. `https://api.perplexity.ai/chat/completions`). Swift appends `/chat/completions` to a versioned root, `/v1/chat/completions` to a bare host.

#### 13) `getSettings`
- **JS → Swift (`type: "getSettings"`):** `{}`
- **Swift → JS (`type: "settings"`):** Returns the Settings Schema object above.

#### 14) `saveSettings`
Merges or replaces persisted settings in `~/.lattice/settings.json`.
- **JS → Swift (`type: "saveSettings"`):** Partial or full Settings Schema object (e.g. `{ "apiBaseUrl": "...", "model": "...", "apiKey": "...", "theme": "light", "fontSize": 14 }`).
- **Swift → JS (`type: "settings"`):** Returns the full updated Settings Schema object.

#### 15) `listModels`
Lists the model ids the configured base URL exposes (`GET <base>/models`), so the Settings model field stays current instead of hard-coding model names.
- **JS → Swift (`type: "listModels"`):** `{}`
- **Swift → JS (`type: "models"`):**
  ```json
  {
    "models": ["gpt-4o-mini", "gpt-4o", "o4-mini"]
  }
  ```
  Answers with `ok: false` when no base URL is set or the endpoint rejects the request.

---

### 2.6 Optional Native Menu Events (Swift → JS)

If macOS menu bar items trigger UI actions, Swift emits unsolicited events with `id: null`:
- `type: "menuAction"`, `payload: { "action": "openFolder" | "newFile" | "openSettings" | "toggleFiles" | "toggleOutput" | "toggleAI" | "commandPalette" | "saveFile" | "runApp" }`
