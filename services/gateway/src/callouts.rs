//! Kixo Callouts (migration 0023): a trader calls a coin, the people who follow them hear
//! about it at once (alerts.rs channels and the site), and Kixo keeps the score of every
//! call from the live market, so a record cannot be dressed up.
//!
//! What makes a call trustworthy here:
//! - The entry is the live market cap when the call is made, never one the caller types.
//! - For OPEN_FOR after the call, the gateway follows the coin: highest and lowest since,
//!   when it first doubled and when it first halved, the market cap after 1 h and 24 h,
//!   and whether the caller's own plan (target, stop) was reached first.
//! - It notes whether the caller held the coin when calling, and when they sold it after
//!   (Kixo demo account): a call followed by the caller selling within the hour is marked.
//! - What Kixo AI said about the coin at that moment is kept with the call.
//! - Calls cannot be deleted by the caller; the admin may hide one.
//!
//! Who may call: a public trader profile with at least MIN_TRADES trades, one call every
//! COOLDOWN, the same coin once a day. The admin switch "callouts" turns it all off.
//!
//! Routes: POST /callouts, GET /callouts (feed), GET /callouts/coin/{mint},
//! GET /callouts/leaders, GET /callouts/me, GET /callouts/u/{handle},
//! POST /admin/callouts/{id}/hide.

use crate::{account::AccountState, alerts::AlertsCtx};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};

type ApiErr = (StatusCode, String);

/// One call every 6 hours per trader.
pub const COOLDOWN: i64 = 6 * 3600;
/// The same coin once a day per trader.
const SAME_COIN: i64 = 24 * 3600;
/// How long a call is followed and scored.
pub const OPEN_FOR: i64 = 7 * 86_400;
/// Trades a profile needs before it may call (Kixo demo account).
const MIN_TRADES: usize = 5;
/// Selling within this long after calling marks the call.
pub const SOLD_SOON: i64 = 3600;
/// Kixo AI's fall chance at or above which a coin counts as Danger (as on the site).
const DANGER: f64 = 0.4;
/// The live market cap is read this often for open calls.
const TICK: Duration = Duration::from_secs(10);
/// An open call's last market cap is saved at most this often (big moments at once).
const SAVE_EVERY: i64 = 60;

#[derive(Clone)]
pub struct CallCtx {
    pub acct: Arc<AccountState>,
    pub admin: Arc<crate::admin::AdminState>,
    pub app: Arc<crate::AppState>,
    pub alerts: AlertsCtx,
}

fn now() -> i64 {
    crate::now_unix()
}

fn num(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok())).filter(|x: &f64| x.is_finite())
}

fn ts(v: &Value) -> Option<i64> {
    v.as_str().map(crate::ops::parse_ts).filter(|t| *t > 0)
}

fn iso(t: Option<i64>) -> Value {
    t.map_or(Value::Null, |t| json!(crate::account::chrono_iso(t)))
}

fn on(c: &CallCtx) -> Result<(), ApiErr> {
    if c.admin.callouts() {
        Ok(())
    } else {
        Err((StatusCode::SERVICE_UNAVAILABLE, "Callouts are switched off right now".into()))
    }
}

/* ---------------- Scoring one call ---------------- */

/// An open call as the scorer follows it (times in unix seconds).
#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    pub id: i64,
    pub user: String,
    pub mint: String,
    pub created: i64,
    pub entry: f64,
    pub target_x: Option<f64>,
    pub stop_pct: Option<f64>,
    pub peak: f64,
    pub peak_at: i64,
    pub low: f64,
    pub last: f64,
    pub last_at: i64,
    pub x2_at: Option<i64>,
    pub half_at: Option<i64>,
    pub mc_1h: Option<f64>,
    pub mc_24h: Option<f64>,
    pub target_at: Option<i64>,
    pub stop_at: Option<i64>,
    pub sold_at: Option<i64>,
    pub saved_at: i64,
}

impl Track {
    fn from_row(r: &Value) -> Option<Track> {
        let entry = num(&r["entry_mc"]).filter(|e| *e > 0.0)?;
        let created = ts(&r["created_at"])?;
        Some(Track {
            id: r["id"].as_i64()?,
            user: r["user_id"].as_str()?.to_string(),
            mint: r["mint"].as_str()?.to_string(),
            created,
            entry,
            target_x: num(&r["target_x"]),
            stop_pct: num(&r["stop_pct"]),
            peak: num(&r["peak_mc"]).unwrap_or(entry),
            peak_at: ts(&r["peak_at"]).unwrap_or(created),
            low: num(&r["low_mc"]).unwrap_or(entry),
            last: num(&r["last_mc"]).unwrap_or(entry),
            last_at: ts(&r["last_at"]).unwrap_or(created),
            x2_at: ts(&r["x2_at"]),
            half_at: ts(&r["half_at"]),
            mc_1h: num(&r["mc_1h"]),
            mc_24h: num(&r["mc_24h"]),
            target_at: ts(&r["target_at"]),
            stop_at: ts(&r["stop_at"]),
            sold_at: ts(&r["caller_sold_at"]),
            saved_at: now(),
        })
    }

    /// Takes in a market cap seen at `at`. Returns true when something worth saving at
    /// once changed (a new high or low, a milestone, the plan).
    pub fn step(&mut self, mc: f64, at: i64) -> bool {
        if !(mc > 0.0 && mc.is_finite()) {
            return false;
        }
        let mut big = false;
        self.last = mc;
        self.last_at = at;
        if mc > self.peak {
            // Small new highs are saved with the minute's save, not one by one.
            big |= mc > self.peak * 1.05;
            self.peak = mc;
            self.peak_at = at;
        }
        if mc < self.low {
            big |= mc < self.low * 0.95;
            self.low = mc;
        }
        if self.x2_at.is_none() && mc >= self.entry * 2.0 {
            self.x2_at = Some(at);
            big = true;
        }
        if self.half_at.is_none() && mc <= self.entry * 0.5 {
            self.half_at = Some(at);
            big = true;
        }
        if self.mc_1h.is_none() && at - self.created >= 3600 {
            self.mc_1h = Some(mc);
            big = true;
        }
        if self.mc_24h.is_none() && at - self.created >= 86_400 {
            self.mc_24h = Some(mc);
            big = true;
        }
        if self.target_at.is_none() && self.stop_at.is_none() {
            if self.target_x.is_some_and(|t| mc >= self.entry * t) {
                self.target_at = Some(at);
                big = true;
            } else if self.stop_pct.is_some_and(|s| mc <= self.entry * (1.0 - s / 100.0)) {
                self.stop_at = Some(at);
                big = true;
            }
        }
        big
    }

    fn patch(&self, closed: bool) -> Value {
        json!({
            "peak_mc": self.peak, "peak_at": iso(Some(self.peak_at)), "low_mc": self.low,
            "last_mc": self.last, "last_at": iso(Some(self.last_at)),
            "x2_at": iso(self.x2_at), "half_at": iso(self.half_at),
            "mc_1h": self.mc_1h, "mc_24h": self.mc_24h,
            "target_at": iso(self.target_at), "stop_at": iso(self.stop_at),
            "caller_sold_at": iso(self.sold_at), "closed": closed,
        })
    }
}

/* ---------------- A caller's record ---------------- */

/// What a call came to, for the record (from a stored row, or a live track).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Outcome {
    pub created: i64,
    pub peak_x: f64,
    /// Doubled before it halved.
    pub hit: bool,
    /// Halved before it doubled.
    pub rug: bool,
    pub x_24h: Option<f64>,
    /// The caller sold within SOLD_SOON of calling.
    pub sold_soon: bool,
}

fn outcome(r: &Value) -> Option<Outcome> {
    let entry = num(&r["entry_mc"]).filter(|e| *e > 0.0)?;
    let created = ts(&r["created_at"])?;
    let (x2, half) = (ts(&r["x2_at"]), ts(&r["half_at"]));
    Some(Outcome {
        created,
        peak_x: num(&r["peak_mc"]).unwrap_or(entry) / entry,
        hit: x2.is_some_and(|a| half.is_none_or(|b| a <= b)),
        rug: half.is_some_and(|b| x2.is_none_or(|a| b < a)),
        x_24h: num(&r["mc_24h"]).map(|m| m / entry),
        sold_soon: ts(&r["caller_sold_at"]).is_some_and(|s| s - created <= SOLD_SOON),
    })
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 })
}

/// A caller's record over some calls, with the Kixo Caller Score (0 to 100).
///
/// The score weighs how often a call doubled before halving (50%), how far the typical
/// call went (30%, a 10x median is full marks) and how rarely calls halved first (20%).
/// Every part starts from a careful guess that many calls outweigh, so one lucky call
/// does not top the board, and selling right after calling takes points off.
pub fn record(calls: &[Outcome]) -> Value {
    let n = calls.len();
    let hits = calls.iter().filter(|c| c.hit).count();
    let rugs = calls.iter().filter(|c| c.rug).count();
    let sold = calls.iter().filter(|c| c.sold_soon).count();
    let peak = median(calls.iter().map(|c| c.peak_x).collect());
    let x24 = median(calls.iter().filter_map(|c| c.x_24h).collect());
    let nf = n as f64;
    let hit_s = (hits as f64 + 1.0) / (nf + 3.0);
    let rug_s = (rugs as f64 + 1.0) / (nf + 3.0);
    // The typical peak counts in full only over many calls, like the rates above.
    let peak_s = peak.map_or(0.0, |p| (p.max(1.0).ln() / 10f64.ln()).clamp(0.0, 1.0)) * nf / (nf + 3.0);
    let sold_share = if n > 0 { sold as f64 / nf } else { 0.0 };
    let score = (100.0 * (0.5 * hit_s + 0.3 * peak_s + 0.2 * (1.0 - rug_s)) - 25.0 * sold_share).clamp(0.0, 100.0);
    json!({
        "calls": n,
        "hits": hits,
        "hit_rate": if n > 0 { Some(hits as f64 / nf) } else { None },
        "halved": rugs,
        "median_peak_x": peak,
        "median_x_24h": x24,
        "sold_soon": sold,
        "score": score.round(),
        "best_x": calls.iter().map(|c| c.peak_x).fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.max(x)))),
    })
}

/* ---------------- The scorer ---------------- */

fn open() -> &'static Mutex<HashMap<i64, Track>> {
    static M: OnceLock<Mutex<HashMap<i64, Track>>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The coin's picture: from its metadata on Kixo's engine, else the market board.
pub(crate) fn image_of(c: &CallCtx, mint: &str) -> Option<String> {
    let b = c.app.board.lock().expect("board lock");
    b.tokens.get(mint).and_then(|t| t.meta.as_ref()).and_then(|m| m.image.clone()).or_else(|| b.markets.get(mint).and_then(|m| m.image))
}

/// The live market cap of a coin: Kixo's own engine first, then the market board.
fn live_mc(c: &CallCtx, mint: &str) -> Option<f64> {
    crate::alerts::mc_of(&c.app, mint).filter(|m| *m > 0.0 && m.is_finite())
}

async fn load_open(c: &CallCtx) -> bool {
    let from = crate::account::chrono_iso(now() - OPEN_FOR);
    match c.acct.rest(reqwest::Method::GET, &format!("callouts?closed=eq.false&created_at=gte.{from}&select=*&limit=5000"), None).await {
        Ok(v) => {
            let mut m = open().lock().expect("callouts lock");
            for t in v.as_array().into_iter().flatten().filter_map(Track::from_row) {
                m.entry(t.id).or_insert(t);
            }
            true
        }
        Err(_) => false,
    }
}

/// Follows every open call: live market caps every TICK, the caller's sells every minute,
/// saves, and closes calls after OPEN_FOR.
pub async fn run(c: CallCtx) {
    let mut loaded = false;
    let mut sells_at = 0;
    loop {
        tokio::time::sleep(TICK).await;
        if !c.admin.callouts() {
            continue;
        }
        if !loaded {
            loaded = load_open(&c).await;
            if !loaded {
                continue;
            }
            // Calls that ran past OPEN_FOR while the gateway was off get closed.
            let old = crate::account::chrono_iso(now() - OPEN_FOR);
            let _ = c.acct.rest(reqwest::Method::PATCH, &format!("callouts?closed=eq.false&created_at=lt.{old}"), Some(json!({ "closed": true }))).await;
        }
        let t = now();
        let mints: HashSet<String> = open().lock().expect("callouts lock").values().map(|o| o.mint.clone()).collect();
        let prices: HashMap<String, f64> = mints.into_iter().filter_map(|m| live_mc(&c, &m).map(|p| (m, p))).collect();
        let mut save: Vec<(i64, Value)> = Vec::new();
        {
            let mut m = open().lock().expect("callouts lock");
            let mut done = Vec::new();
            for o in m.values_mut() {
                let big = prices.get(&o.mint).is_some_and(|p| o.step(*p, t));
                let closing = t - o.created >= OPEN_FOR;
                if closing && o.mc_24h.is_none() {
                    o.mc_24h = Some(o.last);
                }
                if big || closing || t - o.saved_at >= SAVE_EVERY {
                    o.saved_at = t;
                    save.push((o.id, o.patch(closing)));
                }
                if closing {
                    done.push(o.id);
                }
            }
            for id in done {
                m.remove(&id);
            }
        }
        if t - sells_at >= 60 {
            sells_at = t;
            for (id, p) in caller_sells(&c).await {
                save.push((id, p));
            }
        }
        for (id, body) in save {
            // No row back: the call is gone (its account was deleted), so stop following it.
            if let Ok(Value::Array(rows)) = c.acct.rest(reqwest::Method::PATCH, &format!("callouts?id=eq.{id}"), Some(body)).await {
                if rows.is_empty() {
                    open().lock().expect("callouts lock").remove(&id);
                }
            }
        }
    }
}

/// Open calls whose caller has sold the coin since calling (first sell, demo account).
async fn caller_sells(c: &CallCtx) -> Vec<(i64, Value)> {
    let waiting: Vec<(i64, String, String, i64)> = open().lock().expect("callouts lock").values().filter(|o| o.sold_at.is_none()).map(|o| (o.id, o.user.clone(), o.mint.clone(), o.created)).collect();
    if waiting.is_empty() {
        return vec![];
    }
    let users: HashSet<&str> = waiting.iter().map(|w| w.1.as_str()).collect();
    let oldest = waiting.iter().map(|w| w.3).min().unwrap_or(0);
    let path = format!(
        "demo_trades?side=eq.sell&user_id=in.({})&ts=gte.{}&select=user_id,mint,ts&order=ts.asc&limit=5000",
        users.into_iter().collect::<Vec<_>>().join(","),
        crate::account::chrono_iso(oldest)
    );
    let Ok(v) = c.acct.rest(reqwest::Method::GET, &path, None).await else { return vec![] };
    let rows = v.as_array().cloned().unwrap_or_default();
    let mut out = Vec::new();
    let mut m = open().lock().expect("callouts lock");
    for (id, user, mint, created) in waiting {
        let first = rows.iter().filter(|r| r["user_id"].as_str() == Some(&user) && r["mint"].as_str() == Some(&mint)).filter_map(|r| ts(&r["ts"])).find(|t| *t >= created);
        if let (Some(at), Some(o)) = (first, m.get_mut(&id)) {
            o.sold_at = Some(at);
            out.push((id, json!({ "caller_sold_at": iso(Some(at)) })));
        }
    }
    out
}

/* ---------------- Views ---------------- */

#[derive(Clone, Default)]
struct Caller {
    handle: String,
    display_name: String,
    avatar_url: String,
}

/// Public profiles of these users (private profiles are left out, and so their calls).
async fn callers(c: &CallCtx, users: &HashSet<String>) -> HashMap<String, Caller> {
    if users.is_empty() {
        return HashMap::new();
    }
    let ids = users.iter().cloned().collect::<Vec<_>>().join(",");
    let v = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?user_id=in.({ids})&public=eq.true&select=user_id,handle,display_name,avatar_url"), None).await.unwrap_or(Value::Null);
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| {
            Some((
                p["user_id"].as_str()?.to_string(),
                Caller { handle: p["handle"].as_str()?.to_string(), display_name: p["display_name"].as_str().unwrap_or("").to_string(), avatar_url: p["avatar_url"].as_str().unwrap_or("").to_string() },
            ))
        })
        .collect()
}

/// One call for the site: the stored record with the live market cap over it.
fn view(c: &CallCtx, r: &Value, who: Option<&Caller>) -> Value {
    let entry = num(&r["entry_mc"]).unwrap_or(0.0);
    let id = r["id"].as_i64().unwrap_or(0);
    // An open call's freshest figures are in memory.
    let track = open().lock().expect("callouts lock").get(&id).cloned();
    let mint = r["mint"].as_str().unwrap_or("");
    let now_mc = live_mc(c, mint).or(track.as_ref().map(|t| t.last)).or(num(&r["last_mc"])).unwrap_or(entry);
    let peak = track.as_ref().map(|t| t.peak).or(num(&r["peak_mc"])).unwrap_or(entry).max(now_mc);
    let low = track.as_ref().map(|t| t.low).or(num(&r["low_mc"])).unwrap_or(entry).min(now_mc);
    let created = ts(&r["created_at"]).unwrap_or(0);
    let pick = |live: Option<Option<i64>>, key: &str| live.flatten().or(ts(&r[key]));
    let sold = pick(track.as_ref().map(|t| t.sold_at), "caller_sold_at");
    let (x2, half) = (pick(track.as_ref().map(|t| t.x2_at), "x2_at"), pick(track.as_ref().map(|t| t.half_at), "half_at"));
    let (target, stop) = (pick(track.as_ref().map(|t| t.target_at), "target_at"), pick(track.as_ref().map(|t| t.stop_at), "stop_at"));
    let x = |m: Option<f64>| m.filter(|_| entry > 0.0).map(|m| m / entry);
    let dump = num(&r["dump_chance"]);
    json!({
        "id": id,
        "handle": who.map(|w| w.handle.clone()),
        "display_name": who.map(|w| w.display_name.clone()),
        "avatar_url": who.map(|w| w.avatar_url.clone()),
        "mint": mint,
        "symbol": r["symbol"],
        "image": image_of(c, mint),
        "note": r["note"],
        "target_x": num(&r["target_x"]),
        "stop_pct": num(&r["stop_pct"]),
        "entry_mc": entry,
        "now_mc": now_mc,
        "x_now": x(Some(now_mc)),
        "peak_x": x(Some(peak)),
        "low_x": x(Some(low)),
        "x_1h": x(track.as_ref().and_then(|t| t.mc_1h).or(num(&r["mc_1h"]))),
        "x_24h": x(track.as_ref().and_then(|t| t.mc_24h).or(num(&r["mc_24h"]))),
        "doubled_mins": x2.map(|t| (t - created) / 60),
        "halved_mins": half.map(|t| (t - created) / 60),
        "plan": if target.is_some() { json!("target") } else if stop.is_some() { json!("stop") } else { Value::Null },
        "caller_held": r["caller_held"].as_bool().unwrap_or(false),
        "caller_sold_mins": sold.map(|t| (t - created).max(0) / 60),
        "dump_chance": dump,
        "danger": dump.is_some_and(|d| d >= DANGER),
        "created_at": created,
        "open": now() - created < OPEN_FOR,
    })
}

/// Calls for the site, each with its caller's 30-day record. Calls of private profiles
/// are left out.
async fn views(c: &CallCtx, rows: &[Value]) -> Vec<Value> {
    let users: HashSet<String> = rows.iter().filter_map(|r| r["user_id"].as_str().map(String::from)).collect();
    let (who, recs) = tokio::join!(callers(c, &users), records(c, &users, 30 * 86_400));
    rows.iter()
        .filter_map(|r| {
            let u = r["user_id"].as_str()?;
            let mut v = view(c, r, Some(who.get(u)?));
            if let Some(rec) = recs.get(u) {
                v["caller"] = rec.clone();
            }
            Some(v)
        })
        .collect()
}

/// Each of these users' record over the last `secs`.
pub(crate) async fn records(c: &CallCtx, users: &HashSet<String>, secs: i64) -> HashMap<String, Value> {
    if users.is_empty() {
        return HashMap::new();
    }
    let ids = users.iter().cloned().collect::<Vec<_>>().join(",");
    let from = crate::account::chrono_iso(now() - secs);
    let v = c
        .acct
        .rest(reqwest::Method::GET, &format!("callouts?user_id=in.({ids})&created_at=gte.{from}&hidden=eq.false&select=user_id,entry_mc,created_at,peak_mc,x2_at,half_at,mc_24h,caller_sold_at&limit=10000"), None)
        .await
        .unwrap_or(Value::Null);
    let mut by: HashMap<String, Vec<Outcome>> = HashMap::new();
    for r in v.as_array().into_iter().flatten() {
        if let (Some(u), Some(o)) = (r["user_id"].as_str(), outcome(r)) {
            by.entry(u.to_string()).or_default().push(o);
        }
    }
    users.iter().map(|u| (u.clone(), record(by.get(u).map(Vec::as_slice).unwrap_or(&[])))).collect()
}

/// Calls by id for posts that carry one (posts.rs), each with its caller's record.
pub(crate) async fn views_by_id(c: &CallCtx, ids: &[i64]) -> HashMap<i64, Value> {
    if ids.is_empty() {
        return HashMap::new();
    }
    let list = ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
    let rows = c.acct.rest(reqwest::Method::GET, &format!("callouts?id=in.({list})&hidden=eq.false&select=*"), None).await.ok().and_then(|v| v.as_array().cloned()).unwrap_or_default();
    views(c, &rows).await.into_iter().filter_map(|v| Some((v["id"].as_i64()?, v))).collect()
}

/// A caller's rank, earned from their whole record and never bought: none before the
/// first call, then New caller, Caller (3 calls), Pro Caller (10 calls, score 60) and
/// Top Caller (25 calls, score 75).
pub(crate) fn rank(rec: &Value) -> Value {
    let calls = rec["calls"].as_u64().unwrap_or(0);
    let score = rec["score"].as_f64().unwrap_or(0.0);
    let (key, label) = match calls {
        0 => return Value::Null,
        25.. if score >= 75.0 => ("top", "Top Caller"),
        10.. if score >= 60.0 => ("pro", "Pro Caller"),
        3.. => ("caller", "Caller"),
        _ => ("new", "New caller"),
    };
    json!({ "key": key, "label": label, "score": score.round(), "calls": calls })
}

/// Each of these users' rank from all their calls.
pub(crate) async fn ranks(c: &CallCtx, users: &HashSet<String>) -> HashMap<String, Value> {
    records(c, users, 20 * 365 * 86_400).await.into_iter().map(|(u, r)| (u, rank(&r))).filter(|(_, r)| !r.is_null()).collect()
}

/* ---------------- Making a call ---------------- */

/// Whether this user may call now, and when they may next.
async fn eligibility(c: &CallCtx, user: &str) -> Result<Value, ApiErr> {
    let p = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?user_id=eq.{user}&select=handle,public"), None).await?;
    let profile = p.as_array().and_then(|r| r.first()).cloned();
    let trades = c.acct.rest(reqwest::Method::GET, &format!("demo_trades?user_id=eq.{user}&select=id&limit={MIN_TRADES}"), None).await?.as_array().map_or(0, Vec::len);
    let last = c.acct.rest(reqwest::Method::GET, &format!("callouts?user_id=eq.{user}&select=created_at&order=created_at.desc&limit=1"), None).await?;
    let last_at = last.as_array().and_then(|r| r.first()).and_then(|r| ts(&r["created_at"]));
    let next_at = last_at.map(|t| t + COOLDOWN).filter(|t| *t > now());
    let (ok, reason) = match &profile {
        None => (false, Some("Make your trader profile in Community first. Calls show under your handle")),
        Some(p) if p["public"] != json!(true) => (false, Some("Your trader profile is private. Make it public to call coins")),
        _ if trades < MIN_TRADES => (false, Some("Make at least 5 trades first, demo trades count")),
        _ if next_at.is_some() => (false, Some("One call every 6 hours")),
        _ => (true, None),
    };
    Ok(json!({ "can_call": ok, "reason": reason, "next_at": next_at, "wait_mins": next_at.map(|t| (t - now() + 59) / 60), "handle": profile.as_ref().and_then(|p| p["handle"].as_str()), "trades": trades, "min_trades": MIN_TRADES, "cooldown_hours": COOLDOWN / 3600 }))
}

fn clean_note(s: &str) -> String {
    s.chars().map(|ch| if ch.is_control() { ' ' } else { ch }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ").chars().take(280).collect()
}

#[derive(Deserialize)]
pub struct CallIn {
    mint: String,
    #[serde(default)]
    note: String,
    target_x: Option<f64>,
    stop_pct: Option<f64>,
}

/// `POST /callouts`: call a coin at its live market cap.
pub async fn create(State(c): State<CallCtx>, headers: HeaderMap, Json(i): Json<CallIn>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    if !crate::account::is_solana_address(&i.mint) {
        return Err((StatusCode::BAD_REQUEST, "not a coin address".into()));
    }
    if let Some(t) = i.target_x.filter(|t| !(t.is_finite() && (1.1..=1000.0).contains(t))) {
        return Err((StatusCode::BAD_REQUEST, format!("target {t}x: use 1.1x to 1000x")));
    }
    if let Some(s) = i.stop_pct.filter(|s| !(s.is_finite() && (5.0..=95.0).contains(s))) {
        return Err((StatusCode::BAD_REQUEST, format!("stop {s}%: use 5% to 95%")));
    }
    let e = eligibility(&c, &u.id).await?;
    if e["can_call"] != json!(true) {
        return Err((StatusCode::FORBIDDEN, e["reason"].as_str().unwrap_or("You cannot call right now").to_string()));
    }
    let since = crate::account::chrono_iso(now() - SAME_COIN);
    let again = c.acct.rest(reqwest::Method::GET, &format!("callouts?user_id=eq.{}&mint=eq.{}&created_at=gte.{since}&select=id&limit=1", u.id, i.mint), None).await?;
    if again.as_array().is_some_and(|r| !r.is_empty()) {
        return Err((StatusCode::FORBIDDEN, "You called this coin in the last 24 hours".into()));
    }
    let entry = live_mc(&c, &i.mint).ok_or((StatusCode::BAD_REQUEST, "Kixo has no live market cap for this coin right now, so the call could not be scored. Try again in a moment".to_string()))?;
    let held = c
        .acct
        .rest(reqwest::Method::GET, &format!("demo_positions?user_id=eq.{}&mint=eq.{}&select=tokens", u.id, i.mint), None)
        .await
        .ok()
        .and_then(|v| v.as_array().and_then(|r| r.first()).and_then(|r| num(&r["tokens"])))
        .is_some_and(|t| t > 0.0);
    let symbol: String = crate::alerts::symbol_of(&c.app, &i.mint).chars().take(20).collect();
    let dump = crate::ai_risk::score_of(&i.mint).map(|r| r.dump);
    let note = clean_note(&i.note);
    let row = json!({
        "user_id": u.id, "mint": i.mint, "symbol": symbol, "note": note,
        "target_x": i.target_x, "stop_pct": i.stop_pct, "entry_mc": entry, "dump_chance": dump, "caller_held": held,
        "peak_mc": entry, "low_mc": entry, "last_mc": entry,
    });
    let v = c.acct.rest(reqwest::Method::POST, "callouts", Some(row)).await?;
    let r = v.as_array().and_then(|r| r.first()).cloned().ok_or((StatusCode::BAD_GATEWAY, "the call was not saved".to_string()))?;
    if let Some(t) = Track::from_row(&r) {
        open().lock().expect("callouts lock").insert(t.id, t);
    }
    let handle = e["handle"].as_str().unwrap_or("").to_string();
    tell_followers(&c, &u.id, &handle, &symbol, &i.mint, entry, &note);
    let who = Caller { handle, ..Default::default() };
    Ok(Json(view(&c, &r, Some(&who))))
}

/// Short market cap, as on the site: $12.4K, $3.1M.
pub fn short_usd(v: f64) -> String {
    if v >= 1e9 {
        format!("${:.1}B", v / 1e9)
    } else if v >= 1e6 {
        format!("${:.1}M", v / 1e6)
    } else if v >= 1e3 {
        format!("${:.1}K", v / 1e3)
    } else {
        format!("${v:.0}")
    }
}

/// The caller's followers hear about the call on their channels (Telegram, Discord,
/// Email, within each one's hourly limit); the site shows it from the feed.
fn tell_followers(c: &CallCtx, user: &str, handle: &str, symbol: &str, mint: &str, mc: f64, note: &str) {
    let (c, user, handle, symbol, mint, note) = (c.clone(), user.to_string(), handle.to_string(), symbol.to_string(), mint.to_string(), note.to_string());
    tokio::spawn(async move {
        let Ok(v) = c.acct.rest(reqwest::Method::GET, &format!("follows?leader=eq.{user}&select=follower&limit=10000"), None).await else { return };
        let title = format!("@{handle} called {symbol}");
        let body = if note.is_empty() { format!("At {} market cap", short_usd(mc)) } else { format!("At {} market cap: {}", short_usd(mc), note.chars().take(200).collect::<String>()) };
        let link = format!("{}/token/{mint}", crate::alerts::site());
        for f in v.as_array().into_iter().flatten().filter_map(|r| r["follower"].as_str()) {
            crate::alerts::notify(&c.alerts, f, title.clone(), body.clone(), Some(link.clone()), crate::alerts::Mail::new("alert_callout", vec![("handle", handle.clone()), ("symbol", symbol.clone()), ("text", body.clone())]));
        }
    });
}

/* ---------------- Reading ---------------- */

#[derive(Deserialize)]
pub struct FeedQuery {
    scope: Option<String>,
    before: Option<i64>,
    /// "top": the last 7 days' calls by how high they went since; otherwise newest first.
    sort: Option<String>,
}

/// `GET /callouts?scope=everyone|following&before=<id>`: calls, newest first.
pub async fn feed(State(c): State<CallCtx>, headers: HeaderMap, Query(q): Query<FeedQuery>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let top = q.sort.as_deref() == Some("top");
    let mut path = if top {
        format!("callouts?hidden=eq.false&select=*&order=id.desc&limit=400&created_at=gte.{}", crate::account::chrono_iso(now() - OPEN_FOR))
    } else {
        "callouts?hidden=eq.false&select=*&order=id.desc&limit=40".to_string()
    };
    if let (Some(b), false) = (q.before, top) {
        path.push_str(&format!("&id=lt.{b}"));
    }
    if q.scope.as_deref() == Some("following") {
        let u = c.acct.user(&headers).await?;
        let v = c.acct.rest(reqwest::Method::GET, &format!("follows?follower=eq.{}&select=leader&limit=500", u.id), None).await?;
        let leaders: Vec<&str> = v.as_array().into_iter().flatten().filter_map(|r| r["leader"].as_str()).collect();
        if leaders.is_empty() {
            return Ok(Json(json!({ "items": [] })));
        }
        path.push_str(&format!("&user_id=in.({})", leaders.join(",")));
    }
    let mut rows = c.acct.rest(reqwest::Method::GET, &path, None).await?.as_array().cloned().unwrap_or_default();
    if top {
        // Ranked by the stored highest since the call, then only the best 40 are viewed.
        let x = |r: &Value| num(&r["peak_mc"]).unwrap_or(0.0) / num(&r["entry_mc"]).unwrap_or(1.0);
        rows.sort_by(|a, b| x(b).total_cmp(&x(a)));
        rows.truncate(40);
    }
    Ok(Json(json!({ "items": views(&c, &rows).await })))
}

/// `GET /callouts/coin/{mint}`: who called this coin in the last 7 days, with records.
pub async fn coin(State(c): State<CallCtx>, Path(mint): Path<String>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    if !crate::account::is_solana_address(&mint) {
        return Err((StatusCode::BAD_REQUEST, "not a coin address".into()));
    }
    let from = crate::account::chrono_iso(now() - OPEN_FOR);
    let rows = c.acct.rest(reqwest::Method::GET, &format!("callouts?mint=eq.{mint}&hidden=eq.false&created_at=gte.{from}&select=*&order=id.desc&limit=50"), None).await?.as_array().cloned().unwrap_or_default();
    Ok(Json(json!({ "items": views(&c, &rows).await })))
}

#[derive(Deserialize)]
pub struct LeadersQuery {
    period: Option<String>,
}

/// `GET /callouts/leaders?period=24h|7d|30d`: callers by Kixo Caller Score.
pub async fn leaders(State(c): State<CallCtx>, Query(q): Query<LeadersQuery>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let (secs, min) = match q.period.as_deref() {
        Some("24h") => (86_400, 2),
        Some("30d") => (30 * 86_400, 3),
        _ => (7 * 86_400, 3),
    };
    let list = leader_list(&c, secs, min).await?;
    Ok(Json(json!({ "period": q.period.unwrap_or_else(|| "7d".into()), "min_calls": min, "items": list })))
}

/// Callers with at least `min` calls in the last `secs`, best Caller Score first.
async fn leader_list(c: &CallCtx, secs: i64, min: usize) -> Result<Vec<Value>, ApiErr> {
    let from = crate::account::chrono_iso(now() - secs);
    let v = c
        .acct
        .rest(reqwest::Method::GET, &format!("callouts?created_at=gte.{from}&hidden=eq.false&select=user_id,mint,symbol,entry_mc,created_at,peak_mc,x2_at,half_at,mc_24h,caller_sold_at&limit=20000"), None)
        .await?;
    let rows = v.as_array().cloned().unwrap_or_default();
    let mut by: HashMap<String, Vec<(Outcome, &Value)>> = HashMap::new();
    for r in &rows {
        if let (Some(u), Some(o)) = (r["user_id"].as_str(), outcome(r)) {
            by.entry(u.to_string()).or_default().push((o, r));
        }
    }
    let users: HashSet<String> = by.iter().filter(|(_, v)| v.len() >= min).map(|(u, _)| u.clone()).collect();
    let who = callers(c, &users).await;
    let mut list: Vec<Value> = by
        .iter()
        .filter_map(|(u, calls)| {
            let w = who.get(u)?;
            if calls.len() < min {
                return None;
            }
            let outs: Vec<Outcome> = calls.iter().map(|(o, _)| o.clone()).collect();
            let best = calls.iter().max_by(|a, b| a.0.peak_x.total_cmp(&b.0.peak_x)).map(|(o, r)| json!({ "symbol": r["symbol"], "mint": r["mint"], "peak_x": o.peak_x }));
            let mut rec = record(&outs);
            rec["handle"] = json!(w.handle);
            rec["display_name"] = json!(w.display_name);
            rec["avatar_url"] = json!(w.avatar_url);
            rec["best"] = best.unwrap_or(Value::Null);
            Some(rec)
        })
        .collect();
    list.sort_by(|a, b| num(&b["score"]).unwrap_or(0.0).total_cmp(&num(&a["score"]).unwrap_or(0.0)).then(b["calls"].as_u64().cmp(&a["calls"].as_u64())));
    list.truncate(100);
    Ok(list)
}

/// `GET /callouts/summary`: the last 24 hours at a glance (calls, callers, how many
/// doubled, the best call), the coins most traders called, and the week's top callers.
pub async fn summary(State(c): State<CallCtx>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let from = crate::account::chrono_iso(now() - 86_400);
    let v = c.acct.rest(reqwest::Method::GET, &format!("callouts?created_at=gte.{from}&hidden=eq.false&select=*&order=id.asc&limit=5000"), None).await?;
    let all = v.as_array().cloned().unwrap_or_default();
    let users: HashSet<String> = all.iter().filter_map(|r| r["user_id"].as_str().map(String::from)).collect();
    let (who, top) = tokio::join!(callers(&c, &users), leader_list(&c, 7 * 86_400, 3));
    // Calls of private profiles are left out, as everywhere.
    let rows: Vec<&Value> = all.iter().filter(|r| r["user_id"].as_str().is_some_and(|u| who.contains_key(u))).collect();
    let peak_x = |r: &Value| num(&r["peak_mc"]).unwrap_or(0.0) / num(&r["entry_mc"]).unwrap_or(1.0);
    let doubled = rows.iter().filter(|r| !r["x2_at"].is_null()).count();
    let best = rows.iter().max_by(|a, b| peak_x(a).total_cmp(&peak_x(b))).map(|r| {
        let w = r["user_id"].as_str().and_then(|u| who.get(u));
        json!({ "id": r["id"], "mint": r["mint"], "symbol": r["symbol"], "peak_x": peak_x(r), "handle": w.map(|w| w.handle.clone()) })
    });
    // Coins by how many different traders called them; the first call is the reference.
    let mut coins: Vec<(String, Vec<&Value>)> = Vec::new();
    for r in &rows {
        let m = r["mint"].as_str().unwrap_or("").to_string();
        match coins.iter_mut().find(|(k, _)| *k == m) {
            Some((_, list)) => list.push(r),
            None => coins.push((m, vec![r])),
        }
    }
    let mut hot: Vec<Value> = coins
        .iter()
        .map(|(mint, calls)| {
            let first = calls[0];
            let entry = num(&first["entry_mc"]).unwrap_or(0.0);
            let now_mc = live_mc(&c, mint).or(num(&first["last_mc"])).unwrap_or(entry);
            let n: HashSet<&str> = calls.iter().filter_map(|r| r["user_id"].as_str()).collect();
            json!({
                "mint": mint, "symbol": first["symbol"], "image": image_of(&c, mint),
                "callers": n.len(), "first_at": ts(&first["created_at"]),
                "first_mc": entry, "now_mc": now_mc, "x_since_first": if entry > 0.0 { Some(now_mc / entry) } else { None },
            })
        })
        .collect();
    hot.sort_by(|a, b| b["callers"].as_u64().cmp(&a["callers"].as_u64()).then(b["first_at"].as_i64().cmp(&a["first_at"].as_i64())));
    hot.truncate(6);
    let mut top = top.unwrap_or_default();
    top.truncate(5);
    Ok(Json(json!({
        "calls_24h": rows.len(),
        "callers_24h": rows.iter().filter_map(|r| r["user_id"].as_str()).collect::<HashSet<_>>().len(),
        "doubled_24h": doubled,
        "best_24h": best,
        "hot": hot,
        "top_callers": top,
    })))
}

/// A caller's page: their record (30 days and all time) and their calls.
async fn caller_page(c: &CallCtx, user: &str) -> Result<Value, ApiErr> {
    let rows = c.acct.rest(reqwest::Method::GET, &format!("callouts?user_id=eq.{user}&hidden=eq.false&select=*&order=id.desc&limit=100"), None).await?.as_array().cloned().unwrap_or_default();
    let who = callers(c, &HashSet::from([user.to_string()])).await;
    let w = who.get(user).cloned().unwrap_or_default();
    let items: Vec<Value> = rows.iter().map(|r| view(c, r, Some(&w))).collect();
    let all: Vec<Outcome> = rows.iter().filter_map(outcome).collect();
    let month: Vec<Outcome> = all.iter().filter(|o| now() - o.created < 30 * 86_400).cloned().collect();
    Ok(json!({ "record_30d": record(&month), "record_all": record(&all), "items": items }))
}

/// `GET /callouts/me`: whether the user may call, their record and their calls.
pub async fn me(State(c): State<CallCtx>, headers: HeaderMap) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    let mut page = caller_page(&c, &u.id).await?;
    page["eligibility"] = eligibility(&c, &u.id).await?;
    Ok(Json(page))
}

/// `GET /callouts/u/{handle}`: a public caller's record and calls.
pub async fn trader(State(c): State<CallCtx>, Path(handle): Path<String>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let h: String = handle.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_').collect::<String>().to_lowercase();
    let v = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?handle=eq.{h}&public=eq.true&select=user_id"), None).await?;
    let user = v.as_array().and_then(|r| r.first()).and_then(|r| r["user_id"].as_str()).ok_or((StatusCode::NOT_FOUND, "No caller with that handle".to_string()))?.to_string();
    Ok(Json(caller_page(&c, &user).await?))
}

/// `POST /admin/callouts/{id}/hide` (body { "hidden": bool }): the admin hides a call.
pub async fn admin_hide(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>, Json(b): Json<Value>) -> Result<Json<Value>, ApiErr> {
    if !crate::admin::is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin only".into()));
    }
    let hidden = b["hidden"].as_bool().unwrap_or(true);
    c.acct.rest(reqwest::Method::PATCH, &format!("callouts?id=eq.{id}"), Some(json!({ "hidden": hidden }))).await?;
    Ok(Json(json!({ "id": id, "hidden": hidden })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track() -> Track {
        Track {
            id: 1,
            user: "u".into(),
            mint: "m".into(),
            created: 1_000,
            entry: 10_000.0,
            target_x: Some(3.0),
            stop_pct: Some(40.0),
            peak: 10_000.0,
            peak_at: 1_000,
            low: 10_000.0,
            last: 10_000.0,
            last_at: 1_000,
            x2_at: None,
            half_at: None,
            mc_1h: None,
            mc_24h: None,
            target_at: None,
            stop_at: None,
            sold_at: None,
            saved_at: 1_000,
        }
    }

    #[test]
    fn follows_a_call() {
        let mut t = track();
        assert!(!t.step(10_200.0, 1_010), "a small move is saved with the minute");
        assert!(t.step(21_000.0, 1_100), "doubled");
        assert_eq!(t.x2_at, Some(1_100));
        assert!(t.step(4_000.0, 2_000), "halved, and the stop at -40% is hit");
        assert_eq!((t.half_at, t.stop_at, t.target_at), (Some(2_000), Some(2_000), None));
        t.step(40_000.0, 3_000);
        assert_eq!(t.target_at, None, "the plan ends at the first of target or stop");
        t.step(40_000.0, 1_000 + 3_600);
        assert_eq!(t.mc_1h, Some(40_000.0));
        assert_eq!((t.peak, t.low), (40_000.0, 4_000.0));
        assert!(!t.step(f64::NAN, 9_999));
    }

    #[test]
    fn caller_record() {
        let o = |peak_x: f64, hit: bool, rug: bool, sold: bool| Outcome { created: 0, peak_x, hit, rug, x_24h: Some(peak_x / 2.0), sold_soon: sold };
        let good = record(&[o(4.0, true, false, false), o(3.0, true, false, false), o(2.5, true, false, false), o(1.2, false, true, false)]);
        let lucky = record(&[o(50.0, true, false, false)]);
        let dumper = record(&[o(4.0, true, false, true), o(3.0, true, false, true), o(2.5, true, false, true), o(1.2, false, true, true)]);
        let s = |v: &Value| num(&v["score"]).unwrap();
        assert!(s(&good) > s(&lucky), "a steady record beats one lucky call: {} vs {}", s(&good), s(&lucky));
        assert!(s(&dumper) < s(&good) - 20.0, "selling right after calling costs points");
        assert_eq!(good["hits"], json!(3));
        assert_eq!(num(&good["median_peak_x"]), Some(2.75));
        assert_eq!(record(&[])["calls"], json!(0));
    }

    #[test]
    fn outcome_order() {
        let r = |x2: Option<&str>, half: Option<&str>| json!({ "entry_mc": 100, "created_at": "2026-11-28T10:00:00+00:00", "peak_mc": 250, "x2_at": x2, "half_at": half, "caller_sold_at": "2026-11-28T10:20:00+00:00" });
        let a = outcome(&r(Some("2026-11-28T10:05:00+00:00"), Some("2026-11-28T11:00:00+00:00"))).unwrap();
        assert!(a.hit && !a.rug && a.sold_soon);
        let b = outcome(&r(Some("2026-11-28T12:00:00+00:00"), Some("2026-11-28T11:00:00+00:00"))).unwrap();
        assert!(!b.hit && b.rug);
        assert_eq!(a.peak_x, 2.5);
        assert_eq!(short_usd(12_400.0), "$12.4K");
        assert_eq!(clean_note("  buy\nthis \t now "), "buy this now");
    }
}
