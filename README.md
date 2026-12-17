# Lattice

A minimal, zero-dependency native macOS code editor built with pure **Swift + AppKit + WebKit** (`WKWebView`) and a **vanilla HTML/CSS/JS** interface.

- **Editor first.** Files open in the main pane at full width — no split view, no chat column to work around. The file tree, editor, search, quick open (`⌘K`) and command runner are the whole app.
- **AI is opt-in.** Fresh installs start with AI integrations **off**: no assistant pane, no composer, no model calls. Turn it on in Settings when you want it, and the editor stays the primary surface.
- **Any provider.** Presets for OpenRouter, OpenAI, Anthropic, Google Gemini, OpenCode, Groq, Mistral, DeepSeek, xAI, Together, Fireworks, Cerebras, Perplexity, Cohere and local servers ([redacted], LM Studio, llama.cpp, vLLM) — plus a custom option for any other OpenAI-compatible endpoint, including providers added later. *Load models* pulls the live model list from the endpoint.
- **Zero external dependencies:** only Apple system frameworks (`Cocoa`, `WebKit`, `Foundation`); no npm packages, bundlers or third-party Swift crates. Syntax highlighting is a tiny built-in tokenizer in `app.js` — nothing is fetched at runtime.
- **Calm dark & light workspace:** flat `#161618` canvas with `1px` hairlines, a custom draggable 36pt titlebar and crisp inline SVG icons.

---

## Install

### Option 1: Disk Image (`Lattice.dmg`)
1. Download or open [Lattice.dmg](Lattice.dmg) from this repository.
2. Drag **`Lattice.app`** into **`Applications`**.
3. Launch **Lattice** (macOS 13.0+ on Apple silicon: M1 or newer).

> Note: The app bundle is ad-hoc signed. If macOS Gatekeeper warns on first launch, right-click `Lattice.app` → **Open**, or run:
> ```sh
> xattr -dr com.apple.quarantine /Applications/Lattice.app
> ```

### Option 2: Build from Source
Requires an Apple silicon Mac (M1 or newer), macOS 13.0+, and Xcode Command Line Tools (`swiftc`). Intel Macs are not supported.

```sh
git clone https://github.com/aniruddhapisolkar/IDE.git
cd IDE
./build.sh          # builds Lattice.app
./scripts/make_dmg.sh   # optional: rebuilds Lattice.dmg
open Lattice.app
```

---

## Settings (`⌘,`)

**AI integrations** — off by default. When enabled:

| Field | Notes |
| --- | --- |
| Provider | Presets fill the base URL; every field stays editable |
| Base URL | API root (`https://api.openai.com/v1`) or a full `…/chat/completions` endpoint |
| Model | Type an id, or press **Load models** to list what the endpoint offers |
| API key | Stored locally in `~/.lattice/settings.json`, sent only to that base URL |

Settings are written to `~/.lattice/settings.json`; chats (when AI is on) live in `~/.lattice/chats/`. Existing `~/.optimize` data is copied over once on first launch.

---

## Keyboard Shortcuts

| Action | Shortcut |
| --- | --- |
| Quick Open (files, then commands) | `⌘K` or `⌘P` |
| Open Folder | `⌘O` |
| Toggle Files Sidebar | `⌘⇧O` |
| New File | `⌘N` |
| Save Open File | `⌘S` |
| Toggle Output / Runner | `⌘J` or `` ⌃` `` |
| Run / Stop Command | `⌘R` |
| AI Assistant panel (when enabled) | `⌘L` |
| New AI chat (when enabled) | `⌘⇧N` in the panel / `⌘⇧L` |
| Settings | `⌘,` |
| Increase / Decrease / Reset Text Size | `⌘=` / `⌘-` / `⌘0` |

---

## Project Layout

```text
Lattice/
├── Sources/              # Native Swift backend (AppKit, WKWebView bridge, FS/Runner, AIClient)
├── Resources/
│   ├── Lattice.icns      # Black tile, white lattice app icon
│   └── ui/               # Vanilla HTML/CSS/JS frontend (index.html, styles.css, icons.js, app.js)
├── scripts/
│   ├── make_icon.py      # Icon generator (writes Lattice.icns; dev-only, needs Pillow; optional zopfli shrinks PNGs more)
│   └── make_dmg.sh       # Build + package Lattice.dmg
├── Info.plist            # Bundle metadata (dev.lattice.app, macOS 13.0+)
├── CONTRACT.md           # Swift <-> JS WKScriptMessageHandler protocol
├── build.sh              # Compiles Sources/*.swift into Lattice.app
└── Lattice.dmg           # Packaged macOS disk image
```

### Syntax Highlighting

Every open file is highlighted by a small built-in tokenizer in `app.js` (comments, strings, numbers, keywords, calls and Capitalized types, colored to match the app theme). The comment syntax comes from the file extension family; anything unrecognised, binary, or over 1 MB renders as plain text. Files over ~1 MB stay plain to keep typing responsive.

Adding a language: add its extension to the right set in `familyForFile` (`Resources/ui/app.js`) — no rebuild step, no new dependency.
