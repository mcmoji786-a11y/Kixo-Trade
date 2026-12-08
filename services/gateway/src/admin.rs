//! Rewards settings and creator applications, with a small admin API.
//!
//! Admin calls need the `x-admin-token` header to match `ADMIN_TOKEN` from the
//! environment (16+ characters). Without it every admin route answers 403. Data is
//! kept in `data/` (gitignored) until Supabase accounts replace it.

use axum::{
    extract::{ConnectInfo, Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const REWARDS_FILE: &str = "data/rewards.json";
const APPLICATIONS_FILE: &str = "data/creator_applications.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Tier {
    pub name: String,
    pub unlock: String,
    pub min_usd: f64,
    pub pct: f64,
}

/// Every rewards number the site shows. Edited from the admin page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct RewardsConfig {
    /// Shows the "Draft rates" label until the founder confirms the numbers.
    pub draft: bool,
    pub trading_fee_pct: f64,
    /// Invite links on or off for everyone.
    pub referral_enabled: bool,
    pub invitee_discount_pct: f64,
    pub referral_tiers: Vec<Tier>,
    pub cashback_enabled: bool,
    pub cashback_tiers: Vec<Tier>,
    /// Creator applications open or closed.
    pub creator_open: bool,
    pub creator_max_share_pct: f64,
    pub min_claim_sol: f64,
}

fn tier(name: &str, unlock: &str, min_usd: f64, pct: f64) -> Tier {
    Tier { name: name.into(), unlock: unlock.into(), min_usd, pct }
}

impl Default for RewardsConfig {
    fn default() -> Self {
        Self {
            draft: true,
            trading_fee_pct: 1.0,
            referral_enabled: true,
            invitee_discount_pct: 10.0,
            referral_tiers: vec![
                tier("Bronze", "From your first invite", 0.0, 20.0),
                tier("Silver", "$250K traded by your invites", 250_000.0, 25.0),
                tier("Gold", "$1M traded by your invites", 1_000_000.0, 30.0),
                tier("Diamond", "$5M traded by your invites", 5_000_000.0, 35.0),
            ],
            cashback_enabled: true,
            cashback_tiers: vec![
                tier("Starter", "Every trader", 0.0, 5.0),
                tier("Active", "$50K traded this month", 50_000.0, 10.0),
                tier("Pro", "$250K traded this month", 250_000.0, 15.0),
                tier("Whale", "$1M traded this month", 1_000_000.0, 20.0),
            ],
            creator_open: true,
            creator_max_share_pct: 40.0,
            min_claim_sol: 0.05,
        }
    }
}

impl RewardsConfig {
    /// Sane ranges only: percentages 0..=100, tiers in rising order, short names.
    fn validate(&self) -> Result<(), String> {
        let pct = |v: f64, what: &str| if (0.0..=100.0).contains(&v) { Ok(()) } else { Err(format!("{what} must be 0 to 100")) };
        pct(self.trading_fee_pct, "trading fee")?;
        pct(self.invitee_discount_pct, "invitee discount")?;
        pct(self.creator_max_share_pct, "creator share")?;
        if !(0.0..=1_000.0).contains(&self.min_claim_sol) {
            return Err("minimum claim out of range".into());
        }
        for (list, what) in [(&self.referral_tiers, "referral"), (&self.cashback_tiers, "cashback")] {
            if list.is_empty() || list.len() > 8 {
                return Err(format!("{what}: 1 to 8 tiers"));
            }
            for (i, t) in list.iter().enumerate() {
                pct(t.pct, &format!("{what} tier {}", t.name))?;
                if t.name.trim().is_empty() || t.name.len() > 24 || t.unlock.len() > 80 {
                    return Err(format!("{what} tier {}: name 1-24 characters, unlock under 80", i + 1));
                }
                if t.min_usd < 0.0 || (i > 0 && t.min_usd < list[i - 1].min_usd) {
                    return Err(format!("{what} tiers must rise in volume"));
                }
            }
        }
        Ok(())
    }
}

/// Every user-facing feature can be switched off from the admin, plus a site-wide
/// announcement and maintenance mode. New features add their flag here.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct FeatureFlags {
    pub maintenance: bool,
    pub maintenance_message: String,
    pub announcement_on: bool,
    pub announcement: String,
    pub discover: bool,
    pub radar: bool,
    pub trade_page: bool,
    pub sniper: bool,
    pub smart_money: bool,
    pub wallet_monitor: bool,
    pub price_alerts: bool,
    pub ai_analysis: bool,
    pub rewards: bool,
    pub safety_score: bool,
    /// Sign-in and accounts (Google, Phantom, email).
    pub accounts: bool,
    /// Portfolio page.
    pub portfolio: bool,
    /// Demo trading account.
    pub demo: bool,
    /// Shareable P&L cards for trades.
    pub share_cards: bool,
    /// Take profit / stop loss on demo positions.
    pub demo_orders: bool,
    /// Weekly demo competition page.
    pub competition: bool,
    /// Referral links and codes.
    pub referrals: bool,
    /// Real-money trading through the user's own wallet. Off until the founder turns it on.
    pub real_trading: bool,
    /// Public address that receives the 1% platform fee (never a private key).
    pub fee_wallet: String,
    /// Settings page.
    pub settings: bool,
    /// Support center: Transaction Doctor, help center and tickets.
    pub support: bool,
    /// Live chat with the support team (shown online only while an agent is active).
    pub live_chat: bool,
    /// Kixo News: the live news feed and its side panel.
    pub news: bool,
    /// Kixo Sender: real trades also go straight to the next leaders over QUIC.
    pub kixo_sender: bool,
    /// Wallet Tracker: any wallet's balance, coins and swaps (page and side panel).
    pub wallet_tracker: bool,
    /// Kixo trading wallet: created and locked in the user's browser.
    pub kixo_wallet: bool,
    /// Deposits into Kixo wallets (real SOL): Phantom deposits and the deposit address.
    pub wallet_deposits: bool,
    /// Wallet labels: dev, smart money, whale, bundler and sniper tags on addresses.
    pub wallet_labels: bool,
    /// Quick Buy: the one-click buy on Discover and Sol Radar rows.
    pub quick_buy: bool,
    /// Grid trading: buy each dip to a level and sell one level up.
    pub grid_trading: bool,
    /// Copy trading: follow Smart Money wallets, demo first.
    pub copy_trading: bool,
    /// Competition page: on-chain top memecoin traders.
    pub onchain_top: bool,
    /// Trade page: share a coin card.
    pub coin_share: bool,
    /// Alerts when a demo position reaches 2x, 5x, 10x.
    pub milestone_alerts: bool,
    /// Portfolio: achievements and streaks.
    pub achievements: bool,
    /// Portfolio: weekly recap card.
    pub weekly_recap: bool,
    /// Portfolio: profit and loss of each day on a month calendar.
    pub pnl_calendar: bool,
    /// Rug exit: demo positions sold by themselves when the dev sells or the AI says Danger.
    pub rug_exit: bool,
    /// Kixo AI alerts: a pop-up when the next-minutes model sees a sharp drop, a rug-like
    /// fall or a hot move coming on a coin the user holds or has open.
    pub ai_alerts: bool,
    /// Kixo AI auto trade (Copy Kixo AI). Off: "coming soon" while the AI is still being trained.
    pub ai_autotrade: bool,
    /// Deposit with a card: SOL bought through Changelly lands in the user's own Kixo wallet.
    pub card_deposits: bool,
    /// Auto-trade wallet: server-held key, 24/7 trading, withdrawals only to the main wallet.
    pub auto_wallet: bool,
    /// Kixo AI risk: the trained model's dump and 2x chances on new coins (ai_risk.rs).
    pub ai_risk: bool,
    /// Ask Kixo AI answers with a language model (ai_chat.rs); off = built-in answers only.
    pub ai_chat: bool,
    /// Community: trader profiles, follows, the trade feed and copying Kixo traders (social.rs).
    pub social: bool,
    /// Alerts by Email, Telegram and Discord when Kixo is closed (alerts.rs).
    pub alert_delivery: bool,
    /// Helius saver: with nobody on the site for a few minutes, live data runs on the
    /// backup nodes and Helius waits (main.rs helius_saver).
    pub helius_saver: bool,
    /// Kixo Agent: the self-hosted voice guide on coin pages (voice.rs, ai/voice.py).
    pub voice_agent: bool,
    /// The welcome tour for new users (web components/tour).
    pub tour: bool,
    pub dev_record: bool,
    pub danger_warning: bool,
    pub loss_limit: bool,
    pub notes: bool,
    pub chart_marks: bool,
    /// The trade page chart on TradingView's Advanced Charts (licensed; files kept out of
    /// git). Off: Kixo's own chart.
    pub tv_chart: bool,
    /// Wallet scan: each busy launch's dev and first buyers are checked in the background
    /// (funder, age, activity) and saved with the AI's score for training (funders.rs).
    pub wallet_scan: bool,
    /// Kixo AI early read: crash and 2x chances from a coin's first 30 seconds, shown until
    /// the 2-minute score is in (ai_risk.rs, serve.py /predict_early).
    pub ai_early: bool,
    /// Kixo Shield (demo): rug cover priced by Kixo AI, bought with a demo buy (shield.rs).
    pub shield: bool,
    /// Kixo Pay: SOL between users' Kixo wallets by @handle (pay.rs). Real money: off by
    /// default; the owner can test while it is off.
    pub kixo_pay: bool,
    /// Trade and coin replays with Kixo AI's calls on the chart (replay.rs).
    pub replay: bool,
    /// Replay share links (replay.rs `share`): saved on the server, open to anyone.
    pub replay_share: bool,
    pub sniper_backtest: bool,
    /// Old automatic demo trades deleted every 6 hours (cleanup.rs).
    pub db_cleanup: bool,
    /// KOL Tracker: named traders' wallets, their trades and the coins they bought (kols.rs).
    pub kol_tracker: bool,
    /// X Tracker: alerts when chosen X accounts post a contract address (xtrack.rs).
    pub x_tracker: bool,
    /// The Kixo AI developer API with keys (devapi.rs).
    pub dev_api: bool,
    /// Strategy Library: outside strategies turned into rules and tested daily (strategies.rs).
    pub strategy_library: bool,
    /// Callouts: traders call coins, followers are told, Kixo scores every call (callouts.rs).
    pub callouts: bool,
    /// A new user is asked once for a username and picture (the web app's popup).
    pub profile_setup: bool,
    /// Posts and stories in Community: For You, replies, reposts, likes (posts.rs).
    pub posts: bool,
    /// Chat between traders: messages, requests, blocking (messages.rs).
    pub messages: bool,
    /// Features under maintenance (by key): their pages show a notice and their calls
    /// answer "under maintenance"; the rest of Kixo works.
    pub maintenance_features: Vec<String>,
    /// The trading switches the emergency stop turned off, to turn back on with Resume.
    pub halted: Vec<String>,
}

impl Default for FeatureFlags {
    fn default() -> Self {
        Self {
            maintenance: false,
            maintenance_message: "Kixo is being upgraded. Back shortly".into(),
            announcement_on: false,
            announcement: String::new(),
            discover: true,
            radar: true,
            trade_page: true,
            sniper: true,
            smart_money: true,
            wallet_monitor: true,
            price_alerts: true,
            ai_analysis: true,
            rewards: true,
            safety_score: true,
            accounts: true,
            portfolio: true,
            demo: true,
            share_cards: true,
            demo_orders: true,
            competition: true,
            referrals: true,
            real_trading: false,
            fee_wallet: String::new(),
            settings: true,
            support: true,
            live_chat: true,
            news: true,
            kixo_sender: true,
            wallet_tracker: true,
            kixo_wallet: true,
            wallet_deposits: true,
            wallet_labels: true,
            quick_buy: true,
            grid_trading: true,
            copy_trading: true,
            onchain_top: true,
            coin_share: true,
            milestone_alerts: true,
            achievements: true,
            weekly_recap: true,
            pnl_calendar: true,
            rug_exit: true,
            ai_alerts: true,
            ai_autotrade: false,
            card_deposits: true,
            auto_wallet: true,
            ai_risk: true,
            ai_chat: true,
            social: true,
            alert_delivery: true,
            helius_saver: false,
            voice_agent: false,
            tour: true,
            dev_record: true,
            danger_warning: true,
            loss_limit: true,
            notes: true,
            chart_marks: true,
            tv_chart: true,
            wallet_scan: true,
            ai_early: true,
            shield: true,
            kixo_pay: false,
            replay: true,
            replay_share: true,
            sniper_backtest: true,
            db_cleanup: true,
            kol_tracker: true,
            x_tracker: true,
            dev_api: true,
            strategy_library: true,
            callouts: true,
            profile_setup: true,
            posts: true,
            messages: true,
            maintenance_features: Vec::new(),
            halted: Vec::new(),
        }
    }
}

/// Everything that moves money or places orders: the emergency stop turns these off.
pub const TRADING_SWITCHES: &[&str] = &["real_trading", "sniper", "quick_buy", "grid_trading", "copy_trading", "ai_autotrade", "auto_wallet", "demo_orders", "card_deposits", "wallet_deposits"];
/// Switches that move real money: turning one on (or changing the fee wallet) needs the owner's code.
const MONEY_SWITCHES: &[&str] = &["real_trading", "wallet_deposits"];

/// Which feature a gateway path belongs to, for per-feature maintenance.
pub fn feature_of_path(path: &str) -> Option<&'static str> {
    const MAP: &[(&str, &str)] = &[
        ("/posts", "posts"),
        ("/stories", "posts"),
        ("/dm", "messages"),
        ("/block/", "messages"),
        ("/callouts", "callouts"),
        ("/social", "social"),
        ("/demo/order", "demo_orders"),
        ("/demo", "demo"),
        ("/trade/", "real_trading"),
        ("/kixo-wallet", "kixo_wallet"),
        ("/auto-wallet", "auto_wallet"),
        ("/alerts", "price_alerts"),
        ("/ai/", "ai_risk"),
        ("/sniper", "sniper"),
        ("/news", "news"),
        ("/support", "support"),
        ("/notes", "notes"),
        ("/smart-money", "smart_money"),
        ("/competition", "competition"),
        ("/voice", "voice_agent"),
    ];
    MAP.iter().find(|(prefix, _)| path.starts_with(prefix)).map(|(_, k)| *k)
}

/// A feature's on/off switch by key (false for unknown keys).
fn flag(f: &FeatureFlags, key: &str) -> bool {
    serde_json::to_value(f).ok().and_then(|v| v.get(key).and_then(|x| x.as_bool())).unwrap_or(false)
}

fn set_flag(f: &FeatureFlags, key: &str, on: bool) -> FeatureFlags {
    let mut v = serde_json::to_value(f).unwrap_or_default();
    if v.get(key).is_some_and(|x| x.is_boolean()) {
        v[key] = serde_json::json!(on);
    }
    serde_json::from_value(v).unwrap_or_else(|_| f.clone())
}

impl FeatureFlags {
    fn validate(&self) -> Result<(), String> {
        if self.announcement.len() > 200 || self.maintenance_message.len() > 200 {
            return Err("messages: up to 200 characters".into());
        }
        let w = self.fee_wallet.trim();
        if !w.is_empty() && crate::solana_tx::pubkey(w).is_err() {
            return Err("fee wallet: not a Solana address".into());
        }
        if self.real_trading && w.is_empty() && std::env::var("FEE_WALLET").map_or(true, |v| v.trim().is_empty()) {
            return Err("set a fee wallet before turning real trading on".into());
        }
        let keys = serde_json::to_value(self).unwrap_or_default();
        for list in [&self.maintenance_features, &self.halted] {
            if list.len() > 100 || list.iter().any(|k| !keys.get(k).is_some_and(|v| v.is_boolean())) {
                return Err("unknown feature in maintenance or halted list".into());
            }
        }
        Ok(())
    }
}

const FEATURES_FILE: &str = "data/features.json";

/// Social platforms a creator can list.
pub const PLATFORMS: [&str; 7] = ["x", "telegram", "youtube", "tiktok", "discord", "twitch", "instagram"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Social {
    pub platform: String,
    pub url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ApplicationIn {
    pub name: String,
    pub socials: Vec<Social>,
    pub audience: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub contact: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Application {
    pub id: String,
    pub ts: i64,
    pub name: String,
    pub socials: Vec<Social>,
    pub audience: String,
    pub note: String,
    pub contact: String,
    /// "pending", "approved" or "rejected".
    pub status: String,
}

fn https_url(u: &str) -> bool {
    u.len() <= 200 && u.starts_with("https://") && !u.contains(char::is_whitespace) && u[8..].contains('.')
}

impl ApplicationIn {
    fn validate(&self) -> Result<(), String> {
        let name = self.name.trim();
        if name.is_empty() || name.len() > 60 {
            return Err("name: 1 to 60 characters".into());
        }
        if self.socials.is_empty() || self.socials.len() > 7 {
            return Err("add 1 to 7 social links".into());
        }
        for s in &self.socials {
            if !PLATFORMS.contains(&s.platform.as_str()) {
                return Err(format!("unknown platform {}", s.platform));
            }
            if !https_url(&s.url) {
                return Err(format!("{} link must start with https://", s.platform));
            }
        }
        if self.audience.len() > 40 || self.note.len() > 600 || self.contact.len() > 100 {
            return Err("text too long".into());
        }
        Ok(())
    }
}

pub struct AdminState {
    rewards: Mutex<RewardsConfig>,
    pub(crate) features: Mutex<FeatureFlags>,
    applications: Mutex<Vec<Application>>,
    /// Applications per IP in the last hour (spam guard).
    recent: Mutex<HashMap<std::net::IpAddr, Vec<Instant>>>,
}

const APPLY_PER_HOUR: usize = 3;
const MAX_APPLICATIONS: usize = 5_000;

static GLOBAL: std::sync::OnceLock<Arc<AdminState>> = std::sync::OnceLock::new();

/// The admin switches, for code with no admin context at hand (None before start-up).
pub fn global() -> Option<&'static Arc<AdminState>> {
    GLOBAL.get()
}

impl AdminState {
    /// Whether real-money trading is switched on in the admin.
    pub fn real_trading(&self) -> bool {
        self.features.lock().expect("features lock").real_trading
    }

    /// Whether the news feed is switched on in the admin.
    pub fn news(&self) -> bool {
        self.features.lock().expect("features lock").news
    }

    /// Whether Kixo Sender (direct QUIC sends to the leaders) is switched on.
    pub fn kixo_sender(&self) -> bool {
        self.features.lock().expect("features lock").kixo_sender
    }

    /// Whether Kixo trading wallets are switched on.
    pub fn kixo_wallet(&self) -> bool {
        self.features.lock().expect("features lock").kixo_wallet
    }

    /// Whether users may make and use an auto-trade wallet (auto_wallet.rs).
    pub fn auto_wallet(&self) -> bool {
        let f = self.features.lock().expect("features lock");
        f.kixo_wallet && f.auto_wallet
    }

    /// Whether Kixo Agent (voice) is on.
    pub fn voice_agent(&self) -> bool {
        self.features.lock().expect("features lock").voice_agent
    }

    /// Whether the Helius saver may run.
    pub fn helius_saver(&self) -> bool {
        self.features.lock().expect("features lock").helius_saver
    }

    /// Whether alerts go out by Email, Telegram and Discord.
    pub fn alert_delivery(&self) -> bool {
        self.features.lock().expect("features lock").alert_delivery
    }

    /// Whether Community (social trading) is switched on.
    pub fn social(&self) -> bool {
        self.features.lock().expect("features lock").social
    }

    /// Whether Ask Kixo AI may use a language model.
    pub fn ai_chat(&self) -> bool {
        self.features.lock().expect("features lock").ai_chat
    }

    /// Whether the AI risk scores are switched on.
    pub fn rug_exit(&self) -> bool {
        self.features.lock().expect("features lock").rug_exit
    }

    pub fn ai_risk(&self) -> bool {
        self.features.lock().expect("features lock").ai_risk
    }

    /// Whether new launches' wallets are checked for the AI (funders.rs `scan_launch`).
    pub fn wallet_scan(&self) -> bool {
        self.features.lock().expect("features lock").wallet_scan
    }

    /// Whether the AI's early (30-second) read is asked for and shown.
    pub fn ai_early(&self) -> bool {
        let f = self.features.lock().expect("features lock");
        f.ai_risk && f.ai_early
    }

    /// Whether Kixo Pay is open to everyone (real money: off until the founder turns it on).
    pub fn kixo_pay(&self) -> bool {
        self.features.lock().expect("features lock").kixo_pay
    }

    /// Whether Kixo Shield is sold and shown (it needs Kixo AI's 2-minute score).
    pub fn shield(&self) -> bool {
        let f = self.features.lock().expect("features lock");
        f.ai_risk && f.shield
    }

    /// Whether trade and coin replays are open.
    pub fn replay(&self) -> bool {
        self.features.lock().expect("features lock").replay
    }

    /// Whether replays can be shared as links.
    pub fn replay_share(&self) -> bool {
        self.features.lock().expect("features lock").replay_share
    }

    /// Whether deposits into Kixo wallets are open.
    pub fn wallet_deposits(&self) -> bool {
        let f = self.features.lock().expect("features lock");
        f.kixo_wallet && f.wallet_deposits
    }

    /// Whether live chat is switched on in the admin.
    pub fn live_chat(&self) -> bool {
        let f = self.features.lock().expect("features lock");
        f.support && f.live_chat
    }

    /// The fee wallet set in the admin, if any.
    pub fn fee_wallet(&self) -> Option<String> {
        Some(self.features.lock().expect("features lock").fee_wallet.trim().to_string()).filter(|w| !w.is_empty())
    }

    /// Whether the daily loss limit is enforced (limits.rs).
    /// Whether the sniper test on the last 24 hours is on.
    pub fn sniper_backtest(&self) -> bool {
        self.features.lock().expect("features lock").sniper_backtest
    }

    /// Whether the database clean-up runs.
    pub fn db_cleanup(&self) -> bool {
        self.features.lock().expect("features lock").db_cleanup
    }

    pub fn x_tracker(&self) -> bool {
        self.features.lock().expect("features lock").x_tracker
    }

    pub fn messages(&self) -> bool {
        let f = self.features.lock().expect("features lock");
        f.social && f.messages
    }

    pub fn posts(&self) -> bool {
        let f = self.features.lock().expect("features lock");
        f.social && f.posts
    }

    pub fn callouts(&self) -> bool {
        self.features.lock().expect("features lock").callouts
    }

    pub fn strategy_library(&self) -> bool {
        self.features.lock().expect("features lock").strategy_library
    }

    pub fn dev_api(&self) -> bool {
        self.features.lock().expect("features lock").dev_api
    }

    pub fn kol_tracker(&self) -> bool {
        self.features.lock().expect("features lock").kol_tracker
    }

    /// The rewards numbers as set in the admin (cashback.rs).
    pub fn rewards_snapshot(&self) -> RewardsConfig {
        self.rewards.lock().expect("rewards lock").clone()
    }

    pub fn loss_limit(&self) -> bool {
        self.features.lock().expect("features lock").loss_limit
    }

    pub fn load() -> Arc<Self> {
        let rewards = std::fs::read(REWARDS_FILE).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let applications = std::fs::read(APPLICATIONS_FILE).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let features = std::fs::read(FEATURES_FILE).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let s = Arc::new(Self { rewards: Mutex::new(rewards), features: Mutex::new(features), applications: Mutex::new(applications), recent: Mutex::new(HashMap::new()) });
        let _ = GLOBAL.set(s.clone());
        s
    }
}

fn save(path: &str, value: &impl Serialize) {
    let Ok(json) = serde_json::to_vec_pretty(value) else { return };
    let tmp = format!("{path}.tmp");
    if let Err(err) = std::fs::create_dir_all("data").and_then(|_| std::fs::write(&tmp, json)).and_then(|_| std::fs::rename(&tmp, path)) {
        tracing::warn!(%err, path, "could not save admin data");
    }
}

/// Constant-time comparison against ADMIN_TOKEN; no token configured means no admin.
pub(crate) fn is_admin(headers: &HeaderMap) -> bool {
    let Ok(expected) = std::env::var("ADMIN_TOKEN") else { return false };
    if expected.len() < 16 {
        return false;
    }
    let given = headers.get("x-admin-token").and_then(|v| v.to_str().ok()).unwrap_or("");
    given.len() == expected.len() && given.bytes().zip(expected.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

pub async fn get_features(State(a): State<Arc<AdminState>>) -> Json<FeatureFlags> {
    Json(a.features.lock().expect("features lock").clone())
}

pub async fn put_features(State(a): State<Arc<AdminState>>, ConnectInfo(addr): ConnectInfo<SocketAddr>, headers: HeaderMap, Json(f): Json<FeatureFlags>) -> Result<Json<FeatureFlags>, (StatusCode, String)> {
    if !is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin token required".into()));
    }
    f.validate().map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let before = a.features.lock().expect("features lock").clone();
    // Where the money goes, or real money starting to move: only with the owner's code.
    // Turning money off is never held back: stopping must always be quick.
    let money = before.fee_wallet.trim() != f.fee_wallet.trim() || MONEY_SWITCHES.iter().any(|k| !flag(&before, k) && flag(&f, k));
    if money && !crate::platform::owner_ok(&headers) {
        return Err((StatusCode::UNAUTHORIZED, "owner_code_required".into()));
    }
    *a.features.lock().expect("features lock") = f.clone();
    save(FEATURES_FILE, &f);
    let d = crate::platform::diff(&serde_json::to_value(&before).unwrap_or_default(), &serde_json::to_value(&f).unwrap_or_default());
    crate::platform::audit(Some(addr), "features", d);
    tracing::info!("feature flags updated by admin");
    Ok(Json(f))
}

/// `POST /admin/emergency` { halt: bool }: stop all trading at once (every switch that
/// moves money or places orders goes off, remembered), or resume (they come back; ones
/// that move real money only with the owner's code, otherwise they stay off and are named).
pub async fn emergency(State(a): State<Arc<AdminState>>, ConnectInfo(addr): ConnectInfo<SocketAddr>, headers: HeaderMap, Json(b): Json<serde_json::Value>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    if !is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin token required".into()));
    }
    let halt = b["halt"].as_bool().unwrap_or(true);
    let before = a.features.lock().expect("features lock").clone();
    let mut f = before.clone();
    let mut kept_off: Vec<String> = Vec::new();
    if halt {
        let on: Vec<String> = TRADING_SWITCHES.iter().filter(|k| flag(&f, k)).map(|k| k.to_string()).collect();
        for k in TRADING_SWITCHES {
            f = set_flag(&f, k, false);
        }
        // A second stop keeps the first list.
        if !on.is_empty() {
            f.halted = on;
        }
    } else {
        let owner = crate::platform::owner_ok(&headers);
        for k in before.halted.clone() {
            if MONEY_SWITCHES.contains(&k.as_str()) && !owner {
                kept_off.push(k);
            } else {
                f = set_flag(&f, &k, true);
            }
        }
        f.halted = kept_off.clone();
    }
    *a.features.lock().expect("features lock") = f.clone();
    save(FEATURES_FILE, &f);
    crate::platform::audit(Some(addr), if halt { "emergency stop" } else { "emergency resume" }, crate::platform::diff(&serde_json::to_value(&before).unwrap_or_default(), &serde_json::to_value(&f).unwrap_or_default()));
    tracing::warn!(halt, "admin emergency switch");
    Ok(Json(serde_json::json!({ "features": f, "kept_off": kept_off })))
}

/// Whether this feature is under maintenance now.
impl AdminState {
    pub fn in_maintenance(&self, key: &str) -> bool {
        self.features.lock().expect("features lock").maintenance_features.iter().any(|k| k == key)
    }
}

pub async fn get_rewards(State(a): State<Arc<AdminState>>) -> Json<RewardsConfig> {
    let mut cfg = a.rewards.lock().expect("rewards lock").clone();
    // The fee users really pay is the platform's (Settings, Fees); the rewards pages show
    // that one, not an older copy kept here.
    cfg.trading_fee_pct = crate::platform::trade_fee_bps() as f64 / 100.0;
    Json(cfg)
}

pub async fn put_rewards(State(a): State<Arc<AdminState>>, headers: HeaderMap, Json(cfg): Json<RewardsConfig>) -> Result<Json<RewardsConfig>, (StatusCode, String)> {
    if !is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin token required".into()));
    }
    cfg.validate().map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let before = a.rewards.lock().expect("rewards lock").clone();
    *a.rewards.lock().expect("rewards lock") = cfg.clone();
    save(REWARDS_FILE, &cfg);
    crate::platform::audit(None, "rewards", crate::platform::diff(&serde_json::to_value(&before).unwrap_or_default(), &serde_json::to_value(&cfg).unwrap_or_default()));
    tracing::info!("rewards settings updated by admin");
    Ok(Json(cfg))
}

pub async fn apply_creator(
    State(a): State<Arc<AdminState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(input): Json<ApplicationIn>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    if !a.rewards.lock().expect("rewards lock").creator_open {
        return Err((StatusCode::FORBIDDEN, "creator applications are closed".into()));
    }
    input.validate().map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    {
        let mut recent = a.recent.lock().expect("recent lock");
        let list = recent.entry(addr.ip()).or_default();
        list.retain(|t| t.elapsed() < Duration::from_secs(3600));
        if list.len() >= APPLY_PER_HOUR {
            return Err((StatusCode::TOO_MANY_REQUESTS, "too many applications, try again later".into()));
        }
        list.push(Instant::now());
    }
    let app = Application {
        id: format!("{:x}{:04x}", now(), rand_u16()),
        ts: now(),
        name: input.name.trim().to_string(),
        socials: input.socials,
        audience: input.audience.trim().to_string(),
        note: input.note.trim().to_string(),
        contact: input.contact.trim().to_string(),
        status: "pending".into(),
    };
    let mut list = a.applications.lock().expect("applications lock");
    if list.len() >= MAX_APPLICATIONS {
        return Err((StatusCode::SERVICE_UNAVAILABLE, "applications are full, try later".into()));
    }
    list.insert(0, app.clone());
    save(APPLICATIONS_FILE, &*list);
    tracing::info!(id = app.id, "creator application received");
    Ok(Json(serde_json::json!({ "ok": true, "id": app.id })))
}

/// A little randomness for ids, from the clock's nanoseconds.
fn rand_u16() -> u16 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.subsec_nanos() as u16)
}

pub async fn list_applications(State(a): State<Arc<AdminState>>, headers: HeaderMap) -> Result<Json<Vec<Application>>, StatusCode> {
    if !is_admin(&headers) {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok(Json(a.applications.lock().expect("applications lock").clone()))
}

#[derive(Deserialize)]
pub struct StatusIn {
    status: String,
}

pub async fn set_application(State(a): State<Arc<AdminState>>, headers: HeaderMap, Path(id): Path<String>, Json(s): Json<StatusIn>) -> Result<Json<Application>, StatusCode> {
    if !is_admin(&headers) {
        return Err(StatusCode::FORBIDDEN);
    }
    if !matches!(s.status.as_str(), "pending" | "approved" | "rejected") {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut list = a.applications.lock().expect("applications lock");
    let app = list.iter_mut().find(|x| x.id == id).ok_or(StatusCode::NOT_FOUND)?;
    app.status = s.status;
    let out = app.clone();
    save(APPLICATIONS_FILE, &*list);
    Ok(Json(out))
}

/// Lets the admin page check a token before showing anything.
pub async fn check_admin(headers: HeaderMap) -> StatusCode {
    if is_admin(&headers) {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::FORBIDDEN
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn maintenance_paths() {
        assert_eq!(super::feature_of_path("/posts/12/like"), Some("posts"));
        assert_eq!(super::feature_of_path("/dm/4"), Some("messages"));
        assert_eq!(super::feature_of_path("/demo/order"), Some("demo_orders"));
        assert_eq!(super::feature_of_path("/demo/account"), Some("demo"));
        assert_eq!(super::feature_of_path("/health"), None);
    }

    #[test]
    fn switches_by_key() {
        let f = super::FeatureFlags::default();
        let off = super::set_flag(&f, "sniper", false);
        assert!(!super::flag(&off, "sniper"));
        assert!(super::flag(&off, "discover"));
        // Unknown keys and non-switches are left alone.
        let same = super::set_flag(&f, "fee_wallet", true);
        assert_eq!(same.fee_wallet, f.fee_wallet);
        let mut bad = f.clone();
        bad.maintenance_features = vec!["nope".into()];
        assert!(bad.validate().is_err());
    }

    use super::*;

    #[test]
    fn defaults_are_valid_and_bad_values_are_refused() {
        assert!(RewardsConfig::default().validate().is_ok());
        let mut c = RewardsConfig::default();
        c.trading_fee_pct = 150.0;
        assert!(c.validate().is_err());
        let mut c = RewardsConfig::default();
        c.cashback_tiers[2].min_usd = 1.0; // falls below the tier before it
        assert!(c.validate().is_err());
    }

    #[test]
    fn applications_need_real_links() {
        let ok = ApplicationIn { name: "Ali".into(), socials: vec![Social { platform: "x".into(), url: "https://x.com/ali".into() }], audience: "12K".into(), note: String::new(), contact: String::new() };
        assert!(ok.validate().is_ok());
        let bad = ApplicationIn { socials: vec![Social { platform: "x".into(), url: "javascript:alert(1)".into() }], ..ok.clone() };
        assert!(bad.validate().is_err());
        let unknown = ApplicationIn { socials: vec![Social { platform: "myspace".into(), url: "https://myspace.com/a".into() }], ..ok };
        assert!(unknown.validate().is_err());
    }
}

#[cfg(test)]
mod flag_tests {
    use super::*;

    #[test]
    fn fee_wallet_and_real_trading_rules() {
        let mut f = FeatureFlags::default();
        assert!(!f.real_trading, "real trading is off by default");
        assert!(f.validate().is_ok());
        f.fee_wallet = "not-an-address".into();
        assert!(f.validate().is_err());
        f.fee_wallet = "D2L6yPZ2FmmmTKPgzaMKdhu6EWZcTpLy1Vhx8uvZe7NZ".into();
        assert!(f.validate().is_ok());
        f.real_trading = true;
        assert!(f.validate().is_ok(), "on with a fee wallet");
        if std::env::var("FEE_WALLET").is_err() {
            f.fee_wallet.clear();
            assert!(f.validate().is_err(), "on without any fee wallet is refused");
        }
    }
}
