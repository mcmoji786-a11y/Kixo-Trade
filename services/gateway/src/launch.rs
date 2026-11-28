//! A pump.fun coin's launch, read from chain for a book that opened after it (a
//! graduated coin, or one opened after a restart): the creator from the bonding curve
//! account, then the curve's first transactions, so the trade page's Dev, Early buyers
//! and bundles are filled. Once per coin, in the background lane.

use crate::{pumpfun_tx, rpc, solana_tx, AppState};
use monexa_ingest::pumpfun::{parse_events, Event, Trade};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};

/// Pages of 1000 signatures walked back to the launch; a coin with more curve
/// transactions than this keeps only its creator.
const MAX_PAGES: usize = 40;
/// The launch's first transactions read (the early buyers are its first seconds).
const FIRST_TXS: usize = 100;
const BATCH: usize = 8;

static TRIED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

/// Starts reading the launch when the coin's book needs it (once per coin).
pub fn ensure(state: &Arc<AppState>, mint: &str) {
    if !state.books.lock().expect("books lock").needs_launch(mint) {
        return;
    }
    if !TRIED.lock().expect("launch lock").get_or_insert_with(HashSet::new).insert(mint.to_string()) {
        return;
    }
    let (state, mint) = (state.clone(), mint.to_string());
    tokio::spawn(async move {
        let found = rpc::background(load(&state, &mint)).await;
        {
            let mut books = state.books.lock().expect("books lock");
            match found {
                Some((created, trades)) => {
                    tracing::info!(mint, trades = trades.len(), "launch read from chain");
                    books.add_launch(&mint, created, trades);
                }
                None => books.launch_done(&mint),
            }
        }
        let _ = state.refresh.send(mint);
    });
}

type Launch = (i64, Vec<(String, Trade, Option<u64>)>);

async fn load(state: &Arc<AppState>, mint: &str) -> Option<Launch> {
    let url = state.config.helius_rpc_url();
    let key = solana_tx::pubkey(mint).ok()?;
    let curve = solana_tx::b58(&pumpfun_tx::bonding_curve(&key));
    let Some((owner, data)) = rpc::account_data(&state.http, &url, &curve).await else {
        tracing::info!(mint, "launch: curve account not read");
        return None;
    };
    if owner != pumpfun_tx::PROGRAM {
        return None;
    }
    let Some(c) = pumpfun_tx::Curve::parse(&data) else {
        tracing::info!(mint, len = data.len(), "launch: curve not parsed");
        return None;
    };
    state.books.lock().expect("books lock").set_creator(mint, &solana_tx::b58(&c.creator));

    // Walk the curve's signatures back to its first one.
    let mut before: Option<String> = None;
    let mut last: Vec<(String, i64, u64, bool)> = Vec::new();
    let mut prev: Vec<(String, i64, u64, bool)> = Vec::new();
    let mut reached = false;
    for _ in 0..MAX_PAGES {
        let page = rpc::signatures_page(&state.http, &url, &curve, before.as_deref(), 1000).await?;
        let n = page.len();
        if n == 0 {
            reached = true;
            break;
        }
        before = page.last().map(|s| s.0.clone());
        prev = std::mem::replace(&mut last, page);
        if n < 1000 {
            reached = true;
            break;
        }
    }
    if !reached {
        tracing::info!(mint, "launch: more curve transactions than we walk back");
        return None;
    }
    // Oldest first: the end of the last page, then the end of the one before it.
    let mut oldest: Vec<(String, u64)> = prev.into_iter().chain(last).filter(|s| s.3).map(|s| (s.0, s.2)).collect();
    oldest.reverse();
    oldest.truncate(FIRST_TXS);

    let mut created = 0i64;
    let mut trades = Vec::new();
    for chunk in oldest.chunks(BATCH) {
        let sigs: Vec<String> = chunk.iter().map(|s| s.0.clone()).collect();
        for ((sig, slot), tx) in chunk.iter().zip(rpc::transactions(&state.http, &url, &sigs).await) {
            let Some(tx) = tx else { continue };
            let logs: Vec<String> = tx["meta"]["logMessages"].as_array().map(|a| a.iter().filter_map(|l| l.as_str().map(String::from)).collect()).unwrap_or_default();
            let block_time = tx["blockTime"].as_i64().unwrap_or(0);
            for e in parse_events(sig, &logs) {
                match e {
                    Event::Create(t) if t.mint == mint => created = if t.timestamp > 0 { t.timestamp } else { block_time },
                    Event::Trade(t) if t.mint == mint => trades.push((sig.clone(), t, Some(*slot))),
                    _ => {}
                }
            }
        }
    }
    if created == 0 {
        created = trades.first().map_or(0, |t| t.1.timestamp);
    }
    (created > 0).then_some((created, trades))
}
