---
name: design-inspector
description: Search curated high-craft frontend showcases, open approved pages in an isolated browser tab group, inspect copyright-safe design tokens/layouts/motion, and record hover animations.
---

# Design Practice Inspector Workflow

Use this skill when designing or building distinctive frontend interfaces and you need visual, structural, and motion inspiration from real web projects without copying copyrighted assets.

## Core Rules
1. **Never copy copyrighted assets:** The inspector intentionally omits image URLs, raw SVG paths, and proprietary fonts. Always use the Open-Source / CC / FreeCustom fonts resolved by `browser_inspect` and build original SVGs/placeholders.
2. **Respect Tab Isolation:** Only open URLs approved in the local index (`index_search` / `index_add`). Never attempt to inspect unapproved or private user tabs.
3. **Prefer User Picks when available:** If the user selected an element with the browser extension's **Pick Element** button, call `browser_get_picked` first. To explore that picked page further (scrolling, additional screenshots, or hover recordings) without touching the user's original tab, approve its public URL via `index_add` and open a fresh copy in your isolated tab group via `browser_open`.

## Recommended Step-by-Step Flow
1. **Discover references:**
   Call `index_search` with a style/tech query (e.g. `"webgl"`, `"editorial"`, `"bento"`, `"brutalist"`). Set `sync_live: true` if fresh feed items are needed.
2. **Open in isolated browser tab:**
   Call `browser_open` with an approved URL from the index. Keep the returned `tab_id`.
3. **Inspect structure & tokens:**
   Call `browser_inspect(tab_id)` (optionally scoped to a CSS `selector`) to receive:
   - A PNG screenshot for visual analysis
   - Color palette, spacing, radii, and shadow tokens
   - License-checked / substituted Open-Source fonts
   - Reduced semantic layout skeleton & motion/WebGL stack summary
4. **Capture interactive motion & gestures (optional):**
   - For element hover effects, call `browser_record_hover(tab_id, selector)` to trigger real CSS `:hover` + JS pointer events and receive keyframe PNGs, WAAPI/style diffs, and a local WebM clip.
   - For free-form pointer sweeps, cloth/3D drags, or virtual wheel scrollers (GSAP/Lenis/WebGPU), call `browser_inspect(tab_id, show_grid: true)` to view the 0–100% coordinate grid, then call `browser_pointer_gesture(tab_id, mode: "hover" | "drag" | "wheel", p0, p1, p2)` along a 3-point quadratic Bezier curve.
   - Call `browser_list_tabs` to see all tabs currently inside the isolated `AI Design Inspector` tab group (including public tabs manually dragged in by the user).
5. **Synthesize original code:**
   Translate the observed layout rhythm, color contrast, typographic scale, and motion curves into clean, original frontend code using Open-Source fonts and original assets.
6. **Export, Merge & Publish Indexes via Git:**
   - Use `index_export` to generate a clean, deterministic `design-practice-index.json` without local IDs, tokens, or paths.
   - Use `index_import` (or `/index-import`) to merge local JSON files, pasted JSON, or public Git raw URLs into the existing SQLite index.
   - Before publishing or pushing an index via Git, read [git-index-publishing.md](./references/git-index-publishing.md) for the decision gate, OPSEC checks, and mandatory user confirmation before `git push`.
