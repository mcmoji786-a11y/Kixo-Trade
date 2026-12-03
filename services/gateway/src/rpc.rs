//! Small Solana RPC helpers (Helius) for the trade page: accounts, supply, recent
//! signatures and full transactions (read by the universal decoder, txdecode.rs).
//! The free plan allows about 10 requests a second, so callers batch and pace.

use serde_json::{json, Value};
use std::time::Duration;

/// Requests per second the gateway sends Helius (free plan: about 10, and the
/// ingest engine's SOL price poller shares the key).
/// Default for the free plan; HELIUS_RPS in the environment raises it on a paid plan.
const DEFAULT_RPS: usize = 8;

fn requests_per_second() -> usize {
    use std::sync::OnceLock;
    static RPS: OnceLock<usize> = OnceLock::new();
    *RPS.get_or_init(|| std::env::var("HELIUS_RPS").ok().and_then(|v| v.parse().ok()).filter(|v| (1..=500).contains(v)).unwrap_or(DEFAULT_RPS))
}

tokio::task_local! {
    /// Set for background work (history backfill, smart-wallet checks, funder lookups).
    static BACKGROUND: bool;
}

/// Runs `f` as background work: its RPC calls use at most half the budget, and only while
/// no trade page call is waiting, so live trades, holders and candles always go first.
pub async fn background<F: std::future::Future>(f: F) -> F::Output {
    BACKGROUND.scope(true, f).await
}

/// Foreground calls waiting for room right now.
static WAITING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

struct Waiting;
impl Waiting {
    fn new() -> Self {
        WAITING.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Waiting
    }
}
impl Drop for Waiting {
    fn drop(&mut self) {
        WAITING.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}

/// Room for background work: at most half the budget, and none while a trade page call
/// waits. For background callers that send their own requests (funders.rs).
pub async fn pace_background(weight: usize) {
    background(pace(weight)).await
}

/// Waits until `weight` requests fit in the last second's budget. A batch of n calls
/// costs n. Callers queue instead of failing with 429. Background work (see `background`)
/// gets at most half the budget and steps aside while foreground calls wait.
async fn pace(weight: usize) {
    use std::sync::Mutex;
    use std::time::Instant;
    static SENT: Mutex<std::collections::VecDeque<Instant>> =
        Mutex::new(std::collections::VecDeque::new());
    let bg = BACKGROUND.try_with(|b| *b).unwrap_or(false);
    let cap = if bg { (requests_per_second() / 2).max(1) } else { requests_per_second() };
    let weight = weight.clamp(1, cap);
    let _waiting = (!bg).then(Waiting::new);
    loop {
        let wait = {
            let mut sent = SENT.lock().expect("rpc pace lock");
            while sent
                .front()
                .is_some_and(|t| t.elapsed() >= Duration::from_secs(1))
            {
                sent.pop_front();
            }
            let foreground_waiting = bg && WAITING.load(std::sync::atomic::Ordering::SeqCst) > 0;
            if !foreground_waiting && sent.len() + weight <= cap {
                let now = Instant::now();
                sent.extend(std::iter::repeat_n(now, weight));
                return;
            }
            if foreground_waiting {
                Duration::from_millis(50)
            } else {
                // Here sent.len() + weight > cap and weight <= cap, so the index is in range.
                let oldest = sent[sent.len() + weight - cap - 1];
                Duration::from_secs(1).saturating_sub(oldest.elapsed())
            }
        };
        tokio::time::sleep(wait.max(Duration::from_millis(20))).await;
    }
}

async fn call(http: &reqwest::Client, url: &str, body: &Value) -> Option<Value> {
    pace(body.as_array().map_or(1, Vec::len)).await;
    // Background work takes the router's background lane: Shyft and the free nodes
    // before Helius (rpc_router.rs).
    let bg_url;
    let url = if BACKGROUND.try_with(|b| *b).unwrap_or(false) && monexa_common::rpc_route().as_deref() == Some(url) {
        bg_url = format!("{}bg", url);
        bg_url.as_str()
    } else {
        url
    };
    let res = http
        .post(url)
        .json(body)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    if !res.status().is_success() {
        // Which call failed, so a run of 429s or 400s can be traced to its caller.
        let first = body.as_array().and_then(|a| a.first()).unwrap_or(body);
        let method = first["method"].as_str().unwrap_or("?");
        let batch = body.as_array().map_or(1, Vec::len);
        tracing::warn!(status = %res.status(), method, batch, "rpc error status");
        return None;
    }
    res.json().await.ok()
}

/// SOL balance of a wallet, in SOL.
pub async fn sol_balance(http: &reqwest::Client, url: &str, wallet: &str) -> Option<f64> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getBalance", "params": [wallet, { "commitment": "confirmed" }] });
    let v = call(http, url, &body).await?;
    v["result"]["value"].as_u64().map(|l| l as f64 / 1e9)
}

/// Owner program of an account, or None when it does not exist.
pub async fn account_owner(http: &reqwest::Client, url: &str, pubkey: &str) -> Option<String> {
    let body = json!({
        "jsonrpc": "2.0", "id": 1, "method": "getAccountInfo",
        "params": [pubkey, { "encoding": "base64", "dataSlice": { "offset": 0, "length": 0 } }]
    });
    let v = call(http, url, &body).await?;
    v["result"]["value"]["owner"].as_str().map(String::from)
}

/// What an account is: Some(None) when it does not exist yet, Some(Some((owner, parsed
/// type, executable))) when it does ("mint" or "account" for token program accounts), and
/// None when the node could not be asked (so callers never mistake a failure for an answer).
pub async fn account_kind(http: &reqwest::Client, url: &str, pubkey: &str) -> Option<Option<(String, String, bool)>> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getAccountInfo", "params": [pubkey, { "encoding": "jsonParsed" }] });
    let v = call(http, url, &body).await?;
    if v.get("error").is_some() {
        return None;
    }
    let value = v.get("result")?.get("value")?;
    if value.is_null() {
        return Some(None);
    }
    let owner = value["owner"].as_str()?.to_string();
    let kind = value["data"]["parsed"]["type"].as_str().unwrap_or_default().to_string();
    Some(Some((owner, kind, value["executable"].as_bool().unwrap_or(false))))
}

/// A token's current total supply in whole tokens (burns already subtracted) and its
/// decimals, straight from the mint account.
pub async fn token_supply(http: &reqwest::Client, url: &str, mint: &str) -> Option<(f64, u32)> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getTokenSupply", "params": [mint] });
    let v = call(http, url, &body).await?;
    let amount: f64 = v["result"]["value"]["amount"].as_str()?.parse().ok()?;
    let decimals = v["result"]["value"]["decimals"].as_u64()? as u32;
    Some((amount / 10f64.powi(decimals as i32), decimals))
}

/// One of a coin's biggest holders on chain: the wallet that owns the token account, how
/// many tokens it holds, and whether that owner is a program account (a pool, curve or
/// vault: liquidity, not a person).
#[derive(Debug, Clone)]
pub struct ChainHolder {
    pub owner: String,
    pub amount: f64,
    pub liquidity: bool,
}

/// The coin's top holders straight from chain (up to 20, by owner) and its supply.
/// Three small requests: the largest token accounts with the supply, their owners, and
/// what kind of account each owner is.
pub async fn top_holders(http: &reqwest::Client, url: &str, mint: &str) -> Option<(Vec<ChainHolder>, f64)> {
    const SYSTEM: &str = "11111111111111111111111111111111";
    let body = json!([
        { "jsonrpc": "2.0", "id": 1, "method": "getTokenLargestAccounts", "params": [mint, { "commitment": "confirmed" }] },
        { "jsonrpc": "2.0", "id": 2, "method": "getTokenSupply", "params": [mint] },
    ]);
    let v = call(http, url, &body).await?;
    let arr = v.as_array()?;
    let by_id = |id: u64| arr.iter().find(|r| r["id"].as_u64() == Some(id));
    let accounts = by_id(1)?["result"]["value"].as_array()?.clone();
    let supply = match by_id(2).and_then(|r| r["result"]["value"]["uiAmountString"].as_str()?.parse::<f64>().ok()) {
        Some(s) => s,
        // Some nodes refuse it inside a batch: ask on its own.
        None => token_supply(http, url, mint).await.map_or(0.0, |s| s.0),
    };
    let rows: Vec<(String, f64)> = accounts
        .iter()
        .filter_map(|a| Some((a["address"].as_str()?.to_string(), a["uiAmountString"].as_str()?.parse::<f64>().ok()?)))
        .filter(|(_, amt)| *amt > 0.0)
        .collect();
    if rows.is_empty() {
        return Some((Vec::new(), supply));
    }
    let addrs: Vec<&str> = rows.iter().map(|(a, _)| a.as_str()).collect();
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getMultipleAccounts", "params": [addrs, { "encoding": "jsonParsed" }] });
    let v = call(http, url, &body).await?;
    let infos = v["result"]["value"].as_array()?;
    let mut owners: Vec<(String, f64)> = Vec::new();
    for ((_, amt), info) in rows.iter().zip(infos) {
        let Some(owner) = info["data"]["parsed"]["info"]["owner"].as_str() else { continue };
        match owners.iter_mut().find(|(o, _)| o == owner) {
            Some(o) => o.1 += amt,
            None => owners.push((owner.to_string(), *amt)),
        }
    }
    // An owner that is not a plain wallet (owned by a program other than the system
    // program) holds the coin for a pool, curve or vault.
    let keys: Vec<&str> = owners.iter().map(|(o, _)| o.as_str()).collect();
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getMultipleAccounts", "params": [keys, { "encoding": "base64", "dataSlice": { "offset": 0, "length": 0 } }] });
    let kinds = call(http, url, &body).await;
    let kind = |i: usize| kinds.as_ref().and_then(|k| k["result"]["value"].get(i).cloned());
    let mut out: Vec<ChainHolder> = owners
        .into_iter()
        .enumerate()
        .map(|(i, (owner, amount))| {
            let liquidity = kind(i).and_then(|k| k["owner"].as_str().map(|p| p != SYSTEM)).unwrap_or(false);
            ChainHolder { owner, amount, liquidity }
        })
        .collect();
    out.sort_by(|a, b| b.amount.total_cmp(&a.amount));
    Some((out, supply))
}

/// Tokens of `mint` a wallet holds right now (all its token accounts).
pub async fn token_balance(http: &reqwest::Client, url: &str, owner: &str, mint: &str) -> Option<f64> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getTokenAccountsByOwner", "params": [owner, { "mint": mint }, { "encoding": "jsonParsed" }] });
    let v = call(http, url, &body).await?;
    Some(
        v["result"]["value"]
            .as_array()?
            .iter()
            .filter_map(|a| a["account"]["data"]["parsed"]["info"]["tokenAmount"]["uiAmountString"].as_str()?.parse::<f64>().ok())
            .sum(),
    )
}

/// A pool account's raw data (it holds the pool's vault addresses).
pub async fn account_data(
    http: &reqwest::Client,
    url: &str,
    pubkey: &str,
) -> Option<(String, Vec<u8>)> {
    use base64::Engine;
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getAccountInfo", "params": [pubkey, { "encoding": "base64" }] });
    let v = call(http, url, &body).await?;
    let owner = v["result"]["value"]["owner"].as_str()?.to_string();
    let data = base64::engine::general_purpose::STANDARD
        .decode(v["result"]["value"]["data"][0].as_str()?)
        .ok()?;
    Some((owner, data))
}

/// How many of an account's last 25 transactions succeeded in the last five minutes:
/// a cheap on-chain measure of where a coin really trades.
pub async fn recent_activity(http: &reqwest::Client, url: &str, account: &str) -> usize {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getSignaturesForAddress", "params": [account, { "limit": 25, "commitment": "confirmed" }] });
    let Some(v) = call(http, url, &body).await else {
        return 0;
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64);
    v["result"].as_array().map_or(0, |a| {
        a.iter()
            .filter(|s| {
                s["err"].is_null() && s["blockTime"].as_i64().is_some_and(|t| now - t <= 300)
            })
            .count()
    })
}

/// Latest successful transaction signatures of an account, newest first.
pub async fn recent_signatures(
    http: &reqwest::Client,
    url: &str,
    account: &str,
    limit: usize,
) -> Vec<String> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getSignaturesForAddress", "params": [account, { "limit": limit, "commitment": "confirmed" }] });
    let Some(v) = call(http, url, &body).await else {
        return Vec::new();
    };
    v["result"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter(|s| s["err"].is_null())
                .filter_map(|s| s["signature"].as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

/// One page of an account's successful transactions, newest first, older than
/// `before` when given: (signature, block time, slot, succeeded). Failed transactions are
/// kept so the caller can page past them. None when the call failed.
pub async fn signatures_page(http: &reqwest::Client, url: &str, account: &str, before: Option<&str>, limit: usize) -> Option<Vec<(String, i64, u64, bool)>> {
    let mut opts = json!({ "limit": limit, "commitment": "confirmed" });
    if let Some(b) = before {
        opts["before"] = json!(b);
    }
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getSignaturesForAddress", "params": [account, opts] });
    let v = call(http, url, &body).await?;
    Some(
        v["result"]
            .as_array()?
            .iter()
            .filter_map(|s| Some((s["signature"].as_str()?.to_string(), s["blockTime"].as_i64().unwrap_or(0), s["slot"].as_u64().unwrap_or(0), s["err"].is_null())))
            .collect(),
    )
}

/// Full transactions in one batch call (keep batches small on the free plan).
/// Missing ones (not yet visible at "confirmed", or rate limited) come back as None.
pub async fn transactions(
    http: &reqwest::Client,
    url: &str,
    sigs: &[String],
) -> Vec<Option<Value>> {
    let batch: Vec<Value> = sigs
        .iter()
        .enumerate()
        .map(|(i, s)| {
            json!({ "jsonrpc": "2.0", "id": i, "method": "getTransaction",
                    "params": [s, { "maxSupportedTransactionVersion": 1, "encoding": "json", "commitment": "confirmed" }] })
        })
        .collect();
    let mut out = vec![None; sigs.len()];
    if let Some(Value::Array(replies)) = call(http, url, &Value::Array(batch.clone())).await {
        for r in replies {
            if let Some(i) = r["id"].as_u64().map(|i| i as usize) {
                if i < out.len() && r["result"].is_object() {
                    out[i] = Some(r["result"].clone());
                }
            }
        }
        return out;
    }
    // Many public nodes refuse batch requests, and this fallback runs when every node is
    // busy: asking for all of them side by side set off a burst of 429s. Ask in small
    // groups, one group at a time; a group that gets nothing waits a second and tries once
    // more.
    for (start, part) in batch.chunks(SINGLES_AT_ONCE).enumerate().map(|(n, c)| (n * SINGLES_AT_ONCE, c)) {
        for attempt in 0..2 {
            let replies = futures_util::future::join_all(part.iter().map(|b| call(http, url, b))).await;
            let mut got = false;
            for (k, r) in replies.into_iter().enumerate() {
                if let Some(r) = r {
                    if r["result"].is_object() {
                        out[start + k] = Some(r["result"].clone());
                        got = true;
                    }
                }
            }
            if got || attempt == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }
    out
}

/// Single transaction requests sent together when a batch was refused.
const SINGLES_AT_ONCE: usize = 3;

/// Block times of an account's latest transactions (all of them, failed included),
/// newest first: how fast a wallet really trades across the whole chain.
pub async fn signature_times(http: &reqwest::Client, url: &str, account: &str, limit: usize) -> Option<Vec<i64>> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getSignaturesForAddress", "params": [account, { "limit": limit, "commitment": "confirmed" }] });
    let v = call(http, url, &body).await?;
    Some(v["result"].as_array()?.iter().filter_map(|s| s["blockTime"].as_i64()).collect())
}

/// An account's latest successful signatures with their block times (newest first),
/// and the block times of all of them (failed too), from one call.
pub async fn signatures_with_times(http: &reqwest::Client, url: &str, account: &str, limit: usize) -> Option<(Vec<String>, Vec<i64>)> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "getSignaturesForAddress", "params": [account, { "limit": limit, "commitment": "confirmed" }] });
    let v = call(http, url, &body).await?;
    let all = v["result"].as_array()?;
    let times = all.iter().filter_map(|s| s["blockTime"].as_i64()).collect();
    let ok = all.iter().filter(|s| s["err"].is_null()).filter_map(|s| s["signature"].as_str().map(String::from)).collect();
    Some((ok, times))
}

#[cfg(test)]
mod lane_tests {
    use super::*;

    #[tokio::test]
    async fn background_is_marked_only_inside_its_scope() {
        let flag = || BACKGROUND.try_with(|b| *b).unwrap_or(false);
        assert!(!flag(), "plain calls are foreground");
        assert!(background(async move { BACKGROUND.try_with(|b| *b).unwrap_or(false) }).await);
        assert!(!flag(), "the mark ends with the scope");
    }

    #[tokio::test]
    async fn background_steps_aside_while_foreground_waits() {
        let held = Waiting::new();
        let bg = tokio::time::timeout(Duration::from_millis(300), pace_background(1)).await;
        assert!(bg.is_err(), "background waits while a foreground call is queued");
        drop(held);
        assert!(tokio::time::timeout(Duration::from_secs(2), pace_background(1)).await.is_ok(), "then it goes");
    }
}
