//! Guards for when Kixo is reachable from the internet (the public demo goes through a
//! Cloudflare Tunnel, which adds `CF-Connecting-IP`):
//!
//! - Per visitor pace: at most GENERAL_PER_MIN calls a minute, and HEAVY_PER_MIN for the
//!   calls that cost RPC or an outside service (wallet lookups, search, DEX history),
//!   and IMAGES_PER_MIN for coin pictures, so one visitor cannot starve the rest.
//!   Answers 429 past it.
//! - The admin is never reachable through the tunnel: a `/admin/...` call that carries
//!   Cloudflare's visitor header is answered 404, whatever key it brings. The admin works
//!   from this machine only.
//!
//! Calls made on this machine directly (no forwarding headers, from a loopback address)
//! are not paced: the founder's own use and the background jobs.

use axum::{
    extract::{ConnectInfo, Request},
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Response},
};
use std::{
    collections::{HashMap, VecDeque},
    net::{IpAddr, SocketAddr},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

const GENERAL_PER_MIN: usize = 240;
/// A coin page alone polls its pool history and market trades; 60 a minute, shared with
/// images, left coin pages on "Finding its pool" (429) after a look at Discover.
const HEAVY_PER_MIN: usize = 180;
/// Coin pictures through the image proxy: a Discover page shows hundreds at once, so they
/// count on their own and never use up the data calls' allowance.
const IMAGES_PER_MIN: usize = 900;
/// Live sockets opened a minute (each stays open and is fed every trade).
// Mobile networks put many people behind one address (carrier NAT), and each Kixo tab
// opens a few live sockets: 30 a minute held real visitors on "Reconnecting".
const SOCKETS_PER_MIN: usize = 120;
const WINDOW: Duration = Duration::from_secs(60);

/// Calls that reach Solana RPC, an outside indexer or fetch from other sites.
fn heavy(path: &str) -> bool {
    path.starts_with("/wallet/")
        || path.starts_with("/address/")
        || path.starts_with("/search")
        || (path.starts_with("/token/") && (path.ends_with("/dex") || path.ends_with("/market-trades") || path.ends_with("/profile")))
}

/// The visitor behind Cloudflare, when the call came through the tunnel.
fn public_visitor(req: &Request) -> Option<IpAddr> {
    req.headers().get("cf-connecting-ip").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse().ok())
}

#[derive(Default)]
struct Book {
    calls: HashMap<(IpAddr, u8), VecDeque<Instant>>,
}

fn book() -> &'static Mutex<Book> {
    static B: OnceLock<Mutex<Book>> = OnceLock::new();
    B.get_or_init(|| Mutex::new(Book::default()))
}

/// The kind of call: 0 general, 1 heavy, 2 a live socket.
fn kind(path: &str) -> u8 {
    if path.starts_with("/ws/") {
        2
    } else if path.starts_with("/img") {
        3
    } else if heavy(path) {
        1
    } else {
        0
    }
}

/// Whether this visitor may make one more call of this kind now (and counts it).
fn take(ip: IpAddr, kind: u8) -> bool {
    let limit = match kind {
        3 => IMAGES_PER_MIN,
        2 => SOCKETS_PER_MIN,
        1 => HEAVY_PER_MIN,
        _ => GENERAL_PER_MIN,
    };
    let mut b = book().lock().expect("rate lock");
    if b.calls.len() > 50_000 {
        b.calls.retain(|_, q| q.back().is_some_and(|t| t.elapsed() < WINDOW));
    }
    let q = b.calls.entry((ip, kind)).or_default();
    while q.front().is_some_and(|t| t.elapsed() >= WINDOW) {
        q.pop_front();
    }
    if q.len() >= limit {
        return false;
    }
    q.push_back(Instant::now());
    true
}

pub async fn guard(ConnectInfo(addr): ConnectInfo<SocketAddr>, req: Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let visitor = public_visitor(&req);
    // From the internet the admin answers only the owner's own addresses (ADMIN_ALLOWED_IPS);
    // everyone else gets 404, as if there were no admin.
    if path.starts_with("/admin") && visitor.is_some_and(|ip| !crate::admin_guard::public_allowed(ip)) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let ip = match visitor {
        Some(ip) => ip,
        // Local, unforwarded calls are not paced.
        None if addr.ip().is_loopback() && !req.headers().contains_key("x-forwarded-for") => return next.run(req).await,
        None => addr.ip(),
    };
    if !take(ip, kind(&path)) {
        return (StatusCode::TOO_MANY_REQUESTS, "Too many requests. Please slow down and try again in a minute").into_response();
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heavy_calls() {
        assert!(heavy("/wallet/abc/portfolio"));
        assert!(heavy("/token/abc/dex"));
        assert!(!heavy("/token/abc"));
        assert!(!heavy("/posts"));
    }

    #[test]
    fn paces_each_visitor_alone() {
        let a: IpAddr = "203.0.113.7".parse().unwrap();
        let b: IpAddr = "203.0.113.8".parse().unwrap();
        for _ in 0..HEAVY_PER_MIN {
            assert!(take(a, 1));
        }
        assert!(!take(a, 1), "past the heavy limit");
        assert!(take(a, 0), "general calls have their own count");
        assert!(take(b, 1), "another visitor is not affected");
        assert_eq!(kind("/ws/token/abc"), 2);
        assert_eq!(kind("/img?u=x"), 3, "images have their own count");
        let c: IpAddr = "203.0.113.9".parse().unwrap();
        for _ in 0..IMAGES_PER_MIN {
            assert!(take(c, 3));
        }
        assert!(take(c, 1), "a page full of images leaves the data calls free");
    }
}
