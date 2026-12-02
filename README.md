# Optimize

A minimal, zero-dependency native macOS AI coding workspace built with pure **Swift + AppKit + WebKit** (`WKWebView`) and a **vanilla HTML/CSS/JS** interface.

- **Zero external dependencies:** Links only Apple system frameworks (`Cocoa`, `WebKit`, `Foundation`); zero npm packages, bundlers, or third-party Swift crates.
- **Calm dark & light workspace:** Flat `#161618` dark canvas with `1px` `#262628` hairlines (plus a Light mode toggle), custom draggable 36pt titlebar, and crisp inline SVG icons.
- **Built-in AI chat & file context:** Streams from any OpenAI-compatible `/v1/chat/completions` endpoint (Ollama, oMLX, LM Studio, OpenAI) with Markdown/code rendering, file attachments, and local chat persistence in `~/.optimize/chats/`.
- **Workspace tools:** File tree explorer, split code viewer/editor (`⌘S` save), native Swift workspace text/filename search, and a live shell command runner (`Run` / `⌘R`) with streaming output.

---

## Install

### Option 1: Disk Image (`Optimize.dmg`)
1. Download or open **`Optimize.dmg`** from this repository.
2. Drag **`Optimize.app`** into **`Applications`**.
3. Launch **Optimize** (macOS 13.0+).

> Note: The app bundle is ad-hoc signed. If macOS Gatekeeper warns on first launch, right-click `Optimize.app` → **Open**, or run:
> ```sh
> xattr -dr com.apple.quarantine /Applications/Optimize.app
> ```

### Option 2: Build from Source
Requires macOS 13.0+ and Xcode Command Line Tools (`swiftc`).

```sh
git clone https://github.com/aniruddhapisolkar/Optimize.git
cd Optimize
./build.sh
open Optimize.app
```

---

## Configuration (`⌘,` or `~/.optimize/settings.json`)

Open Settings with **`⌘,`** (or edit `~/.optimize/settings.json` directly):

```json
{
  "apiBaseUrl": "http://localhost:11434/v1",
  "apiKey": "",
  "model": "llama3.2",
  "theme": "dark",
  "fontSize": 13,
  "lastFolder": "",
  "recentFolders": [],
  "runCommand": ""
}
```

- **Local models (Ollama / oMLX / LM Studio):** Point `apiBaseUrl` to your local server (e.g. `http://localhost:11434/v1` for Ollama, `http://localhost:1234/v1` for LM Studio) and leave `apiKey` blank if not required.
- **OpenAI / hosted APIs:** Set `apiBaseUrl` to `https://api.openai.com/v1`, set `model`, and provide your `apiKey`.
- **Chat history:** Conversations are stored locally as JSON files under `~/.optimize/chats/`.

---

## Keyboard Shortcuts

| Action | Shortcut |
| --- | --- |
| Command Palette (search files, chats, actions) | `⌘K` or `⌘P` |
| Open Folder | `⌘O` |
| Toggle Files Sidebar | `⌘⇧O` |
| Toggle Output / Runner Drawer | `⌘J` or `` ⌃` `` |
| New Chat | `⌘N` |
| Chat History | `⌘⇧H` |
| Save Open File | `⌘S` |
| Run / Stop Command | `⌘R` |
| Settings | `⌘,` |
| Increase / Decrease / Reset Text Size | `⌘=` / `⌘-` / `⌘0` |

---

## Project Layout

```text
Optimize/
├── Sources/              # Native Swift backend (AppKit, WKWebView bridge, FS/Runner, AIClient)
├── Resources/
│   ├── Optimize.icns     # Custom monochrome macOS app icon
│   └── ui/               # Vanilla HTML/CSS/JS frontend (index.html, styles.css, icons.js, app.js)
├── scripts/make_icon.py  # Icon generator script
├── Info.plist            # Bundle metadata (dev.optimize.app, macOS 13.0+)
├── CONTRACT.md           # Swift <-> JS WKScriptMessageHandler protocol
├── build.sh              # Compiles Sources/*.swift into Optimize.app
└── Optimize.dmg          # Packaged macOS disk image
```
