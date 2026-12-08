//! Kixo Pay (migration 0031): SOL from one user's Kixo wallet to another's, by @handle.
//!
//! The gateway finds the recipient's Kixo wallet from their handle, builds one transfer
//! (the amount to the recipient, Kixo's 0.1% to the fee wallet on top), and the sender's
//! browser checks and signs it with their own key (wallet.rs `transfer_send` sends it).
//! Kixo never holds the money. Each payment is recorded for both sides.
//!
//! Real money: the admin switch "kixo_pay" is off by default; while off, only the owner
//! (OWNER_EMAIL) can send, to test with small amounts before turning it on.
//!
//! Limits: 0.001 to MAX_SOL per payment, DAY_SOL per day per sender, 30 builds per 10
//! minutes. Routes: GET /pay/lookup?handle, POST /pay/send, GET /pay/history.

use crate::solana_tx::{self as stx};
use crate::wallet::{auth, err, row, ApiErr, WalletCtx};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

/// Kixo's fee on a payment inside Kixo: 0.1% (founder, 2026-12-08), paid by the sender on top.
pub const PAY_FEE_BPS: u64 = 10;
const MIN_LAMPORTS: u64 = 1_000_000; // 0.001 SOL
const MAX_SOL: f64 = 5.0;
const DAY_SOL: f64 = 20.0;
const NOTE_MAX: usize = 80;

/// Payments built and waiting for the sender's signature: build id -> what to record.
struct Pending {
    from_user: String,
    to_user: String,
    from_handle: String,
    to_handle: String,
    to_address: String,
    lamports: u64,
    fee: u64,
    note: String,
    at: Instant,
}

static PENDING: Mutex<Option<HashMap<String, Pending>>> = Mutex::new(None);

fn handle_ok(h: &str) -> bool {
    (3..=20).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn clean_handle(h: &str) -> String {
    h.trim().trim_start_matches('@').to_ascii_lowercase()
}

/// Kixo Pay is open: the admin switch, or the owner testing while it is off.
fn may_send(c: &WalletCtx, user: &crate::account::User) -> bool {
    c.admin.kixo_pay() || crate::platform::owner_email().is_some_and(|o| user.email.as_deref().is_some_and(|e| e.eq_ignore_ascii_case(&o)))
}

/// A handle's owner and their Kixo wallet address.
async fn resolve(c: &WalletCtx, handle: &str) -> Result<(String, String, String), ApiErr> {
    let v = c
        .acct
        .rest(reqwest::Method::GET, &format!("trader_profiles?handle=eq.{handle}&select=user_id,handle,display_name"), None)
        .await
        .map_err(auth)?;
    let p = v.as_array().and_then(|a| a.first()).cloned().ok_or_else(|| err(StatusCode::NOT_FOUND, "No Kixo user has that name"))?;
    let user = p["user_id"].as_str().unwrap_or("").to_string();
    let w = row(c, &user).await?.ok_or_else(|| err(StatusCode::NOT_FOUND, "This user has no Kixo wallet yet"))?;
    let addr = w["pubkey"].as_str().unwrap_or("").to_string();
    Ok((user, addr, p["display_name"].as_str().unwrap_or("").to_string()))
}

async fn own_handle(c: &WalletCtx, user: &str) -> String {
    c.acct
        .rest(reqwest::Method::GET, &format!("trader_profiles?user_id=eq.{user}&select=handle"), None)
        .await
        .ok()
        .and_then(|v| v[0]["handle"].as_str().map(String::from))
        .unwrap_or_default()
}

#[derive(Deserialize)]
pub struct LookupQuery {
    handle: String,
}

/// `GET /pay/lookup?handle=ali`: who that is (name, picture link is the profile's), whether
/// they can receive, and Kixo Pay's terms. Signed in only, to keep handles from being farmed.
pub async fn lookup(State(c): State<WalletCtx>, headers: HeaderMap, Query(q): Query<LookupQuery>) -> Result<Json<Value>, ApiErr> {
    let user = c.acct.user(&headers).await.map_err(auth)?;
    if !c.w.allow(&user.id, "pay_lookup", 60, Duration::from_secs(600)) {
        return Err(err(StatusCode::TOO_MANY_REQUESTS, "Too many lookups, try again later"));
    }
    let h = clean_handle(&q.handle);
    if !handle_ok(&h) {
        return Err(err(StatusCode::BAD_REQUEST, "Names are 3 to 20 letters, numbers or _"));
    }
    let (to_user, addr, name) = resolve(&c, &h).await?;
    if to_user == user.id {
        return Err(err(StatusCode::BAD_REQUEST, "That is you"));
    }
    // Paid this person before? A first payment gets an extra look in the browser.
    let before = c
        .acct
        .rest(reqwest::Method::GET, &format!("kixo_payments?from_user=eq.{}&to_user=eq.{to_user}&status=neq.failed&select=id&limit=1", user.id), None)
        .await
        .ok()
        .and_then(|v| v.as_array().map(|a| !a.is_empty()))
        .unwrap_or(false);
    Ok(Json(json!({
        "handle": h, "name": name, "address": addr, "paid_before": before,
        "fee_bps": PAY_FEE_BPS, "min_sol": MIN_LAMPORTS as f64 / 1e9, "max_sol": MAX_SOL, "open": may_send(&c, &user),
    })))
}

#[derive(Deserialize)]
pub struct SendIn {
    to: String,
    lamports: u64,
    #[serde(default)]
    note: String,
}

/// `POST /pay/send`: the payment as one unsigned transfer from the sender's Kixo wallet.
/// The browser checks it is exactly this, signs, and sends it to /kixo-wallet/withdraw/send.
pub async fn send(State(c): State<WalletCtx>, headers: HeaderMap, Json(b): Json<SendIn>) -> Result<Json<Value>, ApiErr> {
    let user = c.acct.user(&headers).await.map_err(auth)?;
    if !may_send(&c, &user) {
        return Err(err(StatusCode::FORBIDDEN, "Kixo Pay opens soon"));
    }
    if let Some(why) = crate::ops::paused(&user.id) {
        return Err(err(StatusCode::FORBIDDEN, &format!("Payments are paused on this account{}. Contact support", if why.is_empty() { String::new() } else { format!(": {why}") })));
    }
    if !c.w.allow(&user.id, "pay", 30, Duration::from_secs(600)) {
        return Err(err(StatusCode::TOO_MANY_REQUESTS, "Too many attempts, try again later"));
    }
    let max = (MAX_SOL * 1e9) as u64;
    if !(MIN_LAMPORTS..=max).contains(&b.lamports) {
        return Err(err(StatusCode::BAD_REQUEST, &format!("Send between 0.001 and {MAX_SOL} SOL")));
    }
    let note: String = b.note.trim().chars().filter(|ch| !ch.is_control()).take(NOTE_MAX).collect();
    let h = clean_handle(&b.to);
    if !handle_ok(&h) {
        return Err(err(StatusCode::BAD_REQUEST, "Pick who to pay"));
    }
    let (to_user, to_addr, _) = resolve(&c, &h).await?;
    if to_user == user.id {
        return Err(err(StatusCode::BAD_REQUEST, "That is you"));
    }
    // Today's total (UTC day), failed payments not counted.
    let t = crate::wallet::now_secs();
    let day = crate::shield::iso(t - t.rem_euclid(86_400));
    let sent_today: u64 = c
        .acct
        .rest(reqwest::Method::GET, &format!("kixo_payments?from_user=eq.{}&status=neq.failed&created_at=gte.{day}&select=lamports", user.id), None)
        .await
        .map_err(auth)?
        .as_array()
        .map(|a| a.iter().filter_map(|r| r["lamports"].as_u64()).sum())
        .unwrap_or(0);
    if sent_today + b.lamports > (DAY_SOL * 1e9) as u64 {
        return Err(err(StatusCode::BAD_REQUEST, &format!("Kixo Pay sends up to {DAY_SOL} SOL a day; {:.3} SOL left today", (DAY_SOL * 1e9 - sent_today as f64).max(0.0) / 1e9)));
    }
    let me = row(&c, &user.id).await?.ok_or_else(|| err(StatusCode::NOT_FOUND, "Set up your Kixo wallet first"))?;
    let from = stx::pubkey(me["pubkey"].as_str().unwrap_or("")).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "wallet address unreadable"))?;
    let to = stx::pubkey(&to_addr).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "recipient address unreadable"))?;
    if to == from {
        return Err(err(StatusCode::BAD_REQUEST, "That is your own wallet"));
    }
    let rpc = crate::trade::Rpc { http: c.app.http.clone(), url: c.app.config.helius_rpc_url() };
    let unreachable = |_| err(StatusCode::BAD_GATEWAY, "Could not reach Solana, try again");
    let bal = |k: stx::Pubkey| {
        let rpc = &rpc;
        async move { crate::trade::rpc(rpc, "getBalance", json!([stx::b58(&k), { "commitment": "confirmed" }])).await.map(|v| v["value"].as_u64().unwrap_or(0)) }
    };
    let (balance, recipient, hash, fee_to) = tokio::join!(bal(from), bal(to), crate::trade::rpc(&rpc, "getLatestBlockhash", json!([{ "commitment": "confirmed" }])), crate::wallet::fee_wallet(&c, &rpc));
    let (balance, recipient, hash) = (balance.map_err(unreachable)?, recipient.map_err(unreachable)?, hash.map_err(unreachable)?);
    let fee = if fee_to.is_some() { (b.lamports * PAY_FEE_BPS).div_ceil(10_000) } else { 0 };
    let (lamports, fee) = pay_amount(balance, b.lamports, fee, recipient).map_err(|m| err(StatusCode::BAD_REQUEST, &m))?;
    let blockhash = stx::pubkey(hash["value"]["blockhash"].as_str().unwrap_or("")).map_err(|_| err(StatusCode::BAD_GATEWAY, "Could not reach Solana, try again"))?;
    let mut ixs = vec![stx::compute_unit_limit(1_000), stx::compute_unit_price(20_000), stx::transfer(&from, &to, lamports)];
    if let (Some(f), true) = (fee_to, fee > 0) {
        ixs.push(stx::transfer(&from, &f, fee));
    }
    let message = stx::compile_v0(&from, &ixs, &[], &blockhash).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e))?;
    let id = crate::wallet::register_build(&c, &user.id, from, message.clone(), "pay", lamports, fee);
    let from_handle = own_handle(&c, &user.id).await;
    {
        let mut p = PENDING.lock().expect("pay lock");
        let p = p.get_or_insert_with(HashMap::new);
        p.retain(|_, x| x.at.elapsed() < Duration::from_secs(300));
        p.insert(id.clone(), Pending { from_user: user.id.clone(), to_user, from_handle, to_handle: h.clone(), to_address: to_addr.clone(), lamports, fee, note, at: Instant::now() });
    }
    Ok(Json(json!({
        "build_id": id, "tx": B64.encode(stx::unsigned_tx(&message)), "lamports": lamports, "kixo_fee": fee,
        "fee_wallet": fee_to.filter(|_| fee > 0).map(|f| stx::b58(&f)), "network_fee": crate::wallet::TRANSFER_FEE, "to": to_addr, "handle": h,
    })))
}

/// What a payment sends: `want` to the recipient and `fee` to Kixo, both from `balance`,
/// leaving the wallet empty or above Solana's rent minimum; a new recipient account must
/// receive at least the rent minimum.
pub fn pay_amount(balance: u64, want: u64, fee: u64, recipient_balance: u64) -> Result<(u64, u64), String> {
    let need = want + fee + crate::wallet::TRANSFER_FEE;
    if need > balance {
        return Err(format!("Not enough SOL: this needs {:.4} SOL with the fees, the wallet holds {:.4}", need as f64 / 1e9, balance as f64 / 1e9));
    }
    let left = balance - need;
    if left > 0 && left < crate::wallet::RENT_MIN {
        return Err("This would leave less than Solana's minimum (0.00089 SOL) in your wallet. Send a little less".into());
    }
    if recipient_balance == 0 && want < crate::wallet::RENT_MIN {
        return Err("Their wallet is new: send at least 0.00089 SOL the first time".into());
    }
    Ok((want, fee))
}

/// A signed payment went out (wallet.rs `transfer_send`): record it for both sides and
/// follow it until the chain confirms or drops it.
pub async fn sent(c: &WalletCtx, build_id: &str, signature: &str) {
    let Some(p) = PENDING.lock().expect("pay lock").as_mut().and_then(|m| m.remove(build_id)) else { return };
    let body = json!({
        "from_user": p.from_user, "to_user": p.to_user, "from_handle": p.from_handle, "to_handle": p.to_handle,
        "to_address": p.to_address, "lamports": p.lamports, "fee_lamports": p.fee, "note": p.note, "signature": signature,
    });
    if let Err(e) = c.acct.rest(reqwest::Method::POST, "kixo_payments", Some(body)).await {
        tracing::warn!(err = %e.1, signature, "kixo pay: could not record the payment");
    }
    let (c, sig) = (c.clone(), signature.to_string());
    tokio::spawn(async move {
        let rpc = crate::trade::Rpc { http: c.app.http.clone(), url: c.app.config.helius_rpc_url() };
        for wait in [5u64, 10, 20, 60, 120] {
            tokio::time::sleep(Duration::from_secs(wait)).await;
            let v = crate::trade::rpc(&rpc, "getSignatureStatuses", json!([[sig], { "searchTransactionHistory": true }])).await.ok();
            let s = v.as_ref().map(|v| v["value"][0].clone()).unwrap_or(Value::Null);
            if matches!(s["confirmationStatus"].as_str(), Some("confirmed" | "finalized")) {
                let st = if s["err"].is_null() { "confirmed" } else { "failed" };
                let _ = c.acct.rest(reqwest::Method::PATCH, &format!("kixo_payments?signature=eq.{sig}"), Some(json!({ "status": st }))).await;
                return;
            }
        }
        let _ = c.acct.rest(reqwest::Method::PATCH, &format!("kixo_payments?signature=eq.{sig}"), Some(json!({ "status": "failed" }))).await;
    });
}

/// `GET /pay/history`: payments the user sent and received, newest first.
pub async fn history(State(c): State<WalletCtx>, headers: HeaderMap) -> Result<Json<Value>, ApiErr> {
    let user = c.acct.user(&headers).await.map_err(auth)?;
    let v = c
        .acct
        .rest(
            reqwest::Method::GET,
            &format!("kixo_payments?or=(from_user.eq.{0},to_user.eq.{0})&select=id,from_user,from_handle,to_handle,lamports,fee_lamports,note,signature,status,created_at&order=id.desc&limit=100", user.id),
            None,
        )
        .await
        .map_err(auth)?;
    let rows: Vec<Value> = v
        .as_array()
        .into_iter()
        .flatten()
        .map(|r| {
            let out = r["from_user"].as_str() == Some(user.id.as_str());
            json!({
                "id": r["id"], "direction": if out { "sent" } else { "received" }, "other": if out { &r["to_handle"] } else { &r["from_handle"] },
                "lamports": r["lamports"], "fee_lamports": if out { r["fee_lamports"].clone() } else { json!(0) }, "note": r["note"],
                "signature": r["signature"], "status": r["status"], "created_at": r["created_at"],
            })
        })
        .collect();
    Ok(Json(json!({ "payments": rows, "open": may_send(&c, &user), "fee_bps": PAY_FEE_BPS })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn amounts() {
        let fee = (100_000_000u64 * PAY_FEE_BPS).div_ceil(10_000);
        assert_eq!(fee, 100_000, "0.1% of 0.1 SOL");
        // Enough, leaving nothing or plenty.
        assert!(pay_amount(1_000_000_000, 100_000_000, fee, 5_000_000).is_ok());
        assert!(pay_amount(100_000_000 + fee + crate::wallet::TRANSFER_FEE, 100_000_000, fee, 5_000_000).is_ok());
        // Not enough.
        assert!(pay_amount(100_000_000, 100_000_000, fee, 5_000_000).is_err());
        // Would leave dust below rent.
        assert!(pay_amount(100_000_000 + fee + crate::wallet::TRANSFER_FEE + 1000, 100_000_000, fee, 5_000_000).is_err());
        // New recipient needs the rent minimum.
        assert!(pay_amount(1_000_000_000, 500_000, 1, 0).is_err());
        assert!(handle_ok("ali_1") && !handle_ok("Ali") && !handle_ok("ab"));
        assert_eq!(clean_handle(" @Ali_1 "), "ali_1");
    }
}
