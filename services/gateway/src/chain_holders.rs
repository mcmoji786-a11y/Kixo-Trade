//! A coin's real top holders, read from chain for the trade page's Holders tab. The live
//! book only knows wallets it saw trade, so a graduated coin or one opened late starts
//! with an empty list that fills slowly; this puts the biggest holders there at once.
//! Cached per coin and refreshed in the background, so the page never waits on it.

use crate::rpc::{self, ChainHolder};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long a list is used before it is read again.
const FRESH: Duration = Duration::from_secs(20);
/// Coins kept; the oldest go first past this.
const MAX: usize = 500;

#[derive(Clone)]
pub struct Entry {
    pub holders: Vec<ChainHolder>,
    pub supply: f64,
}

#[derive(Default)]
pub struct Cache {
    map: Mutex<HashMap<String, Slot>>,
}

#[derive(Default)]
struct Slot {
    at: Option<Instant>,
    entry: Option<Entry>,
    loading: bool,
}

impl Cache {
    /// The last list read for this coin (maybe a little old), and a refresh in the
    /// background when it is due.
    pub fn get(self: &Arc<Self>, http: &reqwest::Client, url: String, mint: &str) -> Option<Entry> {
        let mut map = self.map.lock().expect("chain holders lock");
        if map.len() > MAX && !map.contains_key(mint) {
            if let Some(old) = map.iter().filter(|(_, s)| !s.loading).min_by_key(|(_, s)| s.at).map(|(k, _)| k.clone()) {
                map.remove(&old);
            }
        }
        let slot = map.entry(mint.to_string()).or_default();
        let due = slot.at.is_none_or(|t| t.elapsed() >= FRESH);
        if due && !slot.loading {
            slot.loading = true;
            let (me, http, mint) = (self.clone(), http.clone(), mint.to_string());
            tokio::spawn(async move {
                let got = tokio::time::timeout(Duration::from_secs(8), rpc::top_holders(&http, &url, &mint)).await.ok().flatten();
                let mut map = me.map.lock().expect("chain holders lock");
                let slot = map.entry(mint).or_default();
                slot.loading = false;
                slot.at = Some(Instant::now());
                if let Some((holders, supply)) = got {
                    slot.entry = Some(Entry { holders, supply });
                }
            });
        }
        slot.entry.clone()
    }
}
