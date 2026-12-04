//! Replays (admin switch `replay`): a coin's chart and what Kixo AI said about it, for the
//! web app to play back a trade (where it was bought and sold) or a coin's story.
//!
//! `GET /replay/{mint}` answers with the chart (Kixo's own 5-second candles while the coin
//! is in memory or saved; otherwise its pool's 1-minute history) and Kixo AI's calls: the
//! 30-second early read and the 2-minute score, each with the time it was given. The
//! chart is in market cap (SOL) when Kixo built it, in USD price from the pool history;
//! the replay only needs moves, so `unit` says which.

use crate::{ai_risk, book::Candle, candle_store, dex, AppState};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Clone)]
pub struct ReplayCtx {
    pub app: Arc<AppState>,
    pub admin: Arc<crate::admin::AdminState>,
}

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
    // Copied under the lock, the JSON is built after (the gateway's lock rule).
    let (symbol, launched) = {
        let board = c.app.board.lock().expect("board lock");
        board.tokens.get(&mint).map(|t| (t.token.symbol.clone(), t.token.timestamp)).unwrap_or_default()
    };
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
    Ok(Json(json!({
        "mint": mint,
        "symbol": symbol,
        "launched": (launched > 0).then_some(launched),
        "candle_secs": secs,
        "unit": unit,
        "candles": candles,
        "ai": ai,
        "moments": moments,
        "dev": dev_pos,
    })))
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
    fn keeps_the_newest_candles_in_time_order() {
        let v = tail(vec![c(30), c(10), c(20), c(40)], 3);
        assert_eq!(v.iter().map(|c| c.t).collect::<Vec<_>>(), vec![20, 30, 40]);
    }
}
