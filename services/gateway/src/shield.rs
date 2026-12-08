//! Kixo Shield (demo): a rug cover priced by Kixo AI (migration 0029, ai/shield_test.py).
//!
//! A trader buying a coin while Kixo AI's 2-minute read is fresh can add Shield. If the
//! coin's price falls to `trigger` (30%) of the buy's market price or lower within the hour,
//! Shield pays `payout` (70%) of the covered amount back to the demo balance, at once.
//!
//! The price (serve.py sends the calibrated crash chance and the design with each score):
//!   adjusted = chance x adjust, where adjust = real crashes / expected crashes among the
//!              2-minute scores of the last `look_h` hours whose hour is over
//!   premium  = adjusted x payout x (1 + load), at least `min_premium`
//! No Shield when the adjusted chance is over `cap` (Kixo AI: too dangerous), when the read
//! is older than OFFER_SECS, when the price has moved far since the read, and none at all
//! while crashes run at `pause` times what the AI expected. Tested walk-forward on 458,539
//! coins: every part of the test paid for itself (E:\Kixo AI Results\<date>\shield-test.html).
//!
//! Every 2-minute score keeps its quote, offered or refused, and the AI's outcome records
//! keep it with what happened, so `/shield/stats` shows Shield's live record against
//! reality: as if every offered coin were covered, and what the refused coins did.
//!
//! Routes: GET /shield/quote?mint&usd, GET /shield/stats, GET /shield/mine; a demo buy
//! with `shield: true` (demo.rs) buys the cover. The admin switch "shield" turns it off.

use crate::demo::DemoCtx;
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

/// A cover can be bought this long after Kixo AI's 2-minute read.
const OFFER_SECS: i64 = 180;
/// A cover runs this long after the buy.
const COVER_SECS: i64 = 3600;
/// The price since the read must sit between these multiples of the price when read.
const MOVED_MIN: f64 = 0.6;
const MOVED_MAX: f64 = 2.0;
const MIN_COVER_USD: f64 = 1.0;
const MAX_COVER_USD: f64 = 1_000.0;
/// Active cover on one coin across all users (one wallet cannot load a coin it will rug).
const MAX_COIN_COVER_USD: f64 = 5_000.0;
/// Only chances up to this count toward the adjust (higher ones are never covered).
const ADJUST_UPTO: f64 = 0.5;
/// The record shown in /shield/stats (the AI keeps 48 hours of outcomes).
const RECORD_SECS: i64 = 48 * 3600;
const SETTLE_EVERY: Duration = Duration::from_secs(15);

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// Whether the database has Shield's table (migration 0029), learned by the settle loop.
static READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn on() -> bool {
    crate::admin::global().is_some_and(|a| a.shield())
}

fn num(v: &Value) -> f64 {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok())).unwrap_or(0.0)
}

/// The design numbers a quote carries (serve.py copies them from shield_price.json).
struct Design {
    payout: f64,
    trigger: f64,
    cap: f64,
    load: f64,
    min_premium: f64,
    look_h: f64,
    pause: f64,
    adjust_min: f64,
    adjust_max: f64,
}

impl Design {
    fn of(q: &Value) -> Option<Design> {
        let f = |k: &str| q[k].as_f64().filter(|v| v.is_finite());
        Some(Design {
            payout: f("payout")?,
            trigger: f("trigger")?,
            cap: f("cap")?,
            load: f("load")?,
            min_premium: f("min_premium")?,
            look_h: f("look_h")?,
            pause: f("pause")?,
            adjust_min: f("adjust_min")?,
            adjust_max: f("adjust_max")?,
        })
    }
}

/// Real crashes / expected crashes over the last `look_h` hours of finished scores, and
/// how many crashes were expected (the adjust is 1 until at least 5 were).
fn adjust_now(d: &Design) -> (f64, f64) {
    static CACHE: Mutex<Option<(Instant, f64, f64)>> = Mutex::new(None);
    if let Some((at, a, e)) = *CACHE.lock().expect("shield adjust lock") {
        if at.elapsed() < Duration::from_secs(60) {
            return (a, e);
        }
    }
    let rows = crate::ai_risk::shield_outcomes((d.look_h * 3600.0) as i64 + 3600);
    let (mut crashed, mut expected) = (0.0, 0.0);
    for (q, low_x, ..) in &rows {
        let c = num(&q["chance"]);
        if c <= ADJUST_UPTO {
            expected += c;
            crashed += f64::from(u8::from(*low_x <= d.trigger));
        }
    }
    let a = if expected > 5.0 { (crashed / expected).clamp(d.adjust_min, d.adjust_max) } else { 1.0 };
    *CACHE.lock().expect("shield adjust lock") = Some((Instant::now(), a, expected));
    (a, expected)
}

/// The full quote kept with a 2-minute score (ai_risk.rs): serve.py's chance and design,
/// priced with the adjust of this moment. None without a pricing table.
/// The latest quote's design, for /shield/stats before any outcome carries one.
static LAST_DESIGN: Mutex<Option<Value>> = Mutex::new(None);

pub fn priced(raw: &Value) -> Option<Value> {
    let d = Design::of(raw)?;
    *LAST_DESIGN.lock().expect("shield design lock") = Some(raw.clone());
    let chance = raw["chance"].as_f64()?.clamp(0.0, 1.0);
    let (adjust, _) = adjust_now(&d);
    let adjusted = (chance * adjust).min(1.0);
    let paused = adjust >= d.pause;
    let why = if paused {
        Some("Insurance is paused: coins are crashing more than Kixo AI expected")
    } else if adjusted > d.cap {
        Some("Kixo AI: too likely to crash")
    } else {
        None
    };
    let premium = (adjusted * d.payout * (1.0 + d.load)).max(d.min_premium);
    let mut q = raw.clone();
    q["adjust"] = json!((adjust * 1000.0).round() / 1000.0);
    q["adjusted"] = json!((adjusted * 1e5).round() / 1e5);
    q["premium"] = json!((premium * 1e5).round() / 1e5);
    q["ok"] = json!(why.is_none());
    q["why"] = json!(why);
    Some(q)
}

/// Whether a cover can be bought on this coin now, and its terms.
pub struct Offer {
    pub premium: f64,
    pub payout: f64,
    pub trigger: f64,
    pub chance: f64,
    pub ai_at: i64,
}

pub fn offer(mint: &str) -> Result<Offer, String> {
    if !on() {
        return Err("Insurance is off".into());
    }
    if !READY.load(std::sync::atomic::Ordering::Relaxed) {
        return Err("Insurance is being set up".into());
    }
    let r = crate::ai_risk::score_of(mint).ok_or("Insurance needs Kixo AI's 2-minute read, and this coin has none")?;
    let q = r.shield.clone().ok_or("no insurance price for this coin yet")?;
    let d = Design::of(&q).ok_or("no insurance price for this coin yet")?;
    if now() - r.at > OFFER_SECS {
        return Err(format!("Insurance is sold in the first {} minutes after Kixo AI's 2-minute read", OFFER_SECS / 60));
    }
    if q["ok"].as_bool() != Some(true) {
        return Err(q["why"].as_str().unwrap_or("no insurance for this coin").to_string());
    }
    // A pause that began after the read stops new covers too.
    if adjust_now(&d).0 >= d.pause {
        return Err("Insurance is paused: coins are crashing more than Kixo AI expected".into());
    }
    if let Some((x, ..)) = crate::ai_risk::moves(mint) {
        if x > 0.0 && !(MOVED_MIN..=MOVED_MAX).contains(&x) {
            return Err("the price has moved too far since Kixo AI's read".into());
        }
    }
    Ok(Offer { premium: num(&q["premium"]), payout: d.payout, trigger: d.trigger, chance: num(&q["adjusted"]), ai_at: r.at })
}

#[derive(Deserialize)]
pub struct QuoteQuery {
    mint: String,
    usd: Option<f64>,
}

/// `GET /shield/quote?mint=<mint>&usd=<amount>`: can this coin be covered now, and the cost.
pub async fn quote(Query(q): Query<QuoteQuery>) -> Json<Value> {
    let r = crate::ai_risk::score_of(&q.mint);
    let ends_in = r.as_ref().map(|r| (r.at + OFFER_SECS - now()).max(0));
    match offer(&q.mint) {
        Ok(o) => {
            let usd = q.usd.filter(|v| v.is_finite() && *v > 0.0).map(|v| v.clamp(MIN_COVER_USD, MAX_COVER_USD));
            Json(json!({
                "available": true, "premium_rate": o.premium, "payout_rate": o.payout, "trigger": o.trigger, "chance": o.chance,
                "premium_usd": usd.map(|u| (u * o.premium * 100.0).round() / 100.0), "payout_usd": usd.map(|u| (u * o.payout * 100.0).round() / 100.0),
                "offer_ends_in": ends_in, "cover_minutes": COVER_SECS / 60, "max_cover_usd": MAX_COVER_USD,
            }))
        }
        Err(why) => Json(json!({ "available": false, "why": why, "on": on() })),
    }
}

/// Buys a cover for a demo buy that just filled (demo.rs `order` with `shield: true`). The
/// cover is the cash spent; the trigger is measured from the buy's market price.
pub async fn attach(c: &DemoCtx, user: &str, mint: &str, symbol: &str, spent_usd: f64, market_usd: f64) -> Value {
    let o = match offer(mint) {
        Ok(o) => o,
        Err(why) => return json!({ "ok": false, "error": why }),
    };
    let cover = spent_usd.clamp(0.0, MAX_COVER_USD);
    if cover < MIN_COVER_USD || market_usd <= 0.0 {
        return json!({ "ok": false, "error": "the buy is too small for insurance" });
    }
    // Room left on this coin.
    let active = c
        .acct
        .rest(reqwest::Method::GET, &format!("demo_shields?mint=eq.{mint}&status=eq.active&select=cover_usd"), None)
        .await
        .map(|v| v.as_array().map_or(0.0, |a| a.iter().map(|r| num(&r["cover_usd"])).sum::<f64>()));
    match active {
        Ok(sum) if sum + cover > MAX_COIN_COVER_USD => return json!({ "ok": false, "error": "Insurance is full on this coin" }),
        Err(e) => return json!({ "ok": false, "error": e.1 }),
        _ => {}
    }
    let premium = (cover * o.premium * 100.0).round() / 100.0;
    let ends = chrono_iso(now() + COVER_SECS);
    let res = c
        .acct
        .rest(
            reqwest::Method::POST,
            "rpc/demo_shield_buy",
            Some(json!({
                "p_user": user, "p_mint": mint, "p_symbol": symbol, "p_cover": cover, "p_premium": premium,
                "p_payout_rate": o.payout, "p_trigger": o.trigger, "p_entry": market_usd, "p_chance": o.chance,
                "p_ai_at": o.ai_at, "p_ends": ends,
            })),
        )
        .await;
    match res {
        Ok(v) => json!({
            "ok": true, "id": v["id"], "cover_usd": cover, "premium_usd": premium, "payout_usd": (cover * o.payout * 100.0).round() / 100.0,
            "trigger": o.trigger, "ends_at": ends, "cash_usd": v["cash_usd"],
        }),
        // The function refuses a second cover on the same coin and a balance too small.
        Err(e) if e.1 == "database error" => json!({ "ok": false, "error": "already covered, or not enough demo balance for the premium" }),
        Err(e) => json!({ "ok": false, "error": e.1 }),
    }
}

/// Unix seconds as an ISO time for Postgres.
pub(crate) fn iso(t: i64) -> String {
    chrono_iso(t)
}

fn chrono_iso(t: i64) -> String {
    let days = t.div_euclid(86_400);
    let secs = t.rem_euclid(86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", secs / 3600, secs % 3600 / 60, secs % 60)
}

/// Unix seconds from a Postgres time ("2026-12-08T03:30:00.123+00:00").
fn parse_ts(s: &str) -> Option<i64> {
    let (date, rest) = s.split_once('T')?;
    let mut d = date.split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let hms: Vec<i64> = rest.get(..8)?.split(':').filter_map(|x| x.parse().ok()).collect();
    if hms.len() != 3 {
        return None;
    }
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    // Times from Supabase are UTC (+00:00).
    Some(days * 86_400 + hms[0] * 3600 + hms[1] * 60 + hms[2])
}

/// The lowest price since `from` as a multiple of the price at `from`, from the coin's own
/// chart (live book, else the saved chart). None when there is no chart since then.
fn low_since(app: &crate::AppState, mint: &str, from: i64, trigger: f64) -> Option<(f64, Option<i64>)> {
    let candles = chart(app, mint)?;
    let start = candles.iter().take_while(|c| c.t <= from).last().map(|c| c.c)?;
    if start <= 0.0 {
        return None;
    }
    let after = candles.iter().filter(|c| c.t >= from);
    let low = after.clone().map(|c| c.l).fold(f64::INFINITY, f64::min);
    // The moment the cover paid: the first candle that touched the trigger.
    let hit_at = after.clone().find(|c| c.l / start <= trigger).map(|c| c.t);
    low.is_finite().then(|| (low / start, hit_at))
}

/// The coin's chart: the live book, else the saved one.
fn chart(app: &crate::AppState, mint: &str) -> Option<Vec<crate::book::Candle>> {
    app.books.lock().expect("books lock").candles(mint).or_else(|| crate::candle_store::get(mint))
}

/// Settles covers: paid the moment the price reaches the trigger, expired after the hour.
pub fn spawn(c: DemoCtx) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(SETTLE_EVERY).await;
            let rows = match c.acct.rest(reqwest::Method::GET, "demo_shields?status=eq.active&select=id,mint,trigger_x,bought_at,ends_at&order=ends_at.asc&limit=500", None).await {
                Ok(v) => {
                    READY.store(true, std::sync::atomic::Ordering::Relaxed);
                    v
                }
                Err(e) => {
                    if e.1.starts_with("not set up") {
                        READY.store(false, std::sync::atomic::Ordering::Relaxed);
                    }
                    continue;
                }
            };
            let t = now();
            for r in rows.as_array().into_iter().flatten() {
                let (Some(id), Some(mint)) = (r["id"].as_i64(), r["mint"].as_str()) else { continue };
                let (Some(from), Some(ends)) = (r["bought_at"].as_str().and_then(parse_ts), r["ends_at"].as_str().and_then(parse_ts)) else { continue };
                let trigger = num(&r["trigger_x"]);
                let low = low_since(&c.app, mint, from, trigger);
                let hit = low.is_some_and(|(l, _)| l <= trigger);
                if !hit && t < ends {
                    continue;
                }
                let low_x = low.map(|(l, _)| (l * 1e4).round() / 1e4);
                let body = json!({ "p_id": id, "p_paid": hit, "p_low_x": low_x, "p_low_at": low.and_then(|(_, at)| at) });
                // Before migration 0030 the function takes three arguments.
                let res = match c.acct.rest(reqwest::Method::POST, "rpc/demo_shield_settle", Some(body)).await {
                    Err(e) if e.1.starts_with("not set up") => c.acct.rest(reqwest::Method::POST, "rpc/demo_shield_settle", Some(json!({ "p_id": id, "p_paid": hit, "p_low_x": low_x }))).await,
                    r => r,
                };
                match res {
                    Ok(v) if hit => tracing::info!(id, mint, payout = %v["payout_usd"], "shield paid"),
                    Ok(_) => {}
                    Err(e) => tracing::warn!(id, err = %e.1, "shield settle failed"),
                }
            }
        }
    });
}

/// `GET /shield/mine`: the user's covers, newest first.
pub async fn mine(State(c): State<DemoCtx>, headers: HeaderMap) -> Result<Json<Value>, (StatusCode, String)> {
    let u = c.acct.user(&headers).await?;
    const COLS: &str = "id,mint,symbol,cover_usd,premium_usd,payout_rate,trigger_x,entry_price_usd,chance,bought_at,ends_at,status,low_x,payout_usd,round";
    let v = match c.acct.rest(reqwest::Method::GET, &format!("demo_shields?user_id=eq.{}&select={COLS},low_at,moved_at&order=bought_at.desc&limit=100", u.id), None).await {
        Ok(v) => v,
        Err(_) => c.acct.rest(reqwest::Method::GET, &format!("demo_shields?user_id=eq.{}&select={COLS}&order=bought_at.desc&limit=100", u.id), None).await?,
    };
    // The Insurance wallet: paid claims not moved to the main balance yet (this round).
    let round = c.acct.rest(reqwest::Method::GET, &format!("demo_accounts?user_id=eq.{}&select=resets", u.id), None).await.ok().and_then(|a| a[0]["resets"].as_i64());
    let waiting: Vec<&Value> = v
        .as_array()
        .map(|a| a.iter().filter(|r| r["status"] == "paid" && r.get("moved_at").is_some_and(|m| m.is_null()) && r["round"].as_i64() == round).collect())
        .unwrap_or_default();
    let wallet = waiting.iter().map(|r| num(&r["payout_usd"])).sum::<f64>();
    Ok(Json(json!({ "covers": v, "wallet_usd": ((wallet * 100.0).round() / 100.0).max(0.0), "claims_waiting": waiting.len(), "wallet_ready": v.as_array().and_then(|a| a.first()).is_none_or(|r| r.get("moved_at").is_some()) })))
}

/// `GET /shield/feed`: the latest policies on Kixo, newest first: who (their public trader
/// name, or "A trader" when they have none or keep it private), the coin, the cover and how
/// it ended. Amounts are demo money. Cached for 15 seconds.
pub async fn feed(State(c): State<DemoCtx>) -> Json<Value> {
    static CACHE: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
    if let Some((at, v)) = CACHE.lock().expect("shield feed lock").as_ref() {
        if at.elapsed() < Duration::from_secs(15) {
            return Json(v.clone());
        }
    }
    let rows = c
        .acct
        .rest(reqwest::Method::GET, "demo_shields?status=neq.void&select=id,user_id,mint,symbol,cover_usd,premium_usd,payout_rate,status,payout_usd,low_x,bought_at,settled_at&order=id.desc&limit=40", None)
        .await
        .ok()
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default();
    let mut ids: Vec<&str> = rows.iter().filter_map(|r| r["user_id"].as_str()).collect();
    ids.sort_unstable();
    ids.dedup();
    let people: std::collections::HashMap<String, (String, String)> = if ids.is_empty() {
        Default::default()
    } else {
        c.acct
            .rest(reqwest::Method::GET, &format!("trader_profiles?user_id=in.({})&public=eq.true&select=user_id,handle,avatar_url", ids.join(",")), None)
            .await
            .ok()
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| Some((p["user_id"].as_str()?.to_string(), (p["handle"].as_str()?.to_string(), p["avatar_url"].as_str().unwrap_or("").to_string()))))
            .collect()
    };
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let who = r["user_id"].as_str().and_then(|u| people.get(u));
            json!({
                "id": r["id"], "handle": who.map(|w| w.0.clone()), "avatar": who.map(|w| w.1.clone()).filter(|a| !a.is_empty()),
                "mint": r["mint"], "symbol": r["symbol"], "cover_usd": r["cover_usd"], "premium_usd": r["premium_usd"],
                "payout_usd": r["payout_usd"], "payout_rate": r["payout_rate"], "status": r["status"], "low_x": r["low_x"],
                "bought_at": r["bought_at"], "settled_at": r["settled_at"],
            })
        })
        .collect();
    let v = json!({ "items": items });
    *CACHE.lock().expect("shield feed lock") = Some((Instant::now(), v.clone()));
    Json(v)
}

#[derive(Deserialize)]
pub struct MoveIn {
    /// One claim, or every waiting claim when absent.
    id: Option<i64>,
}

/// `POST /shield/move`: paid claims from the Insurance wallet to the user's own main balance.
pub async fn move_claims(State(c): State<DemoCtx>, headers: HeaderMap, Json(m): Json<MoveIn>) -> Result<Json<Value>, (StatusCode, String)> {
    let u = c.acct.user(&headers).await?;
    let ids: Vec<i64> = match m.id {
        Some(id) => vec![id],
        None => c
            .acct
            .rest(reqwest::Method::GET, &format!("demo_shields?user_id=eq.{}&status=eq.paid&moved_at=is.null&select=id", u.id), None)
            .await?
            .as_array()
            .map(|a| a.iter().filter_map(|r| r["id"].as_i64()).collect())
            .unwrap_or_default(),
    };
    let (mut moved, mut cash, mut n) = (0.0, None, 0);
    for id in ids {
        match c.acct.rest(reqwest::Method::POST, "rpc/demo_shield_move", Some(json!({ "p_user": u.id, "p_id": id }))).await {
            Ok(v) => {
                moved += num(&v["moved_usd"]);
                cash = v["cash_usd"].as_f64().or(cash);
                n += 1;
            }
            Err(e) if e.1.starts_with("not set up") => return Err(e),
            Err(_) => {}
        }
    }
    if n == 0 {
        return Err((StatusCode::BAD_REQUEST, "nothing to move: no paid claim is waiting".into()));
    }
    Ok(Json(json!({ "moved_usd": (moved * 100.0).round() / 100.0, "claims": n, "cash_usd": cash })))
}

/// `GET /shield/claim/{id}`: the proof of one cover: its terms, the chart from just before
/// the buy to the end of the hour (or now), and where it touched the trigger.
pub async fn claim(State(c): State<DemoCtx>, headers: HeaderMap, axum::extract::Path(id): axum::extract::Path<i64>) -> Result<Json<Value>, (StatusCode, String)> {
    let u = c.acct.user(&headers).await?;
    let v = c.acct.rest(reqwest::Method::GET, &format!("demo_shields?id=eq.{id}&user_id=eq.{}&select=*", u.id), None).await?;
    let row = v.as_array().and_then(|a| a.first()).cloned().ok_or((StatusCode::NOT_FOUND, "no such cover".into()))?;
    let mint = row["mint"].as_str().unwrap_or("").to_string();
    let from = row["bought_at"].as_str().and_then(parse_ts).unwrap_or(0);
    let ends = row["ends_at"].as_str().and_then(parse_ts).unwrap_or(from + COVER_SECS);
    let until = ends.min(now());
    // The chart in market cap (SOL) candles, read relative to the price at the buy.
    let (candles, start) = match chart(&c.app, &mint) {
        Some(cs) => {
            let before = cs.iter().take_while(|k| k.t <= from).last();
            let start = before.map(|k| k.c);
            // From the last candle before the buy (a quiet coin may have none in minutes).
            let first = before.map_or(from - 120, |k| k.t.min(from - 120));
            let pts: Vec<Value> = cs
                .iter()
                .filter(|k| k.t >= first && k.t <= until + 60)
                .filter_map(|k| start.filter(|s| *s > 0.0).map(|s| json!([k.t, (k.o / s * 1e4).round() / 1e4, (k.h / s * 1e4).round() / 1e4, (k.l / s * 1e4).round() / 1e4, (k.c / s * 1e4).round() / 1e4])))
                .collect();
            (pts, start)
        }
        None => (Vec::new(), None),
    };
    let ai = crate::ai_risk::score_of(&mint).map(|r| json!({ "dump": r.dump, "at": r.at }));
    Ok(Json(json!({ "cover": row, "chart": candles, "chart_kept": start.is_some(), "from": from, "ends": ends, "ai": ai })))
}

/// `GET /shield/stats`: Shield's live record and the demo pool (cached for a minute).
pub async fn stats(State(c): State<DemoCtx>) -> Json<Value> {
    static CACHE: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
    if let Some((at, v)) = CACHE.lock().expect("shield stats lock").as_ref() {
        if at.elapsed() < Duration::from_secs(60) {
            return Json(v.clone());
        }
    }
    let rows = crate::ai_risk::shield_outcomes(RECORD_SECS);
    let mut offered = (0u32, 0u32, 0.0f64, 0.0f64); // coins, crashed, premiums, payouts (1 per cover)
    let mut too_risky = (0u32, 0u32);
    let mut paused = (0u32, 0u32);
    let mut recent_refused = Vec::new();
    for (q, low_x, mint, symbol, at) in &rows {
        let trigger = num(&q["trigger"]);
        let crashed = *low_x <= trigger;
        if q["ok"].as_bool() == Some(true) {
            offered.0 += 1;
            offered.1 += u32::from(crashed);
            offered.2 += num(&q["premium"]);
            offered.3 += if crashed { num(&q["payout"]) } else { 0.0 };
        } else if q["why"].as_str().is_some_and(|w| w.starts_with("Insurance is paused")) {
            paused.0 += 1;
            paused.1 += u32::from(crashed);
        } else {
            too_risky.0 += 1;
            too_risky.1 += u32::from(crashed);
            if crashed {
                recent_refused.push(json!({ "mint": mint, "symbol": symbol, "at": at, "chance": q["adjusted"], "low_x": (low_x * 1e4).round() / 1e4 }));
            }
        }
    }
    // A sample of recent coins for the page's picture: each a dot, insured or refused, and
    // how far it fell (newest first, at most 240).
    let dots: Vec<Value> = rows
        .iter()
        .rev()
        .filter(|(q, ..)| !q["why"].as_str().is_some_and(|w| w.starts_with("Insurance is paused")))
        .take(240)
        .map(|(q, low_x, ..)| json!([u8::from(q["ok"].as_bool() == Some(true)), (low_x.min(1.0) * 100.0).round() / 100.0]))
        .collect();
    recent_refused.sort_by_key(|v| std::cmp::Reverse(v["at"].as_i64().unwrap_or(0)));
    recent_refused.truncate(12);
    let rate = |n: u32, of: u32| if of > 0 { json!(f64::from(n) / f64::from(of)) } else { Value::Null };
    // The demo pool: every cover users bought.
    let pool = c
        .acct
        .rest(reqwest::Method::GET, "demo_shields?select=status,cover_usd,premium_usd,payout_usd&order=id.desc&limit=5000", None)
        .await
        .ok()
        .and_then(|v| v.as_array().cloned())
        .map(|a| {
            let (mut n, mut active, mut paid, mut prem, mut out, mut cover) = (0u32, 0u32, 0u32, 0.0, 0.0, 0.0);
            for r in &a {
                if r["status"] == "void" {
                    continue;
                }
                n += 1;
                prem += num(&r["premium_usd"]);
                cover += num(&r["cover_usd"]);
                match r["status"].as_str() {
                    Some("active") => active += 1,
                    Some("paid") => {
                        paid += 1;
                        out += num(&r["payout_usd"]);
                    }
                    _ => {}
                }
            }
            json!({ "covers": n, "active": active, "paid": paid, "covered_usd": cover, "premiums_usd": prem, "payouts_usd": out })
        });
    let latest = LAST_DESIGN.lock().expect("shield design lock").clone();
    let design = latest.iter().chain(rows.iter().rev().map(|(q, ..)| q)).find_map(|q| Design::of(q).map(|d| (d, q.clone())));
    let (adjust, expected) = design.as_ref().map_or((1.0, 0.0), |(d, _)| adjust_now(d));
    let paused_now = design.as_ref().is_some_and(|(d, _)| adjust >= d.pause);
    let v = json!({
        "on": on(),
        "window_h": RECORD_SECS / 3600,
        "design": design.map(|(_, q)| json!({ "payout": q["payout"], "trigger": q["trigger"], "cap": q["cap"], "load": q["load"], "pause": q["pause"], "look_h": q["look_h"] })),
        "adjust": adjust, "expected_crashes": expected,
        "paused": paused_now,
        "record": {
            "scored": rows.len(),
            "offered": { "coins": offered.0, "crashed": rate(offered.1, offered.0), "premiums": offered.2, "payouts": offered.3,
                         "loss_ratio": if offered.2 > 0.0 { json!(offered.3 / offered.2) } else { Value::Null } },
            "too_risky": { "coins": too_risky.0, "crashed": rate(too_risky.1, too_risky.0) },
            "paused": { "coins": paused.0, "crashed": rate(paused.1, paused.0) },
        },
        "refused_crashed": recent_refused,
        "dots": dots,
        "pool": pool,
    });
    *CACHE.lock().expect("shield stats lock") = Some((Instant::now(), v.clone()));
    Json(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_round_trip() {
        for t in [0, 1_796_376_964, 1_798_761_600 + 86_399] {
            let s = chrono_iso(t);
            assert_eq!(parse_ts(&s), Some(t), "{s}");
        }
        assert_eq!(parse_ts("2026-12-08T03:30:00.123+00:00"), parse_ts("2026-12-08T03:30:00Z"));
        assert_eq!(chrono_iso(0), "1970-01-01T00:00:00Z");
    }

    #[test]
    fn prices_from_the_design() {
        let raw = json!({ "chance": 0.05, "payout": 0.7, "trigger": 0.3, "cap": 0.2, "load": 0.5, "min_premium": 0.002, "look_h": 24, "pause": 2.0, "adjust_min": 0.7, "adjust_max": 5.0 });
        let q = priced(&raw).unwrap();
        // No outcomes yet: adjust 1, premium 0.05 x 0.7 x 1.5.
        assert_eq!(q["ok"], true);
        assert!((q["premium"].as_f64().unwrap() - 0.0525).abs() < 1e-6);
        let with = |c: f64| {
            let mut r = raw.clone();
            r["chance"] = json!(c);
            r
        };
        assert_eq!(priced(&with(0.35)).unwrap()["ok"], false);
        assert!((priced(&with(0.0001)).unwrap()["premium"].as_f64().unwrap() - 0.002).abs() < 1e-9);
        assert!(priced(&json!({ "chance": 0.05 })).is_none());
    }
}
