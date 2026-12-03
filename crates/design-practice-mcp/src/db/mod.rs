use crate::config::validate_public_http_url;
use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};

pub const PORTABLE_INDEX_SCHEMA: &str = "design-practice-index/v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortableProject {
    pub url: String,
    pub title: String,
    #[serde(default = "default_import_source")]
    pub source: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub tech_stack: Vec<String>,
    #[serde(default = "default_true")]
    pub approved_for_view: bool,
}

fn default_import_source() -> String {
    "imported-index".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortableIndex {
    #[serde(default = "default_schema_version")]
    pub schema_version: String,
    #[serde(default)]
    pub exported_at: String,
    pub projects: Vec<PortableProject>,
}

fn default_schema_version() -> String {
    PORTABLE_INDEX_SCHEMA.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportReport {
    pub added: usize,
    pub updated: usize,
    pub skipped_unsafe: usize,
    pub total_in_index: usize,
    pub skipped_reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectRecord {
    pub id: i64,
    pub url: String,
    pub title: String,
    pub source: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub tech_stack: Vec<String>,
    pub approved_for_view: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewProjectInput {
    pub url: String,
    pub title: String,
    pub source: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub tech_stack: Vec<String>,
    pub approved_for_view: bool,
}

#[derive(Clone)]
pub struct IndexDb {
    conn: Arc<Mutex<Connection>>,
}

impl IndexDb {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path).context("Failed to open SQLite index database")?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.migrate()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<()> {
        let conn = self.conn.lock().expect("SQLite mutex poisoned");
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                url TEXT NOT NULL UNIQUE,
                title TEXT NOT NULL,
                source TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                tags_json TEXT NOT NULL DEFAULT '[]',
                tech_stack_json TEXT NOT NULL DEFAULT '[]',
                approved_for_view INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS projects_fts USING fts5(
                title,
                summary,
                tags_text,
                tech_stack_text,
                url,
                content='projects',
                content_rowid='id'
            );

            CREATE TRIGGER IF NOT EXISTS projects_ai AFTER INSERT ON projects BEGIN
                INSERT INTO projects_fts(rowid, title, summary, tags_text, tech_stack_text, url)
                VALUES (new.id, new.title, new.summary, new.tags_json, new.tech_stack_json, new.url);
            END;

            CREATE TRIGGER IF NOT EXISTS projects_ad AFTER DELETE ON projects BEGIN
                INSERT INTO projects_fts(projects_fts, rowid, title, summary, tags_text, tech_stack_text, url)
                VALUES ('delete', old.id, old.title, old.summary, old.tags_json, old.tech_stack_json, old.url);
            END;

            CREATE TRIGGER IF NOT EXISTS projects_au AFTER UPDATE ON projects BEGIN
                INSERT INTO projects_fts(projects_fts, rowid, title, summary, tags_text, tech_stack_text, url)
                VALUES ('delete', old.id, old.title, old.summary, old.tags_json, old.tech_stack_json, old.url);
                INSERT INTO projects_fts(rowid, title, summary, tags_text, tech_stack_text, url)
                VALUES (new.id, new.title, new.summary, new.tags_json, new.tech_stack_json, new.url);
            END;

            CREATE TABLE IF NOT EXISTS inspections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                url TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            ",
        )
        .context("Failed to run SQLite migrations")?;
        Ok(())
    }

    pub fn upsert_project(&self, input: &NewProjectInput) -> Result<ProjectRecord> {
        let now = Utc::now().to_rfc3339();
        let tags_json = serde_json::to_string(&input.tags)?;
        let stack_json = serde_json::to_string(&input.tech_stack)?;
        let approved_int = if input.approved_for_view { 1 } else { 0 };

        let conn = self.conn.lock().expect("SQLite mutex poisoned");
        conn.execute(
            "
            INSERT INTO projects (url, title, source, summary, tags_json, tech_stack_json, approved_for_view, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
            ON CONFLICT(url) DO UPDATE SET
                title = excluded.title,
                source = excluded.source,
                summary = CASE WHEN excluded.summary != '' THEN excluded.summary ELSE projects.summary END,
                tags_json = excluded.tags_json,
                tech_stack_json = excluded.tech_stack_json,
                approved_for_view = MAX(projects.approved_for_view, excluded.approved_for_view),
                updated_at = excluded.updated_at
            ",
            params![
                input.url,
                input.title,
                input.source,
                input.summary,
                tags_json,
                stack_json,
                approved_int,
                now
            ],
        )
        .context("Failed to upsert project")?;

        let mut stmt = conn.prepare(
            "SELECT id, url, title, source, summary, tags_json, tech_stack_json, approved_for_view, created_at, updated_at
             FROM projects WHERE url = ?1",
        )?;
        let record = stmt.query_row(params![input.url], row_to_project)?;
        Ok(record)
    }

    pub fn count_projects(&self) -> Result<usize> {
        let conn = self.conn.lock().expect("SQLite mutex poisoned");
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0))?;
        Ok(count as usize)
    }

    /// Checks whether a URL (or its normalized origin+path) is approved for viewing in the index.
    pub fn is_url_approved(&self, candidate_url: &str) -> Result<bool> {
        let normalized = normalize_url_for_match(candidate_url);
        let conn = self.conn.lock().expect("SQLite mutex poisoned");
        let approved: Option<i64> = conn
            .query_row(
                "SELECT approved_for_view FROM projects
                 WHERE rtrim(lower(url), '/') = ?1
                 LIMIT 1",
                params![normalized],
                |r| r.get(0),
            )
            .optional()?;
        Ok(approved.unwrap_or(0) == 1)
    }

    /// Searches projects using FTS5 when a query is provided, or returns recent approved projects.
    pub fn search(
        &self,
        query: Option<&str>,
        tag: Option<&str>,
        approved_only: bool,
        limit: usize,
    ) -> Result<Vec<ProjectRecord>> {
        let limit = limit.clamp(1, 50) as i64;
        let conn = self.conn.lock().expect("SQLite mutex poisoned");

        let mut results = Vec::new();
        let trimmed_query = query.map(str::trim).filter(|q| !q.is_empty());

        if let Some(q) = trimmed_query {
            let fts_query = sanitize_fts_query(q);
            let mut stmt = conn.prepare(
                "SELECT p.id, p.url, p.title, p.source, p.summary, p.tags_json, p.tech_stack_json,
                        p.approved_for_view, p.created_at, p.updated_at
                 FROM projects_fts f
                 JOIN projects p ON p.id = f.rowid
                 WHERE projects_fts MATCH ?1
                   AND (?2 = 0 OR p.approved_for_view = 1)
                 ORDER BY bm25(projects_fts)
                 LIMIT ?3",
            )?;
            let rows = stmt.query_map(
                params![fts_query, if approved_only { 1 } else { 0 }, limit * 2],
                row_to_project,
            )?;
            for row in rows {
                results.push(row?);
            }
        } else {
            let mut stmt = conn.prepare(
                "SELECT id, url, title, source, summary, tags_json, tech_stack_json,
                        approved_for_view, created_at, updated_at
                 FROM projects
                 WHERE (?1 = 0 OR approved_for_view = 1)
                 ORDER BY updated_at DESC, id DESC
                 LIMIT ?2",
            )?;
            let rows = stmt.query_map(
                params![if approved_only { 1 } else { 0 }, limit * 2],
                row_to_project,
            )?;
            for row in rows {
                results.push(row?);
            }
        }

        if let Some(tag_filter) = tag.map(str::trim).filter(|t| !t.is_empty()) {
            let needle = tag_filter.to_ascii_lowercase();
            results.retain(|p| {
                p.tags.iter().any(|t| t.to_ascii_lowercase().contains(&needle))
                    || p.tech_stack
                        .iter()
                        .any(|s| s.to_ascii_lowercase().contains(&needle))
            });
        }

        results.truncate(limit as usize);
        Ok(results)
    }

    pub fn save_inspection(&self, url: &str, payload_json: &str) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().expect("SQLite mutex poisoned");
        conn.execute(
            "INSERT INTO inspections (url, payload_json, created_at) VALUES (?1, ?2, ?3)",
            params![url, payload_json, now],
        )?;
        Ok(())
    }

    /// Exports projects as a clean, deterministic, Git-friendly JSON bundle without local DB IDs or system paths.
    pub fn export_portable(&self, approved_only: bool) -> Result<PortableIndex> {
        let conn = self.conn.lock().expect("SQLite mutex poisoned");
        let mut stmt = conn.prepare(
            "SELECT url, title, source, summary, tags_json, tech_stack_json, approved_for_view
             FROM projects
             WHERE (?1 = 0 OR approved_for_view = 1)
             ORDER BY lower(url) ASC",
        )?;
        let rows = stmt.query_map(params![if approved_only { 1 } else { 0 }], |row| {
            let tags_json: String = row.get(4)?;
            let stack_json: String = row.get(5)?;
            let approved_int: i64 = row.get(6)?;
            Ok(PortableProject {
                url: row.get(0)?,
                title: row.get(1)?,
                source: row.get(2)?,
                summary: row.get(3)?,
                tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                tech_stack: serde_json::from_str(&stack_json).unwrap_or_default(),
                approved_for_view: approved_int != 0,
            })
        })?;

        let mut projects = Vec::new();
        for row in rows {
            projects.push(row?);
        }

        Ok(PortableIndex {
            schema_version: PORTABLE_INDEX_SCHEMA.to_string(),
            exported_at: Utc::now().to_rfc3339(),
            projects,
        })
    }

    /// Merges a PortableIndex into the existing SQLite database, validating every URL against SSRF/local hosts.
    pub fn import_portable(
        &self,
        bundle: &PortableIndex,
        approve_override: Option<bool>,
    ) -> Result<ImportReport> {
        let mut added = 0usize;
        let mut updated = 0usize;
        let mut skipped_unsafe = 0usize;
        let mut skipped_reasons = Vec::new();

        for item in &bundle.projects {
            let valid_url = match validate_public_http_url(&item.url) {
                Ok(u) => u,
                Err(err) => {
                    skipped_unsafe += 1;
                    if skipped_reasons.len() < 10 {
                        skipped_reasons.push(format!("{} ({err})", item.url));
                    }
                    continue;
                }
            };

            let existed = self.project_exists(valid_url.as_str())?;
            let title = if item.title.trim().is_empty() {
                valid_url.host_str().unwrap_or("Untitled").to_string()
            } else {
                item.title.trim().to_string()
            };

            self.upsert_project(&NewProjectInput {
                url: valid_url.to_string(),
                title,
                source: if item.source.trim().is_empty() {
                    "imported-index".to_string()
                } else {
                    item.source.trim().to_string()
                },
                summary: item.summary.trim().to_string(),
                tags: item.tags.clone(),
                tech_stack: item.tech_stack.clone(),
                approved_for_view: approve_override.unwrap_or(item.approved_for_view),
            })?;

            if existed {
                updated += 1;
            } else {
                added += 1;
            }
        }

        Ok(ImportReport {
            added,
            updated,
            skipped_unsafe,
            total_in_index: self.count_projects()?,
            skipped_reasons,
        })
    }

    fn project_exists(&self, url: &str) -> Result<bool> {
        let conn = self.conn.lock().expect("SQLite mutex poisoned");
        let found: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM projects WHERE url = ?1 LIMIT 1",
                params![url],
                |r| r.get(0),
            )
            .optional()?;
        Ok(found.is_some())
    }
}

fn row_to_project(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectRecord> {
    let tags_json: String = row.get(5)?;
    let stack_json: String = row.get(6)?;
    let approved_int: i64 = row.get(7)?;
    Ok(ProjectRecord {
        id: row.get(0)?,
        url: row.get(1)?,
        title: row.get(2)?,
        source: row.get(3)?,
        summary: row.get(4)?,
        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
        tech_stack: serde_json::from_str(&stack_json).unwrap_or_default(),
        approved_for_view: approved_int != 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn normalize_url_for_match(raw: &str) -> String {
    raw.trim().trim_end_matches('/').to_ascii_lowercase()
}

fn sanitize_fts_query(raw: &str) -> String {
    let tokens: Vec<String> = raw
        .split_whitespace()
        .map(|part| {
            let cleaned: String = part
                .chars()
                .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
                .collect();
            if cleaned.is_empty() {
                String::new()
            } else {
                format!("\"{cleaned}\"*")
            }
        })
        .filter(|s| !s.is_empty())
        .collect();

    if tokens.is_empty() {
        "\"design\"*".to_string()
    } else {
        tokens.join(" OR ")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inserts_searches_and_checks_approval() {
        let db = IndexDb::open_in_memory().unwrap();
        let created = db
            .upsert_project(&NewProjectInput {
                url: "https://tympanus.net/codrops/".to_string(),
                title: "Codrops Creative Demos".to_string(),
                source: "seed".to_string(),
                summary: "Experimental WebGL shaders and kinetic typography demos".to_string(),
                tags: vec!["webgl".to_string(), "typography".to_string()],
                tech_stack: vec!["Three.js".to_string(), "GSAP".to_string()],
                approved_for_view: true,
            })
            .unwrap();
        assert!(created.approved_for_view);
        assert!(db.is_url_approved("https://tympanus.net/codrops").unwrap());
        assert!(!db.is_url_approved("https://unapproved.example.com").unwrap());

        let hits = db.search(Some("webgl"), None, true, 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "Codrops Creative Demos");

        let tag_hits = db.search(None, Some("gsap"), true, 10).unwrap();
        assert_eq!(tag_hits.len(), 1);
    }

    #[test]
    fn exports_and_merges_portable_index_while_blocking_unsafe_urls() {
        let db = IndexDb::open_in_memory().unwrap();
        db.upsert_project(&NewProjectInput {
            url: "https://tympanus.net/codrops/".to_string(),
            title: "Codrops".to_string(),
            source: "seed".to_string(),
            summary: "Original summary".to_string(),
            tags: vec!["webgl".to_string()],
            tech_stack: vec!["Three.js".to_string()],
            approved_for_view: true,
        })
        .unwrap();

        let exported = db.export_portable(true).unwrap();
        assert_eq!(exported.schema_version, PORTABLE_INDEX_SCHEMA);
        assert_eq!(exported.projects.len(), 1);

        let incoming = PortableIndex {
            schema_version: PORTABLE_INDEX_SCHEMA.to_string(),
            exported_at: String::new(),
            projects: vec![
                PortableProject {
                    url: "https://tympanus.net/codrops/".to_string(),
                    title: "Codrops Updated".to_string(),
                    source: "community".to_string(),
                    summary: "Updated summary".to_string(),
                    tags: vec!["webgl".to_string(), "cloth".to_string()],
                    tech_stack: vec!["WebGPU".to_string()],
                    approved_for_view: true,
                },
                PortableProject {
                    url: "https://dialed.gg/".to_string(),
                    title: "Dialed.gg".to_string(),
                    source: "community".to_string(),
                    summary: "Memory games".to_string(),
                    tags: vec!["bento".to_string()],
                    tech_stack: vec![],
                    approved_for_view: true,
                },
                PortableProject {
                    url: "http://127.0.0.1:8080/private".to_string(),
                    title: "Local Secret".to_string(),
                    source: "evil".to_string(),
                    summary: String::new(),
                    tags: vec![],
                    tech_stack: vec![],
                    approved_for_view: true,
                },
            ],
        };

        let report = db.import_portable(&incoming, None).unwrap();
        assert_eq!(report.added, 1);
        assert_eq!(report.updated, 1);
        assert_eq!(report.skipped_unsafe, 1);
        assert_eq!(report.total_in_index, 2);
        assert!(db.is_url_approved("https://dialed.gg/").unwrap());
    }
}
