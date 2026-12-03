use crate::config::validate_public_http_url;
use crate::db::{IndexDb, NewProjectInput};
use anyhow::Result;
use async_trait::async_trait;
use scraper::Html;

#[async_trait]
pub trait SourceAdapter: Send + Sync {
    fn id(&self) -> &'static str;
    async fn fetch_projects(&self) -> Result<Vec<NewProjectInput>>;
}

pub struct CuratedSeedAdapter;

#[async_trait]
impl SourceAdapter for CuratedSeedAdapter {
    fn id(&self) -> &'static str {
        "curated-seed"
    }

    async fn fetch_projects(&self) -> Result<Vec<NewProjectInput>> {
        Ok(vec![
            NewProjectInput {
                url: "https://tympanus.net/codrops/".to_string(),
                title: "Codrops Creative Web Experiments".to_string(),
                source: "curated-seed".to_string(),
                summary: "Experimental frontend demos, WebGL shaders, kinetic typography, and scroll transitions.".to_string(),
                tags: vec!["webgl".into(), "motion".into(), "shaders".into(), "experimental".into()],
                tech_stack: vec!["Three.js".into(), "GSAP".into(), "Lenis".into()],
                approved_for_view: true,
            },
            NewProjectInput {
                url: "https://godly.website/".to_string(),
                title: "Godly Curated Web Design".to_string(),
                source: "curated-seed".to_string(),
                summary: "Curated gallery of high-craft interactive websites, dark mode grids, and micro-interactions.".to_string(),
                tags: vec!["inspiration".into(), "minimal".into(), "interactive".into(), "motion".into()],
                tech_stack: vec!["React".into(), "Framer Motion".into(), "WebGL".into()],
                approved_for_view: true,
            },
            NewProjectInput {
                url: "https://threejs.org/examples/".to_string(),
                title: "Three.js Official Examples".to_string(),
                source: "curated-seed".to_string(),
                summary: "Open-source WebGL/WebGPU 3D scenes, post-processing shaders, and interactive physics demos.".to_string(),
                tags: vec!["3d".into(), "webgl".into(), "open-source".into(), "shaders".into()],
                tech_stack: vec!["Three.js".into(), "GLSL".into(), "WebGPU".into()],
                approved_for_view: true,
            },
            NewProjectInput {
                url: "https://ui.shadcn.com/".to_string(),
                title: "shadcn/ui Design System".to_string(),
                source: "curated-seed".to_string(),
                summary: "Open-source accessible component architecture built with Tailwind CSS and Radix primitives.".to_string(),
                tags: vec!["design-system".into(), "components".into(), "open-source".into(), "minimal".into()],
                tech_stack: vec!["React".into(), "Tailwind CSS".into(), "Radix UI".into()],
                approved_for_view: true,
            },
            NewProjectInput {
                url: "https://magicui.design/".to_string(),
                title: "Magic UI Animated Components".to_string(),
                source: "curated-seed".to_string(),
                summary: "Open-source animated landing page primitives, bento grids, marquees, and shimmer effects.".to_string(),
                tags: vec!["animation".into(), "bento".into(), "open-source".into(), "landing-page".into()],
                tech_stack: vec!["React".into(), "Tailwind CSS".into(), "Motion".into()],
                approved_for_view: true,
            },
            NewProjectInput {
                url: "https://brutalistwebsites.com/".to_string(),
                title: "Brutalist Websites Archive".to_string(),
                source: "curated-seed".to_string(),
                summary: "Raw, unorthodox, high-contrast web layouts breaking conventional template patterns.".to_string(),
                tags: vec!["brutalist".into(), "editorial".into(), "typography".into(), "unconventional".into()],
                tech_stack: vec!["HTML".into(), "CSS Grid".into()],
                approved_for_view: true,
            },
            NewProjectInput {
                url: "https://www.awwwards.com/websites/".to_string(),
                title: "Awwwards Showcase Directory".to_string(),
                source: "curated-seed".to_string(),
                summary: "Awarded digital experiences showcasing bold art direction, kinetic scroll, and custom cursors.".to_string(),
                tags: vec!["awards".into(), "art-direction".into(), "scroll".into(), "motion".into()],
                tech_stack: vec!["GSAP".into(), "WebGL".into(), "Custom CSS".into()],
                approved_for_view: true,
            },
            NewProjectInput {
                url: "https://lenis.darkroom.engineering/".to_string(),
                title: "Lenis Smooth Scroll Showcase".to_string(),
                source: "curated-seed".to_string(),
                summary: "Open-source smooth scroll library showcase with synchronized sticky sections and typographic cadence.".to_string(),
                tags: vec!["scroll".into(), "open-source".into(), "editorial".into(), "performance".into()],
                tech_stack: vec!["Lenis".into(), "WebGL".into(), "CSS".into()],
                approved_for_view: true,
            },
        ])
    }
}

pub struct CodropsRssAdapter {
    client: reqwest::Client,
}

impl CodropsRssAdapter {
    pub fn new() -> Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent("design-practice-mcp/0.1 (open-source-index)")
            .timeout(std::time::Duration::from_secs(12))
            .build()?;
        Ok(Self { client })
    }
}

#[async_trait]
impl SourceAdapter for CodropsRssAdapter {
    fn id(&self) -> &'static str {
        "codrops-rss"
    }

    async fn fetch_projects(&self) -> Result<Vec<NewProjectInput>> {
        let resp = self
            .client
            .get("https://tympanus.net/codrops/feed/")
            .send()
            .await?
            .error_for_status()?;
        let body = resp.text().await?;
        Ok(parse_rss_items(&body, "codrops-rss", &["codrops", "experimental", "frontend"]))
    }
}

pub fn parse_rss_items(xml: &str, source: &str, default_tags: &[&str]) -> Vec<NewProjectInput> {
    let mut out = Vec::new();
    let mut rest = xml;

    while let Some(start) = rest.find("<item>") {
        let after_start = &rest[start + 6..];
        let Some(end) = after_start.find("</item>") else {
            break;
        };
        let block = &after_start[..end];
        rest = &after_start[end + 7..];

        let title = extract_xml_tag(block, "title");
        let raw_link = extract_xml_tag(block, "link");
        let summary_raw = extract_xml_tag(block, "description");

        let summary_text = Html::parse_fragment(&summary_raw)
            .root_element()
            .text()
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let summary = summary_text.chars().take(240).collect::<String>();

        if title.is_empty() || raw_link.is_empty() {
            continue;
        }
        if let Ok(valid_url) = validate_public_http_url(&raw_link) {
            out.push(NewProjectInput {
                url: valid_url.to_string(),
                title,
                source: source.to_string(),
                summary,
                tags: default_tags.iter().map(|s| (*s).to_string()).collect(),
                tech_stack: vec![],
                approved_for_view: true,
            });
        }
        if out.len() >= 15 {
            break;
        }
    }
    out
}

fn extract_xml_tag(block: &str, tag: &str) -> String {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let Some(start) = block.find(&open) else {
        return String::new();
    };
    let after = &block[start + open.len()..];
    let Some(end) = after.find(&close) else {
        return String::new();
    };
    let raw = after[..end].trim();
    if let Some(inner) = raw.strip_prefix("<![CDATA[")
        && let Some(stripped) = inner.strip_suffix("]]>")
    {
        return stripped.trim().to_string();
    }
    raw.to_string()
}

/// Ensures the database has initial curated entries and optionally runs live adapters.
pub async fn sync_index(db: &IndexDb, include_live: bool) -> Result<usize> {
    let mut inserted = 0usize;
    let seed = CuratedSeedAdapter;
    tracing::debug!("Syncing adapter {}", seed.id());
    for item in seed.fetch_projects().await? {
        db.upsert_project(&item)?;
        inserted += 1;
    }

    if include_live && let Ok(codrops) = CodropsRssAdapter::new() {
        tracing::debug!("Syncing adapter {}", codrops.id());
        if let Ok(items) = codrops.fetch_projects().await {
            for item in items {
                if db.upsert_project(&item).is_ok() {
                    inserted += 1;
                }
            }
        }
    }

    Ok(inserted)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_rss_and_filters_unsafe_urls() {
        let xml = r#"
        <rss><channel>
            <item>
                <title>Kinetic Shader Grid</title>
                <link>https://tympanus.net/codrops/2026/01/01/kinetic-grid/</link>
                <description><![CDATA[<p>Awesome <b>WebGL</b> demo</p>]]></description>
            </item>
            <item>
                <title>Evil Local</title>
                <link>http://127.0.0.1:8080/secret</link>
                <description>Should be dropped</description>
            </item>
        </channel></rss>
        "#;
        let items = parse_rss_items(xml, "codrops-rss", &["webgl"]);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Kinetic Shader Grid");
        assert_eq!(items[0].summary, "Awesome WebGL demo");
    }
}
