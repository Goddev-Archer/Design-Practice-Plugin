---
name: index-import
description: >-
  Slash command (/index-import) to upload, import, and merge external design-practice JSON indexes
  (from local files, pasted JSON, or public HTTPS/Git raw URLs) into the existing local SQLite index,
  and to export or publish curated indexes via Git.
---

# Import & Merge Design-Practice Indexes (`/index-import`)

Use this skill whenever the user invokes `/index-import` or asks to upload, import, merge, export, or share a `design-practice-index` JSON file.

## Workflow: Import & Merge into Existing Index
1. **Identify the input source** provided by the user:
   - A local `.json` file path (or an attached/uploaded JSON file in the chat)
   - A **public** `https://` raw URL (e.g. `https://raw.githubusercontent.com/<owner>/<repo>/main/design-practice-index.json`)
   - A **private or public GitHub repository** (`<owner>/<repo>`, e.g. `Goddev-Archer/Design-Practice-Index`) — fetch `design-practice-index.json` via `gh api repos/<owner>/<repo>/contents/design-practice-index.json --jq .content`, base64-decode it, and pass the decoded JSON via `index_import(json_content: ...)`
   - Inline JSON pasted directly into the message
   - If the user did not supply a source yet, ask them for a file path, GitHub repo (`owner/repo`), pasted JSON, or public raw URL.
2. **Merge safely using `index_import`:**
   - Call the MCP tool `index_import` with either `source` (file path or public HTTPS URL) or `json_content` (inline JSON).
   - `index_import` **merges** into the existing SQLite index (never wipes unrelated entries) and automatically rejects unsafe/private URLs (`localhost`, RFC1918, `file://`, `chrome://`).
3. **Report the merge result clearly:**
   - Show `added`, `updated`, `skipped_unsafe` (with reasons if > 0), and `total_in_index`.
   - Never silently approve blocked or malformed URLs.

## Workflow: Export & Share via Git
- To export the current local index into a clean, deterministic, Git-friendly file without local IDs or paths, call:
  `index_export(output_path: "./design-practice-index.json", approved_only: true)`
- Before publishing or pushing an exported index to Git, **always read and follow** [git-index-publishing.md](../design-inspector/references/git-index-publishing.md) (OPSEC check, diff review, and mandatory user confirmation before `git push`).
