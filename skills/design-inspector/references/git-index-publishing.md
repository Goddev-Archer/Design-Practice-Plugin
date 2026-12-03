# Publishing & Sharing a Design-Practice Index via Git

This guide explains to AI agents **whether** and **how** a locally curated `design-practice` index can be published and shared as an open-source Git repository so other users can merge it via `/index-import` or `index_import`.

---

## 1. Should This Index Be Published? (Decision Gate)

**Publish when:**
- Every entry points to a **public HTTP(S) showcase, open-source UI library, or creative-dev demo**.
- Summaries and tags contain only neutral, technical design notes (no private client names, personal notes, or credentials).
- The user explicitly asks to publish or share the curated index.

**Do NOT publish when:**
- The index contains internal/staging/client URLs, private bookmarks, or unreviewed entries.
- The user has not reviewed the exported JSON diff or has not explicitly approved `git push`.

---

## 2. Mandatory Pre-Push OPSEC & Privacy Checklist

Before staging or pushing anything, the agent MUST verify:
1. **Portable Export Only:** Export via `index_export(output_path: "design-practice-index.json", approved_only: true)` (or CLI `design-practice-mcp index export -o design-practice-index.json`).
   - The portable `design-practice-index/v1` format sorts projects deterministically by URL (clean Git diffs) and excludes local SQLite row IDs, timestamps of private inspections, tokens, and filesystem paths.
2. **Never Commit Runtime Artifacts:** Ensure `.gitignore` excludes `*.db`, `*.sqlite*`, `*.token`, and `recordings/` — **never** stage `index.db`, `bridge.token`, screenshots, or `.webm` recordings.
3. **Verify Git Author Identity:** Run `git config user.name` and `git config user.email` and warn the user if a real name or private email would be exposed instead of their chosen public handle / no-reply address.
4. **Inspect the Diff:** Show `git status` and `git diff design-practice-index.json` (or the exported project count & URLs) to the user.
5. **Explicit User Approval:** **Never run `git push` automatically.** Ask the user for explicit confirmation first.

---

## 3. Step-by-Step Git Publishing Workflow

```bash
# 1. Export clean, deterministic portable JSON
design-practice-mcp index export --output design-practice-index.json

# 2. Check Git identity (OPSEC)
git config user.name
git config user.email

# 3. Review changes
git status
git diff design-practice-index.json

# 4. Stage & commit ONLY the portable index
git add design-practice-index.json
git commit -m "chore(index): update curated design-practice index"

# 5. Push ONLY after explicit user approval
git push origin main
```

---

## 4. How Others (and Other AI Desktops) Consume the Published Index

Treat the index as its **own standalone Git repository** (e.g. `<owner>/Design-Practice-Index`) separate from the plugin codebase.

### Public Index Repository (Direct Raw URL)
Once pushed to a public Git host (GitHub, GitLab, Codeberg, Gitea), share the **raw JSON URL**:
- GitHub: `https://raw.githubusercontent.com/<owner>/<repo>/main/design-practice-index.json`
- Codeberg: `https://codeberg.org/<owner>/<repo>/raw/branch/main/design-practice-index.json`

Any user on any MCP-compatible AI desktop can merge it without losing existing entries:
- Via slash command: `/index-import https://raw.githubusercontent.com/<owner>/<repo>/main/design-practice-index.json`
- Via MCP tool: `index_import(source: "<raw-url>")`
- Via CLI: `design-practice-mcp index import <raw-url>`

### Private GitHub Index Repository (via `gh` CLI / GitHub Integration)
If the standalone index repo is private, an agent with authenticated `gh` CLI access fetches it directly without exposing the repo publicly:
1. Run `gh api repos/<owner>/<repo>/contents/design-practice-index.json --jq .content` and base64-decode the response.
2. Pass the decoded JSON into `index_import(json_content: "<decoded-json>")`.
3. User prompt shortcut: `/index-import <owner>/<repo>`
