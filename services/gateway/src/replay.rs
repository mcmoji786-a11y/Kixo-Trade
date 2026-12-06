//! Replays (admin switch `replay`): a coin's chart and what Kixo AI said about it, for the
//! web app to play back a trade (where it was bought and sold) or a coin's story.
//!
//! `GET /replay/{mint}` answers with the chart (Kixo's own 5-second candles while the coin
//! is in memory or saved; otherwise its pool's 1-minute history) and Kixo AI's calls: the
//! 30-second early read and the 2-minute score, each with the time it was given. The
//! chart is in market cap (SOL) when Kixo built it, in USD price from the pool history;
//! the replay only needs moves, so `unit` says which.
//!
//! Sharing (admin switch `replay_share`): `POST /replay/share` saves a replay as the server
//! sees it (its own chart, its own AI calls, and for a trade the user's own demo trades read
//! from the database, never numbers sent by the browser, so nobody can share a made-up
//! replay under Kixo's name) to `data/replays/<id>.json`; `GET /replay/shared/<id>` gives it
//! back to anyone with the link. Saved replays keep their chart after Kixo forgets the coin.

use crate::{ai_risk, book::Candle, candle_store, dex, AppState};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use ring::rand::{SecureRandom, SystemRandom};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

#[derive(Clone)]
pub struct ReplayCtx {
    pub app: Arc<AppState>,
    pub admin: Arc<crate::admin::AdminState>,
    pub acct: Arc<crate::account::AccountState>,
}

type ApiErr = (StatusCode, String);
const DIR: &str = "data/replays";
/// Shares per account per hour.
const SHARES_PER_HOUR: usize = 30;
/// Candles kept in a saved replay (the chart around the trade or the coin's story).
const SAVED_CANDLES: usize = 800;
static RECENT: Mutex<Option<HashMap<String, Vec<i64>>>> = Mutex::new(None);

/// Candles sent at most: the newest ones (6 hours of 5-second candles).
const MAX_CANDLES: usize = 4_320;
/// A coin replay's big trades: this many SOL or more (dev trades always count).
const BIG_SOL: f64 = 2.0;
const MAX_MOMENTS: usize = 150;

pub async fn handler(State(c): State<ReplayCtx>, Path(mint): Path<String>) -> Result<Json<Value>, StatusCode> {
    if !c.admin.replay() {
        return Err(StatusCode::NOT_FOUND);
    }
    if !crate::is_mint(&mint) {
        return Err(StatusCode::BAD_REQUEST);
    }
    Ok(Json(build(&c, &mint).await))
}

/// A coin's replay data as the server sees it now.
async fn build(c: &ReplayCtx, mint: &str) -> Value {
    let mint = mint.to_string();
    // Copied under the lock, the JSON is built after (the gateway's lock rule).
    // Name, ticker and logo, so a viewer can find the coin themselves: the launch feed,
    // else the market list, else Jupiter (cached).
    let (mut symbol, launched, sol_usd, mut name, mut image) = {
        let board = c.app.board.lock().expect("board lock");
        let launch = board.tokens.get(&mint).map(|t| (t.token.symbol.clone(), t.token.timestamp, t.token.name.clone(), t.meta.as_ref().and_then(|m| m.image.clone())));
        let market = || board.markets.all().into_iter().find(|t| t.mint == mint).map(|t| (t.symbol, 0, t.name, t.image));
        let (s, l, n, i) = launch.or_else(market).unwrap_or_default();
        (s, l, board.sol_usd, n, i)
    };
    // A coin that is gone keeps what Kixo AI recorded with its call.
    if symbol.is_empty() || name.is_empty() || image.is_none() {
        let (s2, n2, i2) = ai_risk::identity(&mint);
        if symbol.is_empty() {
            symbol = s2;
        }
        if name.is_empty() {
            name = n2;
        }
        image = image.or(i2);
    }
    if image.is_none() || symbol.is_empty() {
        if let Some(Some(t)) = crate::lookup_token(&c.app, &mint).await {
            if symbol.is_empty() {
                symbol = t.symbol;
            }
            if name.is_empty() {
                name = t.name;
            }
            image = image.or(t.image);
        }
    }
    let own = c.app.books.lock().expect("books lock").candles(&mint);
    let own = own.filter(|v| !v.is_empty()).or_else(|| candle_store::get(&mint).filter(|v| !v.is_empty()));
    let (candles, secs, unit) = match own {
        Some(v) => (v, crate::book::CANDLE_SECS, "mcap_sol"),
        None => match dex::history(&c.app.http, &c.app.dex, &mint).await {
            Some(h) if !h.candles.is_empty() => {
                (h.candles.iter().map(|d| Candle { t: d.t, o: d.o, h: d.h, l: d.l, c: d.c, v: d.v }).collect(), h.candle_secs, "usd")
            }
            _ => (Vec::new(), crate::book::CANDLE_SECS, "mcap_sol"),
        },
    };
    let candles = tail(candles, MAX_CANDLES);
    let (moments, dev, dev_pos) = {
        let books = c.app.books.lock().expect("books lock");
        let dev_pos = books.positions_of(&mint).into_iter().find(|p| p.dev);
        (books.moments(&mint, BIG_SOL, MAX_MOMENTS), books.creator_of(&mint), dev_pos)
    };
    // The dev's whole record in this coin: what they put in and took out, and how much of
    // what they bought they sold.
    let dev_pos = dev_pos.map(|p| {
        let sold_share = if p.bought_tokens > 0.0 { (p.sold_tokens / p.bought_tokens).min(1.0) } else { 0.0 };
        json!({ "bought_sol": p.bought_sol, "sold_sol": p.sold_sol, "sold_share": sold_share, "last_ts": p.last_ts })
    });
    let moments: Vec<Value> = moments
        .iter()
        .map(|r| json!({ "ts": r.ts, "buy": r.is_buy, "sol": r.sol, "mc_sol": r.mc_sol, "dev": r.dev || dev.as_deref() == Some(r.wallet.as_str()), "wallet": r.wallet }))
        .collect();
    let ai = ai_risk::calls_for(&c.admin, &mint);
    json!({
        "mint": mint,
        "symbol": symbol,
        "name": name,
        "image": image,
        "launched": (launched > 0).then_some(launched),
        "candle_secs": secs,
        "unit": unit,
        // SOL in USD now, so a market cap in SOL reads in dollars.
        "sol_usd": sol_usd,
        "candles": candles,
        "ai": ai,
        "moments": moments,
        "dev": dev_pos,
    })
}

#[derive(Deserialize)]
pub struct ShareIn {
    /// "coin" (the coin's story) or "demo" (the user's own demo trades in `ids`).
    kind: String,
    mint: String,
    #[serde(default)]
    ids: Vec<i64>,
}

/// `POST /replay/share`: saves the replay and answers `{ "id": ... }` for its link.
pub async fn share(State(c): State<ReplayCtx>, headers: HeaderMap, Json(q): Json<ShareIn>) -> Result<Json<Value>, ApiErr> {
    if !c.admin.replay() || !c.admin.replay_share() {
        return Err((StatusCode::NOT_FOUND, "Sharing replays is switched off".into()));
    }
    if !crate::is_mint(&q.mint) {
        return Err((StatusCode::BAD_REQUEST, "Not a coin address".into()));
    }
    let u = c.acct.user(&headers).await?;
    if !allow(&u.id, now()) {
        return Err((StatusCode::TOO_MANY_REQUESTS, "That is a lot of shares: try again in a while".into()));
    }
    let (marks, who) = match q.kind.as_str() {
        "coin" => (Vec::new(), "Coin replay, launch to now".to_string()),
        "demo" => {
            let ids: Vec<String> = q.ids.iter().take(50).map(|i| i.to_string()).collect();
            if ids.is_empty() {
                return Err((StatusCode::BAD_REQUEST, "Pick a trade".into()));
            }
            let rows = c
                .acct
                .rest(
                    reqwest::Method::GET,
                    &format!("demo_trades?user_id=eq.{}&id=in.({})&select=mint,side,usd,price_usd,realized_usd,ts&order=ts.asc", u.id, ids.join(",")),
                    None,
                )
                .await?;
            let marks: Vec<Value> = rows
                .as_array()
                .map(|r| r.iter().filter(|t| t["mint"] == q.mint.as_str()).map(mark).collect())
                .unwrap_or_default();
            if marks.is_empty() {
                return Err((StatusCode::NOT_FOUND, "That trade was not found".into()));
            }
            // The trader's public handle when they have one, never a name sent by the browser.
            let handle = c
                .acct
                .rest(reqwest::Method::GET, &format!("trader_profiles?user_id=eq.{}&public=eq.true&select=handle", u.id), None)
                .await
                .ok()
                .and_then(|v| v[0]["handle"].as_str().map(str::to_string));
            (marks, handle.map_or_else(|| "A Kixo demo trade".to_string(), |h| format!("@{h}'s demo trade")))
        }
        _ => return Err((StatusCode::BAD_REQUEST, "Unknown replay".into())),
    };
    let mut data = build(&c, &q.mint).await;
    trim(&mut data, &marks, now());
    let id = new_id().ok_or((StatusCode::INTERNAL_SERVER_ERROR, "Try again".to_string()))?;
    let saved = json!({ "id": id, "kind": q.kind, "who": who, "marks": marks, "created": now(), "data": data });
    let body = serde_json::to_vec(&saved).map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Try again".to_string()))?;
    tokio::fs::create_dir_all(DIR).await.map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Try again".to_string()))?;
    tokio::fs::write(format!("{DIR}/{id}.json"), body).await.map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Try again".to_string()))?;
    Ok(Json(json!({ "id": id })))
}

/// `GET /replay/shared/{id}`: a saved replay, for anyone with its link.
pub async fn shared(State(c): State<ReplayCtx>, Path(id): Path<String>) -> Result<Json<Value>, StatusCode> {
    if !c.admin.replay() || !c.admin.replay_share() {
        return Err(StatusCode::NOT_FOUND);
    }
    if !valid_id(&id) {
        return Err(StatusCode::NOT_FOUND);
    }
    let body = tokio::fs::read(format!("{DIR}/{id}.json")).await.map_err(|_| StatusCode::NOT_FOUND)?;
    serde_json::from_slice(&body).map(Json).map_err(|_| StatusCode::NOT_FOUND)
}

/// One demo trade as a replay mark (the same shape the web app's ReplayMark has).
fn mark(t: &Value) -> Value {
    let num = |k: &str| t[k].as_f64().or_else(|| t[k].as_str().and_then(|s| s.parse().ok()));
    json!({
        "ts": crate::ops::parse_ts(t["ts"].as_str().unwrap_or("")),
        "side": t["side"],
        "usd": num("usd"),
        "price": num("price_usd").unwrap_or(0.0),
        "realized": num("realized_usd"),
    })
}

/// Keeps what the replay shows: candles and big trades from a while before the story starts
/// (launch, first trade or first AI call) to after it ends, the candles thinned to
/// SAVED_CANDLES.
fn trim(data: &mut Value, marks: &[Value], now: i64) {
    let ts = |v: &Value| v.as_i64();
    let mut starts: Vec<i64> = marks.iter().filter_map(|m| ts(&m["ts"])).collect();
    starts.extend(ts(&data["launched"]));
    starts.extend(ts(&data["ai"]["score"]["at"]));
    starts.extend(ts(&data["ai"]["early"]["at"]));
    let first_mark = marks.iter().filter_map(|m| ts(&m["ts"])).min();
    let last_mark = marks.iter().filter_map(|m| ts(&m["ts"])).max();
    // A trade's story starts at most an hour before its first trade.
    let t0 = match first_mark {
        Some(f) => starts.into_iter().filter(|t| *t >= f - 3600).min().unwrap_or(f) - 900,
        None => starts.into_iter().min().unwrap_or(now - 6 * 3600) - 900,
    };
    let t1 = last_mark.map_or(now, |l| (l + 900).min(now));
    if let Some(cs) = data["candles"].as_array_mut() {
        // The candle before t0 stays: it is the price the chart starts from.
        let before = cs.iter().filter(|c| ts(&c["t"]).is_some_and(|t| t < t0)).last().cloned();
        let mut kept: Vec<Value> = before.into_iter().chain(cs.iter().filter(|c| ts(&c["t"]).is_some_and(|t| t >= t0 && t <= t1)).cloned()).collect();
        if kept.len() > SAVED_CANDLES {
            let step = kept.len().div_ceil(SAVED_CANDLES);
            let last = kept.last().cloned();
            kept = kept.into_iter().step_by(step).collect();
            if let Some(l) = last {
                if kept.last() != Some(&l) {
                    kept.push(l);
                }
            }
        }
        *cs = kept;
    }
    if let Some(ms) = data["moments"].as_array_mut() {
        ms.retain(|m| ts(&m["ts"]).is_some_and(|t| t >= t0 && t <= t1));
        // Wallet addresses are not needed to tell the story.
        for m in ms.iter_mut() {
            if let Some(o) = m.as_object_mut() {
                o.remove("wallet");
            }
        }
    }
}

fn allow(user: &str, now: i64) -> bool {
    let mut g = RECENT.lock().expect("replay shares lock");
    let map = g.get_or_insert_with(HashMap::new);
    map.retain(|_, v| {
        v.retain(|t| now - t < 3600);
        !v.is_empty()
    });
    let v = map.entry(user.to_string()).or_default();
    if v.len() >= SHARES_PER_HOUR {
        return false;
    }
    v.push(now);
    true
}

const ALPHABET: &[u8] = b"abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ID_LEN: usize = 10;

fn new_id() -> Option<String> {
    let mut raw = [0u8; ID_LEN];
    SystemRandom::new().fill(&mut raw).ok()?;
    Some(raw.iter().map(|b| ALPHABET[*b as usize % ALPHABET.len()] as char).collect())
}

fn valid_id(id: &str) -> bool {
    id.len() == ID_LEN && id.bytes().all(|b| ALPHABET.contains(&b))
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// The newest `n` candles, oldest first.
fn tail(mut v: Vec<Candle>, n: usize) -> Vec<Candle> {
    v.sort_by_key(|c| c.t);
    if v.len() > n {
        v.drain(..v.len() - n);
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(t: i64) -> Candle {
        Candle { t, o: 1.0, h: 1.0, l: 1.0, c: 1.0, v: 0.0 }
    }

    #[test]
    fn ids_are_link_safe_and_checked() {
        let id = new_id().unwrap();
        assert!(valid_id(&id));
        assert!(!valid_id("../../etc"));
        assert!(!valid_id("abc"));
        assert!(!valid_id("abcdefghi0"), "0 is not in the alphabet");
    }

    #[test]
    fn a_saved_trade_keeps_its_window_and_drops_wallets() {
        let candles: Vec<Value> = (0..2000).map(|i| json!({ "t": 1_000 + i * 5, "c": 1.0 })).collect();
        let mut d = json!({ "launched": 1_000, "candles": candles, "ai": { "score": { "at": 1_120 } }, "moments": [ { "ts": 1_050, "wallet": "W" }, { "ts": 6_050, "wallet": "V" }, { "ts": 9_000, "wallet": "X" } ] });
        let marks = vec![json!({ "ts": 6_000 }), json!({ "ts": 6_100 })];
        trim(&mut d, &marks, 20_000);
        let cs = d["candles"].as_array().unwrap();
        // The launch is over an hour before the first trade, so the window starts 15 minutes
        // before the trade, with the last candle before it.
        assert_eq!(cs.first().unwrap()["t"].as_i64().unwrap(), 5_095);
        assert!(cs.last().unwrap()["t"].as_i64().unwrap() <= 6_100 + 900);
        assert!(cs.len() <= SAVED_CANDLES + 1);
        let ms = d["moments"].as_array().unwrap();
        assert_eq!(ms.len(), 1);
        assert!(ms[0].get("wallet").is_none());
    }

    #[test]
    fn shares_are_limited_per_hour() {
        let u = format!("test-{}", now());
        for _ in 0..SHARES_PER_HOUR {
            assert!(allow(&u, 100));
        }
        assert!(!allow(&u, 100));
        assert!(allow(&u, 100 + 3600));
    }

    #[test]
    fn keeps_the_newest_candles_in_time_order() {
        let v = tail(vec![c(30), c(10), c(20), c(40)], 3);
        assert_eq!(v.iter().map(|c| c.t).collect::<Vec<_>>(), vec![20, 30, 40]);
    }
}
