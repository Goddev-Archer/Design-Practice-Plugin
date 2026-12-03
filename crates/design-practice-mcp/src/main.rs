mod adapters;
mod bridge;
mod config;
mod db;
mod fonts;
mod mcp;

use crate::adapters::sync_index;
use crate::bridge::BrowserBridge;
use crate::config::{AppConfig, validate_public_http_url};
use crate::db::{IndexDb, NewProjectInput};
use crate::mcp::{DesignPracticeServer, fetch_remote_index_json, parse_portable_index_json};
use anyhow::Result;
use clap::{Parser, Subcommand};
use rmcp::{ServiceExt, transport::stdio};

#[derive(Parser)]
#[command(
    name = "design-practice-mcp",
    version,
    about = "Universal MCP design index & privacy-first browser inspector"
)]
struct Cli {
    /// Port for the local authenticated WebSocket bridge (default: 49152)
    #[arg(long, global = true)]
    bridge_port: Option<u16>,

    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Subcommand)]
enum Commands {
    /// Start the MCP server (stdio) and local browser extension WebSocket bridge
    Serve,
    /// Manage the local SQLite FTS5 design index
    Index {
        #[command(subcommand)]
        action: IndexCommands,
    },
    /// View or rotate the local browser extension authentication token
    Token {
        #[command(subcommand)]
        action: Option<TokenCommands>,
    },
}

#[derive(Subcommand)]
enum IndexCommands {
    /// Populate curated seed entries and optionally fetch live open-source feeds
    Sync {
        #[arg(long)]
        live: bool,
    },
    /// Search indexed projects from the CLI
    Search {
        #[arg(default_value = "")]
        query: String,
        #[arg(long)]
        tag: Option<String>,
        #[arg(long, default_value_t = 10)]
        limit: usize,
    },
    /// Add and approve a public project URL in the local index
    Add {
        url: String,
        #[arg(long)]
        title: String,
        #[arg(long, default_value = "")]
        summary: String,
        #[arg(long, value_delimiter = ',')]
        tags: Vec<String>,
    },
    /// Export the local index as a portable, Git-friendly JSON bundle
    Export {
        /// Optional output file path (prints JSON to stdout when omitted)
        #[arg(short, long)]
        output: Option<String>,
        /// Include unapproved entries as well
        #[arg(long)]
        all: bool,
    },
    /// Import and merge a portable JSON index from a local file or public HTTPS raw URL
    Import {
        /// Local JSON file path or public HTTPS URL
        source: String,
    },
}

#[derive(Subcommand)]
enum TokenCommands {
    /// Print the current local WebSocket bridge token
    Show,
    /// Rotate and print a new 256-bit WebSocket bridge token
    Rotate,
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let cli = Cli::parse();
    let config = AppConfig::load(cli.bridge_port)?;
    let db = IndexDb::open(&config.db_path)?;

    if db.count_projects()? == 0 {
        let _ = sync_index(&db, false).await?;
    }

    match cli.command.unwrap_or(Commands::Serve) {
        Commands::Serve => {
            let token = config.ensure_bridge_token()?;
            tracing::info!("Using local data directory: {}", config.data_dir.display());
            let bridge = BrowserBridge::new(token);
            bridge.start(config.bridge_port).await?;

            let server = DesignPracticeServer::new(config, db, bridge);
            let running = server.serve(stdio()).await?;
            running.waiting().await?;
        }
        Commands::Index { action } => match action {
            IndexCommands::Sync { live } => {
                let count = sync_index(&db, live).await?;
                println!("Synced {count} projects into {}", config.db_path.display());
            }
            IndexCommands::Search { query, tag, limit } => {
                let results = db.search(Some(&query), tag.as_deref(), true, limit)?;
                println!("{}", serde_json::to_string_pretty(&results)?);
            }
            IndexCommands::Add {
                url,
                title,
                summary,
                tags,
            } => {
                let valid_url = validate_public_http_url(&url)?;
                let record = db.upsert_project(&NewProjectInput {
                    url: valid_url.to_string(),
                    title,
                    source: "cli".to_string(),
                    summary,
                    tags,
                    tech_stack: vec![],
                    approved_for_view: true,
                })?;
                println!("{}", serde_json::to_string_pretty(&record)?);
            }
            IndexCommands::Export { output, all } => {
                let bundle = db.export_portable(!all)?;
                let pretty = serde_json::to_string_pretty(&bundle)?;
                if let Some(out_path) = output {
                    let path = std::path::Path::new(&out_path);
                    if let Some(parent) = path.parent()
                        && !parent.as_os_str().is_empty()
                    {
                        std::fs::create_dir_all(parent)?;
                    }
                    std::fs::write(path, format!("{pretty}\n"))?;
                    println!("Exported {} projects to {out_path}", bundle.projects.len());
                } else {
                    println!("{pretty}");
                }
            }
            IndexCommands::Import { source } => {
                let raw = if source.starts_with("http://") || source.starts_with("https://") {
                    let valid = validate_public_http_url(&source)?;
                    fetch_remote_index_json(valid.as_str()).await?
                } else {
                    std::fs::read_to_string(&source)?
                };
                let bundle = parse_portable_index_json(&raw)?;
                let report = db.import_portable(&bundle, None)?;
                println!("{}", serde_json::to_string_pretty(&report)?);
            }
        },
        Commands::Token { action } => match action.unwrap_or(TokenCommands::Show) {
            TokenCommands::Show => {
                let token = config.ensure_bridge_token()?;
                println!("{token}");
            }
            TokenCommands::Rotate => {
                let token = config.rotate_bridge_token()?;
                println!("{token}");
            }
        },
    }

    Ok(())
}
