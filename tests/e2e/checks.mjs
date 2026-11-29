// Every end-to-end check, grouped by area. Each group gets fresh temporary accounts.
// A group whose database update has not been run reports SKIP, not FAIL.
import { BONK, check, GW, json, skip, sleep, tempUser } from "./lib.mjs";

const notSetUp = (t) => /not set up/i.test(t);

export const groups = {
  async health() {
    const h = await fetch(`${GW}/health`).then((r) => r.status).catch(() => 0);
    check("gateway answers /health", h === 200, h);
    const f = await fetch(`${GW}/features`).then((r) => r.json()).catch(() => null);
    check("feature switches load", !!f && typeof f === "object");
    const web = await fetch("http://localhost:3000/").then((r) => r.status).catch(() => 0);
    check("website answers", web === 200, web);
    const missing = await fetch("http://localhost:3000/no-such-page-kixo").then((r) => r.status).catch(() => 0);
    check("unknown page is a 404", missing === 404, missing);
    const s = await fetch(`${GW}/search?q=BONK`).then((r) => r.status).catch(() => 0);
    check("coin search answers", s === 200, s);
  },

  async demo() {
    const A = await tempUser("demo");
    let r = await A("/demo/account");
    check("demo account starts at $10,000", r[0] === 200 && json(r[1])?.cash_usd === 10000, r[1]);
    r = await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 50 });
    check("demo buy", r[0] === 200, r[0] === 200 ? "" : r[1]);
    r = await A("/demo/order", "POST", { mint: BONK, side: "sell", fraction: 1 });
    check("demo sell", r[0] === 200, r[0] === 200 ? "" : r[1]);
    r = await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 0.5 });
    check("order under $1 refused", r[0] === 400);
    // Fee presets: the preset's priority fee and tip are paid, and slippage refuses a worse fill.
    const auto = json((await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 50, preview: true }))[1])?.fill;
    const paid = json((await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 50, preview: true, priority_sol: 0.005, tip_sol: 0.005 }))[1])?.fill;
    const solUsd = auto ? auto.usd / auto.sol : 0;
    check("preset priority fee and tip are paid on a demo buy", !!auto && !!paid && Math.abs(paid.fee_usd - auto.fee_usd - 0.01 * solUsd) < 0.05, `${auto?.fee_usd} -> ${paid?.fee_usd}`);
    r = await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 20, slippage_bps: 100, expect: (auto?.tokens ?? 1) * 10 });
    check("fill worse than the slippage is refused", r[0] === 409, r[1]);
    r = await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 20, slippage_bps: 1000, expect: (auto?.tokens ?? 0) * 0.4 });
    check("fill inside the slippage goes through", r[0] === 200, r[1]);
  },

  async lossLimit() {
    const A = await tempUser("limit");
    let r = await A("/account/settings", "PUT", { safety: { daily_loss_limit_usd: 1, day_offset_min: 300, warn_danger: true } });
    check("loss limit saved", r[0] === 200 && r[1].includes('"daily_loss_limit_usd":1'));
    await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 400 });
    r = await A("/demo/order", "POST", { mint: BONK, side: "sell", fraction: 1 });
    const lost = -(json(r[1])?.realized_usd ?? 0);
    r = await A("/account/limits");
    check("limits report today's loss", r[0] === 200 && json(r[1])?.demo_lost_usd > 0, r[1]);
    r = await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 10 });
    if (lost >= 1) check("buying paused after the limit", r[0] === 403, r[1]);
    else skip("buying paused after the limit", `loss was only $${lost.toFixed(2)}`);
    await A("/account/settings", "PUT", { safety: { daily_loss_limit_usd: 0, day_offset_min: 300, warn_danger: true } });
    r = await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 10 });
    check("limit off: buying again", r[0] === 200, r[0] === 200 ? "" : r[1]);
  },

  async community() {
    const [A, B] = [await tempUser("ca"), await tempUser("cb")];
    let r = await A("/social/me");
    if (notSetUp(r[1])) return skip("community", "run supabase/migrations/0012_social.sql");
    const me = json(r[1])?.profile;
    check("profile made automatically", !!me?.handle, r[1]);
    const handle = "e2e_" + Math.random().toString(36).slice(2, 8);
    r = await A("/social/me", "PUT", { handle, display_name: "E2E Trader", bio: "test", public: true });
    check("profile edited", r[0] === 200, r[1]);
    await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 25 });
    r = await B(`/social/follow/${handle}`, "POST");
    check("follow", r[0] === 200, r[1]);
    r = await B("/social/feed?scope=following");
    check("following feed shows the trade", r[0] === 200 && r[1].includes(handle));
    r = await B(`/social/traders?q=${handle}`);
    check("traders search", r[0] === 200 && json(r[1])?.traders?.[0]?.i_follow === true, r[1]);
    r = await B(`/social/u/${handle}/people?who=followers`);
    check("followers list", r[0] === 200 && json(r[1])?.people?.length === 1, r[1]);
    r = await B(`/social/follow/${handle}`, "DELETE");
    check("unfollow", r[0] === 200);
  },

  async callouts() {
    const [A, B] = [await tempUser("cla"), await tempUser("clb")];
    let r = await A("/callouts/leaders?period=7d");
    if (notSetUp(r[1])) return skip("callouts", "run supabase/migrations/0023_callouts.sql");
    check("callouts leaderboard answers", r[0] === 200, r[1]);
    await A("/social/me");
    const handle = "e2c_" + Math.random().toString(36).slice(2, 8);
    await A("/social/me", "PUT", { handle, display_name: "E2E Caller", bio: "", public: true });
    r = await A("/callouts", "POST", { mint: BONK, note: "too early" });
    check("a call needs 5 trades first", r[0] === 403, r[1]);
    for (let i = 0; i < 5; i++) await A("/demo/order", "POST", { mint: BONK, side: "buy", usd: 5 });
    await B(`/social/follow/${handle}`, "POST");
    r = await A("/callouts", "POST", { mint: BONK, note: "e2e call", target_x: 2, stop_pct: 30 });
    if (r[0] === 400 && /no live market cap/i.test(r[1])) return skip("calling a coin", "no live market cap for BONK right now");
    const call = json(r[1]);
    check("a call is made at the live market cap", r[0] === 200 && call?.entry_mc > 0 && call?.caller_held === true, r[1]);
    r = await A("/callouts", "POST", { mint: BONK, note: "again" });
    check("one call every 6 hours", r[0] === 403, r[1]);
    r = await B("/callouts?scope=following");
    check("followers see the call", r[0] === 200 && json(r[1])?.items?.some((c) => c.id === call?.id && c.caller?.calls === 1), r[1]);
    r = await B(`/callouts/coin/${BONK}`);
    check("the coin lists the call", r[0] === 200 && json(r[1])?.items?.some((c) => c.id === call?.id), r[1]);
    r = await A("/callouts/me");
    check("my calls and record", r[0] === 200 && json(r[1])?.record_all?.calls === 1 && json(r[1])?.eligibility?.can_call === false, r[1]);
  },

  async posts() {
    const [A, B] = [await tempUser("psa"), await tempUser("psb")];
    let r = await A("/posts?tab=latest");
    if (notSetUp(r[1])) return skip("posts", "run supabase/migrations/0024_posts_stories.sql");
    check("latest posts answer", r[0] === 200, r[1]);
    await A("/social/me");
    await B("/social/me");
    const handle = "e2p_" + Math.random().toString(36).slice(2, 8);
    await A("/social/me", "PUT", { handle, display_name: "E2E Poster", bio: "line one\nline two", public: true, discord: "https://discord.gg/kixo-e2e", website: "kixo.app" });
    r = await A(`/social/u/${handle}`);
    check("profile links saved", json(r[1])?.profile?.discord === "gg/kixo-e2e" && json(r[1])?.profile?.website === "https://kixo.app", r[1]);
    r = await A("/posts", "POST", { body: `watching ${BONK} closely` });
    const post = json(r[1]);
    check("a post with a coin address gets its coin card", r[0] === 200 && post?.coin?.mint === BONK && post?.author?.handle === handle, r[1]);
    r = await A("/posts", "POST", { body: "" });
    check("an empty post is refused", r[0] === 400);
    r = await A("/posts", "POST", { body: "https://a.io https://b.io https://c.io" });
    check("more than two links are refused", r[0] === 400);
    r = await A("/posts", "POST", { body: "clip", video_url: "https://evil.example/clip.mp4" });
    check("a video from outside Kixo is refused", r[0] === 400);
    r = await B(`/posts/${post?.id}/like`, "POST");
    check("like", r[0] === 200, r[1]);
    r = await B("/posts", "POST", { body: "nice one", reply_to: post?.id });
    check("reply", r[0] === 200 && json(r[1])?.kind === "reply" && json(r[1])?.reply_to_handle === handle, r[1]);
    r = await B("/posts", "POST", { body: "", repost_of: post?.id });
    check("repost", r[0] === 200 && json(r[1])?.kind === "repost", r[1]);
    r = await B("/posts", "POST", { body: "", repost_of: post?.id });
    check("a second repost of the same post is refused", r[0] === 409, r[1]);
    r = await B(`/posts/${post?.id}`);
    const t = json(r[1]);
    check("thread: counts and replies", r[0] === 200 && t?.post?.likes === 1 && t?.post?.replies === 1 && t?.post?.reposts === 1 && t?.post?.liked === true && t?.replies?.length === 1, r[1]);
    r = await B(`/posts/u/${handle}`);
    check("a trader's posts", r[0] === 200 && json(r[1])?.items?.some((p) => p.id === post?.id), r[1]);
    r = await B("/posts?tab=foryou");
    check("For You answers", r[0] === 200 && Array.isArray(json(r[1])?.items), r[1]);
    r = await A(`/posts/${post?.id}/report`, "POST", { reason: "self" });
    check("you cannot report your own post", r[0] === 400);
    r = await A("/stories", "POST", { body: "gm traders" });
    check("story shared", r[0] === 200, r[1]);
    r = await B(`/stories?handle=${handle}`);
    const story = json(r[1])?.people?.[0]?.items?.[0];
    check("story shows for 24 hours", r[0] === 200 && story?.body === "gm traders" && story?.seen === false, r[1]);
    await B(`/stories/${story?.id}/seen`, "POST");
    r = await A(`/stories?handle=${handle}`);
    check("the author sees who viewed", json(r[1])?.people?.[0]?.items?.[0]?.views === 1, r[1]);
    r = await A(`/posts/${post?.id}`, "DELETE");
    check("delete own post", r[0] === 200 && (await B(`/posts/${post?.id}`))[0] === 404);
  },

  /* Security: every admin route closed without the key, user routes closed without a
     login, one user never reaching another's chats, posts, orders or tickets, odd
     handles and filters never reaching the database as code, unsafe links and outside
     pictures refused, outside sites not allowed by CORS, and secrets never served. */
  async security() {
    const { env } = await import("./lib.mjs");
    const SB_URL = env.SUPABASE_URL;
    const fs = await import("node:fs");
    const main = fs.readFileSync(new URL("../../services/gateway/src/main.rs", import.meta.url), "utf8");
    const token = env.ADMIN_TOKEN;
    const reset = () => (token ? fetch(`${GW}/admin/live`, { headers: { "x-admin-token": token } }) : null);

    // 1. Admin routes: none answers without the key (the key check, then the lockout guard).
    const routes = [...main.matchAll(/\.route\("(\/admin\/[^"]+)",\s*([^)]*\))/g)].map((m) => ({ path: m[1].replace(/\{[^}]+\}/g, "1"), methods: [...m[2].matchAll(/\b(get|post|put|delete|patch)\b/g)].map((x) => x[1].toUpperCase()) }));
    let open = [];
    let tried = 0;
    for (const r of routes) {
      for (const method of [...new Set(r.methods.length ? r.methods : ["GET"])]) {
        const res = await fetch(`${GW}${r.path}`, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" });
        if (res.status < 400 || res.status >= 500) open.push(`${method} ${r.path} ${res.status}`);
        if (++tried % 3 === 0) await reset();
      }
    }
    await reset();
    check(`admin: all ${tried} admin calls refuse without the key`, open.length === 0 && tried > 20, open.join(", "));

    // 2. User routes need a login.
    const userRoutes = [["GET", "/social/me"], ["GET", "/dm"], ["GET", "/dm/unread"], ["GET", "/demo/account"], ["GET", "/account/settings"], ["GET", "/notes"], ["GET", "/social/me/insights"], ["POST", "/posts"], ["POST", "/stories"], ["POST", "/callouts"], ["POST", "/demo/order"], ["GET", "/kixo-wallet"], ["GET", "/trade/history"], ["POST", "/posts/seen"]];
    open = [];
    for (const [method, path] of userRoutes) {
      // A well-formed body, so the login check (not the body's shape) answers.
      const body = { body: "x", mint: BONK, note: "x", side: "buy", usd: 5, ids: [1] };
      const res = await fetch(`${GW}${path}`, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body) });
      if (res.status !== 401 && res.status !== 403) open.push(`${method} ${path} ${res.status}`);
    }
    check("user calls refuse without a login", open.length === 0, open.join(", "));
    const forged = await fetch(`${GW}/social/me`, { headers: { authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.forged" } });
    check("a forged login token is refused", forged.status === 401 || forged.status === 403, forged.status);

    // 3. One user never reaches another's things.
    const [A, B, C] = [await tempUser("seca"), await tempUser("secb"), await tempUser("secc")];
    for (const u of [A, B, C]) await u("/social/me");
    const hb = json((await B("/social/me"))[1])?.profile?.handle;
    const chat = json((await A(`/dm/to/${hb}`, "POST"))[1])?.id;
    const msg = chat ? json((await A(`/dm/${chat}`, "POST", { body: "private" }))[1]) : null;
    if (chat) {
      check("another user cannot read a chat", (await C(`/dm/${chat}`))[0] === 404);
      check("another user cannot write in a chat", (await C(`/dm/${chat}`, "POST", { body: "x" }))[0] === 404);
      check("another user cannot unsend a message", [403, 404].includes((await C(`/dm/m/${msg?.id}`, "DELETE"))[0]));
      check("another user cannot delete a chat", (await C(`/dm/${chat}`, "DELETE"))[0] === 404);
    } else skip("chat isolation", "chat not set up");
    const post = json((await A("/posts", "POST", { body: "mine" }))[1]);
    if (post?.id) {
      check("another user cannot delete a post", (await C(`/posts/${post.id}`, "DELETE"))[0] === 404 && (await C(`/posts/${post.id}`))[0] === 200);
    }
    const order = json((await A("/demo/orders", "POST", { mint: BONK, kind: "limit_buy", price_usd: 1e-12, usd: 5 }))[1]);
    if (order?.id) check("another user cannot cancel an order", (await C(`/demo/orders/${order.id}/cancel`, "POST"))[0] >= 400 && (await A("/demo/orders"))[1].includes(String(order.id)));
    const ticket = json((await A("/support/tickets", "POST", { category: "other", subject: "Security check", body: "A test ticket from the security checks", channel: "ticket" }))[1]);
    const tid = ticket?.id ?? ticket?.ticket?.id;
    if (tid) check("another user cannot read a support ticket", [403, 404].includes((await C(`/support/tickets/${tid}`))[0]));

    // 4. Odd handles and filters stay text: no server errors, nothing extra returned.
    const probes = ["/social/u/a,b", "/social/u/x)or(1=1", "/social/u/%2A", "/posts/u/a*b", "/callouts/u/x%26select%3D*", "/social/handle/%25%27", "/social/traders?q=*)(or", "/posts?tab=latest&before=1);drop", "/stories?handle=x,y", "/token/'or'1'='1/wallets", "/callouts/coin/abc'--"];
    open = [];
    for (const p of probes) {
      const res = await B(p);
      if (res[0] >= 500 || /user_id|service_role|stack|panicked/i.test(res[1])) open.push(`${p} ${res[0]}`);
    }
    check("odd handles and filters never reach the database as code", open.length === 0, open.join(", "));

    // 5. Unsafe links and other people's pictures are refused.
    const hA = json((await A("/social/me"))[1])?.profile?.handle;
    let r = await A("/social/me", "PUT", { handle: hA, display_name: "x", bio: "", public: true, website: "javascript:alert(1)" });
    check("a javascript: website is refused", r[0] === 400 || r[0] === 503, r[1]);
    r = await A("/social/me", "PUT", { handle: hA, display_name: "x", bio: "", public: true, avatar_url: "https://evil.example/a.png" });
    check("a picture from outside Kixo is refused", r[0] === 400, r[1]);
    const bId = json((await B("/account/me"))[1])?.id;
    if (SB_URL && bId) {
      r = await A("/posts", "POST", { body: "x", image_url: `${SB_URL}/storage/v1/object/public/profile-media/${bId}/post-1.webp` });
      check("another user's picture cannot be used", r[0] === 400, r[1]);
    }
    r = await A("/posts", "POST", { body: "a".repeat(5 * 1024 * 1024) });
    check("a huge body is refused", r[0] === 413 || r[0] === 400, r[0]);

    // 6. CORS, secrets and headers.
    const cors = await fetch(`${GW}/social/me`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "GET", "access-control-request-headers": "authorization" } });
    check("outside sites are not allowed by CORS", cors.headers.get("access-control-allow-origin") !== "https://evil.example" && cors.headers.get("access-control-allow-origin") !== "*");
    for (const p of ["/.env", "/.env.local", "/.git/config", "/../.env"]) {
      const res = await fetch(`http://localhost:3000${p}`);
      check(`website does not serve ${p}`, res.status === 404 || res.status === 400, res.status);
    }
    const g = await fetch(`${GW}/.env`);
    check("gateway does not serve .env", g.status === 404, g.status);
    const page = await fetch("http://localhost:3000/");
    const hd = (k) => page.headers.get(k) ?? "";
    check("website security headers", /DENY/i.test(hd("x-frame-options")) && /nosniff/.test(hd("x-content-type-options")) && /frame-ancestors/.test(hd("content-security-policy")) && !!hd("strict-transport-security"), [...page.headers.keys()].join(","));
    const html = await page.text();
    check("no secret keys in the website", !/service_role|SUPABASE_SERVICE|ADMIN_TOKEN|sk_live|-----BEGIN/i.test(html));
  },

  async adminControl() {
    const { env } = await import("./lib.mjs");
    const token = env.ADMIN_TOKEN;
    let r = await fetch(`${GW}/admin/features`, { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" });
    check("admin: no token, no change", r.status === 403 || r.status === 401, r.status);
    if (!token) return skip("admin control", "ADMIN_TOKEN not set");
    const h = { "x-admin-token": token, "content-type": "application/json" };
    const live = await (await fetch(`${GW}/features`)).json();
    const put = (f) => fetch(`${GW}/admin/features`, { method: "PUT", headers: h, body: JSON.stringify(f) });
    r = await put({ ...live, maintenance_features: [...(live.maintenance_features ?? []), "notes"] });
    if (r.status === 403) return skip("admin control", "the admin guard refused this machine");
    check("admin: a feature goes into maintenance", r.status === 200, await r.text());
    const A = await tempUser("adm");
    const n = await A("/notes");
    check("its calls answer 503 under maintenance", n[0] === 503 && /maintenance/i.test(n[1]), n);
    r = await put({ ...live, maintenance_features: (live.maintenance_features ?? []).filter((k) => k !== "notes") });
    check("admin: back on", r.status === 200 && (await A("/notes"))[0] !== 503);
    r = await put({ ...live, maintenance_features: ["not_a_feature"] });
    check("admin: unknown features are refused", r.status === 400);
    r = await fetch(`${GW}/admin/live`, { headers: h });
    const live2 = r.status === 200 ? await r.json() : null;
    check("admin live dashboard answers with every section", !!live2 && ["people", "trading", "community", "moderation", "engine", "system", "features"].every((k) => k in live2) && live2.people.accounts > 0, r.status);
    check("admin live dashboard is closed without the token", (await fetch(`${GW}/admin/live`)).status === 403);
  },

  async views() {
    const [A, B] = [await tempUser("vwa"), await tempUser("vwb")];
    await A("/social/me");
    await B("/social/me");
    const ha = json((await A("/social/me"))[1])?.profile?.handle;
    let r = await B(`/social/u/${ha}/hourly?hours=24`);
    check("hour by hour results answer", r[0] === 200 && json(r[1])?.hours?.length === 24, r[1]);
    r = await B(`/social/u/${ha}/view`, "POST");
    if (notSetUp(r[1])) return skip("views", "run supabase/migrations/0027_views.sql");
    check("a profile visit is counted", r[0] === 200, r[1]);
    await B(`/social/u/${ha}/view`, "POST");
    r = await A("/social/me/insights");
    check("the owner sees one view (once a day per viewer)", r[0] === 200 && json(r[1])?.profile_views_7d === 1, r[1]);
    const p = json((await A("/posts", "POST", { body: "views test" }))[1]);
    await B("/posts/seen", "POST", { ids: [p?.id] });
    await B("/posts/seen", "POST", { ids: [p?.id] });
    await A("/posts/seen", "POST", { ids: [p?.id] });
    r = await B(`/posts/${p?.id}`);
    check("a post's views count each viewer once, not the author", json(r[1])?.post?.views === 1, r[1]);
    r = await B("/stories", "POST", { post_id: p?.id });
    check("a post shared to a story", r[0] === 200, r[1]);
    r = await A(`/stories?handle=${json((await B("/social/me"))[1])?.profile?.handle}`);
    check("the story shows the post", json(r[1])?.people?.[0]?.items?.[0]?.post?.id === p?.id, r[1]);
  },

  async messages() {
    const [A, B, C] = [await tempUser("dma"), await tempUser("dmb"), await tempUser("dmc")];
    let r = await A("/dm/unread");
    if (notSetUp(r[1])) return skip("messages", "run supabase/migrations/0026_messages.sql");
    for (const u of [A, B, C]) await u("/social/me");
    const hb = json((await B("/social/me"))[1])?.profile?.handle;
    const ha = json((await A("/social/me"))[1])?.profile?.handle;
    r = await A(`/dm/to/${hb}`, "POST");
    const id = json(r[1])?.id;
    check("a chat starts", r[0] === 200 && !!id, r[1]);
    r = await A(`/dm/${id}`, "POST", { body: `gm, look at ${BONK}` });
    const m1 = json(r[1]);
    check("a message is sent, with its coin card", r[0] === 200 && m1?.mine === true && m1?.coin?.mint === BONK, r[1]);
    r = await B("/dm?box=requests");
    check("it waits in the receiver's requests", r[0] === 200 && json(r[1])?.items?.some((c) => c.id === id && c.request), r[1]);
    r = await B("/dm/unread");
    check("requests are counted", json(r[1])?.requests === 1, r[1]);
    r = await B(`/dm/${id}`, "POST", { body: "gm", reply_to: m1?.id });
    check("answering a request accepts it", r[0] === 200 && json(r[1])?.reply?.id === m1?.id, r[1]);
    r = await B("/dm?box=inbox");
    check("then it is a normal chat", json(r[1])?.items?.some((c) => c.id === id && !c.request), r[1]);
    r = await B(`/dm/m/${m1?.id}/heart`, "POST", { on: true });
    check("heart their message", r[0] === 200);
    r = await A(`/dm/${id}`);
    const t = json(r[1]);
    check("thread: messages, heart and seen", r[0] === 200 && t?.messages?.length === 2 && t?.messages?.[0]?.hearted === true && t?.conversation?.seen_at > 0, r[1]);
    r = await A(`/dm/m/${m1?.id}`, "DELETE");
    check("unsend", r[0] === 200 && json((await B(`/dm/${id}`))[1])?.messages?.[0]?.unsent === true);
    await B("/dm/settings", "PUT", { dm_from: "nobody" });
    r = await C(`/dm/to/${hb}`, "POST");
    check("nobody: new chats are refused", r[0] === 403, r[1]);
    r = await A(`/dm/${id}`, "POST", { body: "still here" });
    check("an accepted chat goes on", r[0] === 200, r[1]);
    await B(`/block/${ha}`, "POST");
    r = await A(`/dm/${id}`, "POST", { body: "hello?" });
    check("blocked: messages are refused", r[0] === 403, r[1]);
  },

  async alerts() {
    const A = await tempUser("al");
    let r = await A("/alerts/me");
    if (notSetUp(r[1])) return skip("alerts", "run supabase/migrations/0015_alerts.sql");
    check("alerts load", r[0] === 200, r[1]);
    const hook = "https://discord.com/api/webhooks/123456789012345678/" + "x".repeat(60);
    r = await A("/alerts/me", "PUT", { email_on: false, discord_webhook: hook, price: [{ id: "up", mint: BONK, symbol: "BONK", above: true, mc_usd: 1 }, { id: "down", mint: BONK, symbol: "BONK", above: false, mc_usd: 1 }], wallets: [], watch: [], dev_sells: true });
    check("alert rules saved", r[0] === 200 && r[1].includes('"saved":true'), r[0] === 200 ? "" : r[1]);
    r = await A("/alerts/me", "PUT", { email_on: false, discord_webhook: "https://evil.com/x" });
    check("a non-Discord link is refused", r[0] === 400);
    let fired = false;
    for (let i = 0; i < 20 && !fired; i++) {
      await sleep(2000);
      fired = !(await A("/alerts/me"))[1].includes('"id":"up"');
    }
    check("price alert fired by the gateway and removed", fired);
    check("other alert still waiting", (await A("/alerts/me"))[1].includes('"id":"down"'));
  },

  async notes() {
    const A = await tempUser("nt");
    let r = await A("/notes");
    if (notSetUp(r[1])) return skip("notes", "run supabase/migrations/0016_notes.sql");
    r = await A("/notes", "PUT", { kind: "coin", ref: BONK, label: "BONK", body: "Bought on the dip" });
    check("note saved", r[0] === 200, r[1]);
    r = await A("/notes");
    check("note listed", r[0] === 200 && r[1].includes("Bought on the dip"));
    r = await A("/notes", "PUT", { kind: "coin", ref: BONK, body: "" });
    check("empty note deletes it", r[0] === 200 && !(await A("/notes"))[1].includes("Bought on the dip"));
  },

  async devApi() {
    const A = await tempUser("api");
    let r = await A("/developer/keys");
    if (notSetUp(r[1])) return skip("developer API", "run supabase/migrations/0017_x_tracker_api_keys.sql");
    check("keys list loads", r[0] === 200, r[1]);
    r = await A("/developer/keys", "POST", { name: "e2e bot" });
    const key = json(r[1])?.key;
    check("a key is made and shown once", r[0] === 200 && /^kixo_[0-9a-f]{40}$/.test(key ?? ""), r[1]);
    const list = json((await A("/developer/keys"))[1])?.keys ?? [];
    check("the list shows only the prefix, never the key", list.length === 1 && !JSON.stringify(list).includes(key), JSON.stringify(list));
    const call = (p, k = key) => fetch(GW + p, { headers: { "x-api-key": k } }).then(async (x) => [x.status, await x.text()]);
    r = await call(`/v1/ai/risk?mints=${BONK}`);
    check("/v1/ai/risk answers with the key", r[0] === 200 && r[1].includes(BONK), r[1]);
    r = await call("/v1/ai/recent?minutes=30");
    check("/v1/ai/recent answers", r[0] === 200 && Array.isArray(json(r[1])?.coins), r[1].slice(0, 120));
    r = await call("/v1/kols/coins");
    check("/v1/kols/coins answers", r[0] === 200, r[1].slice(0, 80));
    r = await call("/v1/usage");
    check("usage counts the calls", r[0] === 200 && json(r[1])?.calls_today >= 3, r[1]);
    r = await call(`/v1/ai/risk?mints=${BONK}`, "kixo_" + "0".repeat(40));
    check("a made-up key is refused", r[0] === 401, r[0]);
    r = await fetch(`${GW}/v1/ai/risk?mints=${BONK}`).then((x) => x.status);
    check("no key is refused", r === 401, r);
    const B = await tempUser("api2");
    r = await B(`/developer/keys/${list[0]?.id}`, "DELETE");
    check("another user cannot revoke the key", r[0] === 404, r[0]);
    r = await A(`/developer/keys/${list[0]?.id}`, "DELETE");
    check("the owner revokes it", r[0] === 200, r[1]);
    r = await call(`/v1/ai/risk?mints=${BONK}`);
    check("a revoked key stops at once", r[0] === 401, r[0]);
  },

  async xTracker() {
    const A = await tempUser("xt");
    let r = await A("/x-tracker/me");
    if (notSetUp(r[1])) return skip("X Tracker", "run supabase/migrations/0017_x_tracker_api_keys.sql");
    check("X Tracker loads", r[0] === 200, r[1]);
    r = await A("/x-tracker/me", "PUT", { accounts: ["@Solana", "https://x.com/pumpdotfun", "solana"] });
    check("accounts saved, cleaned and de-duplicated", r[0] === 200 && JSON.stringify(json(r[1])?.accounts) === '["solana","pumpdotfun"]', r[1]);
    r = await A("/x-tracker/me", "PUT", { accounts: ["bad-handle!"] });
    check("a bad handle is refused", r[0] === 400, r[1]);
    r = await A("/x-tracker/me", "PUT", { accounts: Array.from({ length: 11 }, (_, i) => `acc${i}`) });
    check("more than 10 accounts refused", r[0] === 400, r[1]);
    r = await A("/x-tracker/me");
    check("the saved list comes back", r[0] === 200 && json(r[1])?.accounts?.length === 2, r[1]);
    const st = await fetch(`${GW}/x-tracker/status`).then((x) => x.json());
    check("status counts the followed accounts", st.accounts >= 2, JSON.stringify(st));
  },

  async backtest() {
    const st = await fetch("http://127.0.0.1:8090/backtest/status").then((r) => r.json()).catch(() => null);
    if (!st) return skip("sniper test", "the AI service is not running");
    if (!st.ready) return skip("sniper test", "the last 24 hours are still loading");
    const r = await fetch(`${GW}/sniper/backtest`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ maxAgeSecs: 300, aiMaxDump: 20, aiMinPump: 20, takeProfitPct: 200, stopLossPct: 20, trailingPct: 20, maxHoldMins: 10, slippagePct: 1, sizeUsd: 25, maxOpen: 5, maxPerHour: 20 }) });
    const v = await r.json().catch(() => null);
    check("sniper test on yesterday answers", r.status === 200 && v?.ready === true && typeof v.trades === "number", JSON.stringify(v).slice(0, 120));
  },
};
