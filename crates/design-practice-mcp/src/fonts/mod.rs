use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FontResolutionStatus {
    AllowedOpenSource,
    AllowedCreativeCommons,
    AllowedFreeCustom,
    SubstitutedProprietary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FontInput {
    pub family: String,
    #[serde(default)]
    pub generic_hint: Option<String>,
    #[serde(default)]
    pub license_hint: Option<String>,
    #[serde(default)]
    pub weights: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedFont {
    pub resolved_family: String,
    pub original_redacted: bool,
    pub status: FontResolutionStatus,
    pub license: String,
    pub fallback_source: Option<String>,
    pub weights: Vec<String>,
}

/// Curated list of verified Open-Source (SIL OFL / Apache-2.0 / MIT) fonts.
const OPEN_SOURCE_FONTS: &[(&str, &str)] = &[
    ("inter", "SIL OFL 1.1"),
    ("plus jakarta sans", "SIL OFL 1.1"),
    ("space grotesk", "SIL OFL 1.1"),
    ("space mono", "SIL OFL 1.1"),
    ("dm sans", "SIL OFL 1.1"),
    ("dm mono", "SIL OFL 1.1"),
    ("jetbrains mono", "SIL OFL 1.1"),
    ("fira code", "SIL OFL 1.1"),
    ("fira sans", "SIL OFL 1.1"),
    ("ibm plex sans", "SIL OFL 1.1"),
    ("ibm plex mono", "SIL OFL 1.1"),
    ("ibm plex serif", "SIL OFL 1.1"),
    ("instrument serif", "SIL OFL 1.1"),
    ("instrument sans", "SIL OFL 1.1"),
    ("syne", "SIL OFL 1.1"),
    ("bricolage grotesque", "SIL OFL 1.1"),
    ("manrope", "SIL OFL 1.1"),
    ("outfit", "SIL OFL 1.1"),
    ("sora", "SIL OFL 1.1"),
    ("archivo", "SIL OFL 1.1"),
    ("playfair display", "SIL OFL 1.1"),
    ("fraunces", "SIL OFL 1.1"),
    ("newsreader", "SIL OFL 1.1"),
    ("cormorant garamond", "SIL OFL 1.1"),
    ("libre baskerville", "SIL OFL 1.1"),
    ("source sans 3", "SIL OFL 1.1"),
    ("source serif 4", "SIL OFL 1.1"),
    ("source code pro", "SIL OFL 1.1"),
    ("roboto", "Apache-2.0"),
    ("roboto mono", "Apache-2.0"),
    ("open sans", "SIL OFL 1.1"),
    ("work sans", "SIL OFL 1.1"),
    ("geist", "SIL OFL 1.1"),
    ("geist mono", "SIL OFL 1.1"),
    ("lato", "SIL OFL 1.1"),
    ("montserrat", "SIL OFL 1.1"),
    ("poppins", "SIL OFL 1.1"),
    ("nunito", "SIL OFL 1.1"),
    ("rubik", "SIL OFL 1.1"),
    ("oxanium", "SIL OFL 1.1"),
    ("orbitron", "SIL OFL 1.1"),
    ("unbounded", "SIL OFL 1.1"),
    ("bebas neue", "SIL OFL 1.1"),
];

const SYSTEM_GENERIC_FONTS: &[&str] = &[
    "system-ui",
    "-apple-system",
    "blinkmacsystemfont",
    "sans-serif",
    "serif",
    "monospace",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
    "cursive",
    "fantasy",
];

/// Resolves a single font family strictly respecting CC / Open-Source / FreeCustom licensing.
/// Proprietary or unverified font names are redacted and mapped to an Open-Source equivalent.
pub fn resolve_font(input: &FontInput) -> ResolvedFont {
    let cleaned = normalize_font_name(&input.family);

    if SYSTEM_GENERIC_FONTS.contains(&cleaned.as_str()) {
        return ResolvedFont {
            resolved_family: cleaned,
            original_redacted: false,
            status: FontResolutionStatus::AllowedOpenSource,
            license: "System/CSS Generic".to_string(),
            fallback_source: None,
            weights: input.weights.clone(),
        };
    }

    if let Some((_, license)) = OPEN_SOURCE_FONTS.iter().find(|(name, _)| *name == cleaned) {
        return ResolvedFont {
            resolved_family: title_case_font(&cleaned),
            original_redacted: false,
            status: FontResolutionStatus::AllowedOpenSource,
            license: (*license).to_string(),
            fallback_source: Some("Fontsource / Google Fonts".to_string()),
            weights: input.weights.clone(),
        };
    }

    if let Some(hint) = input.license_hint.as_deref() {
        let lower = hint.to_ascii_lowercase();
        if lower.contains("cc0")
            || lower.contains("cc-by")
            || lower.contains("creative commons")
        {
            return ResolvedFont {
                resolved_family: input.family.trim().trim_matches(['"', '\'']).to_string(),
                original_redacted: false,
                status: FontResolutionStatus::AllowedCreativeCommons,
                license: hint.trim().to_string(),
                fallback_source: None,
                weights: input.weights.clone(),
            };
        }
        if lower.contains("sil")
            || lower.contains("ofl")
            || lower.contains("open source")
            || lower.contains("apache")
            || lower.contains("mit")
        {
            return ResolvedFont {
                resolved_family: input.family.trim().trim_matches(['"', '\'']).to_string(),
                original_redacted: false,
                status: FontResolutionStatus::AllowedOpenSource,
                license: hint.trim().to_string(),
                fallback_source: None,
                weights: input.weights.clone(),
            };
        }
        if lower.contains("freecustom") || lower.contains("free custom") {
            return ResolvedFont {
                resolved_family: input.family.trim().trim_matches(['"', '\'']).to_string(),
                original_redacted: false,
                status: FontResolutionStatus::AllowedFreeCustom,
                license: hint.trim().to_string(),
                fallback_source: None,
                weights: input.weights.clone(),
            };
        }
    }

    // Proprietary or unknown license -> redact original name and map to a matching OS font.
    let (os_family, os_license) = pick_open_source_substitute(
        &cleaned,
        input.generic_hint.as_deref().unwrap_or("sans-serif"),
    );

    ResolvedFont {
        resolved_family: os_family.to_string(),
        original_redacted: true,
        status: FontResolutionStatus::SubstitutedProprietary,
        license: os_license.to_string(),
        fallback_source: Some("Open-Source Substitute (Fontsource / Google Fonts)".to_string()),
        weights: input.weights.clone(),
    }
}

pub fn resolve_font_list(inputs: &[FontInput]) -> Vec<ResolvedFont> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in inputs {
        let resolved = resolve_font(item);
        let key = resolved.resolved_family.to_ascii_lowercase();
        if seen.insert(key) {
            out.push(resolved);
        }
    }
    out
}

fn normalize_font_name(raw: &str) -> String {
    raw.split(',')
        .next()
        .unwrap_or(raw)
        .trim()
        .trim_matches(['"', '\''])
        .to_ascii_lowercase()
}

fn title_case_font(lower: &str) -> String {
    lower
        .split_whitespace()
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                None => String::new(),
                Some(first) => {
                    if w == "ibm" || w == "dm" {
                        w.to_ascii_uppercase()
                    } else {
                        format!("{}{}", first.to_ascii_uppercase(), chars.as_str())
                    }
                }
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn pick_open_source_substitute(cleaned_name: &str, generic_hint: &str) -> (&'static str, &'static str) {
    let hint = generic_hint.to_ascii_lowercase();
    let is_sans_hint = hint.contains("sans-serif") || hint.contains("sans");
    let is_serif_hint = !is_sans_hint && hint.contains("serif");

    if hint.contains("mono") || cleaned_name.contains("mono") || cleaned_name.contains("code") {
        return ("JetBrains Mono", "SIL OFL 1.1");
    }
    if is_serif_hint
        || (!cleaned_name.contains("sans") && cleaned_name.contains("serif"))
        || cleaned_name.contains("garamond")
        || cleaned_name.contains("times")
        || cleaned_name.contains("editorial")
        || cleaned_name.contains("baskerville")
    {
        return ("Instrument Serif", "SIL OFL 1.1");
    }
    if cleaned_name.contains("display")
        || cleaned_name.contains("wide")
        || cleaned_name.contains("expanded")
        || cleaned_name.contains("poster")
    {
        return ("Syne", "SIL OFL 1.1");
    }
    if cleaned_name.contains("grotesk")
        || cleaned_name.contains("grotesque")
        || cleaned_name.contains("neue")
        || cleaned_name.contains("helvetica")
        || cleaned_name.contains("akzidenz")
        || cleaned_name.contains("suisse")
    {
        return ("Space Grotesk", "SIL OFL 1.1");
    }
    if cleaned_name.contains("futura")
        || cleaned_name.contains("avenir")
        || cleaned_name.contains("geometric")
        || cleaned_name.contains("circular")
    {
        return ("Plus Jakarta Sans", "SIL OFL 1.1");
    }
    ("Inter", "SIL OFL 1.1")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_open_source_cc_and_freecustom_fonts() {
        let os = resolve_font(&FontInput {
            family: "\"Space Grotesk\", sans-serif".to_string(),
            generic_hint: Some("sans-serif".to_string()),
            license_hint: None,
            weights: vec!["400".to_string(), "700".to_string()],
        });
        assert!(!os.original_redacted);
        assert_eq!(os.resolved_family, "Space Grotesk");
        assert_eq!(os.status, FontResolutionStatus::AllowedOpenSource);

        let cc = resolve_font(&FontInput {
            family: "Custom CC Display".to_string(),
            generic_hint: None,
            license_hint: Some("CC-BY-4.0".to_string()),
            weights: vec![],
        });
        assert!(!cc.original_redacted);
        assert_eq!(cc.status, FontResolutionStatus::AllowedCreativeCommons);

        let fc = resolve_font(&FontInput {
            family: "Studio FreeCustom".to_string(),
            generic_hint: None,
            license_hint: Some("FreeCustom License".to_string()),
            weights: vec![],
        });
        assert!(!fc.original_redacted);
        assert_eq!(fc.status, FontResolutionStatus::AllowedFreeCustom);
    }

    #[test]
    fn substitutes_proprietary_fonts_with_open_source_equivalents() {
        let prop = resolve_font(&FontInput {
            family: "Helvetica Neue".to_string(),
            generic_hint: Some("sans-serif".to_string()),
            license_hint: None,
            weights: vec!["500".to_string()],
        });
        assert!(prop.original_redacted);
        assert_eq!(prop.status, FontResolutionStatus::SubstitutedProprietary);
        assert_eq!(prop.resolved_family, "Space Grotesk");

        let prop_mono = resolve_font(&FontInput {
            family: "Proprietary Mono Pro".to_string(),
            generic_hint: Some("monospace".to_string()),
            license_hint: None,
            weights: vec![],
        });
        assert!(prop_mono.original_redacted);
        assert_eq!(prop_mono.resolved_family, "JetBrains Mono");
    }
}
