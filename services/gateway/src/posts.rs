//! Posts and stories in Community (migration 0024): traders post text, a picture and a
//! coin, reply in threads, repost or quote, like and report; a post can carry a call made
//! on the Callouts side, shown with its live track. Stories are a picture or a line for
//! 24 hours. Feeds: For You (ranked), Following and Latest.
//!
//! Anyone with a public profile may post (the founder chose no entry condition), so spam
//! is held back by pace limits, a cap on links, and reports: a post reported by
//! REPORTS_TO_HIDE people is hidden until the admin looks. Admin switch "posts".

use crate::callouts::{self, CallCtx};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Mutex;

type ApiErr = (StatusCode, String);

const BODY_MAX: usize = 500;
const STORY_MAX: usize = 200;
/// At most this many posts (replies included) per user in a minute and in an hour.
const PER_MINUTE: usize = 3;
const PER_HOUR: usize = 40;
const STORIES_PER_DAY: usize = 20;
const MAX_LINKS: usize = 2;
const REPORTS_TO_HIDE: usize = 5;
const PAGE: usize = 30;
/// For You looks at the last three days of posts.
const FOR_YOU_WINDOW: i64 = 3 * 86_400;

fn now() -> i64 {
    crate::now_unix()
}

fn on(c: &CallCtx) -> Result<(), ApiErr> {
    if c.admin.posts() {
        Ok(())
    } else {
        Err((StatusCode::SERVICE_UNAVAILABLE, "Posts are switched off right now".into()))
    }
}

fn ts(v: &Value) -> i64 {
    v.as_str().map(crate::ops::parse_ts).unwrap_or(0)
}

pub(crate) fn is_mint(s: &str) -> bool {
    (32..=44).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() && !b"0OIl".contains(&b))
}

/// How often each user posted lately (in memory: a restart forgets, which is fine).
fn pace() -> &'static Mutex<HashMap<String, VecDeque<i64>>> {
    static P: std::sync::OnceLock<Mutex<HashMap<String, VecDeque<i64>>>> = std::sync::OnceLock::new();
    P.get_or_init(Default::default)
}

/// Whether `user` may post now under `per_minute` and `per_hour`; records the post if so.
pub(crate) fn take_slot(key: &str, per_minute: usize, per_hour: usize, window_hour: i64) -> Result<(), ApiErr> {
    let t = now();
    let mut m = pace().lock().expect("pace lock");
    let q = m.entry(key.to_string()).or_default();
    while q.front().is_some_and(|x| t - x >= window_hour) {
        q.pop_front();
    }
    if q.len() >= per_hour {
        return Err((StatusCode::TOO_MANY_REQUESTS, "You have posted a lot. Take a short break and try again later".into()));
    }
    if q.iter().filter(|x| t - **x < 60).count() >= per_minute {
        return Err((StatusCode::TOO_MANY_REQUESTS, "Slow down a little: a few posts a minute at most".into()));
    }
    q.push_back(t);
    Ok(())
}

/// Links in a text: http(s) addresses and bare domains with a path.
pub(crate) fn link_count(s: &str) -> usize {
    s.split_whitespace().filter(|w| w.starts_with("http://") || w.starts_with("https://") || w.starts_with("www.") || w.contains(".com/") || w.contains(".io/") || w.contains(".xyz/")).count()
}

pub(crate) fn clean(s: &str, max: usize) -> String {
    let t: String = s.chars().filter(|c| !c.is_control() || *c == '\n').collect();
    // At most two blank lines in a row, trimmed, cut to `max` characters.
    let mut out = String::new();
    let mut blank = 0;
    for line in t.trim().lines() {
        if line.trim().is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(line.trim_end());
    }
    out.chars().take(max).collect()
}

/// The coin a post is about: a contract address in it, or a $SYMBOL Kixo knows (the
/// biggest coin with that symbol).
pub(crate) fn coin_in(c: &CallCtx, body: &str) -> Option<String> {
    if let Some(m) = body.split(|ch: char| !ch.is_ascii_alphanumeric()).find(|w| is_mint(w)) {
        return Some(m.to_string());
    }
    let sym = body.split_whitespace().find_map(|w| w.strip_prefix('$')).map(|s| s.trim_end_matches(|ch: char| !ch.is_ascii_alphanumeric()).to_uppercase()).filter(|s| (1..=12).contains(&s.len()))?;
    let b = c.app.board.lock().expect("board lock");
    let mut best: Option<(f64, String)> = None;
    let mut consider = |mint: &str, symbol: &str, mc: Option<f64>| {
        if symbol.eq_ignore_ascii_case(&sym) {
            let mc = mc.unwrap_or(0.0);
            if best.as_ref().is_none_or(|(m, _)| mc > *m) {
                best = Some((mc, mint.to_string()));
            }
        }
    };
    for (mint, t) in &b.tokens {
        consider(mint, &t.token.symbol, t.market.as_ref().and_then(|m| m.mc_usd));
    }
    for t in b.markets.all() {
        consider(&t.mint, &t.symbol, t.mc_usd);
    }
    best.map(|(_, m)| m)
}

/// A coin as a card: symbol, picture and market cap now, with the 1 hour change when the
/// market board has it.
pub(crate) fn coin_card(c: &CallCtx, mint: &str) -> Value {
    let change = c.app.board.lock().expect("board lock").markets.get(mint).and_then(|m| m.change_1h_pct);
    json!({
        "mint": mint,
        "symbol": crate::alerts::symbol_of(&c.app, mint),
        "image": callouts::image_of(c, mint),
        "mc": crate::alerts::mc_of(&c.app, mint),
        "change_1h_pct": change,
    })
}

/* ---------------- Who is posting ---------------- */

#[derive(Clone)]
struct Author {
    handle: String,
    display_name: String,
    avatar_url: String,
}

async fn authors(c: &CallCtx, users: &HashSet<String>) -> HashMap<String, Author> {
    if users.is_empty() {
        return HashMap::new();
    }
    let ids = users.iter().cloned().collect::<Vec<_>>().join(",");
    let v = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?user_id=in.({ids})&public=eq.true&select=user_id,handle,display_name,avatar_url"), None).await.unwrap_or(Value::Null);
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| {
            Some((
                p["user_id"].as_str()?.to_string(),
                Author { handle: p["handle"].as_str()?.to_string(), display_name: p["display_name"].as_str().unwrap_or("").to_string(), avatar_url: p["avatar_url"].as_str().unwrap_or("").to_string() },
            ))
        })
        .collect()
}

/// The viewer's id when signed in.
async fn viewer(c: &CallCtx, headers: &HeaderMap) -> Option<String> {
    if headers.contains_key("authorization") {
        c.acct.user(headers).await.ok().map(|u| u.id)
    } else {
        None
    }
}

async fn following(c: &CallCtx, me: &str) -> HashSet<String> {
    c.acct
        .rest(reqwest::Method::GET, &format!("follows?follower=eq.{me}&select=leader&limit=2000"), None)
        .await
        .ok()
        .and_then(|v| v.as_array().map(|r| r.iter().filter_map(|x| x["leader"].as_str().map(String::from)).collect()))
        .unwrap_or_default()
}

fn id_list(ids: impl IntoIterator<Item = i64>) -> String {
    ids.into_iter().map(|i| i.to_string()).collect::<Vec<_>>().join(",")
}

/* ---------------- Posts for the site ---------------- */

/// Rows of `posts` as the site shows them: author (with caller rank), coin card, call,
/// the reposted or quoted post (one level), counts, and what the viewer did.
pub(crate) async fn hydrate(c: &CallCtx, rows: Vec<Value>, me: Option<&str>) -> Vec<Value> {
    if rows.is_empty() {
        return Vec::new();
    }
    // The posts reposted or quoted, and the posts replied to (for "Replying to @x").
    let inner_ids: HashSet<i64> = rows.iter().filter_map(|r| r["repost_of"].as_i64()).collect();
    let parent_ids: HashSet<i64> = rows.iter().filter_map(|r| r["reply_to"].as_i64()).collect();
    let inner: Vec<Value> = if inner_ids.is_empty() {
        Vec::new()
    } else {
        c.acct.rest(reqwest::Method::GET, &format!("posts?id=in.({})&hidden=eq.false&select=*", id_list(inner_ids.iter().copied())), None).await.ok().and_then(|v| v.as_array().cloned()).unwrap_or_default()
    };
    let parents: HashMap<i64, String> = if parent_ids.is_empty() {
        HashMap::new()
    } else {
        c.acct
            .rest(reqwest::Method::GET, &format!("posts?id=in.({})&select=id,user_id", id_list(parent_ids.iter().copied())), None)
            .await
            .ok()
            .and_then(|v| v.as_array().map(|r| r.iter().filter_map(|x| Some((x["id"].as_i64()?, x["user_id"].as_str()?.to_string()))).collect()))
            .unwrap_or_default()
    };
    let all: Vec<&Value> = rows.iter().chain(inner.iter()).collect();
    let users: HashSet<String> = all.iter().filter_map(|r| r["user_id"].as_str().map(String::from)).chain(parents.values().cloned()).collect();
    let post_ids: Vec<i64> = all.iter().filter_map(|r| r["id"].as_i64()).collect();
    let call_ids: Vec<i64> = all.iter().filter_map(|r| r["callout_id"].as_i64()).collect();

    let liked_q = async {
        match me {
            Some(me) if !post_ids.is_empty() => c
                .acct
                .rest(reqwest::Method::GET, &format!("post_likes?user_id=eq.{me}&post_id=in.({})&select=post_id", id_list(post_ids.iter().copied())), None)
                .await
                .ok()
                .and_then(|v| v.as_array().map(|r| r.iter().filter_map(|x| x["post_id"].as_i64()).collect::<HashSet<i64>>()))
                .unwrap_or_default(),
            _ => HashSet::new(),
        }
    };
    let reposted_q = async {
        match me {
            Some(me) if !post_ids.is_empty() => c
                .acct
                .rest(reqwest::Method::GET, &format!("posts?user_id=eq.{me}&body=eq.&repost_of=in.({})&select=repost_of", id_list(post_ids.iter().copied())), None)
                .await
                .ok()
                .and_then(|v| v.as_array().map(|r| r.iter().filter_map(|x| x["repost_of"].as_i64()).collect::<HashSet<i64>>()))
                .unwrap_or_default(),
            _ => HashSet::new(),
        }
    };
    let (who, ranks, calls, liked, reposted) = tokio::join!(authors(c, &users), callouts::ranks(c, &users), callouts::views_by_id(c, &call_ids), liked_q, reposted_q);

    let one = |r: &Value| -> Option<Value> {
        let user = r["user_id"].as_str()?;
        let a = who.get(user)?;
        let id = r["id"].as_i64()?;
        let mint = r["mint"].as_str().filter(|m| is_mint(m));
        Some(json!({
            "id": id,
            "author": { "handle": a.handle, "display_name": a.display_name, "avatar_url": a.avatar_url, "rank": ranks.get(user) },
            "body": r["body"],
            "image_url": r["image_url"].as_str().unwrap_or(""),
            "video_url": r["video_url"].as_str().unwrap_or(""),
            "coin": mint.map(|m| coin_card(c, m)),
            "call": r["callout_id"].as_i64().and_then(|i| calls.get(&i).cloned()),
            "reply_to": r["reply_to"],
            "reply_to_handle": r["reply_to"].as_i64().and_then(|p| parents.get(&p)).and_then(|u| who.get(u)).map(|a| a.handle.clone()),
            "likes": r["likes"].as_i64().unwrap_or(0),
            "views": r["views"].as_i64(),
            "replies": r["replies"].as_i64().unwrap_or(0),
            "reposts": r["reposts"].as_i64().unwrap_or(0),
            "liked": liked.contains(&id),
            "reposted": reposted.contains(&id),
            "own": me == Some(user),
            "created_at": ts(&r["created_at"]),
        }))
    };
    let inner_by: HashMap<i64, Value> = inner.iter().filter_map(|r| Some((r["id"].as_i64()?, one(r)?))).collect();
    rows.iter()
        .filter_map(|r| {
            let mut v = one(r)?;
            if let Some(of) = r["repost_of"].as_i64() {
                let original = inner_by.get(&of).cloned()?;
                v["kind"] = json!(if r["body"].as_str().unwrap_or("").is_empty() { "repost" } else { "quote" });
                v["original"] = original;
            } else {
                v["kind"] = json!(if r["reply_to"].is_null() { "post" } else { "reply" });
            }
            Some(v)
        })
        .collect()
}

/// For You: newer posts with more likes, replies and reposts first; people the viewer
/// follows a little higher; a call from a caller with a good rank higher, one whose
/// caller sold soon after lower.
fn for_you_score(p: &Value, follows: &HashSet<String>, now: i64) -> f64 {
    let base = if p["kind"] == "repost" { &p["original"] } else { p };
    let age_h = ((now - p["created_at"].as_i64().unwrap_or(now)).max(0) as f64) / 3600.0;
    let engage = base["likes"].as_f64().unwrap_or(0.0) * 2.0 + base["replies"].as_f64().unwrap_or(0.0) * 3.0 + base["reposts"].as_f64().unwrap_or(0.0) * 4.0;
    let mut s = (1.0 + engage) / (age_h + 2.0).powf(1.4);
    if follows.contains(p["author"]["handle"].as_str().unwrap_or("")) {
        s *= 1.6;
    }
    if !base["image_url"].as_str().unwrap_or("").is_empty() || !base["video_url"].as_str().unwrap_or("").is_empty() || !base["coin"].is_null() {
        s *= 1.15;
    }
    if let Some(call) = base.get("call").filter(|c| !c.is_null()) {
        let rank = base["author"]["rank"]["key"].as_str().unwrap_or("");
        s *= match rank {
            "top" => 2.0,
            "pro" => 1.6,
            "caller" => 1.25,
            _ => 1.0,
        };
        if call["caller_sold_mins"].as_i64().is_some_and(|m| m <= 60) {
            s *= 0.4;
        }
    }
    s
}

#[derive(Deserialize)]
pub struct FeedQuery {
    tab: Option<String>,
    /// Latest and Following: posts older than this id. For You: the page number.
    before: Option<i64>,
    page: Option<usize>,
}

/// `GET /posts?tab=foryou|following|latest`: top-level posts and reposts.
pub async fn feed(State(c): State<CallCtx>, headers: HeaderMap, Query(q): Query<FeedQuery>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = viewer(&c, &headers).await;
    let tab = q.tab.as_deref().unwrap_or("foryou");
    let follows: HashSet<String> = match &me {
        Some(m) => following(&c, m).await,
        None => HashSet::new(),
    };
    match tab {
        "following" | "latest" => {
            let mut path = "posts?hidden=eq.false&reply_to=is.null&select=*&order=id.desc".to_string();
            path.push_str(&format!("&limit={PAGE}"));
            if let Some(b) = q.before {
                path.push_str(&format!("&id=lt.{b}"));
            }
            if tab == "following" {
                let me = me.as_deref().ok_or((StatusCode::UNAUTHORIZED, "Sign in to see who you follow".into()))?;
                let mut ids: Vec<String> = follows.iter().cloned().collect();
                ids.push(me.to_string());
                path.push_str(&format!("&user_id=in.({})", ids.join(",")));
            }
            let rows = c.acct.rest(reqwest::Method::GET, &path, None).await?.as_array().cloned().unwrap_or_default();
            let more = rows.len() == PAGE;
            let items = hydrate(&c, rows, me.as_deref()).await;
            Ok(Json(json!({ "items": items, "more": more })))
        }
        _ => {
            let from = crate::account::chrono_iso(now() - FOR_YOU_WINDOW);
            let rows = c.acct.rest(reqwest::Method::GET, &format!("posts?hidden=eq.false&reply_to=is.null&created_at=gte.{from}&select=*&order=id.desc&limit=300"), None).await?.as_array().cloned().unwrap_or_default();
            let mut items = hydrate(&c, rows, me.as_deref()).await;
            // A post and its plain reposts: only the first seen stays.
            let mut seen = HashSet::new();
            items.retain(|p| {
                let key = if p["kind"] == "repost" { p["original"]["id"].as_i64() } else { p["id"].as_i64() };
                seen.insert(key)
            });
            let handles: HashSet<String> = follows_handles(&c, &follows).await;
            let t = now();
            items.sort_by(|a, b| for_you_score(b, &handles, t).total_cmp(&for_you_score(a, &handles, t)));
            let page = q.page.unwrap_or(0);
            let more = items.len() > (page + 1) * PAGE;
            let items: Vec<Value> = items.into_iter().skip(page * PAGE).take(PAGE).collect();
            Ok(Json(json!({ "items": items, "more": more })))
        }
    }
}

async fn follows_handles(c: &CallCtx, ids: &HashSet<String>) -> HashSet<String> {
    authors(c, ids).await.into_values().map(|a| a.handle).collect()
}

/// `GET /posts/{id}`: a post with its replies (oldest first), and the post it replies to.
pub async fn thread(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = viewer(&c, &headers).await;
    let row = c.acct.rest(reqwest::Method::GET, &format!("posts?id=eq.{id}&hidden=eq.false&select=*"), None).await?.as_array().and_then(|r| r.first()).cloned().ok_or((StatusCode::NOT_FOUND, "This post is gone".into()))?;
    let parent = match row["reply_to"].as_i64() {
        Some(p) => c.acct.rest(reqwest::Method::GET, &format!("posts?id=eq.{p}&hidden=eq.false&select=*"), None).await?.as_array().cloned().unwrap_or_default(),
        None => Vec::new(),
    };
    let replies = c.acct.rest(reqwest::Method::GET, &format!("posts?reply_to=eq.{id}&hidden=eq.false&select=*&order=id.asc&limit=200"), None).await?.as_array().cloned().unwrap_or_default();
    let (post, parent, replies) = tokio::join!(hydrate(&c, vec![row], me.as_deref()), hydrate(&c, parent, me.as_deref()), hydrate(&c, replies, me.as_deref()));
    let post = post.into_iter().next().ok_or((StatusCode::NOT_FOUND, "This post is gone".into()))?;
    Ok(Json(json!({ "post": post, "parent": parent.into_iter().next(), "replies": replies })))
}

#[derive(Deserialize)]
pub struct UserQuery {
    replies: Option<bool>,
    before: Option<i64>,
}

/// `GET /posts/u/{handle}?replies=true`: a trader's posts and reposts, or their replies.
pub async fn by_user(State(c): State<CallCtx>, headers: HeaderMap, Path(handle): Path<String>, Query(q): Query<UserQuery>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = viewer(&c, &headers).await;
    let h = handle.trim_start_matches('@').to_lowercase();
    if !(3..=20).contains(&h.len()) || !h.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') {
        return Err((StatusCode::NOT_FOUND, "No trader with that handle".into()));
    }
    let p = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?handle=eq.{h}&public=eq.true&select=user_id"), None).await?;
    let user = p.as_array().and_then(|r| r.first()).and_then(|r| r["user_id"].as_str()).map(String::from).ok_or((StatusCode::NOT_FOUND, "No trader with that handle".into()))?;
    let mut path = format!("posts?user_id=eq.{user}&hidden=eq.false&select=*&order=id.desc&limit={PAGE}");
    path.push_str(if q.replies.unwrap_or(false) { "&reply_to=not.is.null" } else { "&reply_to=is.null" });
    if let Some(b) = q.before {
        path.push_str(&format!("&id=lt.{b}"));
    }
    let rows = c.acct.rest(reqwest::Method::GET, &path, None).await?.as_array().cloned().unwrap_or_default();
    let more = rows.len() == PAGE;
    Ok(Json(json!({ "items": hydrate(&c, rows, me.as_deref()).await, "more": more })))
}

/* ---------------- Writing ---------------- */

#[derive(Deserialize)]
pub struct PostIn {
    #[serde(default)]
    body: String,
    #[serde(default)]
    image_url: String,
    /// One short clip (migration 0025).
    #[serde(default)]
    video_url: String,
    mint: Option<String>,
    reply_to: Option<i64>,
    repost_of: Option<i64>,
    callout_id: Option<i64>,
}

/// The poster's profile must be public: posts show under their handle.
async fn public_poster(c: &CallCtx, user: &str) -> Result<(), ApiErr> {
    let p = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?user_id=eq.{user}&select=public"), None).await?;
    match p.as_array().and_then(|r| r.first()) {
        Some(r) if r["public"] == json!(true) => Ok(()),
        Some(_) => Err((StatusCode::FORBIDDEN, "Your profile is private. Make it public to post".into())),
        None => Err((StatusCode::FORBIDDEN, "Make your trader profile in Community first".into())),
    }
}

async fn exists(c: &CallCtx, id: i64) -> Result<Value, ApiErr> {
    c.acct.rest(reqwest::Method::GET, &format!("posts?id=eq.{id}&hidden=eq.false&select=id,user_id,repost_of,body"), None).await?.as_array().and_then(|r| r.first()).cloned().ok_or((StatusCode::NOT_FOUND, "That post is gone".into()))
}

/// `POST /posts`: a post, a reply (reply_to), a repost (repost_of, no text) or a quote
/// (repost_of with text). A call made on the Callouts side can be attached (callout_id).
pub async fn create(State(c): State<CallCtx>, headers: HeaderMap, Json(p): Json<PostIn>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    public_poster(&c, &u.id).await?;
    let body = clean(&p.body, BODY_MAX);
    let image = crate::social::own_media_of(&c.acct, &u.id, &p.image_url)?;
    let video = crate::social::own_media_of(&c.acct, &u.id, &p.video_url)?;
    if !video.is_empty() && !(video.ends_with(".mp4") || video.ends_with(".webm")) {
        return Err((StatusCode::BAD_REQUEST, "Videos: MP4 or WebM".into()));
    }
    if !video.is_empty() && !image.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "A picture or a video, not both".into()));
    }
    if p.reply_to.is_some() && p.repost_of.is_some() {
        return Err((StatusCode::BAD_REQUEST, "A post replies or reposts, not both".into()));
    }
    let plain_repost = p.repost_of.is_some() && body.is_empty() && image.is_empty() && video.is_empty();
    if body.is_empty() && image.is_empty() && video.is_empty() && !plain_repost {
        return Err((StatusCode::BAD_REQUEST, "Write something or add a picture or video".into()));
    }
    if link_count(&body) > MAX_LINKS {
        return Err((StatusCode::BAD_REQUEST, "Two links per post at most".into()));
    }
    if let Some(r) = p.reply_to {
        exists(&c, r).await?;
    }
    if let Some(r) = p.repost_of {
        let orig = exists(&c, r).await?;
        // Repost the original, never a repost of it.
        if orig["repost_of"].is_i64() && orig["body"].as_str().unwrap_or("").is_empty() {
            return Err((StatusCode::BAD_REQUEST, "Repost the original post".into()));
        }
        if plain_repost {
            let mine = c.acct.rest(reqwest::Method::GET, &format!("posts?user_id=eq.{}&repost_of=eq.{r}&body=eq.&select=id", u.id), None).await?;
            if mine.as_array().is_some_and(|a| !a.is_empty()) {
                return Err((StatusCode::CONFLICT, "You already reposted this".into()));
            }
        }
    }
    if let Some(call) = p.callout_id {
        let v = c.acct.rest(reqwest::Method::GET, &format!("callouts?id=eq.{call}&user_id=eq.{}&select=id", u.id), None).await?;
        if v.as_array().is_none_or(|a| a.is_empty()) {
            return Err((StatusCode::BAD_REQUEST, "That call is not yours".into()));
        }
    }
    let mint = p.mint.filter(|m| is_mint(m)).or_else(|| coin_in(&c, &body));
    if !plain_repost {
        take_slot(&format!("p:{}", u.id), PER_MINUTE, PER_HOUR, 3600)?;
    }
    let mut row = json!({
        "user_id": u.id, "body": body, "image_url": image, "mint": mint,
        "reply_to": p.reply_to, "repost_of": p.repost_of, "callout_id": p.callout_id,
    });
    // Only sent with a clip, so posting works before migration 0025.
    if !video.is_empty() {
        row["video_url"] = json!(video);
    }
    let v = c.acct.rest(reqwest::Method::POST, "posts", Some(row)).await?;
    let saved = v.as_array().cloned().unwrap_or_default();
    let post = hydrate(&c, saved, Some(&u.id)).await.into_iter().next().ok_or((StatusCode::SERVICE_UNAVAILABLE, "could not post".into()))?;
    Ok(Json(post))
}

/// `DELETE /posts/{id}`: the author deletes their post (its replies and reposts go too).
pub async fn delete(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    let v = c.acct.rest(reqwest::Method::DELETE, &format!("posts?id=eq.{id}&user_id=eq.{}", u.id), None).await?;
    if v.as_array().is_none_or(|a| a.is_empty()) {
        return Err((StatusCode::NOT_FOUND, "Not your post".into()));
    }
    Ok(Json(json!({ "deleted": id })))
}

/// `POST /posts/seen` { ids }: posts the viewer has seen in a feed or thread (each viewer
/// counts once per post; their own posts are not counted).
pub async fn seen(State(c): State<CallCtx>, headers: HeaderMap, Json(b): Json<Value>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = c.acct.user(&headers).await?.id;
    let ids: Vec<i64> = b["ids"].as_array().into_iter().flatten().filter_map(Value::as_i64).take(50).collect();
    if ids.is_empty() {
        return Ok(Json(json!({ "seen": 0 })));
    }
    let rows = c.acct.rest(reqwest::Method::GET, &format!("posts?id=in.({})&user_id=neq.{me}&select=id", id_list(ids.iter().copied())), None).await?;
    let new: Vec<Value> = rows.as_array().into_iter().flatten().filter_map(|r| r["id"].as_i64()).map(|id| json!({ "post_id": id, "user_id": me })).collect();
    if !new.is_empty() {
        c.acct.rest(reqwest::Method::POST, "post_views?on_conflict=post_id,user_id", Some(Value::Array(new.clone()))).await?;
    }
    Ok(Json(json!({ "seen": new.len() })))
}

/// `DELETE /posts/{id}/repost`: undoes the viewer's plain repost of a post.
pub async fn unrepost(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    c.acct.rest(reqwest::Method::DELETE, &format!("posts?user_id=eq.{}&repost_of=eq.{id}&body=eq.", u.id), None).await?;
    Ok(Json(json!({ "reposted": false })))
}

/// `POST /posts/{id}/like` and `DELETE`: like or unlike.
pub async fn like(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    exists(&c, id).await?;
    let have = c.acct.rest(reqwest::Method::GET, &format!("post_likes?post_id=eq.{id}&user_id=eq.{}&select=post_id", u.id), None).await?;
    if have.as_array().is_none_or(|a| a.is_empty()) {
        c.acct.rest(reqwest::Method::POST, "post_likes", Some(json!({ "post_id": id, "user_id": u.id }))).await?;
    }
    Ok(Json(json!({ "liked": true })))
}

pub async fn unlike(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    c.acct.rest(reqwest::Method::DELETE, &format!("post_likes?post_id=eq.{id}&user_id=eq.{}", u.id), None).await?;
    Ok(Json(json!({ "liked": false })))
}

/// `POST /posts/{id}/report` { reason }: enough people reporting a post hides it until the
/// admin looks.
pub async fn report(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>, Json(b): Json<Value>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    let post = exists(&c, id).await?;
    if post["user_id"].as_str() == Some(u.id.as_str()) {
        return Err((StatusCode::BAD_REQUEST, "That is your own post".into()));
    }
    take_slot(&format!("r:{}", u.id), 10, 60, 3600)?;
    let reason = clean(b["reason"].as_str().unwrap_or(""), 200);
    c.acct.rest(reqwest::Method::POST, "post_reports?on_conflict=post_id,user_id", Some(json!({ "post_id": id, "user_id": u.id, "reason": reason }))).await?;
    let n = c.acct.rest(reqwest::Method::GET, &format!("post_reports?post_id=eq.{id}&select=user_id"), None).await?.as_array().map_or(0, Vec::len);
    if n >= REPORTS_TO_HIDE {
        c.acct.rest(reqwest::Method::PATCH, &format!("posts?id=eq.{id}"), Some(json!({ "hidden": true }))).await?;
        tracing::info!(id, reports = n, "post hidden by reports");
    }
    Ok(Json(json!({ "reported": true })))
}

/// `POST /admin/posts/{id}/hide` { hidden }: the admin hides or shows a post.
pub async fn admin_hide(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>, Json(b): Json<Value>) -> Result<Json<Value>, ApiErr> {
    if !crate::admin::is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin only".into()));
    }
    let hidden = b["hidden"].as_bool().unwrap_or(true);
    c.acct.rest(reqwest::Method::PATCH, &format!("posts?id=eq.{id}"), Some(json!({ "hidden": hidden }))).await?;
    Ok(Json(json!({ "id": id, "hidden": hidden })))
}

/// `GET /admin/posts/reported`: reported posts, most reported first, hidden ones included.
pub async fn admin_reported(State(c): State<CallCtx>, headers: HeaderMap) -> Result<Json<Value>, ApiErr> {
    if !crate::admin::is_admin(&headers) {
        return Err((StatusCode::FORBIDDEN, "admin only".into()));
    }
    let reps = c.acct.rest(reqwest::Method::GET, "post_reports?select=post_id,reason&order=created_at.desc&limit=2000", None).await?;
    let mut count: HashMap<i64, (usize, Vec<String>)> = HashMap::new();
    for r in reps.as_array().into_iter().flatten() {
        if let Some(id) = r["post_id"].as_i64() {
            let e = count.entry(id).or_default();
            e.0 += 1;
            if let Some(why) = r["reason"].as_str().filter(|s| !s.is_empty()) {
                if e.1.len() < 5 {
                    e.1.push(why.to_string());
                }
            }
        }
    }
    if count.is_empty() {
        return Ok(Json(json!({ "items": [] })));
    }
    let rows = c.acct.rest(reqwest::Method::GET, &format!("posts?id=in.({})&select=*", id_list(count.keys().copied())), None).await?.as_array().cloned().unwrap_or_default();
    let hidden: HashMap<i64, bool> = rows.iter().filter_map(|r| Some((r["id"].as_i64()?, r["hidden"].as_bool().unwrap_or(false)))).collect();
    let mut items = hydrate(&c, rows, None).await;
    for it in &mut items {
        let id = it["id"].as_i64().unwrap_or(0);
        let (n, why) = count.get(&id).cloned().unwrap_or_default();
        it["reports"] = json!(n);
        it["reasons"] = json!(why);
        it["hidden"] = json!(hidden.get(&id).copied().unwrap_or(false));
    }
    items.sort_by(|a, b| b["reports"].as_u64().cmp(&a["reports"].as_u64()));
    Ok(Json(json!({ "items": items })))
}

/* ---------------- Stories ---------------- */

#[derive(Deserialize)]
pub struct StoryIn {
    #[serde(default)]
    image_url: String,
    #[serde(default)]
    body: String,
    mint: Option<String>,
    /// A post shared to the story (migration 0027).
    post_id: Option<i64>,
}

/// `POST /stories`: a picture, a line of text or a shared post, for 24 hours.
pub async fn story_create(State(c): State<CallCtx>, headers: HeaderMap, Json(s): Json<StoryIn>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    public_poster(&c, &u.id).await?;
    let image = crate::social::own_media_of(&c.acct, &u.id, &s.image_url)?;
    let body = clean(&s.body, STORY_MAX);
    if let Some(pid) = s.post_id {
        exists(&c, pid).await?;
    }
    if image.is_empty() && body.is_empty() && s.post_id.is_none() {
        return Err((StatusCode::BAD_REQUEST, "Add a picture or write a line".into()));
    }
    if link_count(&body) > 1 {
        return Err((StatusCode::BAD_REQUEST, "One link per story at most".into()));
    }
    take_slot(&format!("s:{}", u.id), 2, STORIES_PER_DAY, 86_400)?;
    let mint = s.mint.filter(|m| is_mint(m)).or_else(|| coin_in(&c, &body));
    let mut row = json!({ "user_id": u.id, "image_url": image, "body": body, "mint": mint });
    if let Some(pid) = s.post_id {
        row["post_id"] = json!(pid);
    }
    let v = c.acct.rest(reqwest::Method::POST, "stories", Some(row)).await?;
    Ok(Json(json!({ "story": v.as_array().and_then(|a| a.first()).map(|r| r["id"].clone()) })))
}

/// `DELETE /stories/{id}`: the author removes a story early.
pub async fn story_delete(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    c.acct.rest(reqwest::Method::DELETE, &format!("stories?id=eq.{id}&user_id=eq.{}", u.id), None).await?;
    Ok(Json(json!({ "deleted": id })))
}

/// `POST /stories/{id}/seen`: the viewer saw this story.
pub async fn story_seen(State(c): State<CallCtx>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let u = c.acct.user(&headers).await?;
    c.acct.rest(reqwest::Method::POST, "story_views?on_conflict=story_id,user_id", Some(json!({ "story_id": id, "user_id": u.id }))).await?;
    Ok(Json(json!({ "seen": true })))
}

#[derive(Deserialize)]
pub struct StoriesQuery {
    handle: Option<String>,
}

/// `GET /stories` (or `?handle=` for one trader): live stories grouped by trader. The
/// viewer's own first, then unseen ones from people they follow, then the rest, newest
/// first. The author sees how many people viewed each of their stories.
pub async fn stories(State(c): State<CallCtx>, headers: HeaderMap, Query(q): Query<StoriesQuery>) -> Result<Json<Value>, ApiErr> {
    on(&c)?;
    let me = viewer(&c, &headers).await;
    let mut path = format!("stories?hidden=eq.false&expires_at=gt.{}&select=*&order=id.asc&limit=500", crate::account::chrono_iso(now()));
    if let Some(h) = q.handle.as_deref() {
        let h = h.trim_start_matches('@').to_lowercase();
        if !h.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') {
            return Ok(Json(json!({ "people": [] })));
        }
        let p = c.acct.rest(reqwest::Method::GET, &format!("trader_profiles?handle=eq.{h}&select=user_id"), None).await?;
        let Some(uid) = p.as_array().and_then(|r| r.first()).and_then(|r| r["user_id"].as_str()).map(String::from) else { return Ok(Json(json!({ "people": [] }))) };
        path.push_str(&format!("&user_id=eq.{uid}"));
    }
    let rows = c.acct.rest(reqwest::Method::GET, &path, None).await?.as_array().cloned().unwrap_or_default();
    if rows.is_empty() {
        return Ok(Json(json!({ "people": [] })));
    }
    let users: HashSet<String> = rows.iter().filter_map(|r| r["user_id"].as_str().map(String::from)).collect();
    let ids: Vec<i64> = rows.iter().filter_map(|r| r["id"].as_i64()).collect();
    let seen_q = async {
        match &me {
            Some(m) => c
                .acct
                .rest(reqwest::Method::GET, &format!("story_views?user_id=eq.{m}&story_id=in.({})&select=story_id", id_list(ids.iter().copied())), None)
                .await
                .ok()
                .and_then(|v| v.as_array().map(|r| r.iter().filter_map(|x| x["story_id"].as_i64()).collect::<HashSet<i64>>()))
                .unwrap_or_default(),
            None => HashSet::new(),
        }
    };
    let follows_q = async {
        match &me {
            Some(m) => following(&c, m).await,
            None => HashSet::new(),
        }
    };
    // The author's own view counts.
    let own_ids: Vec<i64> = rows.iter().filter(|r| r["user_id"].as_str() == me.as_deref()).filter_map(|r| r["id"].as_i64()).collect();
    let views_q = async {
        if own_ids.is_empty() {
            return HashMap::new();
        }
        let mut n: HashMap<i64, usize> = HashMap::new();
        if let Ok(v) = c.acct.rest(reqwest::Method::GET, &format!("story_views?story_id=in.({})&select=story_id&limit=20000", id_list(own_ids.iter().copied())), None).await {
            for r in v.as_array().into_iter().flatten() {
                if let Some(id) = r["story_id"].as_i64() {
                    *n.entry(id).or_default() += 1;
                }
            }
        }
        n
    };
    // Posts shared to stories.
    let post_ids: Vec<i64> = rows.iter().filter_map(|r| r["post_id"].as_i64()).collect();
    let posts_q = async {
        if post_ids.is_empty() {
            return HashMap::new();
        }
        let prow = c.acct.rest(reqwest::Method::GET, &format!("posts?id=in.({})&hidden=eq.false&select=*", id_list(post_ids.iter().copied())), None).await.ok().and_then(|v| v.as_array().cloned()).unwrap_or_default();
        hydrate(&c, prow, me.as_deref()).await.into_iter().filter_map(|p| Some((p["id"].as_i64()?, p))).collect::<HashMap<i64, Value>>()
    };
    let (who, ranks, seen, follows, views, shared) = tokio::join!(authors(&c, &users), callouts::ranks(&c, &users), seen_q, follows_q, views_q, posts_q);
    let mut by: HashMap<String, Vec<Value>> = HashMap::new();
    for r in &rows {
        let Some(u) = r["user_id"].as_str() else { continue };
        let id = r["id"].as_i64().unwrap_or(0);
        let mint = r["mint"].as_str().filter(|m| is_mint(m));
        by.entry(u.to_string()).or_default().push(json!({
            "id": id,
            "image_url": r["image_url"].as_str().unwrap_or(""),
            "body": r["body"],
            "coin": mint.map(|m| coin_card(&c, m)),
            "post": r["post_id"].as_i64().and_then(|p| shared.get(&p).cloned()),
            "created_at": ts(&r["created_at"]),
            "seen": seen.contains(&id),
            "views": views.get(&id),
        }));
    }
    let mut people: Vec<Value> = by
        .into_iter()
        .filter_map(|(u, items)| {
            let a = who.get(&u)?;
            let all_seen = items.iter().all(|i| i["seen"] == json!(true));
            let latest = items.iter().filter_map(|i| i["created_at"].as_i64()).max().unwrap_or(0);
            let order = if me.as_deref() == Some(u.as_str()) { 0 } else if follows.contains(&u) && !all_seen { 1 } else if !all_seen { 2 } else { 3 };
            Some(json!({
                "author": { "handle": a.handle, "display_name": a.display_name, "avatar_url": a.avatar_url, "rank": ranks.get(&u) },
                "items": items, "all_seen": all_seen, "own": me.as_deref() == Some(u.as_str()), "order": order, "latest": latest,
            }))
        })
        .collect();
    people.sort_by(|a, b| a["order"].as_u64().cmp(&b["order"].as_u64()).then(b["latest"].as_i64().cmp(&a["latest"].as_i64())));
    Ok(Json(json!({ "people": people })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_text() {
        assert_eq!(clean("  hi\n\n\n\nthere \u{7}", 500), "hi\n\nthere");
        assert_eq!(clean("abcdef", 3), "abc");
    }

    #[test]
    fn counts_links() {
        assert_eq!(link_count("see https://a.io and www.b.com and pump.fun"), 2);
        assert_eq!(link_count("no links here, $BONK to the moon"), 0);
    }

    #[test]
    fn ranks_for_you() {
        let t = 100_000;
        let post = |likes: i64, age: i64, handle: &str| json!({ "kind": "post", "created_at": t - age, "likes": likes, "replies": 0, "reposts": 0, "author": { "handle": handle }, "image_url": "", "coin": null, "call": null });
        let none = HashSet::new();
        // Fresh beats old with the same likes; more likes beat fewer at the same age.
        assert!(for_you_score(&post(3, 600, "a"), &none, t) > for_you_score(&post(3, 36_000, "a"), &none, t));
        assert!(for_you_score(&post(9, 3600, "a"), &none, t) > for_you_score(&post(1, 3600, "a"), &none, t));
        // Someone you follow is lifted.
        let f: HashSet<String> = ["a".to_string()].into();
        assert!(for_you_score(&post(1, 3600, "a"), &f, t) > for_you_score(&post(1, 3600, "b"), &f, t));
        // A call whose caller sold within the hour sinks.
        let mut sold = post(5, 600, "c");
        sold["call"] = json!({ "caller_sold_mins": 8 });
        assert!(for_you_score(&sold, &none, t) < for_you_score(&post(5, 600, "c"), &none, t));
    }

    #[test]
    fn pace_limits() {
        let key = "test:pace";
        for _ in 0..3 {
            assert!(take_slot(key, 3, 40, 3600).is_ok());
        }
        assert!(take_slot(key, 3, 40, 3600).is_err(), "a fourth post in the same minute waits");
    }
}
