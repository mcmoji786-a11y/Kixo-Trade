//! PumpPortal (pumpportal.fun): a free, keyless WebSocket of every new pump.fun coin. Kixo
//! uses it as a second source behind its own Helius stream, so new coins keep arriving
//! when Helius is down, rate limited or out of credits.
//!
//! Each create is held BACKUP_DELAY first: when our own stream has the coin by then (the
//! usual case), the engine drops this copy (the tracker refuses a coin twice), so a coin's
//! data still comes from our own decoder. Only a coin our stream missed is added, as an
//! `IngestCommand::External` the engine handles like a create from the logs.
//!
//! Only the data feed is used (free); PumpPortal's trading API charges a fee and is not
//! used. `KIXO_PUMPPORTAL=0` turns it off.

use crate::pumpfun::{NewToken, Reserves, TokenStandard};
use crate::IngestCommand;
use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::{connect_async, tungstenite::Message};

const URL: &str = "wss://pumpportal.fun/api/data";
const BACKUP_DELAY: Duration = Duration::from_secs(3);
/// pump.fun curves start with 1,073,000,000 virtual and 793,100,000 real tokens.
const VIRTUAL_MINUS_REAL: u64 = 279_900_000_000_000;

pub fn enabled() -> bool {
    std::env::var("KIXO_PUMPPORTAL").map(|v| v.trim() != "0").unwrap_or(true)
}

/// Reads PumpPortal for ever (reconnecting with a backoff) and hands new pump.fun coins to
/// the engine after BACKUP_DELAY.
pub async fn run(commands: mpsc::UnboundedSender<IngestCommand>) {
    if !enabled() {
        return;
    }
    let mut backoff = Duration::from_secs(2);
    loop {
        match connect_async(URL).await {
            Ok((ws, _)) => {
                let (mut tx, mut rx) = ws.split();
                if tx.send(Message::Text(r#"{"method":"subscribeNewToken"}"#.into())).await.is_err() {
                    continue;
                }
                tracing::info!("pumpportal: new-coin feed connected (backup source)");
                let started = std::time::Instant::now();
                loop {
                    let msg = match tokio::time::timeout(Duration::from_secs(120), rx.next()).await {
                        Ok(Some(Ok(m))) => m,
                        _ => break,
                    };
                    match msg {
                        Message::Text(t) => {
                            if let Some(token) = parse(&t) {
                                let c = commands.clone();
                                tokio::spawn(async move {
                                    tokio::time::sleep(BACKUP_DELAY).await;
                                    let _ = c.send(IngestCommand::External(token));
                                });
                            }
                        }
                        Message::Ping(p) => {
                            let _ = tx.send(Message::Pong(p)).await;
                        }
                        Message::Close(_) => break,
                        _ => {}
                    }
                }
                if started.elapsed() > Duration::from_secs(60) {
                    backoff = Duration::from_secs(2);
                }
                tracing::warn!("pumpportal: feed dropped, reconnecting");
            }
            Err(e) => tracing::warn!(err = %e, "pumpportal: could not connect"),
        }
        tokio::time::sleep(backoff).await;
        backoff = (backoff * 2).min(Duration::from_secs(60));
    }
}

/// One PumpPortal message to a pump.fun coin, or None (other launchpads, replies, noise).
/// The token program is not in the message: the engine reads it from the mint account
/// before tracking a coin our own stream missed.
pub fn parse(text: &str) -> Option<NewToken> {
    let v: Value = serde_json::from_str(text).ok()?;
    if v["txType"].as_str() != Some("create") || v["pool"].as_str().is_some_and(|p| p != "pump") {
        return None;
    }
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    let mint = s("mint");
    let curve = s("bondingCurveKey");
    if mint.len() < 32 || curve.len() < 32 {
        return None;
    }
    let v_tok = (v["vTokensInBondingCurve"].as_f64()? * 1e6) as u64;
    let v_sol = (v["vSolInBondingCurve"].as_f64()? * 1e9) as u64;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
    Some(NewToken {
        signature: s("signature"),
        name: s("name"),
        symbol: s("symbol"),
        uri: s("uri"),
        mint,
        bonding_curve: curve,
        creator: s("traderPublicKey"),
        timestamp: now,
        reserves: Some(Reserves { virtual_token: v_tok, virtual_sol: v_sol, real_token: v_tok.saturating_sub(VIRTUAL_MINUS_REAL), total_supply: 1_000_000_000_000_000 }),
        standard: TokenStandard::Spl,
        quote_mint: None,
        launchpad: "pump.fun".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_create() {
        let t = parse(r#"{"signature":"5abc","mint":"7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU","traderPublicKey":"9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM","txType":"create","initialBuy":51.1,"solAmount":1.5,"bondingCurveKey":"Hs1aLqkqJfHk1xP6xJ3s3nZJ4jvR8sR2pXv1mE3cPump","vTokensInBondingCurve":1021900000.0,"vSolInBondingCurve":31.5,"marketCapSol":30.8,"name":"Test","symbol":"TST","uri":"https://x/y.json","pool":"pump"}"#).unwrap();
        assert_eq!(t.symbol, "TST");
        assert_eq!(t.launchpad, "pump.fun");
        let r = t.reserves.unwrap();
        assert_eq!(r.virtual_sol, 31_500_000_000);
        assert_eq!(r.virtual_token, 1_021_900_000_000_000);
        assert_eq!(r.real_token, 1_021_900_000_000_000 - VIRTUAL_MINUS_REAL);
        assert!(parse(r#"{"txType":"buy","mint":"x"}"#).is_none());
        assert!(parse(r#"{"txType":"create","pool":"bonk","mint":"7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU","bondingCurveKey":"Hs1aLqkqJfHk1xP6xJ3s3nZJ4jvR8sR2pXv1mE3cPump","vTokensInBondingCurve":1.0,"vSolInBondingCurve":1.0}"#).is_none());
        assert!(parse("{\"message\":\"Successfully subscribed\"}").is_none());
    }
}
