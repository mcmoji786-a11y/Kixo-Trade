//! Kixo AI risk: the trained model's chance that a new coin dumps (falls 70%+) or doubles
//! within the next hour, from its first 2 minutes (ai/train_rug.py).
//!
//! The gateway keeps the first 2 minutes of trades of every coin it saw launch, then asks
//! the local AI service (ai/serve.py, AI_URL, default http://127.0.0.1:8090) once per
//! coin and keeps the answer. Browsers read it with `GET /ai/risk?mints=a,b`.
//! Off when the admin switch "ai_risk" is off; without the service, coins get no score
//! (never a made-up one).

use axum::{
    extract::{Query, State},
    Json,
};
use monexa_ingest::pumpfun::{NewToken, Trade};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// What the model looks at: the coin's first 2 minutes (features.py WINDOW).
const WINDOW: i64 = 120;
/// The early read: the same questions from the first 30 seconds (serve.py /predict_early),
/// shown until the 2-minute score replaces it, with its own track record.
const EARLY: i64 = 30;
const EARLY_OUTCOMES_FILE: &str = "data/ai_early_outcomes.jsonl";
/// Trades kept per coin while it waits; a busy launch past this is scored on these.
const MAX_TRADES: usize = 3_000;
/// Coins waiting at once; launches past this are skipped until room frees up.
const MAX_PENDING: usize = 5_000;
/// Scores kept (newest coins); older ones are dropped.
const MAX_SCORES: usize = 20_000;

#[derive(Clone, Serialize)]
pub struct Risk {
    /// Chance (0-1) the price falls to 30% or less within the next hour.
    pub dump: f64,
    /// Chance (0-1) the price doubles within the next hour.
    pub pump: f64,
    /// Trades the model saw.
    pub trades: u32,
    /// When it was scored (unix seconds).
    pub at: i64,
    /// Price when scored, and the lowest and highest since: the real outcome the AI's
    /// track record is measured against.
    #[serde(skip)]
    p0: f64,
    #[serde(skip)]
    lo: f64,
    #[serde(skip)]
    hi: f64,
    /// The latest price seen, so a pick can be checked against where the coin is now.
    #[serde(skip)]
    last: f64,
    #[serde(skip)]
    resolved: bool,
    /// The coin's symbol when scored, for the AI's past calls.
    #[serde(skip)]
    symbol: String,
    /// The coin's market cap (USD) when scored, for proof posts.
    #[serde(skip)]
    mc: Option<f64>,
    /// Its full name and logo link when scored, so a proof keeps them after the coin is gone.
    #[serde(skip)]
    name: String,
    #[serde(skip)]
    image: Option<String>,
    /// Kixo Shield's quote from the 2-minute read (serve.py `shield_quote`): the calibrated
    /// crash chance, the premium and payout as shares of the position, and why a coin is
    /// refused. None for the early read and before the pricing table exists.
    #[serde(skip)]
    pub shield: Option<Value>,
}

/// The model's horizon: an outcome is known one hour after the score (train_rug.py).
const HORIZON: i64 = 3600;
/** Coins in the AI page's live feed (the newest scored in the last 30 minutes). */
const LATEST_N: usize = 60;
/// Outcomes kept for the track record.
const TRACK_SECS: i64 = 48 * 3600;

/// The track record on disk, so a restart does not wipe it (one JSON line per outcome).
const OUTCOMES_FILE: &str = "data/ai_outcomes.jsonl";
/// The AI's recent scores on disk (every 30 s), so a restart keeps each coin's word, the
/// latest calls and the hour still being tracked for the record.
const SCORES_FILE: &str = "data/ai_scores.json";
/// Scores kept on disk: the record needs an hour after each score; the pages show less.
const KEEP_SCORES_SECS: i64 = 2 * 3600;

/// One score as saved on disk.
#[derive(Serialize, Deserialize)]
struct SavedScore {
    mint: String,
    dump: f64,
    pump: f64,
    trades: u32,
    at: i64,
    p0: f64,
    lo: f64,
    hi: f64,
    resolved: bool,
    #[serde(default)]
    symbol: String,
    #[serde(default)]
    mc: Option<f64>,
    #[serde(default)]
    name: String,
    #[serde(default)]
    image: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    shield: Option<Value>,
}

/// Writes the last two hours of scores (atomically: a temp file, then a rename).
fn save_scores_to(path: &str) -> usize {
    let cut = now() - KEEP_SCORES_SECS;
    let mut list: Vec<SavedScore> = {
        let s = store().lock().expect("ai store lock");
        s.scores
            .iter()
            .filter(|(_, r)| r.at >= cut)
            .map(|(m, r)| SavedScore { mint: m.clone(), dump: r.dump, pump: r.pump, trades: r.trades, at: r.at, p0: r.p0, lo: r.lo, hi: r.hi, resolved: r.resolved, symbol: r.symbol.clone(), mc: r.mc, name: r.name.clone(), image: r.image.clone(), shield: r.shield.clone() })
            .collect()
    };
    list.sort_by_key(|x| x.at);
    let Ok(body) = serde_json::to_vec(&list) else { return 0 };
    let tmp = format!("{path}.tmp");
    let ok = std::fs::create_dir_all("data").and_then(|_| std::fs::write(&tmp, body)).and_then(|_| std::fs::rename(&tmp, path)).is_ok();
    if ok {
        list.len()
    } else {
        0
    }
}

/// At start: the saved scores from the last two hours back into memory, oldest first.
fn load_scores_from(path: &str) -> usize {
    let Ok(text) = std::fs::read_to_string(path) else { return 0 };
    let Ok(list) = serde_json::from_str::<Vec<SavedScore>>(&text) else { return 0 };
    let cut = now() - KEEP_SCORES_SECS;
    let mut s = store().lock().expect("ai store lock");
    let mut n = 0;
    for x in list.into_iter().filter(|x| x.at >= cut && x.p0 > 0.0) {
        if s.scores.contains_key(&x.mint) {
            continue;
        }
        s.order.push_back(x.mint.clone());
        // The price now is unknown after a restart (0) until the coin trades again.
        s.scores.insert(x.mint, Risk { dump: x.dump, pump: x.pump, trades: x.trades, at: x.at, p0: x.p0, lo: x.lo, hi: x.hi, last: 0.0, resolved: x.resolved, symbol: x.symbol, mc: x.mc, name: x.name, image: x.image, shield: x.shield });
        n += 1;
    }
    n
}

/// What happened to a scored coin within the hour after its score.
#[derive(Clone, Serialize, Deserialize)]
struct Outcome {
    at: i64,
    dump: f64,
    pump: f64,
    dumped: bool,
    doubled: bool,
    #[serde(default)]
    mint: String,
    #[serde(default)]
    symbol: String,
    /// Lowest and highest price in the hour, as a multiple of the price when scored.
    #[serde(default)]
    low_x: f64,
    #[serde(default)]
    high_x: f64,
    /// Market cap (USD) when it was called (missing in records before 2026-12-07).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    mc_usd: Option<f64>,
    /// The coin's full name and logo link when it was called.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    image: Option<String>,
    /// Kixo Shield's quote when it was scored (offered or refused, and the premium), so
    /// the Shield's live record is measured against what really happened.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    shield: Option<Value>,
}

struct Pending {
    creator: String,
    launchpad: String,
    first_ts: Option<i64>,
    trades: Vec<Value>,
    /// Whether its dev and first buyers are being checked (funders.rs `scan_launch`).
    wallet_scan: bool,
    /// Whether the early (30-second) read was asked for.
    early_asked: bool,
}

/// A launch's wallets are checked once it is this old and has this many buyers: enough
/// to be worth it, early enough to finish within its first 2 minutes.
const SCAN_AFTER_S: i64 = 15;
const SCAN_MIN_BUYERS: usize = 6;

/// The dev, then the first buyers in buying order (funders.rs AUTO_WALLETS in all).
fn launch_wallets(p: &Pending) -> Vec<String> {
    let mut out = vec![p.creator.clone()];
    for t in &p.trades {
        if t["side"] != "buy" {
            continue;
        }
        if let Some(w) = t["wallet"].as_str() {
            if !w.is_empty() && !out.iter().any(|o| o == w) {
                out.push(w.to_string());
                if out.len() >= crate::funders::AUTO_WALLETS {
                    break;
                }
            }
        }
    }
    out
}

#[derive(Default)]
struct Store {
    pending: HashMap<String, Pending>,
    scores: HashMap<String, Risk>,
    /// Early reads (30 seconds), followed for an hour like the scores for their own record.
    early: HashMap<String, Risk>,
    order: std::collections::VecDeque<String>,
    /// Whether the last call to the AI service worked, for /ai/risk and the admin.
    service_up: bool,
    outcomes: std::collections::VecDeque<Outcome>,
    /// The early reads' outcomes of the last TRACK_SECS, for replays (`calls_for`).
    early_past: std::collections::VecDeque<Outcome>,
    /// The model's test results from the AI service (/health), refreshed every few minutes.
    model: Option<Value>,
}

static STORE: OnceLock<Mutex<Store>> = OnceLock::new();

fn store() -> &'static Mutex<Store> {
    STORE.get_or_init(|| Mutex::new(Store::default()))
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// A coin launched: start keeping its first 2 minutes.
pub fn coin(t: &NewToken) {
    // The model learned on SOL-quoted curves; other quotes would read wrong.
    if t.quote_mint.is_some() {
        return;
    }
    let mut s = store().lock().expect("ai store lock");
    if s.pending.len() >= MAX_PENDING || s.scores.contains_key(&t.mint) || s.pending.contains_key(&t.mint) {
        return;
    }
    s.pending.insert(
        t.mint.clone(),
        Pending { creator: t.creator.clone(), launchpad: t.launchpad.clone(), first_ts: None, trades: Vec::new(), wallet_scan: false, early_asked: false },
    );
}

/// A trade on any coin: kept when its coin is waiting and it falls in the first 2 minutes.
pub fn trade(t: &Trade, slot: Option<u64>) {
    let mut s = store().lock().expect("ai store lock");
    // An early read in its hour: follow its price for the early record.
    if let Some(r) = s.early.get_mut(&t.mint) {
        if t.virtual_token_reserves > 0 && r.p0 > 0.0 && !r.resolved {
            let price = t.virtual_sol_reserves as f64 / t.virtual_token_reserves as f64;
            r.last = price;
            r.lo = r.lo.min(price);
            r.hi = r.hi.max(price);
        }
    }
    // A scored coin in its hour: follow its price for the track record.
    if let Some(r) = s.scores.get_mut(&t.mint) {
        if t.virtual_token_reserves > 0 && r.p0 > 0.0 {
            let price = t.virtual_sol_reserves as f64 / t.virtual_token_reserves as f64;
            r.last = price;
            if !r.resolved {
                r.lo = r.lo.min(price);
                r.hi = r.hi.max(price);
            }
        }
        return;
    }
    let Some(p) = s.pending.get_mut(&t.mint) else { return };
    let first = *p.first_ts.get_or_insert(t.timestamp);
    if t.timestamp > first + WINDOW || p.trades.len() >= MAX_TRADES {
        return;
    }
    p.trades.push(json!({
        "ts": t.timestamp,
        "slot": slot.unwrap_or(0),
        "sol_lamports": t.sol_amount,
        "v_sol": t.virtual_sol_reserves,
        "v_tokens": t.virtual_token_reserves,
        "side": if t.is_buy { "buy" } else { "sell" },
        "wallet": t.user,
    }));
}

#[derive(Clone)]
pub struct AiCtx {
    pub app: Arc<crate::AppState>,
    pub admin: Arc<crate::admin::AdminState>,
}

/// The AI service's address (strategies.rs uses it for backtests).
/// Whether the second-look model proved itself on days it never saw (train_checkpoint.py's
/// `proven`: money after fees on both test halves). Until it has, its picks are not shown.
pub fn checkpoint_proven() -> bool {
    store().lock().expect("ai store lock").model.as_ref().is_some_and(|m| m["checkpoint"]["proven"].as_bool() == Some(true))
}

pub fn service_url() -> String {
    url()
}

fn url() -> String {
    std::env::var("AI_URL").ok().filter(|u| !u.trim().is_empty()).unwrap_or_else(|| "http://127.0.0.1:8090".into())
}

/// Every few seconds: score the coins whose first 2 minutes are over.
pub async fn run(ctx: AiCtx) {
    let http = reqwest::Client::builder().timeout(Duration::from_secs(5)).build().expect("ai http client");
    let mut last_warn: Option<Instant> = None;
    let mut round = 0u64;
    load_outcomes();
    let restored = load_scores_from(SCORES_FILE);
    if restored > 0 {
        tracing::info!(restored, "ai: scores restored from disk");
    }
    loop {
        tokio::time::sleep(Duration::from_secs(3)).await;
        round += 1;
        let on = ctx.admin.ai_risk();
        let t = now();
        if round % 10 == 1 {
            resolve(t);
        }
        if round % 10 == 6 {
            save_scores_to(SCORES_FILE);
        }
        if round % 100 == 1 {
            if let Ok(r) = http.get(format!("{}/health", url())).send().await {
                if let Ok(v) = r.json::<Value>().await {
                    store().lock().expect("ai store lock").model = Some(v);
                }
            }
        }
        // Coins 30 seconds in: the early read, once (the 2-minute score replaces it).
        if on && ctx.admin.ai_early() {
            let due: Vec<(String, Value)> = {
                let mut s = store().lock().expect("ai store lock");
                let mut out = Vec::new();
                for (m, p) in s.pending.iter_mut() {
                    let Some(f) = p.first_ts else { continue };
                    if p.early_asked || t < f + EARLY + 3 {
                        continue;
                    }
                    p.early_asked = true;
                    let trades: Vec<Value> = p.trades.iter().filter(|x| x["ts"].as_i64().is_some_and(|ts| ts <= f + EARLY)).cloned().collect();
                    if trades.len() >= 3 {
                        out.push((m.clone(), json!({ "trades": trades, "creator": p.creator, "launchpad": p.launchpad })));
                    }
                }
                out
            };
            for (mint, mut body) in due {
                let (card, mc, symbol, name, image) = {
                    let board = ctx.app.board.lock().expect("board lock");
                    let ft = board.tokens.get(&mint);
                    (
                        ft.map(|ft| json!({ "meta": ft.meta, "dev_report": ft.dev_report })),
                        ft.and_then(|f| f.market.as_ref()).and_then(|m| m.mc_usd),
                        ft.map(|f| f.token.symbol.clone()).unwrap_or_default(),
                        ft.map(|f| f.token.name.clone()).unwrap_or_default(),
                        ft.and_then(|f| f.meta.as_ref()).and_then(|m| m.image.clone()),
                    )
                };
                body["card"] = card.unwrap_or(Value::Null);
                let p0 = body["trades"].as_array().and_then(|a| a.last()).map_or(0.0, |l| {
                    let (s, k) = (l["v_sol"].as_f64().unwrap_or(0.0), l["v_tokens"].as_f64().unwrap_or(0.0));
                    if k > 0.0 { s / k } else { 0.0 }
                });
                let Ok(r) = http.post(format!("{}/predict_early", url())).json(&body).send().await else { break };
                if !r.status().is_success() {
                    // 503: no early model trained yet; 422: too few usable trades.
                    if r.status().as_u16() == 503 {
                        break;
                    }
                    continue;
                }
                let Ok(v) = r.json::<Value>().await else { continue };
                let risk = Risk {
                    dump: v["dump"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
                    pump: v["pump"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
                    trades: v["trades"].as_u64().unwrap_or(0) as u32,
                    at: now(),
                    p0,
                    lo: p0,
                    hi: p0,
                    last: p0,
                    resolved: p0 <= 0.0,
                    symbol,
                    mc,
                    name,
                    image,
                    shield: None,
                };
                let mut s = store().lock().expect("ai store lock");
                if s.early.len() >= MAX_SCORES {
                    let t0 = now() - HORIZON - 60;
                    s.early.retain(|_, r| r.at >= t0);
                }
                s.early.insert(mint, risk);
            }
        }
        // Launches old and busy enough: start checking their dev and first buyers, so the
        // facts are in by the time the window closes (saved with the score for training).
        if on && ctx.admin.wallet_scan() {
            let due: Vec<(String, Vec<String>)> = {
                let s = store().lock().expect("ai store lock");
                s.pending
                    .iter()
                    .filter(|(_, p)| !p.wallet_scan && p.first_ts.is_some_and(|f| t >= f + SCAN_AFTER_S))
                    .map(|(m, p)| (m.clone(), launch_wallets(p)))
                    .filter(|(_, ws)| ws.len() > SCAN_MIN_BUYERS)
                    .collect()
            };
            for (mint, wallets) in due {
                if !crate::funders::scan_launch(ctx.app.clone(), mint.clone(), wallets) {
                    break;
                }
                if let Some(p) = store().lock().expect("ai store lock").pending.get_mut(&mint) {
                    p.wallet_scan = true;
                }
            }
        }
        // Coins whose window closed (a few seconds of grace for late trades), and coins
        // that never traded: dropped after 10 minutes.
        let ready: Vec<(String, Pending)> = {
            let mut s = store().lock().expect("ai store lock");
            let done: Vec<String> = s
                .pending
                .iter()
                .filter(|(_, p)| match p.first_ts {
                    Some(f) => t >= f + WINDOW + 5,
                    None => false,
                })
                .map(|(m, _)| m.clone())
                .collect();
            let stale: Vec<String> = s.pending.iter().filter(|(_, p)| p.first_ts.is_none() && p.trades.is_empty()).map(|(m, _)| m.clone()).collect();
            let mut out = Vec::new();
            for m in done {
                if let Some(p) = s.pending.remove(&m) {
                    out.push((m, p));
                }
            }
            drop(s);
            // Never-traded coins: the board drops them; drop them here too when gone.
            // The board is read with the AI store unlocked: the chat holds the board while
            // it reads AI scores, and holding both the other way round froze the gateway
            // (2026-12-04: every thread waited on the other's lock).
            let gone: Vec<String> = {
                let board = ctx.app.board.lock().expect("board lock");
                stale.into_iter().filter(|m| !board.tokens.contains_key(m)).collect()
            };
            if !gone.is_empty() {
                let mut s = store().lock().expect("ai store lock");
                for m in gone {
                    s.pending.remove(&m);
                }
            }
            out
        };
        if !on || ready.is_empty() {
            continue;
        }
        for (mint, p) in ready {
            if p.trades.len() < 3 {
                continue;
            }
            let (card, symbol, mc, name, image) = {
                let board = ctx.app.board.lock().expect("board lock");
                let ft = board.tokens.get(&mint);
                (
                    ft.map(|ft| json!({ "meta": ft.meta, "dev_report": ft.dev_report })),
                    ft.map(|f| f.token.symbol.clone()).unwrap_or_default(),
                    ft.and_then(|f| f.market.as_ref()).and_then(|m| m.mc_usd),
                    ft.map(|f| f.token.name.clone()).unwrap_or_default(),
                    ft.and_then(|f| f.meta.as_ref()).and_then(|m| m.image.clone()),
                )
            };
            // The price the model judged at: the last trade of the window.
            let p0 = p.trades.last().map_or(0.0, |l| {
                let (s, k) = (l["v_sol"].as_f64().unwrap_or(0.0), l["v_tokens"].as_f64().unwrap_or(0.0));
                if k > 0.0 { s / k } else { 0.0 }
            });
            // What was known about its wallets when it was judged, for the next training.
            if p.wallet_scan {
                crate::funders::save_snapshot(&mint, t, crate::funders::snapshot(&launch_wallets(&p)));
            }
            let body = json!({ "trades": p.trades, "creator": p.creator, "launchpad": p.launchpad, "card": card });
            // Its trades keep being collected for the AI's second look (ai_ck.rs).
            crate::ai_ck::follow(&mint, &p.creator, &p.launchpad, p.trades);
            let res = http.post(format!("{}/predict", url())).json(&body).send().await;
            let ok = match res {
                Ok(r) if r.status().is_success() => match r.json::<Value>().await {
                    Ok(v) => {
                        let risk = Risk {
                            dump: v["dump"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
                            pump: v["pump"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
                            trades: v["trades"].as_u64().unwrap_or(0) as u32,
                            at: now(),
                            p0,
                            lo: p0,
                            hi: p0,
                            last: p0,
                            resolved: p0 <= 0.0,
                            symbol,
                            mc,
                            name,
                            image,
                            shield: v.get("shield").filter(|x| x.is_object()).and_then(crate::shield::priced),
                        };
                        let mut s = store().lock().expect("ai store lock");
                        s.scores.insert(mint.clone(), risk);
                        s.order.push_back(mint);
                        while s.order.len() > MAX_SCORES {
                            if let Some(old) = s.order.pop_front() {
                                s.scores.remove(&old);
                            }
                        }
                        true
                    }
                    Err(_) => false,
                },
                // 422: too few usable trades; the service is fine.
                Ok(r) => r.status().as_u16() == 422,
                Err(_) => false,
            };
            store().lock().expect("ai store lock").service_up = ok;
            if !ok {
                if last_warn.is_none_or(|w| w.elapsed() > Duration::from_secs(300)) {
                    tracing::warn!(url = %url(), "AI risk: the AI service did not answer (start ai/serve.py)");
                    last_warn = Some(Instant::now());
                }
                break;
            }
        }
    }
}

/// The AI's score for one coin, if it has one (for the chat's live data).
pub fn score_of(mint: &str) -> Option<Risk> {
    store().lock().expect("ai store lock").scores.get(mint).cloned()
}

/// Where a scored coin is now against its price when scored: (now, lowest, highest) as
/// multiples, 1.0 = unchanged. None when the coin was not priced when scored.
pub fn moves(mint: &str) -> Option<(f64, f64, f64)> {
    let s = store().lock().expect("ai store lock");
    let r = s.scores.get(mint)?;
    (r.p0 > 0.0).then(|| (r.last / r.p0, r.lo / r.p0, r.hi / r.p0))
}

/// Kixo Shield's live record (shield.rs): every 2-minute score of the last `secs` seconds
/// whose hour is over and that had a Shield quote, as (quote, lowest price in the hour as
/// a multiple of the price when scored, mint, symbol, when scored).
pub fn shield_outcomes(secs: i64) -> Vec<(Value, f64, String, String, i64)> {
    let cut = now() - secs;
    let s = store().lock().expect("ai store lock");
    s.outcomes.iter().filter(|o| o.at >= cut).filter_map(|o| o.shield.clone().map(|q| (q, o.low_x, o.mint.clone(), o.symbol.clone(), o.at))).collect()
}

/// Coins scored in the last `secs` seconds, newest first.
pub fn recent(secs: i64) -> Vec<(String, Risk)> {
    let t = now();
    let s = store().lock().expect("ai store lock");
    s.order.iter().rev().filter_map(|m| s.scores.get(m).map(|r| (m.clone(), r.clone()))).take_while(|(_, r)| r.at >= t - secs).collect()
}

/// For the admin's System page: is the AI service answering, and how much has it scored.
pub fn status() -> Value {
    let s = store().lock().expect("ai store lock");
    json!({ "service": s.service_up, "scored": s.scores.len(), "waiting": s.pending.len() })
}

/// Coins whose hour is over: record what really happened.
fn resolve(t: i64) {
    let mut s = store().lock().expect("ai store lock");
    let mut done = Vec::new();
    for (mint, r) in s.scores.iter_mut() {
        if !r.resolved && t >= r.at + HORIZON {
            r.resolved = true;
            done.push(Outcome {
                at: r.at,
                dump: r.dump,
                pump: r.pump,
                dumped: r.lo <= 0.3 * r.p0,
                doubled: r.hi >= 2.0 * r.p0,
                mint: mint.clone(),
                symbol: r.symbol.clone(),
                low_x: r.lo / r.p0,
                high_x: r.hi / r.p0,
                mc_usd: r.mc,
                name: r.name.clone(),
                image: r.image.clone(),
                shield: r.shield.clone(),
            });
        }
    }
    done.sort_by_key(|o| o.at);
    if !done.is_empty() {
        save(&done);
    }
    s.outcomes.extend(done);
    // The early reads' own record (no symbol needed: the daily report joins on the mint).
    let mut early_done = Vec::new();
    for (mint, r) in s.early.iter_mut() {
        if !r.resolved && t >= r.at + HORIZON {
            r.resolved = true;
            early_done.push(Outcome { at: r.at, dump: r.dump, pump: r.pump, dumped: r.lo <= 0.3 * r.p0, doubled: r.hi >= 2.0 * r.p0, mint: mint.clone(), symbol: r.symbol.clone(), low_x: r.lo / r.p0, high_x: r.hi / r.p0, mc_usd: r.mc, name: r.name.clone(), image: r.image.clone(), shield: None });
        }
    }
    let cut = t - HORIZON - 600;
    s.early.retain(|_, r| !r.resolved || r.at >= cut);
    if !early_done.is_empty() {
        early_done.sort_by_key(|o| o.at);
        append_lines(EARLY_OUTCOMES_FILE, &early_done);
        s.early_past.extend(early_done);
    }
    while s.early_past.front().is_some_and(|o| o.at < t - TRACK_SECS) {
        s.early_past.pop_front();
    }
    while s.outcomes.front().is_some_and(|o| o.at < t - TRACK_SECS) {
        s.outcomes.pop_front();
    }
}

/// One JSON line per outcome, each written in one go (with its newline).
fn append_lines(path: &str, new: &[Outcome]) {
    use std::io::Write;
    let _ = std::fs::create_dir_all("data");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let body: String = new.iter().filter_map(|o| serde_json::to_string(o).ok()).map(|l| l + "\n").collect();
        let _ = f.write_all(body.as_bytes());
    }
}

fn save(new: &[Outcome]) {
    use std::io::Write;
    let _ = std::fs::create_dir_all("data");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(OUTCOMES_FILE) {
        for o in new {
            if let Ok(line) = serde_json::to_string(o) {
                let _ = writeln!(f, "{line}");
            }
        }
    }
}

/// At start: the last 48 hours of outcomes back from disk; older lines are dropped.
fn load_outcomes() {
    let Ok(text) = std::fs::read_to_string(OUTCOMES_FILE) else { return };
    let cut = now() - TRACK_SECS;
    let kept: Vec<Outcome> = text.lines().filter_map(|l| serde_json::from_str::<Outcome>(l).ok()).filter(|o| o.at >= cut).collect();
    let body: String = kept.iter().filter_map(|o| serde_json::to_string(o).ok()).map(|l| l + "\n").collect();
    let _ = std::fs::write(OUTCOMES_FILE, body);
    // The early reads' file is only read here (the daily report copies it whole).
    let early: Vec<Outcome> = std::fs::read_to_string(EARLY_OUTCOMES_FILE)
        .map(|t| t.lines().filter_map(|l| serde_json::from_str::<Outcome>(l).ok()).filter(|o| o.at >= cut).collect())
        .unwrap_or_default();
    let mut s = store().lock().expect("ai store lock");
    s.outcomes.extend(kept);
    s.early_past.extend(early);
}

/// A coin's ticker, name and logo link as Kixo AI recorded them with its call (empty when
/// it has none), for replays of coins no longer on the board.
pub fn identity(mint: &str) -> (String, String, Option<String>) {
    let s = store().lock().expect("ai store lock");
    let live = s.scores.get(mint).or_else(|| s.early.get(mint)).map(|r| (r.symbol.clone(), r.name.clone(), r.image.clone()));
    live.or_else(|| s.outcomes.iter().chain(s.early_past.iter()).rev().find(|o| o.mint == mint).map(|o| (o.symbol.clone(), o.name.clone(), o.image.clone())))
        .unwrap_or_default()
}

/// What Kixo AI said about one coin, for replays: the 2-minute score and the 30-second
/// early read, each with when it was given (null when there was none, or it is older
/// than TRACK_SECS). `None` when the AI is switched off.
pub fn calls_for(admin: &crate::admin::AdminState, mint: &str) -> Option<Value> {
    if !admin.ai_risk() {
        return None;
    }
    let s = store().lock().expect("ai store lock");
    let call = |dump: f64, pump: f64, at: i64, trades: Option<u32>| json!({ "dump": dump, "pump": pump, "at": at, "trades": trades });
    let score = s
        .scores
        .get(mint)
        .map(|r| call(r.dump, r.pump, r.at, Some(r.trades)))
        .or_else(|| s.outcomes.iter().rev().find(|o| o.mint == mint).map(|o| call(o.dump, o.pump, o.at, None)));
    let early = if admin.ai_early() {
        s.early.get(mint).map(|r| call(r.dump, r.pump, r.at, Some(r.trades))).or_else(|| s.early_past.iter().rev().find(|o| o.mint == mint).map(|o| call(o.dump, o.pump, o.at, None)))
    } else {
        None
    };
    Some(json!({ "score": score, "early": early, "window_s": WINDOW, "early_window_s": EARLY }))
}

/// One group of the track record: how many coins, and how often they really dumped and doubled.
fn group<'a>(it: impl Iterator<Item = &'a Outcome>) -> Value {
    let (mut n, mut d, mut p) = (0u32, 0u32, 0u32);
    for o in it {
        n += 1;
        d += o.dumped as u32;
        p += o.doubled as u32;
    }
    let rate = |k: u32| if n > 0 { Some(k as f64 / n as f64) } else { None };
    json!({ "coins": n, "dumped": rate(d), "doubled": rate(p) })
}

/// The symbol the AI saw when it scored a coin, if any (for coins no longer on the board).
pub fn symbol_of(mint: &str) -> Option<String> {
    store().lock().expect("ai store lock").scores.get(mint).map(|r| r.symbol.clone()).filter(|s| !s.is_empty())
}

/// The AI's real record over the last 24 hours, by the same four words the app shows
/// (lib/ai-risk.ts verdict): how many coins got each word, and the share (in %, one
/// decimal) that crashed 70%+ or doubled within the hour after.
pub fn record_24h() -> Value {
    let t = now();
    let s = store().lock().expect("ai store lock");
    let o: Vec<&Outcome> = s.outcomes.iter().filter(|o| o.at >= t - 24 * 3600).collect();
    let pct = |v: Value| {
        let r = |k: &str| v[k].as_f64().map(|x| (x * 1000.0).round() / 10.0);
        json!({ "coins": v["coins"], "crashed_pct": r("dumped"), "doubled_pct": r("doubled") })
    };
    json!({
        "all_coins": pct(group(o.iter().copied())),
        "danger": pct(group(o.iter().copied().filter(|o| o.dump >= 0.4))),
        "careful": pct(group(o.iter().copied().filter(|o| o.dump >= 0.2 && o.dump < 0.4))),
        "calm": pct(group(o.iter().copied().filter(|o| o.dump < 0.2 && o.pump < 0.15))),
        "good_odds": pct(group(o.iter().copied().filter(|o| o.dump < 0.2 && o.pump >= 0.15))),
    })
}

/// `GET /ai/overview`: the AI page. Live lists of the newest scores, the track record
/// (scores against what really happened within the hour), and the model's test results.
/// `GET /ai/proofs[?min_mc=<usd>]`: the last TRACK_SECS of Danger calls (2-minute score or
/// 30-second read, crash chance 40%+) whose coin then fell 70% or more within the hour, for
/// proof posts, each with the coin's market cap (USD) when it was called where Kixo still has
/// its chart. Deepest fall first, or biggest coin first with `min_mc` (only coins that big).
/// With the honest totals (every Danger call and how many crashed), so a post never claims
/// more than the record shows.
pub async fn proofs(State(ctx): State<AiCtx>, Query(q): Query<ProofsQuery>) -> Json<Value> {
    if !ctx.admin.ai_risk() {
        return Json(json!({ "on": false }));
    }
    let (rows, calls, crashed) = {
        let s = store().lock().expect("ai store lock");
        let mut seen = std::collections::HashSet::new();
        let mut rows: Vec<(Outcome, &'static str)> = Vec::new();
        let (mut calls, mut crashed) = (0u32, 0u32);
        for (o, kind) in s.outcomes.iter().map(|o| (o, "score")).chain(s.early_past.iter().map(|o| (o, "early"))) {
            if o.dump < 0.4 || o.mint.is_empty() {
                continue;
            }
            if kind == "score" {
                calls += 1;
                crashed += o.dumped as u32;
            }
            if o.dumped && seen.insert(o.mint.clone()) {
                rows.push((o.clone(), kind));
            }
        }
        (rows, calls, crashed)
    };
    // Market cap at the call, from the chart (market cap in SOL) and SOL's price now.
    let sol_usd = ctx.app.board.lock().expect("board lock").sol_usd;
    let mc_at = |mint: &str, at: i64| -> Option<f64> {
        let own = ctx.app.books.lock().expect("books lock").close_at(mint, at);
        Some(own.or_else(|| crate::candle_store::close_at(mint, at))? * sol_usd?)
    };
    let mut list: Vec<(f64, f64, Value)> = rows
        .iter()
        .map(|(o, kind)| {
            let mc = o.mc_usd.or_else(|| mc_at(&o.mint, o.at));
            (o.low_x, mc.unwrap_or(0.0), json!({ "mint": o.mint, "symbol": o.symbol, "name": o.name, "image": o.image, "kind": kind, "at": o.at, "dump": o.dump, "low_x": o.low_x, "high_x": o.high_x, "mc_usd": mc }))
        })
        .collect();
    match q.min_mc {
        Some(min) => {
            list.retain(|x| x.1 >= min);
            list.sort_by(|a, b| b.1.total_cmp(&a.1));
        }
        None => list.sort_by(|a, b| a.0.total_cmp(&b.0)),
    }
    let items: Vec<Value> = list.into_iter().take(60).map(|(_, _, v)| v).collect();
    Json(json!({ "on": true, "window_h": TRACK_SECS / 3600, "danger_calls": calls, "danger_crashed": crashed, "items": items }))
}

#[derive(Deserialize)]
pub struct ProofsQuery {
    min_mc: Option<f64>,
}

pub async fn overview(State(ctx): State<AiCtx>) -> Json<Value> {
    if !ctx.admin.ai_risk() {
        return Json(json!({ "on": false }));
    }
    let t = now();
    let (recent, track, model, service, waiting, scored_1h, calls, hour) = {
        let s = store().lock().expect("ai store lock");
        let recent: Vec<(String, Risk)> = s
            .order
            .iter()
            .rev()
            .filter_map(|m| s.scores.get(m).map(|r| (m.clone(), r.clone())))
            .take_while(|(_, r)| r.at >= t - 1800)
            .collect();
        let o: Vec<Outcome> = s.outcomes.iter().cloned().filter(|o| o.at >= t - 24 * 3600).collect();
        let track = json!({
            "window_h": 24,
            "all": group(o.iter()),
            "high_dump": group(o.iter().filter(|o| o.dump >= 0.4)),
            "low_dump": group(o.iter().filter(|o| o.dump < 0.1)),
            "high_pump": group(o.iter().filter(|o| o.pump >= 0.2)),
        });
        let scored_1h = s.scores.values().filter(|r| r.at >= t - 3600).count();
        let hour: Vec<(String, Risk)> = s.scores.iter().filter(|(_, r)| r.at >= t - 3600).map(|(m, r)| (m.clone(), r.clone())).collect();
        // The AI's recent strong calls and what really happened: high dump risk or good
        // 2x odds, newest first.
        // One line per coin, even if its outcome was recorded twice (a restart).
        let mut listed = std::collections::HashSet::new();
        let calls: Vec<Value> = o
            .iter()
            .rev()
            .filter(|o| o.dump >= 0.4 || o.pump >= 0.2)
            .filter(|o| listed.insert(o.mint.clone()))
            .take(12)
            .map(|o| {
                json!({
                    "mint": o.mint, "symbol": o.symbol, "at": o.at, "dump": o.dump, "pump": o.pump,
                    "dumped": o.dumped, "doubled": o.doubled, "low_x": o.low_x, "high_x": o.high_x,
                })
            })
            .collect();
        (recent, track, s.model.clone(), s.service_up, s.pending.len(), scored_1h, calls, hour)
    };
    // A pick as Discover shows a coin: name, picture and market cap from the live board,
    // else the market board, else the AI's own record (coins leave the radar once quiet),
    // plus where the price is now and its best since the call.
    let card = |m: &str, r: &Risk, board: &crate::Board| {
        let ft = board.tokens.get(m);
        let mk = board.markets.get(m);
        let mc = ft.and_then(|f| f.market.as_ref()).and_then(|x| x.mc_usd).or_else(|| mk.as_ref().and_then(|x| x.mc_usd));
        let x = |v: f64| if r.p0 > 0.0 && v > 0.0 { json!(((v / r.p0) * 1000.0).round() / 1000.0) } else { Value::Null };
        json!({
            "mint": m,
            "symbol": ft.map(|f| f.token.symbol.clone()).filter(|s| !s.is_empty()).or_else(|| mk.as_ref().map(|x| x.symbol.clone())).or_else(|| (!r.symbol.is_empty()).then(|| r.symbol.clone())),
            "name": ft.map(|f| f.token.name.clone()).or_else(|| mk.as_ref().map(|x| x.name.clone())),
            "image": ft.and_then(|f| f.meta.as_ref()).and_then(|x| x.image.clone()).or_else(|| mk.as_ref().and_then(|x| x.image.clone())),
            "mc_usd": mc,
            "holders": ft.and_then(|f| f.market.as_ref()).map(|x| x.holders as u64).or_else(|| mk.as_ref().and_then(|x| x.holders)),
            "launchpad": ft.map(|f| f.token.launchpad.clone()).or_else(|| mk.as_ref().and_then(|x| x.launchpad.clone())),
            "now_x": x(r.last),
            "peak_x": x(r.hi),
            "low_x": x(r.lo),
            "dump": r.dump,
            "pump": r.pump,
            "at": r.at,
        })
    };
    let (riskiest, best, latest) = {
        let board = ctx.app.board.lock().expect("board lock");
        let mut by_dump: Vec<&(String, Risk)> = recent.iter().filter(|(_, r)| r.dump >= 0.2).collect();
        by_dump.sort_by(|a, b| b.1.dump.total_cmp(&a.1.dump));
        let alive = |r: &Risk| r.p0 <= 0.0 || (r.last / r.p0 >= 0.5 && (r.hi <= 0.0 || r.last / r.hi >= 0.4));
        let polite = |m: &str| board.tokens.get(m).map_or(true, |t| !crate::ai_chat::crude(&t.token.symbol, &t.token.name));
        let mut by_pump: Vec<&(String, Risk)> = recent.iter().filter(|(m, r)| r.dump < 0.2 && alive(r) && polite(m)).collect();
        by_pump.sort_by(|a, b| b.1.pump.total_cmp(&a.1.pump));
        // Every coin the AI scored in the last 30 minutes, newest first: the live feed on
        // the AI page, so it shows the AI at work and not only its few strongest calls.
        // Coins already dead by the call (under $1K) say nothing about the AI and only crowd it.
        let latest = recent
            .iter()
            .filter(|(m, _)| polite(m))
            .map(|(m, r)| card(m, r, &board))
            .filter(|c| c["mc_usd"].as_f64().is_none_or(|mc| mc >= 1_000.0))
            .take(LATEST_N)
            .collect::<Vec<_>>();
        (
            by_dump.iter().take(12).map(|(m, r)| card(m, r, &board)).collect::<Vec<_>>(),
            by_pump.iter().take(12).map(|(m, r)| card(m, r, &board)).collect::<Vec<_>>(),
            latest,
        )
    };
    // The AI's second look (ai_ck.rs): coins it picked at 5, 15 or 30 minutes, with the
    // plain reasons and where the price is against the pick.
    let (worth, ck_record, strong) = {
        let board = ctx.app.board.lock().expect("board lock");
        let (picks, record) = crate::ai_ck::picks(&board, t);
        let first = hour.iter().map(|(m, r)| (m.as_str(), r)).collect::<HashMap<_, _>>();
        let w: Vec<Value> = picks
            .iter()
            .take(8)
            .map(|(m, l)| {
                let r0 = first.get(m.as_str());
                let as_risk = Risk { dump: r0.map_or(0.0, |r| r.dump), pump: r0.map_or(0.0, |r| r.pump), trades: 0, at: l.at, p0: l.p0, lo: l.lo, hi: l.hi, last: l.last, resolved: l.resolved, symbol: l.symbol.clone(), mc: None, name: String::new(), image: None, shield: None };
                let mut c = card(m, &as_risk, &board);
                let mut why = vec![format!("Re-checked at {} min: {:.0}% chance of +50% before -25%", l.ck / 60, l.win * 100.0)];
                why.push(format!("{} wallets hold it", l.holders));
                why.push(format!("{:.0}% of the first buyers still hold", l.early_still * 100.0));
                why.push(if l.dev_sold_frac <= 0.0 { "Dev has not sold".to_string() } else if l.dev_sold_frac >= 0.99 { "Dev sold out".to_string() } else { format!("Dev sold {:.0}% of its buy", l.dev_sold_frac * 100.0) });
                why.push(format!("Top 10 hold {:.0}% of what wallets hold", l.top10_held * 100.0));
                if l.hit == Some(true) {
                    why.insert(0, "Already reached +50% since the pick".to_string());
                }
                c["why"] = json!(why);
                c["ck"] = json!(l.ck);
                c["win"] = json!(l.win);
                c["crash"] = json!(l.crash);
                c["hit"] = json!(l.hit);
                c
            })
            .collect();
        (w, record, crate::ai_chat::established(&board))
    };
    Json(json!({
        "on": true,
        "service": service,
        "worth": worth,
        "strong": strong,
        "ck_record": ck_record,
        "window_s": WINDOW,
        "horizon_s": HORIZON,
        "scored_30m": recent.len(),
        "scored_1h": scored_1h,
        "waiting": waiting,
        "riskiest": riskiest,
        "best": best,
        "latest": latest,
        "track": track,
        "calls": calls,
        "model": model.map(|m| json!({ "trained": m["trained"], "coins": m["coins"], "targets": m["targets"], "backtest": m["backtest"], "strategy": m["strategy"], "checkpoint": m["checkpoint"] })),
    }))
}

#[derive(Deserialize)]
pub struct RiskQuery {
    mints: Option<String>,
}

#[derive(serde::Deserialize)]
pub struct MarketQuery {
    mint: String,
}

/// `GET /ai/market?mint=`: Kixo AI's next-hour chances for an established coin on the
/// market board (ai/train_market.py, served by ai/serve.py /market): reaching +10% / +20%,
/// falling to -10% / -20%, and ending the hour higher, with the model's test results.
/// Built from the coin's market row and its last 30 minutes of prices; cached a minute.
pub async fn market(State(ctx): State<AiCtx>, Query(q): Query<MarketQuery>) -> Json<Value> {
    static CACHE: std::sync::OnceLock<Mutex<HashMap<String, (Instant, Value)>>> = std::sync::OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if !ctx.admin.ai_risk() || !crate::account::is_solana_address(&q.mint) {
        return Json(Value::Null);
    }
    // 15 s: the next-minute chances (train_market_short.py) move with the price.
    if let Some((at, v)) = cache.lock().expect("market ai cache").get(&q.mint) {
        if at.elapsed() < Duration::from_secs(15) {
            return Json(v.clone());
        }
    }
    let body = {
        let board = ctx.app.board.lock().expect("board lock");
        let Some(m) = board.markets.get(&q.mint) else { return Json(Value::Null) };
        let series: Vec<(i64, f64)> = board.sparks.get(&q.mint).map(|s| s.iter().copied().collect()).unwrap_or_default();
        json!({ "market": m, "series": series })
    };
    let res = ctx.app.http.post(format!("{}/market", url())).timeout(Duration::from_secs(5)).json(&body).send().await;
    let v = match res {
        Ok(r) if r.status().is_success() => r.json::<Value>().await.unwrap_or(Value::Null),
        _ => Value::Null,
    };
    if v.is_null() {
        return Json(Value::Null);
    }
    let health = ctx.app.http.get(format!("{}/market/health", url())).timeout(Duration::from_secs(3)).send().await;
    let tested = match health {
        Ok(r) if r.status().is_success() => r.json::<Value>().await.ok().map(|h| json!({ "targets": h["targets"], "backtest": h["backtest"], "trained": h["trained"] })).unwrap_or(Value::Null),
        _ => Value::Null,
    };
    let out = json!({ "chances": v, "tested": tested });
    let mut c = cache.lock().expect("market ai cache");
    if c.len() > 2_000 {
        c.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
    }
    c.insert(q.mint.clone(), (Instant::now(), out.clone()));
    Json(out)
}

#[derive(serde::Deserialize)]
pub struct SimilarQuery {
    dump: f64,
    pump: f64,
}

/// Past coins compared with a coin's AI scores.
const SIMILAR_N: usize = 150;

/// A rough, cautious result of buying a coin when Kixo AI scored it and holding up to an
/// hour: a crash of 70%+ counts as the stop loss (-40%) even if it rose first, else a rise
/// of 50% counts as the take profit (+50%), else nothing; minus 2% costs (1% each side).
/// The Kixo Buy Score is the average of this over the closest past coins (web: buyScore).
/// Tested without look-ahead on 7,132 coins (ai/buy_score_test.py, 2026-11-21): coins whose
/// past neighbours averaged +2% or more really averaged +5.7% a trade (1% crashed); those
/// under -10% averaged -17.9% (60% crashed).
fn trade_result(o: &Outcome) -> f64 {
    let r = if o.dumped {
        -0.40
    } else if o.high_x >= 1.5 {
        0.50
    } else {
        0.0
    };
    r - 0.02
}

/// What happened to the past coins whose AI scores were closest to `dump` and `pump`: how
/// many, the share that crashed 70%+ or doubled within the hour, and their typical lowest
/// and highest price in that hour as multiples of the price when scored. Also the same for
/// every coin, to compare. `None` when too few outcomes are known yet.
fn similar_stats(outcomes: &[&Outcome], dump: f64, pump: f64) -> Option<Value> {
    let known: Vec<&&Outcome> = outcomes.iter().filter(|o| o.low_x > 0.0 && o.high_x > 0.0).collect();
    if known.len() < SIMILAR_N {
        return None;
    }
    // Distance on square roots: small chances (1% vs 3%) stay apart, large ones close.
    let d = |o: &Outcome| (o.dump.sqrt() - dump.sqrt()).powi(2) + (o.pump.sqrt() - pump.sqrt()).powi(2);
    let mut near: Vec<&&Outcome> = known.clone();
    near.sort_by(|a, b| d(a).total_cmp(&d(b)));
    near.truncate(SIMILAR_N);
    let stats = |set: &[&&Outcome]| {
        let n = set.len() as f64;
        let mut low: Vec<f64> = set.iter().map(|o| o.low_x).collect();
        let mut high: Vec<f64> = set.iter().map(|o| o.high_x).collect();
        low.sort_by(f64::total_cmp);
        high.sort_by(f64::total_cmp);
        let q = |v: &[f64], p: f64| (v[((v.len() - 1) as f64 * p).round() as usize] * 1000.0).round() / 1000.0;
        json!({
            "coins": set.len(),
            "crashed": ((set.iter().filter(|o| o.dumped).count() as f64 / n) * 1000.0).round() / 1000.0,
            // Rose 50%+ within the hour without crashing.
            "good_buy": ((set.iter().filter(|o| !o.dumped && o.high_x >= 1.5).count() as f64 / n) * 1000.0).round() / 1000.0,
            "trade": ((set.iter().map(|o| trade_result(o)).sum::<f64>() / n) * 1000.0).round() / 1000.0,
            "doubled": ((set.iter().filter(|o| o.doubled).count() as f64 / n) * 1000.0).round() / 1000.0,
            "low_x": q(&low, 0.5),
            "high_x": q(&high, 0.5),
            "high_x_p75": q(&high, 0.75),
            "low_x_p25": q(&low, 0.25),
        })
    };
    Some(json!({ "similar": stats(&near), "all": stats(&known) }))
}

/// `GET /ai/similar?dump=&pump=`: `similar_stats` over the last two days.
pub async fn similar(State(ctx): State<AiCtx>, Query(q): Query<SimilarQuery>) -> Json<Value> {
    if !ctx.admin.ai_risk() || !q.dump.is_finite() || !q.pump.is_finite() {
        return Json(Value::Null);
    }
    let s = store().lock().expect("ai store lock");
    let o: Vec<&Outcome> = s.outcomes.iter().collect();
    Json(similar_stats(&o, q.dump.clamp(0.0, 1.0), q.pump.clamp(0.0, 1.0)).unwrap_or(Value::Null))
}

/// `GET /ai/risk?mints=a,b` -> `{ on, service, risk: { mint: {dump, pump, trades, at} } }`.
pub async fn get_risk(State(ctx): State<AiCtx>, Query(q): Query<RiskQuery>) -> Json<Value> {
    if !ctx.admin.ai_risk() {
        return Json(json!({ "on": false, "risk": {} }));
    }
    let s = store().lock().expect("ai store lock");
    let risk: HashMap<&str, &Risk> = q
        .mints
        .as_deref()
        .unwrap_or("")
        .split(',')
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .take(200)
        .filter_map(|m| s.scores.get(m).map(|r| (m, r)))
        .collect();
    let waiting = q.mints.as_deref().unwrap_or("").split(',').map(str::trim).filter(|m| s.pending.contains_key(*m)).count();
    // Early reads (30 s) only for coins still waiting for their 2-minute score.
    let early: HashMap<&str, Value> = if ctx.admin.ai_early() {
        q.mints
            .as_deref()
            .unwrap_or("")
            .split(',')
            .map(str::trim)
            .filter(|m| !m.is_empty() && !s.scores.contains_key(*m))
            .take(200)
            .filter_map(|m| s.early.get(m).map(|r| (m, json!({ "dump": r.dump, "pump": r.pump, "trades": r.trades, "at": r.at }))))
            .collect()
    } else {
        HashMap::new()
    };
    Json(json!({ "on": true, "service": s.service_up, "window_s": WINDOW, "early_window_s": EARLY, "risk": risk, "early": early, "waiting": waiting }))
}

#[cfg(test)]
mod similar_tests {
    use super::*;

    fn o(dump: f64, pump: f64, dumped: bool, low_x: f64, high_x: f64) -> Outcome {
        Outcome { at: 0, dump, pump, dumped, doubled: high_x >= 2.0, mint: String::new(), symbol: String::new(), low_x, high_x, mc_usd: None, name: String::new(), image: None, shield: None }
    }

    #[test]
    fn neighbours_of_a_danger_score_are_the_danger_coins() {
        let mut v: Vec<Outcome> = (0..300).map(|_| o(0.02, 0.01, false, 0.9, 1.1)).collect();
        v.extend((0..200).map(|_| o(0.8, 0.3, true, 0.2, 1.5)));
        let refs: Vec<&Outcome> = v.iter().collect();
        let r = similar_stats(&refs, 0.75, 0.3).unwrap();
        assert_eq!(r["similar"]["coins"], 150);
        assert_eq!(r["similar"]["crashed"], 1.0);
        assert_eq!(r["similar"]["low_x"], 0.2);
        assert_eq!(r["similar"]["trade"], -0.42, "every neighbour crashed: stop loss and costs");
        assert_eq!(r["all"]["coins"], 500);
        assert!(similar_stats(&refs[..100], 0.5, 0.5).is_none(), "too few outcomes");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scores_survive_a_restart() {
        let path = std::env::temp_dir().join(format!("kixo_ai_scores_{}.json", std::process::id())).to_string_lossy().to_string();
        let (fresh, old) = ("RestoreTestFresh11111111111111111111", "RestoreTestOld111111111111111111111");
        let t = now();
        {
            let mut s = store().lock().unwrap();
            for (m, at) in [(fresh, t - 60), (old, t - KEEP_SCORES_SECS - 60)] {
                s.scores.insert(m.into(), Risk { dump: 0.81, pump: 0.06, trades: 40, at, p0: 1e-7, lo: 5e-8, hi: 1.2e-7, last: 1e-7, resolved: false, symbol: "ZAP".into(), mc: None, name: String::new(), image: None, shield: None });
            }
        }
        assert!(save_scores_to(&path) >= 1);
        {
            let mut s = store().lock().unwrap();
            s.scores.remove(fresh);
            s.scores.remove(old);
        }
        assert!(load_scores_from(&path) >= 1);
        let r = score_of(fresh).expect("the fresh score is back");
        assert_eq!((r.dump, r.pump, r.trades, r.at), (0.81, 0.06, 40, t - 60));
        assert_eq!((r.p0, r.lo, r.hi, r.symbol.as_str()), (1e-7, 5e-8, 1.2e-7, "ZAP"), "the hour being tracked continues");
        assert!(score_of(old).is_none(), "scores older than two hours are not kept");
        let _ = std::fs::remove_file(&path);
    }

    fn tok(mint: &str) -> NewToken {
        NewToken {
            signature: "s".into(),
            name: "n".into(),
            symbol: "S".into(),
            uri: String::new(),
            mint: mint.into(),
            bonding_curve: String::new(),
            creator: "dev".into(),
            timestamp: 1000,
            reserves: None,
            standard: monexa_ingest::pumpfun::TokenStandard::Spl,
            quote_mint: None,
            launchpad: "pump.fun".into(),
        }
    }

    fn tr(mint: &str, ts: i64) -> Trade {
        Trade {
            mint: mint.into(),
            sol_amount: 1_000_000_000,
            token_amount: 1,
            is_buy: true,
            user: "w".into(),
            timestamp: ts,
            virtual_sol_reserves: 30_000_000_000,
            virtual_token_reserves: 1_000_000_000_000_000,
            real_token_reserves: 0,
        }
    }

    #[test]
    fn keeps_only_the_first_two_minutes_of_launched_coins() {
        coin(&tok("aiA"));
        trade(&tr("aiA", 1000), Some(1));
        trade(&tr("aiA", 1100), Some(2));
        trade(&tr("aiA", 1121), Some(3)); // past the window
        trade(&tr("aiB", 1000), Some(1)); // never seen launching
        let s = store().lock().unwrap();
        assert_eq!(s.pending["aiA"].trades.len(), 2);
        assert!(!s.pending.contains_key("aiB"));
    }

    #[test]
    fn launch_wallets_are_the_dev_then_first_buyers_once_each() {
        let t = |side: &str, w: &str| json!({ "side": side, "wallet": w });
        let p = Pending {
            creator: "DEV".into(),
            launchpad: String::new(),
            first_ts: Some(0),
            trades: vec![t("buy", "DEV"), t("buy", "A"), t("sell", "S"), t("buy", "B"), t("buy", "A"), t("buy", "")],
            wallet_scan: false,
            early_asked: false,
        };
        assert_eq!(launch_wallets(&p), ["DEV", "A", "B"]);
    }
}

/* ---------------- Sniper rules on the last 24 hours (ai/backtest.py) ---------------- */

/// One test at a time across the gateway (each walks a day of launches), and one every
/// five seconds per visitor.
fn backtest_gate() -> &'static (tokio::sync::Semaphore, std::sync::Mutex<std::collections::HashMap<std::net::IpAddr, Instant>>) {
    static G: std::sync::OnceLock<(tokio::sync::Semaphore, std::sync::Mutex<std::collections::HashMap<std::net::IpAddr, Instant>>)> = std::sync::OnceLock::new();
    G.get_or_init(|| (tokio::sync::Semaphore::new(1), std::sync::Mutex::new(std::collections::HashMap::new())))
}

/// `POST /sniper/backtest`: a sniper rule run on yesterday's real launches.
pub async fn backtest(
    State(c): State<AiCtx>,
    axum::extract::ConnectInfo(addr): axum::extract::ConnectInfo<std::net::SocketAddr>,
    Json(rule): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (axum::http::StatusCode, String)> {
    use axum::http::StatusCode;
    if !c.admin.sniper_backtest() {
        return Err((StatusCode::SERVICE_UNAVAILABLE, "The sniper test is switched off right now".into()));
    }
    {
        let mut seen = backtest_gate().1.lock().expect("backtest lock");
        if seen.get(&addr.ip()).is_some_and(|t| t.elapsed() < Duration::from_secs(5)) {
            return Err((StatusCode::TOO_MANY_REQUESTS, "One test every few seconds".into()));
        }
        if seen.len() > 5_000 {
            seen.clear();
        }
        seen.insert(addr.ip(), Instant::now());
    }
    let _permit = tokio::time::timeout(Duration::from_secs(20), backtest_gate().0.acquire())
        .await
        .map_err(|_| (StatusCode::SERVICE_UNAVAILABLE, "Busy with another test. Try again in a moment".to_string()))?
        .map_err(|_| (StatusCode::SERVICE_UNAVAILABLE, "Busy".to_string()))?;
    let res = c
        .app
        .http
        .post(format!("{}/backtest", url()))
        .json(&rule)
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|_| (StatusCode::SERVICE_UNAVAILABLE, "The AI service is not running. Start Kixo with kixo-start".to_string()))?;
    let v: serde_json::Value = res.json().await.map_err(|_| (StatusCode::BAD_GATEWAY, "Bad answer from the AI service".to_string()))?;
    Ok(Json(v))
}

/// `POST /ai/scalp`: the next 1, 2 and 5 minutes of a coin from the trade page's live book
/// (ai/scalp.py, served by the AI service). The body goes through as it is.
pub async fn scalp(State(ctx): State<AiCtx>, body: axum::body::Bytes) -> axum::response::Response {
    use axum::response::IntoResponse;
    if !ctx.admin.ai_risk() {
        return (axum::http::StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "Kixo AI is off" }))).into_response();
    }
    if body.is_empty() || body.len() > 512 * 1024 {
        return (axum::http::StatusCode::BAD_REQUEST, "bad body").into_response();
    }
    let res = ctx
        .app
        .http
        .post(format!("{}/scalp", url()))
        .header(axum::http::header::CONTENT_TYPE, "application/json")
        .body(body)
        .timeout(Duration::from_secs(4))
        .send()
        .await;
    match res {
        Ok(r) => {
            let status = axum::http::StatusCode::from_u16(r.status().as_u16()).unwrap_or(axum::http::StatusCode::BAD_GATEWAY);
            let v = r.json::<Value>().await.unwrap_or(Value::Null);
            (status, Json(v)).into_response()
        }
        Err(_) => (axum::http::StatusCode::BAD_GATEWAY, Json(json!({ "error": "the AI service is not answering" }))).into_response(),
    }
}
