//! Per-token trade book built from our own pump.fun decoder: recent trades, candles,
//! and per-wallet positions (which give holders, top traders, dev and snipers).
//! Everything is in memory and dropped when the token leaves the board.

use monexa_ingest::pumpfun::{NewToken, Trade};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};

const LAMPORTS_PER_SOL: f64 = 1_000_000_000.0;
const TOKEN_DECIMALS: f64 = 1_000_000.0;
const DEFAULT_SUPPLY: u64 = 1_000_000_000_000_000;
/// Same thresholds as the market engine.
const WHALE_LAMPORTS: u64 = 5_000_000_000;
const MAX_WHALES: usize = 100;
const SNIPE_WINDOW_SECS: i64 = 3;
/// Same rule as the market engine's bundles: this many wallets buying in one slot
/// (block) early in the launch, usually one person splitting a buy across wallets.
const BUNDLE_MIN_WALLETS: usize = 3;
const BUNDLE_WINDOW_SECS: i64 = 30;
/// A holder of at least this share of supply is labelled a whale.
pub const WHALE_HOLDER_PCT: f64 = 1.0;
/// Trades below this (0.0001 SOL) are priced from reserves instead of their fill.
const MIN_PRICED_LAMPORTS: u64 = 100_000;

const MAX_TRADES: usize = 1_000;
/// Newest trades a page gets in a book snapshot.
const SNAPSHOT_TRADES: usize = 200;
/// Older labelled trades a snapshot adds for the page's filters.
const MARKED_ROWS: usize = 300;
/// Base candle size. The browser aggregates to larger intervals.
pub const CANDLE_SECS: i64 = 5;
/// 5 s candles for 6 hours.
const MAX_CANDLES: usize = 4_320;
/// Copy simulation: a follower sees a trade and lands the same order this many seconds
/// later, paying this share in fees and slippage on each side.
pub const COPY_DELAY_SECS: i64 = 3;
const COPY_COST: f64 = 0.01;
/// Copy orders waiting for their delay, per coin.
const MAX_PENDING: usize = 2_000;

#[derive(Debug, Clone, Serialize)]
pub struct TradeRow {
    pub signature: String,
    pub ts: i64,
    pub wallet: String,
    pub is_buy: bool,
    pub sol: f64,
    pub tokens: f64,
    /// Price in SOL after the trade.
    pub price_sol: f64,
    pub mc_sol: f64,
    pub whale: bool,
    pub dev: bool,
    pub sniper: bool,
    pub bundler: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Candle {
    pub t: i64,
    /// OHLC of market cap in SOL (price x supply), so the chart never needs tiny decimals.
    pub o: f64,
    pub h: f64,
    pub l: f64,
    pub c: f64,
    /// Volume in SOL.
    pub v: f64,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Position {
    pub wallet: String,
    pub buys: u32,
    pub sells: u32,
    pub bought_sol: f64,
    pub sold_sol: f64,
    pub bought_tokens: f64,
    pub sold_tokens: f64,
    /// Tokens held, as observed from trades (transfers are not seen).
    pub balance: f64,
    pub pct: f64,
    /// Realised profit in SOL: sell proceeds minus the average cost of what was sold.
    pub realized_sol: f64,
    /// Value of the remaining balance at the current price, in SOL.
    pub value_sol: f64,
    pub first_ts: i64,
    pub last_ts: i64,
    pub dev: bool,
    pub sniper: bool,
    /// Bought in a bundle: BUNDLE_MIN_WALLETS or more wallets buying in the same slot in
    /// the first BUNDLE_WINDOW_SECS of the launch (usually one person, many wallets).
    pub bundler: bool,
    /// Made a single buy of WHALE_LAMPORTS or more.
    pub big_buyer: bool,
    /// Holds the coin for a pool, curve or vault (a program account, read from chain).
    pub liquidity: bool,
    /// A follower copying this wallet COPY_DELAY_SECS late: tokens held, cost of what
    /// is held, and realised profit and cost of what was sold (SOL).
    #[serde(skip)]
    pub copy_tokens: f64,
    #[serde(skip)]
    pub copy_basis: f64,
    #[serde(skip)]
    pub copy_realized_sol: f64,
    #[serde(skip)]
    pub copy_sold_cost: f64,
}

/// A follower's order, filled at the market once its delay has passed.
struct Pending {
    wallet: String,
    due: i64,
    /// Buy: SOL to spend. Sell: share of the follower's tokens to sell.
    buy_sol: Option<f64>,
    sell_frac: f64,
}

struct Book {
    /// "curve" (pump.fun bonding curve) or the DEX of the watched pool
    /// ("pumpswap", "raydium", "orca", "meteora").
    source: String,
    /// Pool name, e.g. "MrBeast / SOL", for pool-backed books.
    pool: Option<String>,
    creator: String,
    created: i64,
    supply: f64,
    /// 10^decimals of the coin: 1e6 for pump.fun coins, read from chain for others.
    unit: f64,
    price_sol: f64,
    trades: VecDeque<TradeRow>,
    /// Trades of 5 SOL or more, kept apart: on a busy coin they fall out of the latest
    /// trades long before the hour the radar counts them over.
    whales: VecDeque<TradeRow>,
    /// Launch-window buys, dev trades and the trades of sniper and bundler wallets, kept
    /// apart (up to MARKED_ROWS) so the page's Early, Bundles and Dev filters still list
    /// them after they fall out of the latest trades.
    labelled: VecDeque<TradeRow>,
    candles: VecDeque<Candle>,
    wallets: HashMap<String, Position>,
    pending: VecDeque<Pending>,
    /// Buyers per slot during the bundle window.
    early_buyers: HashMap<u64, Vec<String>>,
    /// Every bundle found, by slot: the wallets that bought in it (kept after the window).
    bundle_groups: HashMap<u64, Vec<String>>,
    /// The launch was read from chain (launch.rs) for a book that did not see it.
    launch_loaded: bool,
}

impl Book {
    fn new(token: &NewToken) -> Self {
        let supply = token
            .reserves
            .as_ref()
            .map_or(DEFAULT_SUPPLY, |r| r.total_supply)
            .max(1) as f64
            / TOKEN_DECIMALS;
        let price_sol = token
            .reserves
            .as_ref()
            .filter(|r| r.virtual_token > 0)
            .map_or(0.0, |r| {
                (r.virtual_sol as f64 / LAMPORTS_PER_SOL)
                    / (r.virtual_token as f64 / TOKEN_DECIMALS)
            });
        Self {
            source: "curve".to_string(),
            pool: None,
            creator: token.creator.clone(),
            created: token.timestamp,
            supply,
            unit: TOKEN_DECIMALS,
            price_sol,
            trades: VecDeque::new(),
            whales: VecDeque::new(),
            labelled: VecDeque::new(),
            candles: VecDeque::new(),
            wallets: HashMap::new(),
            pending: VecDeque::new(),
            early_buyers: HashMap::new(),
            bundle_groups: HashMap::new(),
            launch_loaded: false,
        }
    }

    /// Fills follower orders whose delay has passed at the latest market price.
    fn fill_copies(&mut self, now: i64) {
        let px = self.price_sol;
        while self.pending.front().is_some_and(|o| o.due <= now) {
            let o = self.pending.pop_front().expect("front");
            if px <= 0.0 {
                continue;
            }
            let Some(p) = self.wallets.get_mut(&o.wallet) else { continue };
            match o.buy_sol {
                Some(sol) => {
                    p.copy_tokens += sol * (1.0 - COPY_COST) / px;
                    p.copy_basis += sol;
                }
                None if p.copy_tokens > 0.0 => {
                    let tokens = p.copy_tokens * o.sell_frac;
                    let cost = p.copy_basis * o.sell_frac;
                    p.copy_realized_sol += tokens * px * (1.0 - COPY_COST) - cost;
                    p.copy_sold_cost += cost;
                    p.copy_tokens -= tokens;
                    p.copy_basis -= cost;
                }
                None => {}
            }
        }
    }

    fn apply(&mut self, signature: &str, t: &Trade, slot: Option<u64>) -> TradeRow {
        self.fill_copies(t.timestamp);
        // The price a trade actually executed at (SOL paid / tokens moved), as large
        // screeners report it. The pool's post-trade spot price can differ a lot on thin
        // liquidity (verified: a drained PumpSwap pool, spot 38x below the fill price).
        // Dust trades round badly, so they fall back to the reserves. On a bonding curve
        // the virtual reserves are the price pump.fun itself quotes, so curves keep them.
        let price_sol = if self.source != "curve"
            && t.sol_amount >= MIN_PRICED_LAMPORTS
            && t.token_amount > 0
        {
            (t.sol_amount as f64 / LAMPORTS_PER_SOL) / (t.token_amount as f64 / self.unit)
        } else if t.virtual_token_reserves > 0 {
            (t.virtual_sol_reserves as f64 / LAMPORTS_PER_SOL)
                / (t.virtual_token_reserves as f64 / self.unit)
        } else {
            self.price_sol
        };
        self.price_sol = price_sol;
        let sol = t.sol_amount as f64 / LAMPORTS_PER_SOL;
        let tokens = t.token_amount as f64 / self.unit;
        let mc = price_sol * self.supply;
        let dev = !t.user.is_empty() && t.user == self.creator;
        // Some curves (Raydium LaunchLab) do not log the trader: price, volume and
        // candles still count, positions do not.
        let mut anon = Position::default();
        let p = if t.user.is_empty() {
            &mut anon
        } else {
            self.wallets
                .entry(t.user.clone())
                .or_insert_with(|| Position {
                    wallet: t.user.clone(),
                    first_ts: t.timestamp,
                    dev,
                    ..Default::default()
                })
        };
        if t.is_buy && !dev && t.timestamp - self.created <= SNIPE_WINDOW_SECS {
            p.sniper = true;
        }
        let copy = if t.user.is_empty() || dev {
            None
        } else if t.is_buy {
            Some((Some(sol), 0.0))
        } else {
            Some((None, if p.balance > 0.0 { (tokens / p.balance).min(1.0) } else { 1.0 }))
        };
        if t.is_buy {
            p.buys += 1;
            p.bought_sol += sol;
            p.bought_tokens += tokens;
            p.balance += tokens;
            if t.sol_amount >= WHALE_LAMPORTS {
                p.big_buyer = true;
            }
        } else {
            let avg_cost = if p.bought_tokens > 0.0 {
                p.bought_sol / p.bought_tokens
            } else {
                0.0
            };
            p.sells += 1;
            p.sold_sol += sol;
            p.sold_tokens += tokens;
            p.realized_sol += sol - avg_cost * tokens.min(p.balance.max(0.0));
            p.balance = (p.balance - tokens).max(0.0);
        }
        p.last_ts = p.last_ts.max(t.timestamp);
        let sniper = p.sniper;
        if let Some((buy_sol, sell_frac)) = copy {
            if self.pending.len() >= MAX_PENDING {
                self.pending.pop_front();
            }
            self.pending.push_back(Pending { wallet: t.user.clone(), due: t.timestamp + COPY_DELAY_SECS, buy_sol, sell_frac });
        }
        // Bundles: enough distinct wallets buying in the same slot early in the launch.
        // Trades without a slot (fetched pool transactions) are never counted.
        let early = t.is_buy && !dev && !t.user.is_empty() && t.timestamp - self.created <= BUNDLE_WINDOW_SECS;
        if let (true, Some(slot)) = (early, slot) {
            let buyers = self.early_buyers.entry(slot).or_default();
            if !buyers.contains(&t.user) {
                buyers.push(t.user.clone());
            }
            if buyers.len() >= BUNDLE_MIN_WALLETS {
                self.bundle_groups.insert(slot, buyers.clone());
                for w in buyers.iter() {
                    if let Some(p) = self.wallets.get_mut(w) {
                        p.bundler = true;
                    }
                }
            }
        } else if !self.early_buyers.is_empty() && t.timestamp - self.created > BUNDLE_WINDOW_SECS {
            self.early_buyers.clear();
        }
        let bundler = self.wallets.get(&t.user).is_some_and(|p| p.bundler);

        let row = TradeRow {
            signature: signature.to_string(),
            ts: t.timestamp,
            wallet: t.user.clone(),
            is_buy: t.is_buy,
            sol,
            tokens,
            price_sol,
            mc_sol: mc,
            whale: t.sol_amount >= WHALE_LAMPORTS,
            dev,
            sniper,
            bundler,
        };
        self.trades.push_front(row.clone());
        if row.whale {
            self.whales.push_front(row.clone());
            self.whales.truncate(MAX_WHALES);
        }
        // A launch-window buy may turn out to be a bundle only after more wallets buy in
        // its slot, so every one is kept; flags are refreshed when a snapshot is taken.
        if row.dev || row.sniper || row.bundler || early {
            self.labelled.push_front(row.clone());
            self.labelled.truncate(MARKED_ROWS);
        }
        self.trades.truncate(MAX_TRADES);
        self.add_candle(t.timestamp, mc, sol);
        row
    }

    /// A trade row with its wallet's sniper and bundler flags as known now (a bundle is
    /// found only once enough wallets bought in its slot, after the first rows were made).
    fn flagged(&self, r: &TradeRow) -> TradeRow {
        let mut r = r.clone();
        if let Some(p) = self.wallets.get(&r.wallet).filter(|_| !r.wallet.is_empty()) {
            r.sniper |= p.sniper;
            r.bundler |= p.bundler;
        }
        r
    }

    fn add_candle(&mut self, ts: i64, mc: f64, vol: f64) {
        let t = ts - ts.rem_euclid(CANDLE_SECS);
        match self.candles.back_mut() {
            Some(c) if c.t == t => {
                c.h = c.h.max(mc);
                c.l = c.l.min(mc);
                c.c = mc;
                c.v += vol;
            }
            // Out-of-order trade for an older bucket: fold it into the latest one.
            Some(c) if t < c.t => {
                c.v += vol;
            }
            last => {
                let o = last.map_or(mc, |c| c.c);
                self.candles.push_back(Candle {
                    t,
                    o,
                    h: o.max(mc),
                    l: o.min(mc),
                    c: mc,
                    v: vol,
                });
                if self.candles.len() > MAX_CANDLES {
                    self.candles.pop_front();
                }
            }
        }
    }

    fn positions(&self) -> Vec<Position> {
        self.wallets
            .values()
            .map(|p| Position {
                pct: p.balance / self.supply * 100.0,
                value_sol: p.balance * self.price_sol,
                ..p.clone()
            })
            .collect()
    }
}

#[derive(Default)]
pub struct Books {
    books: HashMap<String, Book>,
}

/// What the trade page receives when it opens.
#[derive(Debug, Clone, Serialize)]
pub struct BookSnapshot {
    pub source: String,
    pub pool: Option<String>,
    pub trades: Vec<TradeRow>,
    pub candles: Vec<Candle>,
    pub candle_secs: i64,
    pub supply: f64,
    /// Trades of 5 SOL or more, newest first (up to MAX_WHALES), however old.
    pub whales: Vec<TradeRow>,
    /// Older dev, sniper and bundler trades past the first `trades` rows (newest first,
    /// up to MARKED_ROWS), so the page's filters list them all, not just recent ones.
    pub marked: Vec<TradeRow>,
}

/// Holders, top traders and the dev wallet, sorted for the trade page tabs.
#[derive(Debug, Clone, Serialize)]
pub struct Wallets {
    pub holders: Vec<Position>,
    pub top_traders: Vec<Position>,
    /// The biggest buyers and sellers by SOL, for the Traders tab's other orders.
    pub top_buyers: Vec<Position>,
    pub top_sellers: Vec<Position>,
    /// Every trader of the coin, summed.
    pub trader_stats: TraderStats,
    pub dev: Option<Position>,
    pub snipers: Vec<Position>,
    pub holder_count: usize,
    /// The wallet asked for with `?wallet=`, if it traded this token.
    pub focus: Option<Position>,
}

const LIST_LIMIT: usize = 100;

/// All traders of one coin, summed (the Traders tab's header).
#[derive(Debug, Clone, Default, Serialize)]
pub struct TraderStats {
    pub traders: usize,
    pub in_profit: usize,
    pub bought_sol: f64,
    pub sold_sol: f64,
    /// The best result on this coin so far, SOL.
    pub best_pnl_sol: f64,
}

impl Books {
    pub fn add(&mut self, token: &NewToken) {
        self.books
            .entry(token.mint.clone())
            .or_insert_with(|| Book::new(token));
    }

    pub fn contains(&self, mint: &str) -> bool {
        self.books.contains_key(mint)
    }

    /// A graduated coin trading in a PumpSwap pool. Earlier history comes from the DEX
    /// indexer (prices in SOL market cap); live trades then append as usual. Wallet
    /// stats only cover trades seen live. An existing curve book is kept and continued.
    pub fn add_pool(
        &mut self,
        mint: &str,
        pool: &str,
        dex: &str,
        supply: Option<(f64, u32)>,
        seed_candles: Vec<Candle>,
        seed_trades: Vec<TradeRow>,
    ) {
        let book = self.books.entry(mint.to_string()).or_insert_with(|| Book {
            source: dex.to_string(),
            pool: None,
            creator: String::new(),
            created: 0,
            supply: supply.map_or(DEFAULT_SUPPLY as f64 / TOKEN_DECIMALS, |s| s.0),
            unit: supply.map_or(TOKEN_DECIMALS, |s| 10f64.powi(s.1 as i32)),
            price_sol: seed_trades.first().map_or(0.0, |t| t.price_sol),
            whales: seed_trades.iter().filter(|t| t.whale).take(MAX_WHALES).cloned().collect(),
            labelled: VecDeque::new(),
            trades: seed_trades.into_iter().take(MAX_TRADES).collect(),
            candles: seed_candles.into_iter().collect(),
            wallets: HashMap::new(),
            pending: VecDeque::new(),
            early_buyers: HashMap::new(),
            bundle_groups: HashMap::new(),
            launch_loaded: false,
        });
        book.source = dex.to_string();
        book.pool = Some(pool.to_string());
        // The real on-chain supply (after burns) replaces any assumed one.
        if let Some((s, decimals)) = supply.filter(|s| s.0 > 0.0) {
            book.supply = s;
            book.unit = 10f64.powi(decimals as i32);
        }
    }

    /// Older trades fetched after the book went live (newest first): rows go after the
    /// live ones, wallets are updated, and their candles fill in before the first one.
    pub fn backfill_trades(&mut self, mint: &str, older: Vec<(String, Trade)>) {
        let Some(b) = self.books.get_mut(mint) else {
            return;
        };
        let known: std::collections::HashSet<String> =
            b.trades.iter().map(|t| t.signature.clone()).collect();
        let had_live = !b.trades.is_empty();
        let live_price = b.price_sol;
        // Replay the older trades into empty series, oldest first, so candles and
        // average costs build in order; wallets accumulate into the shared map.
        let mut live_trades = std::mem::take(&mut b.trades);
        let mut live_candles = std::mem::take(&mut b.candles);
        for (sig, t) in older.iter().rev().filter(|(s, _)| !known.contains(s)) {
            b.apply(sig, t, None);
        }
        let old_trades = std::mem::replace(&mut b.trades, std::mem::take(&mut live_trades));
        let old_candles = std::mem::replace(&mut b.candles, std::mem::take(&mut live_candles));
        if had_live {
            b.price_sol = live_price;
        }
        for r in old_trades {
            if b.trades.len() >= MAX_TRADES {
                break;
            }
            b.trades.push_back(r);
        }
        let first = b.candles.front().map_or(i64::MAX, |c| c.t);
        for c in old_candles.into_iter().rev().filter(|c| c.t < first) {
            b.candles.push_front(c);
        }        // Replayed whales went in front of the live ones: put them back in time order.
        let mut whales: Vec<TradeRow> = b.whales.drain(..).collect();
        whales.sort_by(|x, y| y.ts.cmp(&x.ts));
        let mut seen = std::collections::HashSet::new();
        whales.retain(|w| seen.insert(w.signature.clone()));
        whales.truncate(MAX_WHALES);
        b.whales = whales.into();
    }

    /// Adds indexed history that arrived late (the indexer was rate limited when the
    /// pool was first watched): candles older than the book's first one go in front.
    /// Every chart with a recent candle (within `since`), to be saved to disk.
    pub fn export_candles(&self, since: i64) -> HashMap<String, Vec<Candle>> {
        self.books
            .iter()
            .filter(|(_, b)| b.candles.back().is_some_and(|c| c.t >= since))
            .map(|(m, b)| (m.clone(), b.candles.iter().cloned().collect()))
            .collect()
    }

    /// The coin's first candle and the seconds of chart its book covers, if it has one.
    /// A coin's notable trades for its replay, oldest first: every dev trade and every
    /// trade of `big_sol` or more that the book still holds (whales, marked rows and the
    /// recent trades), at most `max` (the biggest kept).
    pub fn moments(&self, mint: &str, big_sol: f64, max: usize) -> Vec<TradeRow> {
        let Some(b) = self.books.get(mint) else { return Vec::new() };
        let mut seen = std::collections::HashSet::new();
        let mut out: Vec<TradeRow> = b
            .whales
            .iter()
            .chain(b.labelled.iter())
            .chain(b.trades.iter())
            .filter(|r| r.dev || r.sol >= big_sol)
            .filter(|r| seen.insert(r.signature.clone()))
            .cloned()
            .collect();
        if out.len() > max {
            // Dev trades always stay; the rest by size.
            out.sort_by(|a, b| b.dev.cmp(&a.dev).then(b.sol.total_cmp(&a.sol)));
            out.truncate(max);
        }
        out.sort_by_key(|r| r.ts);
        out
    }

    /// A coin's market cap (SOL) at `at`: the close of its last candle by then, without
    /// copying the chart (proof lists ask this for thousands of coins).
    pub fn close_at(&self, mint: &str, at: i64) -> Option<f64> {
        self.books.get(mint)?.candles.iter().take_while(|c| c.t <= at).last().map(|c| c.c)
    }

    /// One coin's chart, oldest first (for replays).
    pub fn candles(&self, mint: &str) -> Option<Vec<Candle>> {
        self.books.get(mint).map(|b| b.candles.iter().cloned().collect())
    }

    pub fn candle_span(&self, mint: &str) -> Option<(i64, i64)> {
        self.books.get(mint).and_then(|b| {
            let first = b.candles.front()?.t;
            Some((first, b.candles.back()?.t - first))
        })
    }

    pub fn backfill_candles(&mut self, mint: &str, older: Vec<Candle>) {
        let Some(b) = self.books.get_mut(mint) else {
            return;
        };
        // History (1 minute candles) fills the start and any gap: a minute where the book
        // already has a live candle keeps it, and the minute still forming is left alone.
        let have: Vec<i64> = b.candles.iter().map(|c| c.t).collect();
        let last = have.last().copied().unwrap_or(i64::MAX);
        let covered = |t: i64, span: i64| {
            let i = have.partition_point(|&x| x < t);
            i < have.len() && have[i] < t + span
        };
        let span = older.windows(2).map(|w| (w[1].t - w[0].t).abs()).filter(|d| *d > 0).min().unwrap_or(60).clamp(CANDLE_SECS, 60);
        let before = b.candles.len();
        b.candles.extend(older.into_iter().filter(|c| c.t < last && !covered(c.t, span)));
        if b.candles.len() > before {
            b.candles.make_contiguous().sort_by_key(|c| c.t);
            while b.candles.len() > MAX_CANDLES {
                b.candles.pop_front();
            }
        }
    }

    /// The coin's creator, when the book knows it.
    pub fn creator_of(&self, mint: &str) -> Option<String> {
        self.books.get(mint).map(|b| b.creator.clone()).filter(|c| !c.is_empty())
    }

    /// Earlier trades (newest first) for a book that has none yet, such as a curve book
    /// made when its page opened: the Trades list is not empty while live ones arrive.
    pub fn seed_trade_rows(&mut self, mint: &str, older: Vec<TradeRow>) {
        let Some(b) = self.books.get_mut(mint) else { return };
        if !b.trades.is_empty() {
            return;
        }
        for r in older.into_iter().take(MAX_TRADES) {
            if r.whale {
                b.whales.push_back(r.clone());
            }
            b.trades.push_back(r);
        }
    }

    /// A book that did not see the coin's launch and has not read it from chain yet.
    pub fn needs_launch(&self, mint: &str) -> bool {
        self.books.get(mint).is_some_and(|b| !b.launch_loaded && !(b.source == "curve" && b.created > 0 && !b.creator.is_empty()))
    }

    /// The coin's creator, read from chain: its wallet and trade rows become the dev's.
    pub fn set_creator(&mut self, mint: &str, creator: &str) {
        let Some(b) = self.books.get_mut(mint) else { return };
        if !b.creator.is_empty() || creator.is_empty() {
            return;
        }
        b.creator = creator.to_string();
        if let Some(p) = b.wallets.get_mut(creator) {
            p.dev = true;
            p.sniper = false;
        }
        for t in b.trades.iter_mut().chain(b.whales.iter_mut()).chain(b.labelled.iter_mut()).filter(|t| t.wallet == creator) {
            t.dev = true;
        }
        // The creator's trades already in the tape are kept for the Dev filters too.
        let known: std::collections::HashSet<String> = b.labelled.iter().map(|t| t.signature.clone()).collect();
        let mut devs: Vec<TradeRow> = b.trades.iter().filter(|t| t.dev && !known.contains(&t.signature)).cloned().collect();
        if !devs.is_empty() {
            devs.extend(b.labelled.drain(..));
            devs.sort_by(|a, b| b.ts.cmp(&a.ts));
            devs.truncate(MARKED_ROWS);
            b.labelled = devs.into();
        }
    }

    /// The launch's first trades (oldest first, with their slots), read from chain for a
    /// book that opened later: they go into the wallets only, so the dev, the early
    /// buyers (snipers) and bundles are found as if the book had been there. The trade
    /// list, chart and price are left as they are.
    pub fn add_launch(&mut self, mint: &str, created: i64, trades: Vec<(String, Trade, Option<u64>)>) {
        let Some(b) = self.books.get_mut(mint) else { return };
        b.launch_loaded = true;
        if trades.is_empty() {
            return;
        }
        if b.created <= 0 || created < b.created {
            b.created = created;
        }
        let keep = (std::mem::take(&mut b.trades), std::mem::take(&mut b.whales), std::mem::take(&mut b.candles), std::mem::take(&mut b.pending), b.price_sol);
        let seen: std::collections::HashSet<String> = keep.0.iter().map(|t| t.signature.clone()).collect();
        for (sig, t, slot) in trades.iter().filter(|(s, _, _)| !seen.contains(s)) {
            b.apply(sig, t, *slot);
        }
        b.early_buyers.clear();
        (b.trades, b.whales, b.candles, b.pending, b.price_sol) = keep;
    }

    /// Marks a book whose launch could not be read, so it is not tried again.
    pub fn launch_done(&mut self, mint: &str) {
        if let Some(b) = self.books.get_mut(mint) {
            b.launch_loaded = true;
        }
    }

    /// The coin's last traded price in SOL, when the book has one.
    pub fn price_sol(&self, mint: &str) -> Option<f64> {
        self.books.get(mint).map(|b| b.price_sol).filter(|p| *p > 0.0)
    }

    pub fn supply(&self, mint: &str) -> Option<f64> {
        self.books.get(mint).map(|b| b.supply)
    }

    /// Price of the latest decoded pool trade (not a bonding curve) and when it happened.
    pub fn last_pool_price(&self, mint: &str) -> Option<(f64, i64)> {
        let b = self.books.get(mint).filter(|b| b.source != "curve")?;
        let t = b.trades.front()?;
        (t.price_sol > 0.0).then_some((t.price_sol, t.ts))
    }

    /// Recent trades by any of `wallets` across live books, newest first.
    pub fn trades_by(&self, wallets: &std::collections::HashSet<String>, limit: usize) -> Vec<(String, TradeRow)> {
        let mut out: Vec<(String, TradeRow)> = self
            .books
            .iter()
            .flat_map(|(m, b)| b.trades.iter().filter(|t| wallets.contains(&t.wallet)).map(move |t| (m.clone(), t.clone())))
            .collect();
        out.sort_by(|a, b| b.1.ts.cmp(&a.1.ts));
        out.truncate(limit);
        out
    }

    /// Every live book's positions, for smart-money counts.
    pub fn all_positions(&self) -> impl Iterator<Item = (&str, Vec<&Position>)> {
        self.books.iter().map(|(m, b)| (m.as_str(), b.wallets.values().collect()))
    }

    /// One book's positions, read before the book is dropped.
    /// Each bundle of a coin: its slot and the positions of the wallets in it.
    pub fn bundles(&self, mint: &str) -> Vec<(u64, Vec<Position>)> {
        let Some(b) = self.books.get(mint) else { return Vec::new() };
        let mut out: Vec<(u64, Vec<Position>)> = b.bundle_groups.iter().map(|(slot, ws)| (*slot, ws.iter().filter_map(|w| b.wallets.get(w).cloned()).collect())).collect();
        out.sort_by_key(|(slot, _)| *slot);
        out
    }

    pub fn positions_of(&self, mint: &str) -> Vec<Position> {
        self.books.get(mint).map(|b| b.wallets.values().cloned().collect()).unwrap_or_default()
    }

    pub fn remove(&mut self, mint: &str) {
        self.books.remove(mint);
    }

    /// None when the token is not tracked.
    pub fn apply(&mut self, signature: &str, t: &Trade) -> Option<TradeRow> {
        self.apply_in_slot(signature, t, None)
    }

    /// A trade from the live stream, with the slot it landed in (bundle detection).
    pub fn apply_in_slot(&mut self, signature: &str, t: &Trade, slot: Option<u64>) -> Option<TradeRow> {
        let b = self.books.get_mut(&t.mint)?;
        // The same trade can come from the stream and from polling: count it once.
        if b.trades.iter().take(300).any(|r| r.signature == signature) {
            return None;
        }
        Some(b.apply(signature, t, slot))
    }

    pub fn snapshot(&self, mint: &str) -> Option<BookSnapshot> {
        let b = self.books.get(mint)?;
        Some(BookSnapshot {
            source: b.source.clone(),
            pool: b.pool.clone(),
            trades: b.trades.iter().take(SNAPSHOT_TRADES).map(|r| b.flagged(r)).collect(),
            whales: b.whales.iter().cloned().collect(),
            marked: b.labelled.iter().map(|r| b.flagged(r)).filter(|r| r.dev || r.sniper || r.bundler).collect(),
            candles: b.candles.iter().cloned().collect(),
            candle_secs: CANDLE_SECS,
            supply: b.supply,
        })
    }

    /// Every wallet in this coin with a label: "dev", "sniper", "bundler", "whale" (a buy
    /// of 5 SOL+ or WHALE_HOLDER_PCT of supply held). At most MAX_LABELLED wallets.
    pub fn labels(&self, mint: &str) -> Option<HashMap<String, Vec<&'static str>>> {
        const MAX_LABELLED: usize = 3_000;
        let b = self.books.get(mint)?;
        let mut out = HashMap::new();
        for p in b.wallets.values() {
            let mut l = Vec::new();
            if p.dev {
                l.push("dev");
            }
            if p.sniper {
                l.push("sniper");
            }
            if p.bundler {
                l.push("bundler");
            }
            if p.big_buyer || (p.balance > 0.0 && p.balance / b.supply * 100.0 >= WHALE_HOLDER_PCT) {
                l.push("whale");
            }
            if !l.is_empty() && out.len() < MAX_LABELLED {
                out.insert(p.wallet.clone(), l);
            }
        }
        Some(out)
    }

    pub fn wallets(&self, mint: &str, focus: Option<&str>) -> Option<Wallets> {
        let b = self.books.get(mint)?;
        let all = b.positions();
        let mut holders: Vec<Position> = all.iter().filter(|p| p.balance > 0.0).cloned().collect();
        let holder_count = holders.len();
        holders.sort_by(|a, b| b.balance.total_cmp(&a.balance));
        holders.truncate(LIST_LIMIT);

        let pnl = |p: &Position| p.realized_sol + p.value_sol - (p.bought_sol - cost_of_sold(p));
        // Profit is only known for wallets whose buys we saw: a wallet that got the coin
        // elsewhere and sold it would otherwise rank its whole sale as profit.
        let known = |p: &&Position| p.bought_sol > 0.0;
        let mut top_traders: Vec<Position> = all.iter().filter(known).cloned().collect();
        top_traders.sort_by(|a, b| pnl(b).total_cmp(&pnl(a)));
        top_traders.truncate(LIST_LIMIT);

        let mut top_buyers = all.clone();
        top_buyers.sort_by(|a, b| b.bought_sol.total_cmp(&a.bought_sol));
        top_buyers.truncate(LIST_LIMIT);
        let mut top_sellers: Vec<Position> = all.iter().filter(|p| p.sold_sol > 0.0).cloned().collect();
        top_sellers.sort_by(|a, b| b.sold_sol.total_cmp(&a.sold_sol));
        top_sellers.truncate(LIST_LIMIT);
        let trader_stats = TraderStats {
            traders: all.len(),
            in_profit: all.iter().filter(known).filter(|p| pnl(p) > 0.0).count(),
            bought_sol: all.iter().map(|p| p.bought_sol).sum(),
            sold_sol: all.iter().map(|p| p.sold_sol).sum(),
            best_pnl_sol: all.iter().filter(known).map(pnl).fold(0.0, f64::max),
        };

        let mut snipers: Vec<Position> = all.iter().filter(|p| p.sniper).cloned().collect();
        snipers.sort_by(|a, b| b.bought_sol.total_cmp(&a.bought_sol));

        Some(Wallets {
            dev: all.iter().find(|p| p.dev).cloned(),
            holders,
            top_traders,
            top_buyers,
            top_sellers,
            trader_stats,
            snipers,
            holder_count,
            focus: focus.and_then(|w| all.iter().find(|p| p.wallet == w).cloned()),
        })
    }
}

impl Wallets {
    /// Only holders, for a coin with no book (a pool Kixo does not decode).
    pub fn holders_only() -> Self {
        Wallets { holders: Vec::new(), top_traders: Vec::new(), top_buyers: Vec::new(), top_sellers: Vec::new(), trader_stats: TraderStats::default(), dev: None, snipers: Vec::new(), holder_count: 0, focus: None }
    }

    /// The coin's real top holders from chain (owner, tokens, liquidity) go first in the
    /// Holders list, with what the book knows of each wallet (labels, buys and sells).
    /// Book holders below them follow, but none above the smallest chain holder: the book
    /// only sees trades, so a balance bigger than that is out of date.
    pub fn merge_chain(&mut self, chain: &[(String, f64, bool)], supply: f64, price_sol: f64) {
        if chain.is_empty() || supply <= 0.0 {
            return;
        }
        let known: HashMap<&str, &Position> = self.holders.iter().chain(self.top_traders.iter()).map(|p| (p.wallet.as_str(), p)).collect();
        let mut out: Vec<Position> = chain
            .iter()
            .map(|(owner, amount, liquidity)| {
                let base = known.get(owner.as_str()).map(|p| (*p).clone()).unwrap_or_else(|| Position { wallet: owner.clone(), ..Default::default() });
                Position { balance: *amount, pct: amount / supply * 100.0, value_sol: amount * price_sol, liquidity: *liquidity, ..base }
            })
            .collect();
        // Fewer than 20 on chain means that is every holder.
        let full = chain.len() >= 20;
        let floor = chain.iter().map(|c| c.1).fold(f64::INFINITY, f64::min);
        let listed: std::collections::HashSet<&str> = chain.iter().map(|c| c.0.as_str()).collect();
        out.extend(self.holders.iter().filter(|p| full && !listed.contains(p.wallet.as_str()) && p.balance <= floor).cloned());
        out.sort_by(|a, b| b.balance.total_cmp(&a.balance));
        out.truncate(LIST_LIMIT);
        self.holders = out;
        self.holder_count = self.holder_count.max(self.holders.iter().filter(|p| !p.liquidity).count());
    }
}

/// Average cost of the tokens a wallet already sold, in SOL.
fn cost_of_sold(p: &Position) -> f64 {
    if p.bought_tokens > 0.0 {
        p.bought_sol / p.bought_tokens * p.sold_tokens.min(p.bought_tokens)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use monexa_ingest::pumpfun::TokenStandard;

    fn token() -> NewToken {
        NewToken {
            signature: "s".into(),
            name: "T".into(),
            symbol: "T".into(),
            uri: String::new(),
            mint: "M".into(),
            bonding_curve: "B".into(),
            creator: "DEV".into(),
            timestamp: 100,
            reserves: None,
            standard: TokenStandard::Spl,
            quote_mint: None,
            launchpad: "pump.fun".to_string(),
        }
    }

    fn trade(user: &str, buy: bool, sol: u64, tokens: u64, ts: i64) -> Trade {
        Trade {
            mint: "M".into(),
            sol_amount: sol,
            token_amount: tokens,
            is_buy: buy,
            user: user.into(),
            timestamp: ts,
            virtual_sol_reserves: 30_000_000_000,
            virtual_token_reserves: 1_000_000_000_000_000,
            real_token_reserves: 0,
        }
    }

    #[test]
    fn creator_learned_later_keeps_the_dev_trades() {
        let mut books = Books::default();
        books.add_pool("M", "pool", "pumpswap", None, Vec::new(), Vec::new());
        books.apply("d1", &trade("DEV", false, 2_000_000_000, 10_000_000_000, 5_000)).unwrap();
        books.apply("x1", &trade("OTHER", true, 100_000_000, 1_000_000_000, 5_001)).unwrap();
        assert!(books.snapshot("M").unwrap().marked.is_empty(), "creator unknown: nothing marked");
        books.set_creator("M", "DEV");
        let snap = books.snapshot("M").unwrap();
        assert!(snap.marked.iter().any(|t| t.signature == "d1" && t.dev));
        assert!(snap.trades.iter().any(|t| t.signature == "d1" && t.dev));
        assert!(!snap.marked.iter().any(|t| t.signature == "x1"));
    }

    #[test]
    fn launch_read_later_finds_dev_and_snipers() {
        let mut books = Books::default();
        books.add_pool("M", "pool", "pumpswap", None, Vec::new(), Vec::new());
        books.apply("live", &trade("LATE", true, 1_000_000_000, 10_000_000_000, 5_000)).unwrap();
        assert!(books.needs_launch("M"));
        books.set_creator("M", "DEV");
        assert!(books.snapshot("M").unwrap().marked.iter().all(|t| t.wallet != "DEV" || t.dev), "dev rows in the filters list are the dev's");
        books.add_launch("M", 100, vec![("d".into(), trade("DEV", true, 1_000_000_000, 10_000_000_000, 100), Some(7)), ("s".into(), trade("SNIPE", true, 100_000_000, 1_000_000_000, 101), Some(8))]);
        assert!(!books.needs_launch("M"));
        let w = books.wallets("M", None).unwrap();
        assert_eq!(w.dev.as_ref().map(|d| d.wallet.as_str()), Some("DEV"));
        assert_eq!(w.snipers.iter().map(|p| p.wallet.as_str()).collect::<Vec<_>>(), ["SNIPE"]);
        // The trade list stays the live one.
        assert_eq!(books.snapshot("M").unwrap().trades.len(), 1);
    }

    #[test]
    fn launch_trades_stay_for_the_filters() {
        let mut books = Books::default();
        books.add(&token());
        books.apply("d", &trade("DEV", true, 1_000_000_000, 10_000_000_000, 100)).unwrap();
        books.apply("s", &trade("SNIPE", true, 100_000_000, 1_000_000_000, 101)).unwrap();
        for (i, w) in ["B1", "B2", "B3"].iter().enumerate() {
            books.apply_in_slot(&format!("b{i}"), &trade(w, true, 100_000_000, 1_000_000_000, 110), Some(7)).unwrap();
        }
        // Far more later trades than the book keeps.
        for i in 0..1_200 {
            books.apply(&format!("t{i}"), &trade("LATE", i % 2 == 0, 10_000_000, 100_000_000, 500 + i)).unwrap();
        }
        let snap = books.snapshot("M").unwrap();
        assert!(snap.trades.iter().all(|t| t.wallet == "LATE"), "the launch left the latest trades");
        let sig = |s: &str| snap.marked.iter().find(|t| t.signature == s).cloned();
        assert!(sig("d").is_some_and(|t| t.dev));
        assert!(sig("s").is_some_and(|t| t.sniper));
        // B1 bought before the bundle was known: its row is flagged now.
        assert!(sig("b0").is_some_and(|t| t.bundler), "first bundle buyer flagged at snapshot");
        assert!(sig("b2").is_some_and(|t| t.bundler));
    }

    #[test]
    fn replay_moments_are_dev_and_big_trades_in_time_order() {
        let mut books = Books::default();
        books.add(&token());
        books.apply("d", &trade("DEV", true, 1_000_000_000, 10_000_000_000, 100)).unwrap();
        books.apply("small", &trade("A", true, 100_000_000, 1_000_000_000, 101)).unwrap();
        books.apply("big", &trade("B", true, 3_000_000_000, 10_000_000_000, 102)).unwrap();
        books.apply("whale", &trade("C", false, 6_000_000_000, 10_000_000_000, 103)).unwrap();
        books.apply("ds", &trade("DEV", false, 500_000_000, 10_000_000_000, 104)).unwrap();
        let m = books.moments("M", 2.0, 10);
        assert_eq!(m.iter().map(|r| r.signature.as_str()).collect::<Vec<_>>(), ["d", "big", "whale", "ds"]);
        // Over the cap: dev trades stay, then the biggest.
        let m = books.moments("M", 2.0, 3);
        assert_eq!(m.iter().map(|r| r.signature.as_str()).collect::<Vec<_>>(), ["d", "whale", "ds"]);
    }

    #[test]
    fn labels_dev_snipers_bundles_and_whales() {
        let mut books = Books::default();
        books.add(&token());
        books.apply("d", &trade("DEV", true, 1_000_000_000, 10_000_000_000, 100)).unwrap();
        books.apply("s", &trade("SNIPE", true, 100_000_000, 1_000_000_000, 101)).unwrap();
        // Three wallets in the same slot, 10 s in: a bundle.
        for (i, w) in ["B1", "B2", "B3"].iter().enumerate() {
            let row = books.apply_in_slot(&format!("b{i}"), &trade(w, true, 100_000_000, 1_000_000_000, 110), Some(7)).unwrap();
            assert_eq!(row.bundler, i == 2, "the third buyer completes the bundle");
        }
        // Two in one slot is not a bundle; three in the same second but different slots
        // (an ordinary busy launch) are not; nor are late buyers, or trades without a slot.
        books.apply_in_slot("x1", &trade("PAIR1", true, 100_000_000, 1_000_000_000, 115), Some(20)).unwrap();
        books.apply_in_slot("x2", &trade("PAIR2", true, 100_000_000, 1_000_000_000, 115), Some(20)).unwrap();
        for (i, w) in ["S1", "S2", "S3"].iter().enumerate() {
            books.apply_in_slot(w, &trade(w, true, 100_000_000, 1_000_000_000, 116), Some(30 + i as u64)).unwrap();
        }
        for w in ["N1", "N2", "N3"] {
            books.apply(w, &trade(w, true, 100_000_000, 1_000_000_000, 117)).unwrap();
        }
        for w in ["L1", "L2", "L3"] {
            books.apply_in_slot(w, &trade(w, true, 100_000_000, 1_000_000_000, 200), Some(99)).unwrap();
        }
        // A 5 SOL buy, and a holder of more than 1% of supply.
        books.apply("w", &trade("BIG", true, 5_000_000_000, 1_000_000_000, 300)).unwrap();
        books.apply("h", &trade("HOLDER", true, 1_000_000_000, 20_000_000_000_000, 301)).unwrap();

        let l = books.labels("M").unwrap();
        assert_eq!(l["DEV"], vec!["dev"]);
        assert_eq!(l["SNIPE"], vec!["sniper"]);
        for w in ["B1", "B2", "B3"] {
            assert_eq!(l[w], vec!["bundler"], "{w}");
        }
        assert_eq!(l["BIG"], vec!["whale"]);
        assert_eq!(l["HOLDER"], vec!["whale"]);
        for w in ["PAIR1", "PAIR2", "S1", "S2", "S3", "N1", "N2", "N3", "L1", "L2", "L3"] {
            assert!(!l.contains_key(w), "{w} has no label");
        }
    }

    #[test]
    fn tracks_positions_dev_snipers_and_candles() {
        let mut books = Books::default();
        books.add(&token());
        books
            .apply("a", &trade("DEV", true, 1_000_000_000, 10_000_000_000, 100))
            .unwrap();
        let s = books
            .apply(
                "b",
                &trade("SNIPE", true, 6_000_000_000, 50_000_000_000, 102),
            )
            .unwrap();
        assert!(s.sniper && s.whale && !s.dev);
        books
            .apply(
                "c",
                &trade("LATE", true, 1_000_000_000, 10_000_000_000, 200),
            )
            .unwrap();
        // Sniper sells half for more than it paid for that half.
        books
            .apply(
                "d",
                &trade("SNIPE", false, 4_000_000_000, 25_000_000_000, 210),
            )
            .unwrap();

        let w = books.wallets("M", Some("LATE")).unwrap();
        assert_eq!(w.focus.as_ref().unwrap().wallet, "LATE");
        assert_eq!(w.holder_count, 3);
        assert!(w.dev.as_ref().unwrap().dev);
        assert_eq!(w.snipers.len(), 1);
        let sniper = &w.snipers[0];
        assert!((sniper.balance - 25_000.0).abs() < 1e-6);
        assert!(
            (sniper.realized_sol - 1.0).abs() < 1e-9,
            "sold 4 SOL, half cost 3 SOL"
        );

        let snap = books.snapshot("M").unwrap();
        assert_eq!(snap.trades.len(), 4);
        assert_eq!(snap.trades[0].signature, "d", "newest first");
        assert_eq!(snap.candles.len(), 3, "100 and 102 share the 100 bucket");
        assert!(books
            .apply(
                "e",
                &Trade {
                    mint: "X".into(),
                    ..trade("A", true, 1, 1, 1)
                }
            )
            .is_none());

        // Older history arriving later lands behind the live rows and before the candles.
        books.backfill_trades(
            "M",
            vec![
                ("old2".into(), trade("OLD", false, 1, 1, 90)),
                ("old1".into(), trade("OLD", true, 2, 2, 85)),
            ],
        );
        let snap = books.snapshot("M").unwrap();
        assert_eq!(snap.trades[0].signature, "d", "live rows stay first");
        assert_eq!(snap.trades.last().unwrap().signature, "old1");
        assert_eq!(snap.candles[0].t, 85);
        assert_eq!(snap.candles[1].t, 90);
    }

    /// A trade that leaves the curve at `mult` times the starting price.
    fn at(user: &str, buy: bool, sol: u64, ts: i64, mult: f64) -> Trade {
        Trade { virtual_sol_reserves: (30_000_000_000.0 * mult) as u64, ..trade(user, buy, sol, 1_000_000, ts) }
    }

    #[test]
    fn simulates_a_late_follower() {
        let mut books = Books::default();
        books.add(&token());
        books.apply("a", &at("LEAD", true, 1_000_000_000, 100, 1.0)).unwrap();
        // The price doubles before the follower's order lands three seconds later.
        books.apply("b", &at("X", true, 1_000_000, 101, 2.0)).unwrap();
        books.apply("c", &at("Y", true, 1_000_000, 103, 2.5)).unwrap();
        books.apply("d", &at("LEAD", false, 1_000_000_000, 104, 3.0)).unwrap();
        books.apply("e", &at("Z", true, 1_000_000, 107, 1.0)).unwrap();
        let p = books.positions_of("M").into_iter().find(|p| p.wallet == "LEAD").unwrap();
        // Bought 0.99 SOL of tokens at 2x, sold them at 3x less 1%: 1.0 SOL cost, 1.470 back.
        assert!((p.copy_sold_cost - 1.0).abs() < 1e-9, "{}", p.copy_sold_cost);
        assert!((p.copy_realized_sol - (0.99 * 0.99 * 1.5 - 1.0)).abs() < 1e-9, "{}", p.copy_realized_sol);
        assert!(p.copy_tokens.abs() < 1e-9);
    }

    #[test]
    fn history_fills_the_start_and_gaps_only() {
        let mut books = Books::default();
        books.add(&token());
        // Live trades at 600s and from 1800s on: a gap between them.
        for (i, ts) in [600, 1800, 1805, 1900].iter().enumerate() {
            books.apply(&format!("t{i}"), &trade("W", true, 100_000_000, 1_000_000_000, *ts)).unwrap();
        }
        let c = |t: i64| Candle { t, o: 1.0, h: 1.0, l: 1.0, c: 1.0, v: 0.0 };
        books.backfill_candles("M", (0..=32).map(|m| c(m * 60)).collect());
        let ts: Vec<i64> = books.books["M"].candles.iter().map(|c| c.t).collect();
        assert!(ts.windows(2).all(|w| w[0] < w[1]), "sorted, no duplicates: {ts:?}");
        assert_eq!(ts.first(), Some(&0), "the start is filled");
        assert!(ts.contains(&1200), "the gap is filled");
        // Minutes with live candles keep them, and nothing is added after the newest.
        let live = |t: i64| books.books["M"].candles.iter().any(|c| c.t == t && c.v > 0.0);
        assert!(live(600) && live(1800) && live(1900));
        assert!(!ts.contains(&1860) && !ts.contains(&1920));
        assert_eq!(ts.last(), Some(&1900));
    }
    #[test]
    fn chain_holders_lead() {
        let p = |w: &str, bal: f64| Position { wallet: w.into(), balance: bal, buys: 2, sniper: w == "a", ..Default::default() };
        let mut w = Wallets::holders_only();
        w.holders = vec![p("a", 50.0), p("stale", 900.0)];
        w.holder_count = 2;
        // Fewer than 20 on chain: that is every holder, the stale book row goes.
        w.merge_chain(&[("pool".into(), 600.0, true), ("a".into(), 300.0, false), ("b".into(), 100.0, false)], 1000.0, 0.001);
        let ws: Vec<&str> = w.holders.iter().map(|h| h.wallet.as_str()).collect();
        assert_eq!(ws, ["pool", "a", "b"]);
        assert!(w.holders[0].liquidity);
        assert!(w.holders[1].sniper && w.holders[1].buys == 2, "keeps what the book knows");
        assert!((w.holders[1].pct - 30.0).abs() < 1e-9);
        assert_eq!(w.holder_count, 2);
    }

}
