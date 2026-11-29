//! Chat between traders (migration 0026): one conversation per pair, messages with text,
//! a picture, a coin card or a shared post, replies to a message, a heart from the other
//! person, unsending, "seen" and "typing". A first message from someone the receiver
//! does not follow waits under Requests until accepted or answered.
//!
//! Who may start a chat is the receiver's choice (dm_from): everyone (the default),
//! people they follow, or nobody; a chat they already accepted goes on either way.
//! Blocking stops both sides. Reported messages go to the admin; the admin never reads
//! conversations otherwise. Pace limits hold back spam. Admin switch "messages".

use crate::callouts::{self, CallCtx};
use crate::posts::{clean, coin_card, coin_in, hydrate, is_mint, link_count, take_slot};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

type ApiErr = (StatusCode, String);

const BODY_MAX: usize = 1000;
const PAGE: usize = 50;
/// Messages a request may hold before the other person accepts it.
const REQUEST_MAX: usize = 5;
const NEW_CHATS_PER_DAY: usize = 25;
const TYPING_SECS: i64 = 6;
const EPOCH: &str = "1970-01-01T00:00:00+00:00";

fn now() -> i64 {
    crate::now_unix()
}

fn ts(v: &Value) -> i64 {
    v.as_str().map(crate::ops::parse_ts).unwrap_or(0)
}

fn on(c: &CallCtx) -> Result<(), ApiErr> {
    if c.admin.messages() {
        Ok(())
    } else {
        Err((StatusCode::SERVICE_UNAVAILABLE, "Chat is switched off right now".into()))
    }
}

/// Who is typing where, until when (in memory).
fn typing() -> &'static Mutex<HashMap<(i64, String), i64>> {
    static T: std::sync::OnceLock<Mutex<HashMap<(i64, String), i64>>> = std::sync::OnceLock::new();
    T.get_or_init(Default::default)
}

fn valid_handle(h: &str) -> Option<String> {
    let h = h.trim().trim_start_matches('@').to_lowercase();
    ((3..=20).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')).then_some(h)
}

#[derive(Clone)]
struct Person {
    id: String,
    handle: String,
    display_name: String,
    avatar_url: String,
    dm_from: String,
}

async fn person_by_handle(c: &CallCtx, handle: &str) -> Result<Person, ApiErr> {
    let h = valid_handle(handle).ok_or((StatusCode::NOT_FOUND, "No trader with that handle".into()))?;
    let v = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?handle=eq.{h}&select=user_id,handle,display_name,avatar_url,dm_from"), None).await?;
    let p = v.as_array().and_then(|r| r.first()).ok_or((StatusCode::NOT_FOUND, "No trader with that handle".into()))?;
    Ok(person(p))
}

fn person(p: &Value) -> Person {
    let s = |k: &str| p[k].as_str().unwrap_or("").to_string();
    Person { id: s("user_id"), handle: s("handle"), display_name: s("display_name"), avatar_url: s("avatar_url"), dm_from: p["dm_from"].as_str().unwrap_or("everyone").to_string() }
}

async fn people(c: &CallCtx, ids: &HashSet<String>) -> HashMap<String, Person> {
    if ids.is_empty() {
        return HashMap::new();
    }
    let list = ids.iter().cloned().collect::<Vec<_>>().join(",");
    c.acct
        .rest(reqwest::Method::GET, &format!("trader_profiles?user_id=in.({list})&select=user_id,handle,display_name,avatar_url,dm_from"), None)
        .await
        .ok()
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .iter()
        .map(|p| (p["user_id"].as_str().unwrap_or("").to_string(), person(p)))
        .collect()
}

fn person_view(p: &Person, rank: Option<&Value>) -> Value {
    json!({ "handle": p.handle, "display_name": p.display_name, "avatar_url": p.avatar_url, "rank": rank })
}

/// Whether `a` blocked `b` and whether `b` blocked `a`.
async fn blocks(c: &CallCtx, a: &str, b: &str) -> (bool, bool) {
    let v = c.acct.rest(reqwest::Method::GET, &format!("user_blocks?or=(and(blocker.eq.{a},blocked.eq.{b}),and(blocker.eq.{b},blocked.eq.{a}))&select=blocker"), None).await.unwrap_or(Value::Null);
    let rows: Vec<&str> = v.as_array().into_iter().flatten().filter_map(|r| r["blocker"].as_str()).collect();
    (rows.contains(&a), rows.contains(&b))
}

async fn follows(c: &CallCtx, follower: &str, leader: &str) -> bool {
    c.acct.rest(reqwest::Method::GET, &format!("follows?follower=eq.{follower}&leader=eq.{leader}&select=leader"), None).await.ok().and_then(|v| v.as_array().map(|a| !a.is_empty())).unwrap_or(false)
}

fn pair(x: &str, y: &str) -> (String, String) {
    if x < y {
        (x.to_string(), y.to_string())
    } else {
        (y.to_string(), x.to_string())
    }
}

async fn conversation_of(c: &CallCtx, x: &str, y: &str) -> Result<Option<Value>, ApiErr> {
    let (a, b) = pair(x, y);
    Ok(c.acct.rest(reqwest::Method::GET, &format!("conversations?a=eq.{a}&b=eq.{b}&select=*"), None).await?.as_array().and_then(|r| r.first()).cloned())
}

/// Whether `me` may message `them` now, and why not.
async fn may_message(c: &CallCtx, me: &str, them: &Person, conv: Option<&Value>) -> Result<(), String> {
    if me == them.id {
        return Err("That is you".into());
    }
    let (i_blocked, they_blocked) = blocks(c, me, &them.id).await;
    if i_blocked {
        return Err("You blocked this trader. Unblock them to chat".into());
    }
    if they_blocked {
        return Err("You cannot message this trader".into());
    }
    // A chat they accepted (or started) goes on whatever their setting.
    if let Some(cv) = conv {
        if cv["accepted"] == json!(true) || cv["started_by"].as_str() == Some(them.id.as_str()) {
            return Ok(());
        }
    }
    match them.dm_from.as_str() {
        "nobody" => Err(format!("@{} does not take messages", them.handle)),
        "following" if !follows(c, &them.id, me).await => Err(format!("@{} takes messages only from people they follow", them.handle)),
        _ => Ok(()),
    }
}

/// My side of a conversation row: "a" or "b".
fn side<'a>(cv: &Value, me: &str) -> Option<&'a str> {
    if cv["a"].as_str() == Some(me) {
        Some("a")
    } else if cv["b"].as_str() == Some(me) {
        Some("b")
    } else {
        None
    }
}

fn other_id(cv: &Value, me: &str) -> String {
    if cv["a"].as_str() == Some(me) { cv["b"].as_str() } else { cv["a"].as_str() }.unwrap_or("").to_string()
}

/// A request for me: the other person started it and I have not accepted it.
fn is_request(cv: &Value, me: &str) -> bool {
    cv["accepted"] != json!(true) && cv["started_by"].as_str() != Some(me)
}

/* ---------------- Inbox ---------------- */

#[derive(Deserialize)]
pub struct InboxQuery {
    #[serde(rename = "box")]
    which: Option<String>,
}

/// `GET /dm?box=inbox|requests`: my conversations, newest first, with the other person,
/// the last line and whether it is unread.
pub async fn inbox(State(c): State<CallCtx>, headers: HeaderMap, Query(q): Query<InboxQuery>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let rows = c.acct.rest(reqwest::Method::GET, &format!("conversations?or=(a.eq.{me},b.eq.{me})&select=*&order=last_at.desc&limit=200"), None).await?.as_array().cloned().unwrap_or_default();
    let want_requests = q.which.as_deref() == Some("requests");
    let rows: Vec<Value> = rows
        .into_iter()
        .filter(|cv| {
            let s = side(cv, &me).unwrap_or("a");
            // Hidden after "Delete chat" until a new message comes; empty chats are hidden.
            ts(&cv["last_at"]) > ts(&cv[format!("{s}_cleared_at")]) && cv["last_from"].is_string() && is_request(cv, &me) == want_requests
        })
        .collect();
    let ids: HashSet<String> = rows.iter().map(|cv| other_id(cv, &me)).collect();
    let (who, ranks) = tokio::join!(people(&c, &ids), callouts::ranks(&c, &ids));
    let items: Vec<Value> = rows
        .iter()
        .filter_map(|cv| {
            let s = side(cv, &me)?;
            let other = other_id(cv, &me);
            let p = who.get(&other)?;
            let last_at = ts(&cv["last_at"]);
            Some(json!({
                "id": cv["id"],
                "with": person_view(p, ranks.get(&other)),
                "last_body": cv["last_body"],
                "last_mine": cv["last_from"].as_str() == Some(me.as_str()),
                "last_at": last_at,
                "unread": cv["last_from"].as_str() != Some(me.as_str()) && last_at > ts(&cv[format!("{s}_read_at")]),
                "request": is_request(cv, &me),
            }))
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

/// `GET /dm/unread`: chats with something new for me, and requests waiting.
pub async fn unread(State(c): State<CallCtx>, headers: HeaderMap) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let rows = c.acct.rest(reqwest::Method::GET, &format!("conversations?or=(a.eq.{me},b.eq.{me})&last_from=neq.{me}&select=a,b,started_by,accepted,last_at,last_from,a_read_at,b_read_at,a_cleared_at,b_cleared_at&order=last_at.desc&limit=200"), None).await?;
    let (mut chats, mut requests) = (0, 0);
    for cv in rows.as_array().into_iter().flatten() {
        let Some(s) = side(cv, &me) else { continue };
        let last = ts(&cv["last_at"]);
        if !cv["last_from"].is_string() || last <= ts(&cv[format!("{s}_cleared_at")]) {
            continue;
        }
        if is_request(cv, &me) {
            requests += 1;
        } else if last > ts(&cv[format!("{s}_read_at")]) {
            chats += 1;
        }
    }
    Ok(Json(json!({ "chats": chats, "requests": requests })))
}

/// `GET /dm/can/{handle}`: whether I may message this trader, and our chat if there is one.
pub async fn can(State(c): State<CallCtx>, headers: HeaderMap, Path(handle): Path<String>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let them = person_by_handle(&c, &handle).await?;
    let conv = conversation_of(&c, &me, &them.id).await?;
    let (i_blocked, _) = blocks(&c, &me, &them.id).await;
    let verdict = may_message(&c, &me, &them, conv.as_ref()).await;
    Ok(Json(json!({ "can": verdict.is_ok(), "reason": verdict.err(), "conversation": conv.map(|v| v["id"].clone()), "blocked": i_blocked })))
}

/// `POST /dm/to/{handle}`: our conversation, made when it does not exist yet.
pub async fn open(State(c): State<CallCtx>, headers: HeaderMap, Path(handle): Path<String>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let them = person_by_handle(&c, &handle).await?;
    let conv = conversation_of(&c, &me, &them.id).await?;
    if let Some(cv) = &conv {
        return Ok(Json(json!({ "id": cv["id"] })));
    }
    may_message(&c, &me, &them, None).await.map_err(|e| (StatusCode::FORBIDDEN, e))?;
    take_slot(&format!("dmnew:{me}"), 5, NEW_CHATS_PER_DAY, 86_400)?;
    let (a, b) = pair(&me, &them.id);
    // Someone I follow (or who follows me back) needs no accepting.
    let accepted = follows(&c, &them.id, &me).await;
    let v = c.acct.rest(reqwest::Method::POST, "conversations?on_conflict=a,b", Some(json!({ "a": a, "b": b, "started_by": me, "accepted": accepted }))).await?;
    let id = v.as_array().and_then(|r| r.first()).map(|r| r["id"].clone()).ok_or((StatusCode::SERVICE_UNAVAILABLE, "could not start the chat".into()))?;
    Ok(Json(json!({ "id": id })))
}

async fn my_conversation(c: &CallCtx, id: i64, me: &str) -> Result<Value, ApiErr> {
    let cv = c.acct.rest(reqwest::Method::GET, &format!("conversations?id=eq.{id}&select=*"), None).await?.as_array().and_then(|r| r.first()).cloned().ok_or((StatusCode::NOT_FOUND, "No such chat".into()))?;
    side(&cv, me).ok_or((StatusCode::NOT_FOUND, "No such chat".into()))?;
    Ok(cv)
}

/// Rows of messages for the site: shared posts and coins filled in, unsent ones emptied.
async fn message_views(c: &CallCtx, rows: Vec<Value>, me: &str) -> Vec<Value> {
    let post_ids: Vec<i64> = rows.iter().filter_map(|m| m["post_id"].as_i64()).collect();
    let posts: HashMap<i64, Value> = if post_ids.is_empty() {
        HashMap::new()
    } else {
        let list = post_ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let prow = c.acct.rest(reqwest::Method::GET, &format!("posts?id=in.({list})&hidden=eq.false&select=*"), None).await.ok().and_then(|v| v.as_array().cloned()).unwrap_or_default();
        hydrate(c, prow, Some(me)).await.into_iter().filter_map(|p| Some((p["id"].as_i64()?, p))).collect()
    };
    // Messages replied to: from this page, or read when they are older.
    let have: HashSet<i64> = rows.iter().filter_map(|m| m["id"].as_i64()).collect();
    let missing: Vec<String> = rows.iter().filter_map(|m| m["reply_to"].as_i64()).filter(|r| !have.contains(r)).map(|r| r.to_string()).collect();
    let extra: Vec<Value> = if missing.is_empty() {
        Vec::new()
    } else {
        c.acct.rest(reqwest::Method::GET, &format!("messages?id=in.({})&select=id,sender,body,unsent", missing.join(",")), None).await.ok().and_then(|v| v.as_array().cloned()).unwrap_or_default()
    };
    let by_id: HashMap<i64, &Value> = rows.iter().chain(extra.iter()).filter_map(|m| Some((m["id"].as_i64()?, m))).collect();
    rows.iter()
        .map(|m| {
            let unsent = m["unsent"] == json!(true);
            let mint = m["mint"].as_str().filter(|x| is_mint(x) && !unsent);
            let reply = m["reply_to"].as_i64().and_then(|r| by_id.get(&r)).map(|r| {
                json!({ "id": r["id"], "mine": r["sender"].as_str() == Some(me), "body": if r["unsent"] == json!(true) { json!("") } else { r["body"].clone() } })
            });
            json!({
                "id": m["id"],
                "mine": m["sender"].as_str() == Some(me),
                "body": if unsent { json!("") } else { m["body"].clone() },
                "image_url": if unsent { "" } else { m["image_url"].as_str().unwrap_or("") },
                "coin": mint.map(|x| coin_card(c, x)),
                "post": if unsent { Value::Null } else { m["post_id"].as_i64().and_then(|p| posts.get(&p).cloned()).unwrap_or(Value::Null) },
                "reply": reply,
                "reply_to": m["reply_to"],
                "hearted": m["hearted"] == json!(true),
                "unsent": unsent,
                "created_at": ts(&m["created_at"]),
            })
        })
        .collect()
}

#[derive(Deserialize)]
pub struct ThreadQuery {
    after: Option<i64>,
    before: Option<i64>,
}

/// `GET /dm/{id}?after=&before=`: the chat with the other person, its messages (the latest
/// 50, or newer than `after`, or older than `before`), whether they saw mine and whether
/// they are typing. Opening it marks it read.
pub async fn thread(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>, Query(q): Query<ThreadQuery>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let cv = my_conversation(&c, id, &me).await?;
    let s = side(&cv, &me).unwrap_or("a");
    let o = if s == "a" { "b" } else { "a" };
    let cleared = cv[format!("{s}_cleared_at")].as_str().unwrap_or(EPOCH).to_string();
    let mut path = format!("messages?conversation_id=eq.{id}&created_at=gt.{}&select=*&order=id.desc&limit={PAGE}", urlencode(&cleared));
    if let Some(a) = q.after {
        path.push_str(&format!("&id=gt.{a}"));
    }
    if let Some(b) = q.before {
        path.push_str(&format!("&id=lt.{b}"));
    }
    let mut rows = c.acct.rest(reqwest::Method::GET, &path, None).await?.as_array().cloned().unwrap_or_default();
    rows.reverse();
    let more = q.after.is_none() && rows.len() == PAGE;
    // Read now (a request stays unseen by its sender until it is accepted).
    if !is_request(&cv, &me) || q.after.is_none() {
        let _ = c.acct.rest(reqwest::Method::PATCH, &format!("conversations?id=eq.{id}"), Some(json!({ format!("{s}_read_at"): crate::account::chrono_iso(now()) }))).await;
    }
    let other = other_id(&cv, &me);
    let ids: HashSet<String> = [other.clone()].into();
    let (who, ranks) = tokio::join!(people(&c, &ids), callouts::ranks(&c, &ids));
    let p = who.get(&other).cloned().ok_or((StatusCode::NOT_FOUND, "This trader's account is gone".into()))?;
    let (i_blocked, they_blocked) = blocks(&c, &me, &other).await;
    let request = is_request(&cv, &me);
    // They saw my messages up to their read time (not while it is a request for them).
    let seen_at = if cv["accepted"] == json!(true) || cv["started_by"].as_str() == Some(other.as_str()) { ts(&cv[format!("{o}_read_at")]) } else { 0 };
    let typing_now = typing().lock().expect("typing lock").get(&(id, other.clone())).is_some_and(|until| *until > now());
    let messages = message_views(&c, rows, &me).await;
    Ok(Json(json!({
        "conversation": {
            "id": id, "with": person_view(&p, ranks.get(&other)), "request": request, "accepted": cv["accepted"],
            "started_by_me": cv["started_by"].as_str() == Some(me.as_str()), "i_blocked": i_blocked, "blocked_me": they_blocked,
            "seen_at": seen_at, "typing": typing_now,
        },
        "messages": messages,
        "more": more,
    })))
}

fn urlencode(s: &str) -> String {
    s.replace('+', "%2B").replace(':', "%3A")
}

#[derive(Deserialize)]
pub struct SendIn {
    #[serde(default)]
    body: String,
    #[serde(default)]
    image_url: String,
    mint: Option<String>,
    post_id: Option<i64>,
    reply_to: Option<i64>,
}

/// `POST /dm/{id}`: a message. Answering a request accepts it.
pub async fn send(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>, Json(m): Json<SendIn>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let cv = my_conversation(&c, id, &me).await?;
    let other = other_id(&cv, &me);
    let them = people(&c, &[other.clone()].into()).await.remove(&other).ok_or((StatusCode::NOT_FOUND, "This trader's account is gone".into()))?;
    may_message(&c, &me, &them, Some(&cv)).await.map_err(|e| (StatusCode::FORBIDDEN, e))?;
    let body = clean(&m.body, BODY_MAX);
    let image = crate::social::own_media_of(&c.acct, &me, &m.image_url)?;
    if body.is_empty() && image.is_empty() && m.post_id.is_none() && m.mint.is_none() {
        return Err((StatusCode::BAD_REQUEST, "Write a message".into()));
    }
    if link_count(&body) > 3 {
        return Err((StatusCode::BAD_REQUEST, "Three links per message at most".into()));
    }
    // Until they accept, a request holds a few messages only.
    if cv["accepted"] != json!(true) && cv["started_by"].as_str() == Some(me.as_str()) {
        let n = c.acct.rest(reqwest::Method::GET, &format!("messages?conversation_id=eq.{id}&select=id&limit={}", REQUEST_MAX + 1), None).await?.as_array().map_or(0, Vec::len);
        if n >= REQUEST_MAX {
            return Err((StatusCode::FORBIDDEN, "Wait until they accept your message request".into()));
        }
    }
    take_slot(&format!("dm:{me}"), 20, 400, 3600)?;
    let mint = m.mint.filter(|x| is_mint(x)).or_else(|| coin_in(&c, &body));
    let row = json!({ "conversation_id": id, "sender": me, "body": body, "image_url": image, "mint": mint, "post_id": m.post_id, "reply_to": m.reply_to });
    let saved = c.acct.rest(reqwest::Method::POST, "messages", Some(row)).await?.as_array().cloned().unwrap_or_default();
    // Answering a request accepts it; my own sending also counts as reading.
    let s = side(&cv, &me).unwrap_or("a");
    let mut patch = json!({ format!("{s}_read_at"): crate::account::chrono_iso(now() + 1) });
    if is_request(&cv, &me) {
        patch["accepted"] = json!(true);
    }
    let _ = c.acct.rest(reqwest::Method::PATCH, &format!("conversations?id=eq.{id}"), Some(patch)).await;
    typing().lock().expect("typing lock").remove(&(id, me.clone()));
    let msg = message_views(&c, saved, &me).await.into_iter().next().ok_or((StatusCode::SERVICE_UNAVAILABLE, "could not send".into()))?;
    Ok(Json(msg))
}

/// `POST /dm/{id}/accept`: a request becomes a normal chat.
pub async fn accept(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let cv = my_conversation(&c, id, &me).await?;
    if is_request(&cv, &me) {
        c.acct.rest(reqwest::Method::PATCH, &format!("conversations?id=eq.{id}"), Some(json!({ "accepted": true }))).await?;
    }
    Ok(Json(json!({ "accepted": true })))
}

/// `POST /dm/{id}/typing`: I am typing (shown to the other person for a few seconds).
pub async fn set_typing(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let mut t = typing().lock().expect("typing lock");
    let n = now();
    t.retain(|_, until| *until > n);
    if t.len() < 20_000 {
        t.insert((id, me), n + TYPING_SECS);
    }
    Ok(Json(json!({ "ok": true })))
}

/// `DELETE /dm/{id}`: delete the chat for me (the other person keeps theirs).
pub async fn clear(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let cv = my_conversation(&c, id, &me).await?;
    let s = side(&cv, &me).unwrap_or("a");
    c.acct.rest(reqwest::Method::PATCH, &format!("conversations?id=eq.{id}"), Some(json!({ format!("{s}_cleared_at"): crate::account::chrono_iso(now() + 1) }))).await?;
    Ok(Json(json!({ "cleared": true })))
}

async fn my_message(c: &CallCtx, mid: i64, me: &str) -> Result<(Value, Value), ApiErr> {
    let m = c.acct.rest(reqwest::Method::GET, &format!("messages?id=eq.{mid}&select=*"), None).await?.as_array().and_then(|r| r.first()).cloned().ok_or((StatusCode::NOT_FOUND, "No such message".into()))?;
    let cv = my_conversation(c, m["conversation_id"].as_i64().unwrap_or(0), me).await?;
    Ok((m, cv))
}

/// `DELETE /dm/m/{id}`: unsend my message (it shows as unsent to both).
pub async fn unsend(State(c): State<CallCtx>, headers: HeaderMap, Path(mid): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let (m, _) = my_message(&c, mid, &me).await?;
    if m["sender"].as_str() != Some(me.as_str()) {
        return Err((StatusCode::FORBIDDEN, "You can unsend only your own messages".into()));
    }
    c.acct.rest(reqwest::Method::PATCH, &format!("messages?id=eq.{mid}"), Some(json!({ "unsent": true, "body": "", "image_url": "", "mint": null, "post_id": null }))).await?;
    Ok(Json(json!({ "unsent": true })))
}

/// `POST /dm/m/{id}/heart` { on }: heart the other person's message.
pub async fn heart(State(c): State<CallCtx>, headers: HeaderMap, Path(mid): Path<i64>, Json(b): Json<Value>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let (m, _) = my_message(&c, mid, &me).await?;
    if m["sender"].as_str() == Some(me.as_str()) {
        return Err((StatusCode::BAD_REQUEST, "Heart their messages, not yours".into()));
    }
    let on_ = b["on"].as_bool().unwrap_or(true);
    c.acct.rest(reqwest::Method::PATCH, &format!("messages?id=eq.{mid}"), Some(json!({ "hearted": on_ }))).await?;
    Ok(Json(json!({ "hearted": on_ })))
}

/// `POST /dm/m/{id}/report` { reason }: report a message to Kixo.
pub async fn report(State(c): State<CallCtx>, headers: HeaderMap, Path(mid): Path<i64>, Json(b): Json<Value>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let (m, _) = my_message(&c, mid, &me).await?;
    if m["sender"].as_str() == Some(me.as_str()) {
        return Err((StatusCode::BAD_REQUEST, "That is your own message".into()));
    }
    take_slot(&format!("dmr:{me}"), 10, 60, 3600)?;
    let reason = clean(b["reason"].as_str().unwrap_or(""), 200);
    c.acct.rest(reqwest::Method::POST, "message_reports?on_conflict=message_id,user_id", Some(json!({ "message_id": mid, "user_id": me, "reason": reason }))).await?;
    Ok(Json(json!({ "reported": true })))
}

/* ---------------- Blocking ---------------- */

/// `POST /block/{handle}` and `DELETE`: block or unblock a trader (chats and messages stop).
pub async fn block(State(c): State<CallCtx>, headers: HeaderMap, Path(handle): Path<String>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let them = person_by_handle(&c, &handle).await?;
    if them.id == me {
        return Err((StatusCode::BAD_REQUEST, "That is you".into()));
    }
    c.acct.rest(reqwest::Method::POST, "user_blocks?on_conflict=blocker,blocked", Some(json!({ "blocker": me, "blocked": them.id }))).await?;
    Ok(Json(json!({ "blocked": true })))
}

pub async fn unblock(State(c): State<CallCtx>, headers: HeaderMap, Path(handle): Path<String>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let them = person_by_handle(&c, &handle).await?;
    c.acct.rest(reqwest::Method::DELETE, &format!("user_blocks?blocker=eq.{me}&blocked=eq.{}", them.id), None).await?;
    Ok(Json(json!({ "blocked": false })))
}

/// `GET /dm/settings` and `PUT` { dm_from }: who may start a chat with me.
pub async fn settings(State(c): State<CallCtx>, headers: HeaderMap) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let v = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?user_id=eq.{me}&select=dm_from"), None).await?;
    let dm_from = v.as_array().and_then(|r| r.first()).and_then(|r| r["dm_from"].as_str()).unwrap_or("everyone").to_string();
    let blocked = c.acct.rest(reqwest::Method::GET, &format!("user_blocks?blocker=eq.{me}&select=blocked&limit=500"), None).await?;
    let ids: HashSet<String> = blocked.as_array().into_iter().flatten().filter_map(|r| r["blocked"].as_str().map(String::from)).collect();
    let who = people(&c, &ids).await;
    let list: Vec<Value> = who.values().map(|p| person_view(p, None)).collect();
    Ok(Json(json!({ "dm_from": dm_from, "blocked": list })))
}

pub async fn save_settings(State(c): State<CallCtx>, headers: HeaderMap, Json(b): Json<Value>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let dm_from = b["dm_from"].as_str().unwrap_or("");
    if !["everyone", "following", "nobody"].contains(&dm_from) {
        return Err((StatusCode::BAD_REQUEST, "Choose everyone, following or nobody".into()));
    }
    c.acct.rest(reqwest::Method::PATCH, &format!("trader_profiles?user_id=eq.{me}"), Some(json!({ "dm_from": dm_from }))).await?;
    Ok(Json(json!({ "dm_from": dm_from })))
}

/// `GET /admin/dm/reports`: reported messages only (with who sent them and why).
pub async fn admin_reports(State(c): State<CallCtx>, headers: HeaderMap) -> Result<Json<Value>, ApiErr> {
    if !crate::admin::is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin only".into()));
    }
    let reps = c.acct.rest(reqwest::Method::GET, "message_reports?select=message_id,reason,created_at&order=created_at.desc&limit=500", None).await?;
    let mut by: HashMap<i64, (usize, Vec<String>)> = HashMap::new();
    for r in reps.as_array().into_iter().flatten() {
        if let Some(id) = r["message_id"].as_i64() {
            let e = by.entry(id).or_default();
            e.0 += 1;
            if let Some(w) = r["reason"].as_str().filter(|s| !s.is_empty()) {
                e.1.push(w.to_string());
            }
        }
    }
    if by.is_empty() {
        return Ok(Json(json!({ "items": [] })));
    }
    let list = by.keys().map(i64::to_string).collect::<Vec<_>>().join(",");
    let rows = c.acct.rest(reqwest::Method::GET, &format!("messages?id=in.({list})&select=id,sender,body,image_url,mint,created_at"), None).await?.as_array().cloned().unwrap_or_default();
    let senders: HashSet<String> = rows.iter().filter_map(|m| m["sender"].as_str().map(String::from)).collect();
    let who = people(&c, &senders).await;
    let mut items: Vec<Value> = rows
        .iter()
        .map(|m| {
            let id = m["id"].as_i64().unwrap_or(0);
            let (n, why) = by.get(&id).cloned().unwrap_or_default();
            json!({ "id": id, "from": m["sender"].as_str().and_then(|s| who.get(s)).map(|p| p.handle.clone()), "body": m["body"], "image_url": m["image_url"], "mint": m["mint"], "created_at": ts(&m["created_at"]), "reports": n, "reasons": why })
        })
        .collect();
    items.sort_by(|a, b| b["reports"].as_u64().cmp(&a["reports"].as_u64()));
    Ok(Json(json!({ "items": items })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairs_are_ordered() {
        assert_eq!(pair("b", "a"), ("a".to_string(), "b".to_string()));
        assert_eq!(pair("a", "b"), ("a".to_string(), "b".to_string()));
    }

    #[test]
    fn requests_and_sides() {
        let cv = json!({ "a": "u1", "b": "u2", "started_by": "u1", "accepted": false });
        assert!(is_request(&cv, "u2"));
        assert!(!is_request(&cv, "u1"));
        assert_eq!(side(&cv, "u2"), Some("b"));
        assert_eq!(other_id(&cv, "u2"), "u1");
        let ok = json!({ "a": "u1", "b": "u2", "started_by": "u1", "accepted": true });
        assert!(!is_request(&ok, "u2"));
    }
}
