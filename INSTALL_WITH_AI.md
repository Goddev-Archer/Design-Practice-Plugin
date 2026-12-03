# Install Design-Practice-Plugin with an AI Agent

Copy and paste either prompt below into **Antigravity, Claude Code, Cursor, OpenCode, Cline**, or any other agentic coding desktop. The AI will clone the repository, compile the Rust MCP binary and TypeScript MV3 extension, register the MCP server and skills, and guide you through the final 2 clicks in your browser.

---

## English Prompt (Copy & Paste)

```markdown
Please install and configure the open-source **Design-Practice-Plugin** (`https://github.com/Goddev-Archer/Design-Practice-Plugin`) on my machine. Execute each step in order and verify there are no errors before continuing:

### 1. Check Prerequisites
- Verify that `git`, `cargo`/`rustc` (Rust >= 1.88), and `node`/`npm` (Node >= 20) are installed. If anything is missing, tell me first and stop.

### 2. Clone Repository
- Clone `https://github.com/Goddev-Archer/Design-Practice-Plugin.git` into a clean local development directory (e.g. `~/dev/Design-Practice-Plugin` on macOS/Linux or `C:\dev\Design-Practice-Plugin` on Windows).

### 3. Build Rust MCP Server (Release Binary)
- Run `cargo build --release` in the repository root.
- Record the full absolute path to the compiled binary:
  - Windows: `<repo>/target/release/design-practice-mcp.exe`
  - macOS/Linux: `<repo>/target/release/design-practice-mcp`

### 4. Build TypeScript MV3 Browser Extension
- In `<repo>/extension`, run `npm ci && npm run build`.
- Verify that `<repo>/extension/dist/manifest.json` exists.

### 5. Register MCP Server & Agent Skills
- Locate the MCP configuration file of my current AI desktop (e.g. `~/.gemini/config/mcp_config.json` for Antigravity, `claude_desktop_config.json` for Claude Desktop, or check `<repo>/templates/mcp-configs/`).
- Add the `design-practice` server entry **without overwriting existing `mcpServers` entries**:

┌────────────────────────────────────────────────┐.json┌───────┐
│  {                                                           │
│    "mcpServers": {                                           │ 
│      "design-practice":{                                     │
│        "command": "<ABSOLUTE_PATH_TO_BINARY>",               │
│        "args": ["serve"]                                     │
│      }                                                       │
│    }                                                         │
│  }                                                           │
└──────────────────────────────────────────────────────────────┘
  
- Copy `<repo>/skills/design-inspector` and `<repo>/skills/index-import` into my AI desktop's skills directory (e.g. `~/.gemini/config/skills/` for Antigravity).

### 6. Generate Bridge Token & Provide Final Browser Checklist
- Run `<ABSOLUTE_PATH_TO_BINARY> token show` (this initializes the local SQLite index and generates a local 256-bit WebSocket bridge token).
- Provide a short final checklist containing:
  1. The path to `<repo>/extension/dist/` so I can load it as an unpacked extension in `chrome://extensions` or `edge://extensions` (Developer mode).
  2. The command to view/copy the bridge token so I can paste it into the extension popup and click **Connect** (port `49152`).
  3. A reminder to reload MCP servers in the AI desktop, and optionally merge external indexes using `/index-import <repo-or-raw-url>`.
```

---

## Deutscher Prompt (Copy & Paste)

```markdown
Installiere und konfiguriere bitte das Open-Source-Plugin **Design-Practice-Plugin** (`https://github.com/Goddev-Archer/Design-Practice-Plugin`) vollständig auf meinem System. Führe alle Schritte der Reihe nach aus und prüfe nach jedem Schritt auf Fehler:

### 1. Voraussetzungen prüfen
- Prüfe, ob `git`, `cargo`/`rustc` (Rust >= 1.88) und `node`/`npm` (Node >= 20) installiert sind. Falls etwas fehlt, melde es mir zuerst und stoppe.

### 2. Repository klonen
- Klone `https://github.com/Goddev-Archer/Design-Practice-Plugin.git` in einen sauberen lokalen Entwicklungsordner (z. B. `~/dev/Design-Practice-Plugin` unter macOS/Linux bzw. `C:\dev\Design-Practice-Plugin` unter Windows).

### 3. Rust MCP-Server (Release-Binary) bauen
- Führe im Repo-Root `cargo build --release` aus.
- Merke dir den vollständigen absoluten Pfad zur erzeugten Binary:
  - Windows: `<repo>/target/release/design-practice-mcp.exe`
  - macOS/Linux: `<repo>/target/release/design-practice-mcp`

### 4. TypeScript MV3 Browser-Extension bauen
- Wechsle nach `<repo>/extension` und führe `npm ci && npm run build` aus.
- Verifiziere, dass `<repo>/extension/dist/manifest.json` existiert.

### 5. MCP-Server & Agent-Skills in meiner KI-Umgebung registrieren
- Ermittle die MCP-Konfigurationsdatei meines aktuellen KI-Desktops (z. B. `~/.gemini/config/mcp_config.json` bei Antigravity, `claude_desktop_config.json` bei Claude Desktop, bzw. die Vorlagen unter `<repo>/templates/mcp-configs/`).
- Füge den Server `design-practice` hinzu, **ohne bestehende `mcpServers`-Einträge zu überschreiben**:
┌────────────────────────────────────────────────┐.json┌───────┐
│  {                                                           │
│    "mcpServers": {                                           │ 
│      "design-practice":{                                     │
│        "command": "<ABSOLUTE_PATH_TO_BINARY>",               │
│        "args": ["serve"]                                     │
│      }                                                       │
│    }                                                         │
│  }                                                           │
└──────────────────────────────────────────────────────────────┘
- Kopiere die beiden Skills `<repo>/skills/design-inspector` und `<repo>/skills/index-import` in das passende Skills-Verzeichnis meines KI-Desktops (z. B. `~/.gemini/config/skills/` bei Antigravity).

### 6. Bridge-Token erzeugen & manuelle Browser-Schritte ausgeben
- Führe `<ABSOLUTER_PFAD_ZUR_BINARY> token show` aus (erzeugt beim ersten Aufruf automatisch einen lokalen 256-Bit-Session-Token und initialisiert den lokalen SQLite-Index).
- Liefere mir am Ende eine kurze Checkliste mit:
  1. Dem genauen Pfad zu `<repo>/extension/dist/`, damit ich die Extension in `chrome://extensions` bzw. `edge://extensions` (Entwicklermodus → „Entpackte Erweiterung laden“) einbinden kann.
  2. Dem Befehl zum Anzeigen/Kopieren des Bridge-Tokens für das Extension-Popup unter **Connect** (Port `49152`).
  3. Dem Hinweis, die MCP-Server im KI-Desktop einmal neu zu laden und optional über `/index-import <repo-oder-raw-url>` weitere kuratierte Design-Indexe hinzuzufügen.
```
