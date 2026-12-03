use crate::adapters::sync_index;
use crate::bridge::BrowserBridge;
use crate::config::{AppConfig, validate_public_http_url};
use crate::db::{IndexDb, NewProjectInput, PortableIndex, PortableProject};
use crate::fonts::{FontInput, resolve_font_list};
use anyhow::Result;
use base64::Engine;
use rmcp::{
    ErrorData as McpError, ServerHandler,
    handler::server::wrapper::Parameters,
    model::{CallToolResult, ContentBlock as Content, ServerCapabilities, ServerConfig},
    tool, tool_handler, tool_router,
};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Clone)]
pub struct DesignPracticeServer {
    pub config: AppConfig,
    pub db: IndexDb,
    pub bridge: BrowserBridge,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct IndexSearchArgs {
    /// Full-text query (e.g. "webgl", "bento", "editorial typography", "brutalist"). Leave empty for recent approved entries.
    #[serde(default)]
    pub query: Option<String>,
    /// Optional tag or tech-stack filter (e.g. "Three.js", "GSAP", "minimal").
    #[serde(default)]
    pub tag: Option<String>,
    /// Maximum number of results to return (1-50, default 10).
    #[serde(default)]
    pub limit: Option<usize>,
    /// Set true to also fetch fresh items from live open-source/creative adapters (e.g. Codrops RSS) before searching.
    #[serde(default)]
    pub sync_live: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct IndexAddArgs {
    /// Public HTTP(S) URL of the project to store in the local index.
    pub url: String,
    /// Human-readable project title.
    pub title: String,
    /// Short summary of design style, layout, or interactions.
    #[serde(default)]
    pub summary: Option<String>,
    /// Descriptive tags (e.g. ["motion", "minimal", "shader"]).
    #[serde(default)]
    pub tags: Vec<String>,
    /// Known frontend stack (e.g. ["React", "GSAP", "Three.js"]).
    #[serde(default)]
    pub tech_stack: Vec<String>,
    /// Whether this URL is approved to be opened by the browser inspector (default: true).
    #[serde(default)]
    pub approved_for_view: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct IndexExportArgs {
    /// Optional local file path to write the portable JSON index (e.g. "./design-practice-index.json"). If omitted, returns JSON directly.
    #[serde(default)]
    pub output_path: Option<String>,
    /// Export only projects approved for viewing (default: true).
    #[serde(default)]
    pub approved_only: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct IndexImportArgs {
    /// Local JSON file path OR public HTTPS raw URL (e.g. GitHub/GitLab/Codeberg raw JSON) to merge into the existing index.
    #[serde(default)]
    pub source: Option<String>,
    /// Direct JSON string (PortableIndex object or array of projects) to merge into the existing index.
    #[serde(default)]
    pub json_content: Option<String>,
    /// Optional override for approved_for_view on imported entries (omit to preserve each entry's value).
    #[serde(default)]
    pub approve_imported: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct BrowserOpenArgs {
    /// Public HTTP(S) URL to open. Must be approved in the local index.
    pub url: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct BrowserInteractArgs {
    /// Target tab ID returned by browser_open (must belong to the isolated Agent Tab Group).
    pub tab_id: i64,
    /// Action to perform: "scroll", "hover", "click", or "viewport".
    pub action: String,
    /// CSS selector for "hover", "click", or "scroll" (optional for scroll/viewport).
    #[serde(default)]
    pub selector: Option<String>,
    /// Scroll Y offset in pixels or percentage (0-100 when scroll_percent is true).
    #[serde(default)]
    pub scroll_y: Option<f64>,
    #[serde(default)]
    pub scroll_percent: Option<bool>,
    /// Viewport width/height in pixels when action is "viewport".
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct BrowserInspectArgs {
    /// Target tab ID returned by browser_open (must belong to the isolated Agent Tab Group).
    pub tab_id: i64,
    /// Optional CSS selector to scope token/layout extraction and element screenshot crop.
    #[serde(default)]
    pub selector: Option<String>,
    /// Include a PNG screenshot for vision inspection (default: true).
    #[serde(default)]
    pub include_screenshot: Option<bool>,
    /// Overlay a temporary 10% coordinate grid (0..100%) on the screenshot to aim Bezier gestures accurately (default: false).
    #[serde(default)]
    pub show_grid: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct Point2DArg {
    /// X coordinate (0-100 when coord_space is "percent", or pixels).
    pub x: f64,
    /// Y coordinate (0-100 when coord_space is "percent", or pixels).
    pub y: f64,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct BrowserPointerGestureArgs {
    /// Target tab ID returned by browser_open or browser_list_tabs (must belong to the isolated Agent Tab Group).
    pub tab_id: i64,
    /// Gesture mode: "hover" (free mouse move along Bezier), "drag" (press at p0, drag along Bezier, release at p2), or "wheel" (dispatch smooth mouseWheel ticks along Bezier).
    pub mode: String,
    /// Start point P0 of the quadratic Bezier curve.
    pub p0: Point2DArg,
    /// Control point P1 shaping the curve bend.
    pub p1: Point2DArg,
    /// End point P2 of the quadratic Bezier curve.
    pub p2: Point2DArg,
    /// Coordinate space: "percent" (0..100 of viewport, default) or "pixels".
    #[serde(default)]
    pub coord_space: Option<String>,
    /// Gesture & recording duration in milliseconds (400-5000, default 2200).
    #[serde(default)]
    pub duration_ms: Option<u64>,
    /// Number of keyframe PNG snapshots to return (2-8, default 5).
    #[serde(default)]
    pub keyframe_count: Option<usize>,
    /// Total wheel delta Y in pixels when mode is "wheel" (positive scrolls down/forward, default 600).
    #[serde(default)]
    pub wheel_delta_y: Option<f64>,
    /// Capture WebM clip + keyframe PNGs during the gesture (default: true).
    #[serde(default)]
    pub record: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct BrowserGetPickedArgs {
    /// Clear the picked-element queue after reading (default: true).
    #[serde(default)]
    pub clear: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct BrowserRecordHoverArgs {
    /// Target tab ID returned by browser_open (must belong to the isolated Agent Tab Group).
    pub tab_id: i64,
    /// CSS selector of the interactive element to hover over during recording.
    pub selector: String,
    /// Total recording duration in milliseconds (clamped between 800 and 5000, default 2600).
    #[serde(default)]
    pub duration_ms: Option<u64>,
    /// Number of keyframe PNG snapshots to extract from the clip (2-8, default 4).
    #[serde(default)]
    pub keyframe_count: Option<usize>,
}

#[tool_router]
impl DesignPracticeServer {
    pub fn new(config: AppConfig, db: IndexDb, bridge: BrowserBridge) -> Self {
        Self {
            config,
            db,
            bridge,
        }
    }

    #[tool(
        name = "index_search",
        description = "Search the local SQLite FTS5 design-practice index for inspiring frontend projects, showcases, and open-source UI systems."
    )]
    async fn index_search(
        &self,
        Parameters(args): Parameters<IndexSearchArgs>,
    ) -> Result<CallToolResult, McpError> {
        if args.sync_live.unwrap_or(false)
            && let Err(err) = sync_index(&self.db, true).await
        {
            tracing::warn!("Live adapter sync error: {err}");
        }

        let results = self
            .db
            .search(
                args.query.as_deref(),
                args.tag.as_deref(),
                true,
                args.limit.unwrap_or(10),
            )
            .map_err(|e| McpError::internal_error(e.to_string(), None))?;

        let bridge_connected = self.bridge.is_connected().await;
        let payload = json!({
            "count": results.len(),
            "bridge_connected": bridge_connected,
            "projects": results,
        });
        Ok(CallToolResult::success(vec![Content::text(
            serde_json::to_string_pretty(&payload).unwrap_or_default(),
        )]))
    }

    #[tool(
        name = "index_add",
        description = "Add or update a public project URL in the local index (validates public HTTP(S) URLs and sets view approval)."
    )]
    async fn index_add(
        &self,
        Parameters(args): Parameters<IndexAddArgs>,
    ) -> Result<CallToolResult, McpError> {
        let valid_url = match validate_public_http_url(&args.url) {
            Ok(u) => u,
            Err(err) => {
                return Ok(CallToolResult::error(vec![Content::text(format!(
                    "Rejected URL: {err}"
                ))]));
            }
        };

        let record = self
            .db
            .upsert_project(&NewProjectInput {
                url: valid_url.to_string(),
                title: args.title.trim().to_string(),
                source: "user-bookmark".to_string(),
                summary: args.summary.unwrap_or_default().trim().to_string(),
                tags: args.tags,
                tech_stack: args.tech_stack,
                approved_for_view: args.approved_for_view.unwrap_or(true),
            })
            .map_err(|e| McpError::internal_error(e.to_string(), None))?;

        Ok(CallToolResult::success(vec![Content::text(
            serde_json::to_string_pretty(&record).unwrap_or_default(),
        )]))
    }

    #[tool(
        name = "index_export",
        description = "Export the local SQLite design index as a clean, Git-friendly portable JSON bundle (design-practice-index/v1) without local IDs, tokens, or filesystem paths."
    )]
    async fn index_export(
        &self,
        Parameters(args): Parameters<IndexExportArgs>,
    ) -> Result<CallToolResult, McpError> {
        let approved_only = args.approved_only.unwrap_or(true);
        let bundle = self
            .db
            .export_portable(approved_only)
            .map_err(|e| McpError::internal_error(e.to_string(), None))?;
        let pretty = serde_json::to_string_pretty(&bundle)
            .map_err(|e| McpError::internal_error(e.to_string(), None))?;

        if let Some(out_path) = args.output_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let path = std::path::Path::new(out_path);
            if let Some(parent) = path.parent()
                && !parent.as_os_str().is_empty()
            {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Err(err) = std::fs::write(path, format!("{pretty}\n")) {
                return Ok(CallToolResult::error(vec![Content::text(format!(
                    "Failed to write export file '{out_path}': {err}"
                ))]));
            }
            let summary = json!({
                "exported_count": bundle.projects.len(),
                "schema_version": bundle.schema_version,
                "output_path": out_path,
            });
            return Ok(CallToolResult::success(vec![Content::text(
                serde_json::to_string_pretty(&summary).unwrap_or_default(),
            )]));
        }

        Ok(CallToolResult::success(vec![Content::text(pretty)]))
    }

    #[tool(
        name = "index_import",
        description = "Import and merge a portable design-practice JSON index (from a local file, public HTTPS raw URL, or inline JSON) into the existing SQLite index. Validates all URLs and never overwrites unrelated entries."
    )]
    async fn index_import(
        &self,
        Parameters(args): Parameters<IndexImportArgs>,
    ) -> Result<CallToolResult, McpError> {
        let raw_json = if let Some(inline) = args.json_content.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            inline.to_string()
        } else if let Some(src) = args.source.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if src.starts_with("http://") || src.starts_with("https://") {
                let valid_url = match validate_public_http_url(src) {
                    Ok(u) => u,
                    Err(err) => {
                        return Ok(CallToolResult::error(vec![Content::text(format!(
                            "Blocked unsafe import URL: {err}"
                        ))]));
                    }
                };
                match fetch_remote_index_json(valid_url.as_str()).await {
                    Ok(body) => body,
                    Err(err) => {
                        return Ok(CallToolResult::error(vec![Content::text(format!(
                            "Failed to fetch remote index '{}': {err}",
                            valid_url
                        ))]));
                    }
                }
            } else {
                match std::fs::read_to_string(src) {
                    Ok(body) => body,
                    Err(err) => {
                        return Ok(CallToolResult::error(vec![Content::text(format!(
                            "Failed to read local index file '{src}': {err}"
                        ))]));
                    }
                }
            }
        } else {
            return Ok(CallToolResult::error(vec![Content::text(
                "Provide either 'source' (local file path or public HTTPS URL) or 'json_content'.",
            )]));
        };

        let bundle = match parse_portable_index_json(&raw_json) {
            Ok(b) => b,
            Err(err) => {
                return Ok(CallToolResult::error(vec![Content::text(format!(
                    "Invalid index JSON format: {err}"
                ))]));
            }
        };

        let report = self
            .db
            .import_portable(&bundle, args.approve_imported)
            .map_err(|e| McpError::internal_error(e.to_string(), None))?;

        Ok(CallToolResult::success(vec![Content::text(
            serde_json::to_string_pretty(&report).unwrap_or_default(),
        )]))
    }

    #[tool(
        name = "browser_open",
        description = "Open an index-approved public URL in a new tab inside the isolated 'AI Design Inspector' browser tab group."
    )]
    async fn browser_open(
        &self,
        Parameters(args): Parameters<BrowserOpenArgs>,
    ) -> Result<CallToolResult, McpError> {
        let valid_url = match validate_public_http_url(&args.url) {
            Ok(u) => u,
            Err(err) => {
                self.notify_security_warning("Blocked unsafe URL", &args.url)
                    .await;
                return Ok(CallToolResult::error(vec![Content::text(format!(
                    "Blocked unsafe URL: {err}"
                ))]));
            }
        };

        let is_approved = self
            .db
            .is_url_approved(valid_url.as_str())
            .map_err(|e| McpError::internal_error(e.to_string(), None))?;

        if !is_approved {
            self.notify_security_warning(
                "Blocked unapproved URL (not approved in index)",
                valid_url.as_str(),
            )
            .await;
            return Ok(CallToolResult::error(vec![Content::text(format!(
                "Access denied: '{}' is not approved in the local index. Add/approve it first via index_add or open an indexed project.",
                valid_url
            ))]));
        }

        match self
            .bridge
            .call("open_tab", json!({ "url": valid_url.as_str() }), 20)
            .await
        {
            Ok(data) => Ok(CallToolResult::success(vec![Content::text(
                serde_json::to_string_pretty(&data).unwrap_or_default(),
            )])),
            Err(err) => Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        }
    }

    #[tool(
        name = "browser_interact",
        description = "Scroll, resize viewport, or trigger safe click/hover states inside an isolated Agent Tab."
    )]
    async fn browser_interact(
        &self,
        Parameters(args): Parameters<BrowserInteractArgs>,
    ) -> Result<CallToolResult, McpError> {
        let payload = json!({
            "tabId": args.tab_id,
            "action": args.action,
            "selector": args.selector,
            "scrollY": args.scroll_y,
            "scrollPercent": args.scroll_percent.unwrap_or(false),
            "width": args.width,
            "height": args.height,
        });

        match self.bridge.call("interact_tab", payload, 15).await {
            Ok(data) => Ok(CallToolResult::success(vec![Content::text(
                serde_json::to_string_pretty(&data).unwrap_or_default(),
            )])),
            Err(err) => Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        }
    }

    #[tool(
        name = "browser_inspect",
        description = "Inspect an isolated Agent Tab: extracts copyright-safe design tokens, license-checked/substituted Open-Source fonts, layout skeleton, motion/WebGL stack, asset placeholders, and an optional PNG screenshot."
    )]
    async fn browser_inspect(
        &self,
        Parameters(args): Parameters<BrowserInspectArgs>,
    ) -> Result<CallToolResult, McpError> {
        let include_screenshot = args.include_screenshot.unwrap_or(true);
        let raw = match self
            .bridge
            .call(
                "inspect_tab",
                json!({
                    "tabId": args.tab_id,
                    "selector": args.selector,
                    "includeScreenshot": include_screenshot,
                    "showGrid": args.show_grid.unwrap_or(false),
                }),
                25,
            )
            .await
        {
            Ok(v) => v,
            Err(err) => return Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        };

        let (sanitized, screenshot_b64) = sanitize_inspection_payload(raw);
        if let Some(url) = sanitized.get("url").and_then(Value::as_str) {
            let _ = self
                .db
                .save_inspection(url, &serde_json::to_string(&sanitized).unwrap_or_default());
        }

        let mut content = Vec::new();
        if let Some(b64) = screenshot_b64
            && !b64.is_empty()
        {
            content.push(Content::image(b64, "image/png"));
        }
        content.push(Content::text(
            serde_json::to_string_pretty(&sanitized).unwrap_or_default(),
        ));
        Ok(CallToolResult::success(content))
    }

    #[tool(
        name = "browser_get_picked",
        description = "Retrieve elements manually selected by the user via the browser extension's Element Picker (sanitized with copyright-safe tokens and license-checked fonts)."
    )]
    async fn browser_get_picked(
        &self,
        Parameters(args): Parameters<BrowserGetPickedArgs>,
    ) -> Result<CallToolResult, McpError> {
        let items = self.bridge.drain_picked(args.clear.unwrap_or(true)).await;
        let warnings = self.bridge.drain_warnings().await;

        let mut content = Vec::new();
        let mut sanitized_items = Vec::with_capacity(items.len());

        for item in items {
            let (sanitized_inspection, _) = sanitize_inspection_payload(item.inspection);
            if let Some(b64) = item.screenshot_base64
                && !b64.is_empty()
            {
                content.push(Content::image(b64, "image/png"));
            }
            sanitized_items.push(json!({
                "url": item.url,
                "title": item.title,
                "selector": item.selector,
                "picked_at": item.picked_at,
                "inspection": sanitized_inspection,
            }));
        }

        let summary = json!({
            "picked_count": sanitized_items.len(),
            "items": sanitized_items,
            "security_warnings": warnings,
        });
        content.push(Content::text(
            serde_json::to_string_pretty(&summary).unwrap_or_default(),
        ));
        Ok(CallToolResult::success(content))
    }

    #[tool(
        name = "browser_record_hover",
        description = "Record a short (0.8-5s) hover animation clip on an isolated Agent Tab using CDP mouse trajectory (triggers real CSS :hover + JS events), local WebM capture, keyframe PNGs, and Web Animations API telemetry."
    )]
    async fn browser_record_hover(
        &self,
        Parameters(args): Parameters<BrowserRecordHoverArgs>,
    ) -> Result<CallToolResult, McpError> {
        let duration_ms = args.duration_ms.unwrap_or(2600).clamp(800, 5000);
        let keyframe_count = args.keyframe_count.unwrap_or(4).clamp(2, 8);

        let raw = match self
            .bridge
            .call(
                "record_hover",
                json!({
                    "tabId": args.tab_id,
                    "selector": args.selector,
                    "durationMs": duration_ms,
                    "keyframeCount": keyframe_count,
                }),
                30,
            )
            .await
        {
            Ok(v) => v,
            Err(err) => return Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        };

        let mut content = Vec::new();
        let mut video_path: Option<PathBuf> = None;

        if let Some(webm_b64) = raw.get("webmBase64").and_then(Value::as_str)
            && !webm_b64.is_empty()
            && let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(webm_b64)
        {
            let file_path = self
                .config
                .recordings_dir
                .join(format!("hover-{}.webm", Uuid::new_v4()));
            if std::fs::write(&file_path, bytes).is_ok() {
                prune_old_recordings(&self.config.recordings_dir, 20);
                video_path = Some(file_path);
            }
        }

        if let Some(frames) = raw.get("keyframes").and_then(Value::as_array) {
            for frame in frames {
                if let Some(b64) = frame.as_str()
                    && !b64.is_empty()
                {
                    content.push(Content::image(b64.to_string(), "image/png"));
                }
            }
        }

        let summary = json!({
            "tab_id": args.tab_id,
            "selector": args.selector,
            "duration_ms": duration_ms,
            "video_webm_path": video_path.as_ref().map(|p| p.to_string_lossy().to_string()),
            "keyframe_count": content.len(),
            "animations": raw.get("animations").cloned().unwrap_or(Value::Null),
            "style_diff": raw.get("styleDiff").cloned().unwrap_or(Value::Null),
        });
        content.push(Content::text(
            serde_json::to_string_pretty(&summary).unwrap_or_default(),
        ));

        Ok(CallToolResult::success(content))
    }

    #[tool(
        name = "browser_pointer_gesture",
        description = "Execute a 3-point quadratic Bezier pointer gesture (hover, drag, or wheel) on an isolated Agent Tab using percent (0-100) or pixel coordinates, optionally recording WebM + keyframe PNGs."
    )]
    async fn browser_pointer_gesture(
        &self,
        Parameters(args): Parameters<BrowserPointerGestureArgs>,
    ) -> Result<CallToolResult, McpError> {
        let duration_ms = args.duration_ms.unwrap_or(2200).clamp(400, 5000);
        let keyframe_count = args.keyframe_count.unwrap_or(5).clamp(2, 8);
        let coord_space = args.coord_space.as_deref().unwrap_or("percent");
        let record = args.record.unwrap_or(true);
        let wheel_delta_y = args.wheel_delta_y.unwrap_or(600.0);

        let raw = match self
            .bridge
            .call(
                "pointer_gesture",
                json!({
                    "tabId": args.tab_id,
                    "mode": args.mode,
                    "p0": { "x": args.p0.x, "y": args.p0.y },
                    "p1": { "x": args.p1.x, "y": args.p1.y },
                    "p2": { "x": args.p2.x, "y": args.p2.y },
                    "coordSpace": coord_space,
                    "durationMs": duration_ms,
                    "keyframeCount": keyframe_count,
                    "wheelDeltaY": wheel_delta_y,
                    "record": record,
                }),
                30,
            )
            .await
        {
            Ok(v) => v,
            Err(err) => return Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        };

        let mut content = Vec::new();
        let mut video_path: Option<PathBuf> = None;

        if let Some(webm_b64) = raw.get("webmBase64").and_then(Value::as_str)
            && !webm_b64.is_empty()
            && let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(webm_b64)
        {
            let file_path = self
                .config
                .recordings_dir
                .join(format!("gesture-{}.webm", Uuid::new_v4()));
            if std::fs::write(&file_path, bytes).is_ok() {
                prune_old_recordings(&self.config.recordings_dir, 20);
                video_path = Some(file_path);
            }
        }

        if let Some(frames) = raw.get("keyframes").and_then(Value::as_array) {
            for frame in frames {
                if let Some(b64) = frame.as_str()
                    && !b64.is_empty()
                {
                    content.push(Content::image(b64.to_string(), "image/png"));
                }
            }
        }

        let summary = json!({
            "tab_id": args.tab_id,
            "mode": args.mode,
            "duration_ms": duration_ms,
            "viewport": raw.get("viewport").cloned().unwrap_or(Value::Null),
            "resolved_points_px": raw.get("resolvedPointsPx").cloned().unwrap_or(Value::Null),
            "captured_frames": raw.get("capturedFrames").cloned().unwrap_or(Value::Null),
            "keyframe_count": content.len(),
            "video_webm_path": video_path.as_ref().map(|p| p.to_string_lossy().to_string()),
        });
        content.push(Content::text(
            serde_json::to_string_pretty(&summary).unwrap_or_default(),
        ));
        Ok(CallToolResult::success(content))
    }

    #[tool(
        name = "browser_list_tabs",
        description = "List tabs currently inside the isolated 'AI Design Inspector' tab group (including public tabs manually dragged into the group by the user)."
    )]
    async fn browser_list_tabs(&self) -> Result<CallToolResult, McpError> {
        match self.bridge.call("list_tabs", json!({}), 10).await {
            Ok(data) => Ok(CallToolResult::success(vec![Content::text(
                serde_json::to_string_pretty(&data).unwrap_or_default(),
            )])),
            Err(err) => Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        }
    }

    async fn notify_security_warning(&self, reason: &str, target: &str) {
        self.bridge.record_warning(reason, target).await;
        let _ = self
            .bridge
            .call(
                "show_warning",
                json!({
                    "reason": reason,
                    "target": target,
                }),
                3,
            )
            .await;
    }
}

#[tool_handler]
impl ServerHandler for DesignPracticeServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
    }
}

/// Applies the Copyright-Safe Boundary and Font License Guard to raw extension payloads.
pub fn sanitize_inspection_payload(mut raw: Value) -> (Value, Option<String>) {
    let screenshot = raw
        .as_object_mut()
        .and_then(|obj| obj.remove("screenshotBase64"))
        .and_then(|v| v.as_str().map(str::to_string));

    if let Some(obj) = raw.as_object_mut() {
        // Resolve fonts strictly through the CC / Open-Source / FreeCustom license guard
        if let Some(fonts_val) = obj.get("fonts").cloned()
            && let Ok(font_inputs) = serde_json::from_value::<Vec<FontInput>>(fonts_val)
        {
            let resolved = resolve_font_list(&font_inputs);
            obj.insert(
                "fonts".to_string(),
                serde_json::to_value(resolved).unwrap_or(Value::Array(vec![])),
            );
        }
    }

    strip_forbidden_asset_fields(&mut raw);
    (raw, screenshot)
}

fn strip_forbidden_asset_fields(value: &mut Value) {
    const FORBIDDEN_KEYS: &[&str] = &[
        "src",
        "srcset",
        "svgMarkup",
        "svgHtml",
        "pathData",
        "fontUrl",
        "innerHTML",
        "outerHTML",
        "dataUri",
    ];
    match value {
        Value::Object(map) => {
            let clean: Map<String, Value> = std::mem::take(map)
                .into_iter()
                .filter(|(k, _)| !FORBIDDEN_KEYS.contains(&k.as_str()))
                .map(|(k, mut v)| {
                    strip_forbidden_asset_fields(&mut v);
                    (k, v)
                })
                .collect();
            *map = clean;
        }
        Value::Array(arr) => {
            for item in arr.iter_mut() {
                strip_forbidden_asset_fields(item);
            }
        }
        _ => {}
    }
}

fn prune_old_recordings(dir: &std::path::Path, max_keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let meta = e.metadata().ok()?;
            if meta.is_file() {
                let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                Some((mtime, e.path()))
            } else {
                None
            }
        })
        .collect();

    if files.len() <= max_keep {
        return;
    }
    files.sort_by_key(|(mtime, _)| *mtime);
    let to_remove = files.len() - max_keep;
    for (_, path) in files.into_iter().take(to_remove) {
        let _ = std::fs::remove_file(path);
    }
}

pub async fn fetch_remote_index_json(url: &str) -> Result<String> {
    let client = reqwest::Client::builder()
        .user_agent("design-practice-mcp/0.1 (open-source-index)")
        .timeout(std::time::Duration::from_secs(15))
        .build()?;
    let resp = client.get(url).send().await?.error_for_status()?;
    let bytes = resp.bytes().await?;
    if bytes.len() > 5 * 1024 * 1024 {
        anyhow::bail!("Remote index exceeds 5 MB safety limit");
    }
    Ok(String::from_utf8(bytes.to_vec())?)
}

pub fn parse_portable_index_json(raw: &str) -> Result<PortableIndex> {
    if let Ok(bundle) = serde_json::from_str::<PortableIndex>(raw) {
        return Ok(bundle);
    }
    let projects = serde_json::from_str::<Vec<PortableProject>>(raw)?;
    Ok(PortableIndex {
        schema_version: crate::db::PORTABLE_INDEX_SCHEMA.to_string(),
        exported_at: String::new(),
        projects,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_copyrighted_asset_fields_and_substitutes_proprietary_fonts() {
        let raw = json!({
            "url": "https://example.com",
            "screenshotBase64": "ZmFrZV9wbmc=",
            "fonts": [
                { "family": "Helvetica Neue", "generic_hint": "sans-serif", "weights": ["400", "700"] },
                { "family": "Inter", "generic_hint": "sans-serif", "weights": ["400"] }
            ],
            "assets": [
                {
                    "type": "image",
                    "width": 800,
                    "height": 600,
                    "aspectRatio": "4:3",
                    "src": "https://example.com/secret-photo.jpg"
                },
                {
                    "type": "svg",
                    "width": 24,
                    "height": 24,
                    "svgMarkup": "<svg><path d='M0 0 L10 10'/></svg>"
                }
            ]
        });

        let (clean, shot) = sanitize_inspection_payload(raw);
        assert_eq!(shot.as_deref(), Some("ZmFrZV9wbmc="));
        assert!(clean.get("screenshotBase64").is_none());

        let fonts = clean["fonts"].as_array().unwrap();
        assert_eq!(fonts[0]["resolved_family"], "Space Grotesk");
        assert_eq!(fonts[0]["original_redacted"], true);
        assert_eq!(fonts[1]["resolved_family"], "Inter");
        assert_eq!(fonts[1]["original_redacted"], false);

        let assets = clean["assets"].as_array().unwrap();
        assert!(assets[0].get("src").is_none());
        assert_eq!(assets[0]["width"], 800);
        assert!(assets[1].get("svgMarkup").is_none());
        assert_eq!(assets[1]["type"], "svg");
    }
}
