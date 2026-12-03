# Design-Practice-Plugin

Universal **MCP Design Index & Privacy-First Browser Inspector** for AI desktops and open-source agentic coding tools (Antigravity, Claude Desktop, Cursor, OpenCode, Cline, Continue).

Author: **Goddev Archer** · License: **MIT**

## Architecture

1. **Rust MCP Server (`crates/design-practice-mcp`)**:
   - Single static binary (`tokio`, `rmcp`, `rusqlite` with bundled SQLite + FTS5, `tokio-tungstenite`).
   - **Local Index + Approval Gate**: Stores curated showcases and user bookmarks in SQLite FTS5. `browser_open` only opens URLs approved in the index and blocks local/intranet/unsafe schemes (`file://`, `chrome://`, `localhost`, RFC1918).
   - **Font License Guard**: Keeps only verified **CC / Open-Source (SIL OFL, Apache-2.0, MIT) / FreeCustom** fonts and automatically substitutes proprietary fonts with matching Open-Source alternatives.
   - **Copyright-Safe Boundary**: Strips image `src`, `srcset`, raw SVG markup/paths, and raw HTML payloads before returning inspection data to the AI model.
   - **Local WebSocket Bridge (`127.0.0.1:49152`)**: Protected against Cross-Site WebSocket Hijacking (CSWSH) via strict `chrome-extension://` / `moz-extension://` Origin verification and a locally generated 256-bit session token.

2. **TypeScript MV3 Browser Extension (`extension/`)**:
   - **Strict Tab Isolation**: Agent-opened tabs live inside a dedicated `AI Design Inspector` tab group. Any attempt to interact with or inspect non-agent tabs is blocked and triggers a **Warning Popup + Badge Alert**.
   - **Element Picker**: Users can manually hover and click any component on any active tab to send a sanitized snapshot directly to the agent (`browser_get_picked`).
   - **Hover Animation Recording (`browser_record_hover`)**: Uses temporary `chrome.debugger` mouse trajectories (to trigger real CSS `:hover` and JS pointer handlers) alongside `chrome.tabCapture` + an MV3 Offscreen `MediaRecorder` to capture a local WebM clip, keyframe PNGs, and Web Animations API diffs.

## Quickstart

> **AI-Assisted Setup:** Want an AI coding assistant (Antigravity, Claude Code, Cursor, OpenCode, Cline) to install and configure everything automatically? Copy the ready-to-use prompt from [INSTALL_WITH_AI.md](./INSTALL_WITH_AI.md).

### 1. Build the Rust Binary
```bash
cargo build --release
```
The compiled binary will be at `target/release/design-practice-mcp` (or `.exe` on Windows). Put it on your `PATH` or reference its path in your AI desktop's MCP configuration (see `templates/mcp-configs/`).

Generate/inspect your local bridge token:
```bash
design-practice-mcp token show
```

### 2. Build & Load the Browser Extension
```bash
cd extension
npm ci
npm run build
```
1. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, and click **Load unpacked** pointing to `extension/dist/`.
2. Open the extension popup, paste the token from `design-practice-mcp token show`, and click **Connect**.

### 3. Configure Your AI Desktop
Use the templates in `templates/mcp-configs/` and optionally copy `skills/design-inspector/SKILL.md` into your agent's skills directory.

## Exposed MCP Tools
- `index_search` — Full-text & tag search across the local SQLite FTS5 design index (with optional live feed sync).
- `index_add` — Add/approve a public HTTP(S) project URL in the local index.
- `index_export` — Export the local index as a clean, Git-friendly portable JSON bundle (`design-practice-index/v1`).
- `index_import` — Import and merge a portable JSON index from a local file, inline JSON, or public HTTPS raw URL (also usable via `/index-import`).
- `browser_open` — Open an index-approved URL in the isolated `AI Design Inspector` tab group.
- `browser_list_tabs` — List tabs currently inside the isolated `AI Design Inspector` tab group (including public tabs dragged in by the user).
- `browser_interact` — Scroll, resize viewport, or trigger hover/click inside an isolated Agent Tab.
- `browser_inspect` — Capture PNG screenshot (with optional 10% `show_grid` coordinate overlay) + copyright-safe design tokens, license-checked fonts, layout skeleton, motion/WebGL summary, and asset dimension placeholders.
- `browser_get_picked` — Fetch elements manually selected by the user via the extension's **Element Picker**.
- `browser_record_hover` — Record a 0.8–5s hover animation clip (WebM + keyframe PNGs + WAAPI/style diff).
- `browser_pointer_gesture` — Execute a 3-point quadratic Bezier pointer gesture (`hover`, `drag`, or `wheel`) with optional WebM + keyframe PNG recording.

## Privacy & OPSEC Notes
- 100% local execution, zero telemetry, zero cloud proxies.
- Extension builds disable source maps (`sourcemap: false`) and release Rust builds strip symbols (`strip = true`).
- Before publishing forks or releases, verify `git config user.name` / `user.email` and ensure runtime `*.db` / `*.token` files remain gitignored.
