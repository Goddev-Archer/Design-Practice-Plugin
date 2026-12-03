use anyhow::{Context, Result, bail};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{Mutex, RwLock, mpsc, oneshot};
use tokio_tungstenite::accept_hdr_async;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeRequest {
    pub id: String,
    pub action: String,
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeResponse {
    pub id: String,
    pub ok: bool,
    #[serde(default)]
    pub data: Value,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeEvent {
    pub event: String,
    #[serde(default)]
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PickedElement {
    pub url: String,
    pub title: String,
    pub selector: String,
    pub picked_at: String,
    pub inspection: Value,
    #[serde(default)]
    pub screenshot_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecurityWarningEvent {
    pub timestamp: String,
    pub reason: String,
    pub target: String,
}

#[derive(Clone)]
pub struct BrowserBridge {
    inner: Arc<BridgeInner>,
}

struct BridgeInner {
    auth_token: String,
    outbound_tx: RwLock<Option<mpsc::UnboundedSender<String>>>,
    pending: Mutex<HashMap<String, oneshot::Sender<BridgeResponse>>>,
    picked_queue: Mutex<VecDeque<PickedElement>>,
    warnings: Mutex<VecDeque<SecurityWarningEvent>>,
}

impl BrowserBridge {
    pub fn new(auth_token: String) -> Self {
        Self {
            inner: Arc::new(BridgeInner {
                auth_token,
                outbound_tx: RwLock::new(None),
                pending: Mutex::new(HashMap::new()),
                picked_queue: Mutex::new(VecDeque::with_capacity(32)),
                warnings: Mutex::new(VecDeque::with_capacity(32)),
            }),
        }
    }

    pub async fn is_connected(&self) -> bool {
        self.inner.outbound_tx.read().await.is_some()
    }

    pub async fn start(&self, port: u16) -> Result<()> {
        let addr: SocketAddr = ([127, 0, 0, 1], port).into();
        let listener = TcpListener::bind(addr)
            .await
            .with_context(|| format!("Failed to bind WebSocket bridge on {addr}"))?;
        tracing::info!("Browser WebSocket bridge listening on ws://{addr}");

        let bridge = self.clone();
        tokio::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((stream, peer_addr)) => {
                        let b = bridge.clone();
                        tokio::spawn(async move {
                            if let Err(err) = b.handle_connection(stream, peer_addr).await {
                                tracing::warn!("Bridge connection from {peer_addr} closed: {err}");
                            }
                        });
                    }
                    Err(err) => {
                        tracing::error!("WebSocket accept error: {err}");
                        tokio::time::sleep(Duration::from_millis(250)).await;
                    }
                }
            }
        });
        Ok(())
    }

    #[allow(clippy::result_large_err)]
    async fn handle_connection(
        &self,
        stream: tokio::net::TcpStream,
        peer_addr: SocketAddr,
    ) -> Result<()> {
        let expected_token = self.inner.auth_token.clone();

        let ws_stream = accept_hdr_async(stream, move |req: &Request, res: Response| {
            if let Err(reason) = validate_ws_handshake(req, &expected_token) {
                tracing::warn!("Rejected WebSocket handshake from {peer_addr}: {reason}");
                let err_resp = ErrorResponse::new(Some(format!("Forbidden: {reason}")));
                return Err(err_resp);
            }
            Ok(res)
        })
        .await
        .context("WebSocket handshake failed")?;

        tracing::info!("Authenticated browser extension connected from {peer_addr}");
        let (mut ws_sink, mut ws_stream_rx) = ws_stream.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        {
            let mut guard = self.inner.outbound_tx.write().await;
            *guard = Some(tx);
        }

        let writer_handle = tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                if ws_sink.send(Message::Text(msg.into())).await.is_err() {
                    break;
                }
            }
        });

        while let Some(incoming) = ws_stream_rx.next().await {
            match incoming {
                Ok(Message::Text(text)) => {
                    self.process_incoming_message(&text).await;
                }
                Ok(Message::Close(_)) => break,
                Ok(Message::Ping(_)) | Ok(Message::Pong(_)) => {}
                Ok(_) => {}
                Err(err) => {
                    tracing::warn!("WebSocket read error: {err}");
                    break;
                }
            }
        }

        {
            let mut guard = self.inner.outbound_tx.write().await;
            *guard = None;
        }
        writer_handle.abort();
        self.fail_all_pending("Browser extension disconnected").await;
        Ok(())
    }

    async fn process_incoming_message(&self, raw: &str) {
        if let Ok(resp) = serde_json::from_str::<BridgeResponse>(raw)
            && !resp.id.is_empty()
        {
            let sender = self.inner.pending.lock().await.remove(&resp.id);
            if let Some(tx) = sender {
                let _ = tx.send(resp);
                return;
            }
        }

        if let Ok(evt) = serde_json::from_str::<BridgeEvent>(raw) {
            match evt.event.as_str() {
                "user_picked_element" => {
                    if let Ok(picked) = serde_json::from_value::<PickedElement>(evt.payload) {
                        let mut queue = self.inner.picked_queue.lock().await;
                        if queue.len() >= 32 {
                            queue.pop_front();
                        }
                        queue.push_back(picked);
                    }
                }
                "security_warning" => {
                    if let Ok(warn) = serde_json::from_value::<SecurityWarningEvent>(evt.payload) {
                        let mut warnings = self.inner.warnings.lock().await;
                        if warnings.len() >= 32 {
                            warnings.pop_front();
                        }
                        warnings.push_back(warn);
                    }
                }
                _ => {}
            }
        }
    }

    async fn fail_all_pending(&self, reason: &str) {
        let mut pending = self.inner.pending.lock().await;
        for (id, tx) in pending.drain() {
            let _ = tx.send(BridgeResponse {
                id,
                ok: false,
                data: Value::Null,
                error: Some(reason.to_string()),
            });
        }
    }

    pub async fn call(&self, action: &str, payload: Value, timeout_secs: u64) -> Result<Value> {
        let tx = {
            let guard = self.inner.outbound_tx.read().await;
            guard.clone()
        };
        let tx = tx.context(
            "Browser extension is not connected. Load the extension and enter the bridge token from `design-practice-mcp token`.",
        )?;

        let id = Uuid::new_v4().to_string();
        let req = BridgeRequest {
            id: id.clone(),
            action: action.to_string(),
            payload,
        };
        let encoded = serde_json::to_string(&req)?;

        let (resp_tx, resp_rx) = oneshot::channel();
        self.inner.pending.lock().await.insert(id.clone(), resp_tx);

        if tx.send(encoded).is_err() {
            self.inner.pending.lock().await.remove(&id);
            bail!("Failed to send command to browser extension");
        }

        let resp = match tokio::time::timeout(Duration::from_secs(timeout_secs), resp_rx).await {
            Ok(Ok(r)) => r,
            Ok(Err(_)) => bail!("Extension channel dropped before responding"),
            Err(_) => {
                self.inner.pending.lock().await.remove(&id);
                bail!("Timed out waiting for browser extension response ({action})");
            }
        };

        if !resp.ok {
            bail!(
                "{}",
                resp.error
                    .unwrap_or_else(|| "Unknown extension error".to_string())
            );
        }
        Ok(resp.data)
    }

    pub async fn drain_picked(&self, clear: bool) -> Vec<PickedElement> {
        let mut queue = self.inner.picked_queue.lock().await;
        if clear {
            queue.drain(..).collect()
        } else {
            queue.iter().cloned().collect()
        }
    }

    pub async fn drain_warnings(&self) -> Vec<SecurityWarningEvent> {
        let mut warnings = self.inner.warnings.lock().await;
        warnings.drain(..).collect()
    }

    pub async fn record_warning(&self, reason: impl Into<String>, target: impl Into<String>) {
        let mut warnings = self.inner.warnings.lock().await;
        if warnings.len() >= 32 {
            warnings.pop_front();
        }
        warnings.push_back(SecurityWarningEvent {
            timestamp: chrono::Utc::now().to_rfc3339(),
            reason: reason.into(),
            target: target.into(),
        });
    }
}

/// Validates CSWSH resistance (Origin must be a browser extension) and Bearer/query token.
pub fn validate_ws_handshake(req: &Request, expected_token: &str) -> std::result::Result<(), &'static str> {
    let origin = req
        .headers()
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .ok_or("Missing Origin header")?;

    let allowed_origin = origin.starts_with("chrome-extension://")
        || origin.starts_with("moz-extension://")
        || origin.starts_with("safari-web-extension://");

    if !allowed_origin {
        return Err("Untrusted Origin (CSWSH protection)");
    }

    let provided_token = extract_token_from_request(req).ok_or("Missing authentication token")?;
    if !constant_time_eq(provided_token.as_bytes(), expected_token.as_bytes()) {
        return Err("Invalid authentication token");
    }

    Ok(())
}

fn extract_token_from_request(req: &Request) -> Option<String> {
    if let Some(auth) = req.headers().get("authorization").and_then(|v| v.to_str().ok())
        && let Some(token) = auth.strip_prefix("Bearer ")
    {
        return Some(token.trim().to_string());
    }
    if let Some(query) = req.uri().query() {
        for pair in query.split('&') {
            if let Some(val) = pair.strip_prefix("token=") {
                return Some(val.to_string());
            }
        }
    }
    None
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio_tungstenite::tungstenite::http::Request as HttpRequest;

    #[test]
    fn rejects_web_origin_against_cswsh() {
        let req = HttpRequest::builder()
            .uri("ws://127.0.0.1:49152/?token=secret123")
            .header("origin", "https://evil.example.com")
            .body(())
            .unwrap();
        assert_eq!(
            validate_ws_handshake(&req, "secret123"),
            Err("Untrusted Origin (CSWSH protection)")
        );
    }

    #[test]
    fn rejects_wrong_token() {
        let req = HttpRequest::builder()
            .uri("ws://127.0.0.1:49152/?token=wrong")
            .header("origin", "chrome-extension://abcdefghijklmnop")
            .body(())
            .unwrap();
        assert_eq!(
            validate_ws_handshake(&req, "secret123"),
            Err("Invalid authentication token")
        );
    }

    #[test]
    fn accepts_valid_extension_origin_and_token() {
        let req = HttpRequest::builder()
            .uri("ws://127.0.0.1:49152/?token=secret123")
            .header("origin", "chrome-extension://abcdefghijklmnop")
            .body(())
            .unwrap();
        assert_eq!(validate_ws_handshake(&req, "secret123"), Ok(()));
    }
}
