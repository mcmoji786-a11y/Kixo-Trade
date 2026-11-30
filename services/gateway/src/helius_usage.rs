//! Helius credit use, counted by Kixo itself per day (UTC), so the admin can see how fast
//! the plan's monthly credits go. It is an estimate from what this gateway sent and
//! received; the Helius dashboard stays the real number.
//!
//! Rates (helius.dev/docs/billing/credits, read 2026-11-30): RPC calls 1 credit each,
//! getProgramAccounts and DAS calls (getAsset...) 10, the Enhanced Transactions API 100,
//! WebSocket streaming 2 credits per 0.1 MB of uncompressed data, Sender free.
//! Counted: every call the RPC router answered from Helius (each call in a batch), the
//! Enhanced API (portfolio history), and the live stream and wallet watcher while they run
//! on Helius. Saved to data/helius_usage.json every minute, 62 days kept.

use axum::{extract::State, http::{HeaderMap, StatusCode}, Json};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{atomic::Ordering, Arc, Mutex, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const FILE: &str = "data/helius_usage.json";
const KEEP_DAYS: u64 = 62;
/// Methods Helius bills at 10 credits.
const TEN: [&str; 9] = ["getProgramAccounts", "getAsset", "getAssetBatch", "searchAssets", "getAssetsByOwner", "getAssetsByGroup", "getAssetsByCreator", "getAssetProof", "getTokenAccounts"];

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Day {
    /// Calls billed at 1 credit.
    pub rpc: u64,
    /// Calls billed at 10 credits (getProgramAccounts, DAS).
    pub ten: u64,
    /// Enhanced Transactions API calls (100 credits).
    pub enhanced: u64,
    /// WebSocket bytes received from Helius (2 credits per 100,000).
    pub stream_bytes: u64,
}

impl Day {
    pub fn credits(&self) -> f64 {
        self.rpc as f64 + 10.0 * self.ten as f64 + 100.0 * self.enhanced as f64 + self.stream_bytes as f64 / 100_000.0 * 2.0
    }
}

fn days() -> &'static Mutex<BTreeMap<u64, Day>> {
    static D: OnceLock<Mutex<BTreeMap<u64, Day>>> = OnceLock::new();
    D.get_or_init(|| Mutex::new(std::fs::read(FILE).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()))
}

/// Days since 1970 (UTC).
fn today() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() / 86_400)
}

fn add(f: impl FnOnce(&mut Day)) {
    f(days().lock().expect("helius usage lock").entry(today()).or_default());
}

/// A request body the RPC router got answered by Helius (one call or a batch).
pub fn rpc_body(body: &Value) {
    let calls: Vec<&Value> = match body.as_array() {
        Some(a) => a.iter().collect(),
        None => vec![body],
    };
    let ten = calls.iter().filter(|c| c["method"].as_str().is_some_and(|m| TEN.contains(&m))).count() as u64;
    let one = calls.len() as u64 - ten;
    add(|d| {
        d.rpc += one;
        d.ten += ten;
    });
}

/// One Enhanced Transactions API call.
pub fn enhanced() {
    add(|d| d.enhanced += 1);
}

/// Bytes streamed from Helius over a WebSocket.
pub fn stream(bytes: u64) {
    if bytes > 0 {
        add(|d| d.stream_bytes += bytes);
    }
}

/// Folds in the live stream's Helius bytes and saves the file, every minute.
pub async fn save_loop(stats: Arc<monexa_ingest::IngestStats>) {
    let mut seen = stats.helius_bytes.load(Ordering::Relaxed);
    let mut tick = tokio::time::interval(Duration::from_secs(60));
    loop {
        tick.tick().await;
        let now = stats.helius_bytes.load(Ordering::Relaxed);
        stream(now.saturating_sub(seen));
        seen = now;
        let body = {
            let mut d = days().lock().expect("helius usage lock");
            let cut = today().saturating_sub(KEEP_DAYS);
            d.retain(|k, _| *k >= cut);
            serde_json::to_vec(&*d).ok()
        };
        if let Some(b) = body {
            let _ = std::fs::write(FILE, b);
        }
    }
}

/// `GET /admin/helius-usage`: each day's counts and estimated credits, newest first.
pub async fn admin_usage(State(_): State<Arc<crate::AppState>>, headers: HeaderMap) -> Result<Json<Value>, StatusCode> {
    if !crate::admin::is_admin(&headers) {
        return Err(StatusCode::FORBIDDEN);
    }
    let list: Vec<Value> = days()
        .lock()
        .expect("helius usage lock")
        .iter()
        .rev()
        .map(|(day, d)| json!({ "day": day * 86_400, "rpc": d.rpc, "ten": d.ten, "enhanced": d.enhanced, "stream_mb": d.stream_bytes as f64 / 1e6, "credits": d.credits().round() }))
        .collect();
    Ok(Json(json!({ "today": today() * 86_400, "days": list, "saver": monexa_common::helius_saving() })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credits_follow_helius_rates() {
        let d = Day { rpc: 1_000, ten: 10, enhanced: 1, stream_bytes: 1_000_000 };
        // 1000 x 1 + 10 x 10 + 1 x 100 + 1 MB (10 x 0.1 MB x 2)
        assert_eq!(d.credits(), 1_220.0);
    }

    #[test]
    fn batches_count_each_call() {
        let before = *days().lock().unwrap().get(&today()).unwrap_or(&Day::default());
        rpc_body(&json!([{ "method": "getSlot" }, { "method": "getAsset" }, { "method": "getTransaction" }]));
        let after = *days().lock().unwrap().get(&today()).unwrap();
        assert_eq!(after.rpc - before.rpc, 2);
        assert_eq!(after.ten - before.ten, 1);
    }
}
