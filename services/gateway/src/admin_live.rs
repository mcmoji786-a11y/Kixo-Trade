//! The admin's live dashboard, A to Z, in one call (`GET /admin/live`): people (accounts,
//! new today, online now, what they are looking at), trading (demo and real trades and
//! volume, fees earned), community (posts, stories, chats, calls) and what waits for
//! moderation, the engine (launches seen, trades decoded), system health (database, RPC
//! nodes, stream, errors) and the feature switches. Counts are exact (the database counts,
//! never downloads rows); the whole answer is cached 5 seconds.

use crate::callouts::CallCtx;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

type ApiErr = (StatusCode, String);

fn iso(secs_ago: i64) -> String {
    crate::account::chrono_iso(crate::now_unix() - secs_ago)
}

/// `GET /admin/live`.
pub async fn live(State(c): State<CallCtx>, headers: HeaderMap) -> Result<Json<Value>, ApiErr> {
    if !crate::admin::is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin only".into()));
    }
    static CACHE: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
    if let Some((at, v)) = CACHE.lock().expect("live lock").as_ref() {
        if at.elapsed() < Duration::from_secs(5) {
            return Ok(Json(v.clone()));
        }
    }
    let a = &c.acct;
    let (d1, d7) = (iso(86_400), iso(7 * 86_400));
    let today = {
        let t = crate::now_unix();
        crate::account::chrono_iso(t - t.rem_euclid(86_400))
    };
    // Every count at once.
    let q = [
        "profiles?select=id".to_string(),
        format!("profiles?created_at=gte.{today}&select=id"),
        format!("profiles?created_at=gte.{d7}&select=id"),
        "trader_profiles?select=user_id".to_string(),
        format!("demo_trades?ts=gte.{d1}&select=id"),
        format!("real_trades?status=eq.confirmed&created_at=gte.{d1}&select=signature"),
        format!("posts?created_at=gte.{d1}&select=id"),
        format!("stories?expires_at=gt.{}&select=id", iso(0)),
        format!("messages?created_at=gte.{d1}&select=id"),
        "conversations?select=id".to_string(),
        format!("callouts?created_at=gte.{d1}&select=id"),
        "post_reports?select=post_id".to_string(),
        "message_reports?select=message_id".to_string(),
        "posts?hidden=eq.true&select=id".to_string(),
        format!("follows?created_at=gte.{d1}&select=leader"),
        "support_tickets?admin_unread=eq.true&status=neq.resolved&select=id".to_string(),
    ];
    let counts = futures_util::future::join_all(q.iter().map(|p| a.count_exact(p))).await;
    let n = |i: usize| counts[i];

    // Volumes and fees over 24 hours (rows are small: amounts only).
    let q_demo = format!("demo_trades?ts=gte.{d1}&select=usd,realized_usd,side&limit=50000");
    let q_real = format!("real_trades?status=eq.confirmed&created_at=gte.{d1}&select=sol_lamports,platform_fee_lamports&limit=50000");
    let (demo_rows, real_rows) = tokio::join!(a.rest(reqwest::Method::GET, &q_demo, None), a.rest(reqwest::Method::GET, &q_real, None));
    let num = |v: &Value| v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok())).unwrap_or(0.0);
    let demo = demo_rows.unwrap_or(Value::Null);
    let demo_list = demo.as_array().cloned().unwrap_or_default();
    let demo_volume: f64 = demo_list.iter().map(|r| num(&r["usd"])).sum();
    let demo_profit: f64 = demo_list.iter().map(|r| num(&r["realized_usd"])).sum();
    let real = real_rows.unwrap_or(Value::Null);
    let real_list = real.as_array().cloned().unwrap_or_default();
    let sol = |k: &str| real_list.iter().map(|r| num(&r[k])).sum::<f64>() / 1e9;
    let sol_usd = c.app.board.lock().expect("board lock").sol_usd;

    let p = crate::presence::snapshot();
    let s = c.app.stats.snapshot();
    let (launches, coins) = {
        let b = c.app.board.lock().expect("board lock");
        (b.tokens.len(), b.markets.all().len())
    };
    let f = c.admin.features.lock().expect("features lock").clone();
    let fv = serde_json::to_value(&f).unwrap_or_default();
    let switches: Vec<(&String, bool)> = fv.as_object().map(|o| o.iter().filter_map(|(k, v)| v.as_bool().map(|b| (k, b))).collect()).unwrap_or_default();
    let off = switches.iter().filter(|(k, on)| !on && !["maintenance", "announcement_on"].contains(&k.as_str())).count();

    let out = json!({
        "at": crate::now_unix(),
        "people": {
            "accounts": n(0), "new_today": n(1), "new_7d": n(2), "profiles": n(3), "follows_24h": n(14),
            "online": p.live_users, "peak_today": p.peak_live_today, "visitors_today": p.visitors_today, "trade_pages_open": p.trade_pages_open,
            "live_24h": p.live_24h, "pages": top_pages(&p.sessions),
        },
        "trading": {
            "demo_trades_24h": n(4), "demo_volume_24h": (demo_volume * 100.0).round() / 100.0, "demo_profit_24h": (demo_profit * 100.0).round() / 100.0,
            "real_trades_24h": n(5), "real_volume_sol_24h": sol("sol_lamports"), "fees_sol_24h": sol("platform_fee_lamports"),
            "fees_usd_24h": sol_usd.map(|u| (sol("platform_fee_lamports") * u * 100.0).round() / 100.0), "sol_usd": sol_usd,
            "real_trading_on": f.real_trading, "halted": f.halted,
        },
        "community": { "posts_24h": n(6), "stories_live": n(7), "messages_24h": n(8), "chats": n(9), "calls_24h": n(10) },
        "moderation": { "post_reports": n(11), "message_reports": n(12), "posts_hidden": n(13), "support_unread": n(15) },
        "engine": {
            "uptime_secs": c.app.started.elapsed().as_secs(), "launches_detected": s.tokens_detected, "trades_decoded": s.trades_decoded,
            "launches_on_radar": launches, "coins_on_discover": coins, "stream_connected": s.connected,
        },
        "system": crate::monitor::brief(),
        "rpc": crate::rpc_router::status(&c.app.router),
        "features": { "total": switches.len(), "off": off, "maintenance": f.maintenance_features, "site_maintenance": f.maintenance },
    });
    *CACHE.lock().expect("live lock") = Some((Instant::now(), out.clone()));
    Ok(Json(out))
}

/// Which pages people have open right now, most first.
fn top_pages(sessions: &[crate::presence::Session]) -> Value {
    let mut by: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for s in sessions {
        let page = s.page.split('/').take(2).collect::<Vec<_>>().join("/");
        *by.entry(if page.is_empty() { "/".into() } else { page }).or_default() += 1;
    }
    let mut v: Vec<(String, usize)> = by.into_iter().collect();
    v.sort_by(|a, b| b.1.cmp(&a.1));
    v.truncate(8);
    json!(v.into_iter().map(|(p, n)| json!({ "page": p, "people": n })).collect::<Vec<_>>())
}
