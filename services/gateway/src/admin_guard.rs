//! The guard in front of every `/admin/...` route, on top of each route's own ADMIN_TOKEN
//! check (admin.rs `is_admin`):
//!
//! - ADMIN_ALLOWED_IPS (comma separated): admin answers only from these addresses. Any
//!   other address gets 404, as if there were no admin at all. Unset: any address, so
//!   the token and the lockout below are the only guards.
//! - Lockout: 5 wrong admin keys from one address within 15 minutes lock that address
//!   out of the admin for 30 minutes (429), and the attempt is logged and audited. A
//!   right key clears the count.
//!
//! Behind Kixo's own proxy, TRUST_PROXY=1 reads the visitor from X-Forwarded-For;
//! without it the forwarded header is ignored, so it cannot be faked.
//!
//! Addresses added from the admin (Team and security) join the list: kept in
//! data/admin_ips.json with a label, added or removed only from an address that already
//! reaches the admin with the key, each change audited. The admin cannot remove the address
//! it is using (no locking yourself out), and the server's own list cannot be changed there.

use axum::{
    extract::{ConnectInfo, Path, Request},
    http::{HeaderMap, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    net::{IpAddr, SocketAddr},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

const MAX_FAILS: usize = 5;
const FAIL_WINDOW: Duration = Duration::from_secs(15 * 60);
const LOCK_FOR: Duration = Duration::from_secs(30 * 60);

#[derive(Default)]
struct Guard {
    fails: HashMap<IpAddr, VecDeque<Instant>>,
    locked: HashMap<IpAddr, Instant>,
}

static GUARD: OnceLock<Mutex<Guard>> = OnceLock::new();
fn guard() -> &'static Mutex<Guard> {
    GUARD.get_or_init(|| Mutex::new(Guard::default()))
}

const IPS_FILE: &str = "data/admin_ips.json";
/** At most this many addresses added from the admin. */
const MAX_ADDED: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AddedIp {
    pub ip: IpAddr,
    pub label: String,
    pub added: i64,
}

fn added() -> &'static Mutex<Vec<AddedIp>> {
    static A: OnceLock<Mutex<Vec<AddedIp>>> = OnceLock::new();
    A.get_or_init(|| Mutex::new(std::fs::read(IPS_FILE).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()))
}

/// One entry of the allow list: an address, or a block of them such as "59.103.44.0/24"
/// (home internet hands out a new address in the same block every day or two).
#[derive(Debug, Clone, PartialEq)]
pub struct Net {
    base: IpAddr,
    prefix: u8,
}

impl Net {
    fn parse(s: &str) -> Option<Net> {
        let s = s.trim();
        let (addr, prefix) = match s.split_once('/') {
            Some((a, p)) => (a.parse::<IpAddr>().ok()?, Some(p.trim().parse::<u8>().ok()?)),
            None => (s.parse::<IpAddr>().ok()?, None),
        };
        let max = if addr.is_ipv4() { 32 } else { 128 };
        let prefix = prefix.unwrap_or(max);
        (prefix <= max).then_some(Net { base: addr, prefix })
    }

    fn single(ip: IpAddr) -> Net {
        Net { base: ip, prefix: if ip.is_ipv4() { 32 } else { 128 } }
    }

    fn contains(&self, ip: &IpAddr) -> bool {
        match (self.base, ip) {
            (IpAddr::V4(b), IpAddr::V4(i)) => {
                let m = if self.prefix == 0 { 0 } else { u32::MAX << (32 - self.prefix) };
                (u32::from(b) & m) == (u32::from(*i) & m)
            }
            (IpAddr::V6(b), IpAddr::V6(i)) => {
                let m = if self.prefix == 0 { 0 } else { u128::MAX << (128 - self.prefix) };
                (u128::from(b) & m) == (u128::from(*i) & m)
            }
            _ => false,
        }
    }
}

impl std::fmt::Display for Net {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let max = if self.base.is_ipv4() { 32 } else { 128 };
        if self.prefix == max { write!(f, "{}", self.base) } else { write!(f, "{}/{}", self.base, self.prefix) }
    }
}

/// The server's own list (ADMIN_ALLOWED_IPS: addresses or blocks), which the admin cannot change.
fn server_ips() -> Vec<Net> {
    std::env::var("ADMIN_ALLOWED_IPS").map(|v| v.split(',').filter_map(Net::parse).collect()).unwrap_or_default()
}

/// The server's list and the admin's, or None when both are empty (any address).
fn merged(mut server: Vec<Net>, added: &[AddedIp]) -> Option<Vec<Net>> {
    server.extend(added.iter().map(|a| Net::single(a.ip)));
    (!server.is_empty()).then_some(server)
}

fn allowed_ips() -> Option<Vec<Net>> {
    merged(server_ips(), &added().lock().expect("admin ips lock"))
}

fn visitor_from(addr: SocketAddr, headers: &HeaderMap) -> IpAddr {
    if std::env::var("TRUST_PROXY").is_ok_and(|v| v.trim() == "1") {
        if let Some(ip) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()).and_then(|v| v.split(',').next()).and_then(|v| v.trim().parse().ok()) {
            return ip;
        }
    }
    addr.ip()
}

fn visitor(addr: SocketAddr, req: &Request) -> IpAddr {
    visitor_from(addr, req.headers())
}

fn save_added(list: &[AddedIp]) {
    if let Ok(b) = serde_json::to_vec_pretty(list) {
        let _ = std::fs::create_dir_all("data").and_then(|_| std::fs::write(IPS_FILE, b));
    }
}

fn ips_reply(you: IpAddr) -> Value {
    let added = added().lock().expect("admin ips lock").clone();
    let server: Vec<String> = server_ips().iter().map(|n| n.to_string()).collect();
    let listed = allowed_ips().is_some_and(|l| l.iter().any(|n| n.contains(&you)));
    json!({ "you": you, "listed": listed, "server": server, "added": added, "max": MAX_ADDED })
}

/// `GET /admin/ips`: the addresses that reach the admin, and the one asking.
pub async fn list_ips(ConnectInfo(addr): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Json<Value>, StatusCode> {
    if !crate::admin::is_admin(&headers) {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok(Json(ips_reply(visitor_from(addr, &headers))))
}

#[derive(Deserialize)]
pub struct AddIp {
    ip: String,
    #[serde(default)]
    label: String,
}

/// `POST /admin/ips`: lets one more address reach the admin.
pub async fn add_ip(ConnectInfo(addr): ConnectInfo<SocketAddr>, headers: HeaderMap, Json(b): Json<AddIp>) -> Result<Json<Value>, (StatusCode, String)> {
    if !crate::admin::is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin key required".into()));
    }
    let you = visitor_from(addr, &headers);
    let ip: IpAddr = b.ip.trim().parse().map_err(|_| (StatusCode::BAD_REQUEST, "Not an IP address (e.g. 203.0.113.7)".to_string()))?;
    if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() {
        return Err((StatusCode::BAD_REQUEST, "That address cannot be added".into()));
    }
    let label: String = b.label.trim().chars().filter(|c| !c.is_control()).take(40).collect();
    {
        let mut list = added().lock().expect("admin ips lock");
        if server_ips().iter().any(|n| n.contains(&ip)) || list.iter().any(|a| a.ip == ip) {
            return Err((StatusCode::CONFLICT, "Already on the list".into()));
        }
        if list.len() >= MAX_ADDED {
            return Err((StatusCode::BAD_REQUEST, format!("At most {MAX_ADDED} addresses; remove one first")));
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
        list.push(AddedIp { ip, label: label.clone(), added: now });
        save_added(&list);
    }
    crate::platform::audit(Some(SocketAddr::new(you, 0)), "admin_ip_add", json!({ "ip": ip, "label": label }));
    Ok(Json(ips_reply(you)))
}

/// `DELETE /admin/ips/{ip}`: takes an added address off the list (never the one in use).
pub async fn remove_ip(ConnectInfo(addr): ConnectInfo<SocketAddr>, headers: HeaderMap, Path(ip): Path<String>) -> Result<Json<Value>, (StatusCode, String)> {
    if !crate::admin::is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin key required".into()));
    }
    let you = visitor_from(addr, &headers);
    let ip: IpAddr = ip.trim().parse().map_err(|_| (StatusCode::BAD_REQUEST, "Not an IP address".to_string()))?;
    if ip == you && !server_ips().iter().any(|n| n.contains(&you)) {
        return Err((StatusCode::BAD_REQUEST, "This is the address you are using now: removing it would lock you out".into()));
    }
    {
        let mut list = added().lock().expect("admin ips lock");
        let before = list.len();
        list.retain(|a| a.ip != ip);
        if list.len() == before {
            return Err((StatusCode::NOT_FOUND, "Not on the added list (the server's own list is changed on the server)".into()));
        }
        save_added(&list);
    }
    crate::platform::audit(Some(SocketAddr::new(you, 0)), "admin_ip_remove", json!({ "ip": ip }));
    Ok(Json(ips_reply(you)))
}

/// Whether a visitor from the internet (through the Cloudflare tunnel) may reach the admin
/// at all: only an address named in ADMIN_ALLOWED_IPS, never a loopback one. Without the
/// list the admin stays closed to the internet (rate_guard.rs answers 404).
pub fn public_allowed(ip: IpAddr) -> bool {
    !ip.is_loopback() && allowed_ips().is_some_and(|list| list.iter().any(|n| !n.base.is_loopback() && n.contains(&ip)))
}

/// Whether this address may reach the admin now: allowed, and not locked out.
fn blocked(ip: IpAddr) -> Option<StatusCode> {
    if allowed_ips().is_some_and(|list| !list.iter().any(|n| n.contains(&ip))) {
        return Some(StatusCode::NOT_FOUND);
    }
    let mut g = guard().lock().expect("admin guard lock");
    match g.locked.get(&ip) {
        Some(t) if t.elapsed() < LOCK_FOR => Some(StatusCode::TOO_MANY_REQUESTS),
        Some(_) => {
            g.locked.remove(&ip);
            None
        }
        None => None,
    }
}

/// A wrong admin key from this address; locks it out after too many.
fn failed(ip: IpAddr) {
    let mut g = guard().lock().expect("admin guard lock");
    let q = g.fails.entry(ip).or_default();
    while q.front().is_some_and(|t| t.elapsed() > FAIL_WINDOW) {
        q.pop_front();
    }
    q.push_back(Instant::now());
    let n = q.len();
    tracing::warn!(%ip, attempts = n, "admin: wrong admin key");
    if n >= MAX_FAILS {
        g.fails.remove(&ip);
        g.locked.insert(ip, Instant::now());
        tracing::warn!(%ip, minutes = LOCK_FOR.as_secs() / 60, "admin: address locked out after repeated wrong keys");
        // Not from unit tests, which would leave a stray data/audit.jsonl in the crate folder.
        #[cfg(not(test))]
        crate::platform::audit(Some(SocketAddr::new(ip, 0)), "admin_lockout", serde_json::json!({ "attempts": n }));
    }
    if g.fails.len() > 10_000 {
        g.fails.retain(|_, q| q.back().is_some_and(|t| t.elapsed() < FAIL_WINDOW));
    }
}

fn succeeded(ip: IpAddr) {
    guard().lock().expect("admin guard lock").fails.remove(&ip);
}

pub async fn guard_admin(ConnectInfo(addr): ConnectInfo<SocketAddr>, req: Request, next: Next) -> Response {
    if !req.uri().path().starts_with("/admin/") || req.method() == Method::OPTIONS {
        return next.run(req).await;
    }
    let ip = visitor(addr, &req);
    if let Some(code) = blocked(ip) {
        return match code {
            StatusCode::TOO_MANY_REQUESTS => (code, "Too many wrong admin keys. Try again later").into_response(),
            _ => code.into_response(),
        };
    }
    let res = next.run(req).await;
    if res.status() == StatusCode::FORBIDDEN {
        failed(ip);
    } else if res.status().is_success() {
        succeeded(ip);
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn added_addresses_join_the_list() {
        let ip: IpAddr = "198.51.100.23".parse().unwrap();
        let server: IpAddr = "203.0.113.7".parse().unwrap();
        let list = merged(vec![Net::single(server)], &[AddedIp { ip, label: "office".into(), added: 0 }]).unwrap();
        assert!(list.iter().any(|n| n.contains(&ip)) && list.iter().any(|n| n.contains(&server)));
        assert_eq!(merged(Vec::new(), &[]), None, "no list: any address, as before");
        assert_eq!(merged(Vec::new(), &[AddedIp { ip, label: String::new(), added: 0 }]), Some(vec![Net::single(ip)]));
    }

    #[test]
    fn blocks_of_addresses() {
        let block = Net::parse("59.103.44.0/24").unwrap();
        assert!(block.contains(&"59.103.44.215".parse().unwrap()));
        assert!(block.contains(&"59.103.44.1".parse().unwrap()));
        assert!(!block.contains(&"59.103.45.1".parse().unwrap()));
        assert_eq!(block.to_string(), "59.103.44.0/24");
        let one = Net::parse(" 203.0.113.7 ").unwrap();
        assert!(one.contains(&"203.0.113.7".parse().unwrap()) && !one.contains(&"203.0.113.8".parse().unwrap()));
        assert_eq!(one.to_string(), "203.0.113.7");
        assert!(Net::parse("1.2.3.4/33").is_none() && Net::parse("nonsense").is_none());
    }

    #[test]
    fn loopback_never_counts_as_the_owner_from_the_internet() {
        assert!(!public_allowed("127.0.0.1".parse().unwrap()));
        assert!(!public_allowed("::1".parse().unwrap()));
    }

    #[test]
    fn five_wrong_keys_lock_an_address_and_others_stay_open() {
        let bad: IpAddr = "10.9.8.7".parse().unwrap();
        let other: IpAddr = "10.9.8.6".parse().unwrap();
        for _ in 0..4 {
            failed(bad);
        }
        assert_eq!(blocked(bad), None);
        failed(bad);
        assert_eq!(blocked(bad), Some(StatusCode::TOO_MANY_REQUESTS));
        assert_eq!(blocked(other), None);
    }
}
