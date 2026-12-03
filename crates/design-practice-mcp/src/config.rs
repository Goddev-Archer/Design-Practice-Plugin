use anyhow::{Context, Result, bail};
use rand::RngCore;
use std::fs;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use url::Url;

pub const DEFAULT_BRIDGE_PORT: u16 = 49152;
const APP_DIR_NAME: &str = "design-practice";
const TOKEN_FILE_NAME: &str = "bridge.token";
const DB_FILE_NAME: &str = "index.db";
const RECORDINGS_DIR_NAME: &str = "recordings";

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub token_path: PathBuf,
    pub recordings_dir: PathBuf,
    pub bridge_port: u16,
}

impl AppConfig {
    /// Resolves OS-standard user data directory without hardcoding local paths.
    pub fn load(bridge_port: Option<u16>) -> Result<Self> {
        let base_dir = resolve_data_base_dir()?;
        let data_dir = base_dir.join(APP_DIR_NAME);
        fs::create_dir_all(&data_dir).context("Failed to create application data directory")?;

        let recordings_dir = data_dir.join(RECORDINGS_DIR_NAME);
        fs::create_dir_all(&recordings_dir).context("Failed to create recordings directory")?;

        Ok(Self {
            db_path: data_dir.join(DB_FILE_NAME),
            token_path: data_dir.join(TOKEN_FILE_NAME),
            recordings_dir,
            data_dir,
            bridge_port: bridge_port.unwrap_or(DEFAULT_BRIDGE_PORT),
        })
    }

    /// Loads an existing bridge auth token or generates a new 256-bit hex token.
    pub fn ensure_bridge_token(&self) -> Result<String> {
        if self.token_path.exists() {
            let existing = fs::read_to_string(&self.token_path)
                .context("Failed to read existing bridge token")?;
            let trimmed = existing.trim();
            if trimmed.len() >= 32 {
                return Ok(trimmed.to_string());
            }
        }
        self.rotate_bridge_token()
    }

    /// Generates and persists a fresh 256-bit cryptographically random hex token.
    pub fn rotate_bridge_token(&self) -> Result<String> {
        let token = generate_random_hex_token(32);
        write_secret_file(&self.token_path, &token)?;
        Ok(token)
    }
}

fn resolve_data_base_dir() -> Result<PathBuf> {
    if let Ok(custom) = std::env::var("DESIGN_PRACTICE_DATA_DIR")
        && !custom.trim().is_empty()
    {
        return Ok(PathBuf::from(custom));
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA")
            && !appdata.trim().is_empty()
        {
            return Ok(PathBuf::from(appdata));
        }
    }
    if let Ok(xdg) = std::env::var("XDG_DATA_HOME")
        && !xdg.trim().is_empty()
    {
        return Ok(PathBuf::from(xdg));
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .context("Could not determine home/data directory")?;
    Ok(PathBuf::from(home).join(".local").join("share"))
}

fn generate_random_hex_token(byte_len: usize) -> String {
    let mut bytes = vec![0u8; byte_len];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn write_secret_file(path: &Path, content: &str) -> Result<()> {
    fs::write(path, format!("{content}\n")).context("Failed to write bridge token file")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        fs::set_permissions(path, perms).context("Failed to restrict bridge token permissions")?;
    }
    Ok(())
}

/// Validates that a URL is a safe public HTTP(S) endpoint (blocks file://, chrome://, loopback, and private/intranet hosts).
pub fn validate_public_http_url(raw_url: &str) -> Result<Url> {
    let parsed = Url::parse(raw_url.trim()).context("Invalid URL syntax")?;
    match parsed.scheme() {
        "https" | "http" => {}
        other => bail!("Blocked unsupported URL scheme '{other}': only http/https allowed"),
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        bail!("Blocked URL with embedded credentials");
    }

    let host = parsed
        .host_str()
        .context("URL must contain a valid hostname")?
        .to_ascii_lowercase();

    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".lan")
    {
        bail!("Blocked local/intranet hostname '{host}'");
    }

    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>()
        && is_non_public_ip(ip)
    {
        bail!("Blocked non-public IP address '{ip}'");
    }

    Ok(parsed)
}

fn is_non_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_non_public_v4(v4),
        IpAddr::V6(v6) => is_non_public_v6(v6),
    }
}

fn is_non_public_v4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_unspecified()
        || ip.is_multicast()
        // CGNAT 100.64.0.0/10
        || (octets[0] == 100 && (octets[1] & 0b1100_0000) == 64)
}

fn is_non_public_v6(ip: Ipv6Addr) -> bool {
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        // Unique local fc00::/7
        || (ip.segments()[0] & 0xfe00) == 0xfc00
        // Link-local fe80::/10
        || (ip.segments()[0] & 0xffc0) == 0xfe80
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_public_https_urls() {
        let url = validate_public_http_url("https://tympanus.net/codrops/").unwrap();
        assert_eq!(url.host_str(), Some("tympanus.net"));
    }

    #[test]
    fn blocks_unsafe_schemes_and_private_hosts() {
        assert!(validate_public_http_url("file:///etc/passwd").is_err());
        assert!(validate_public_http_url("chrome://settings").is_err());
        assert!(validate_public_http_url("javascript:alert(1)").is_err());
        assert!(validate_public_http_url("http://localhost:3000").is_err());
        assert!(validate_public_http_url("http://127.0.0.1:8080").is_err());
        assert!(validate_public_http_url("http://192.168.1.10/admin").is_err());
        assert!(validate_public_http_url("http://10.0.0.1/").is_err());
        assert!(validate_public_http_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_public_http_url("http://[::1]:8080").is_err());
        assert!(validate_public_http_url("https://nas.local/").is_err());
    }
}
