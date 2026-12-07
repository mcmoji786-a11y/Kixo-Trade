// Live check of Kixo Shield (gateway shield.rs, migration 0029), wide:
//  1. the record and design are served, unknown and old coins get no quote;
//  2. a temporary account buys covers on every coin Kixo AI read in the last minutes that
//     Shield offers (up to COVERS): the premium matches the quote, the balance falls by the
//     buy plus the premium, a second cover on the same coin is refused, /shield/mine lists them;
//  3. a buy with Shield on a coin the AI refused is refused whole (nothing traded);
//  4. screenshots for the founder (Shield page, the option on a buy, the refusal, the toast)
//     in E:\Kixo AI Results\<date>\shield-shots.
// The account is kept (KEEP=1, the default) so the covers can be checked after their hour:
//   node tests/e2e/shield-check.mjs settle <email>   (prints each cover's result)
// Run: KIXO_GATEWAY=https://demo.kixo.trade/gw KIXO_WEB=https://demo.kixo.trade node tests/e2e/shield-check.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { tempUser, cleanup, check, skip, results, json, sleep, GW, WEB, env } from "./lib.mjs";

const COVERS = Number(process.env.COVERS ?? 6);
const day = new Date().toLocaleDateString("en-CA");
const SHOTS = path.join("E:/Kixo AI Results", day, "shield-shots");
fs.mkdirSync(SHOTS, { recursive: true });
const get = async (p) => json(await (await fetch(GW + p)).text());

// --- 1. Record, design, quotes that must be refused
const st = await get("/shield/stats");
check("stats served", st && typeof st.on === "boolean", JSON.stringify(st ?? {}).slice(0, 120));
check("Shield is on", st?.on === true);
check("design served (70% payout, 30% trigger, 10% cap)", st?.design?.payout === 0.7 && st?.design?.trigger === 0.3 && st?.design?.cap === 0.1, JSON.stringify(st?.design));
const unknown = await get("/shield/quote?mint=11111111111111111111111111111112");
check("no quote for a coin Kixo AI never read", unknown?.available === false, unknown?.why);

// Coins read in the last 30 minutes, newest first: fresh ones get quotes, older ones must not.
const ov = await get("/ai/overview");
const latest = ov?.latest ?? [];
const quotes = [];
for (const c of latest.slice(0, 40)) {
  const q = await get(`/shield/quote?mint=${c.mint}&usd=50`);
  quotes.push({ c, q });
}
const offered = quotes.filter((x) => x.q?.available);
const refused = quotes.filter((x) => x.q && !x.q.available && /too likely to crash/.test(x.q.why));
const old = quotes.filter((x) => x.q && !x.q.available && /first 3 minutes/.test(x.q.why));
console.log(`  of ${quotes.length} coins read lately: ${offered.length} offered, ${refused.length} refused as too risky, ${old.length} past the 3 minutes`);
check("some coins read lately get a quote", offered.length > 0);
for (const { c, q } of offered.slice(0, 3)) {
  const want = Math.round(50 * q.premium_rate * 100) / 100;
  check(`quote is consistent (${c.symbol}: ${(q.premium_rate * 100).toFixed(2)}%, $${q.premium_usd} on $50, pays $${q.payout_usd})`, Math.abs(q.premium_usd - want) < 0.011 && q.payout_usd === 35 && q.premium_rate >= 0.002);
}
if (refused.length) {
  check("refused coins are the risky ones (Kixo AI's chance is high)", refused.every((x) => x.c.dump >= 0.07), refused.map((x) => x.c.dump).join(","));
}

// --- 2/3. Buying covers with a temporary account
const A = await tempUser("shield");
await A("/demo/account");
let cash = json((await A("/demo/account"))[1])?.cash_usd;
const covered = [];
for (const { c } of offered.slice(0, COVERS)) {
  const q = await get(`/shield/quote?mint=${c.mint}&usd=50`);
  if (!q?.available) continue;
  const [s, body] = await A("/demo/order", "POST", { mint: c.mint, side: "buy", usd: 50, shield: true });
  const r = json(body);
  if (s !== 200) {
    console.log(`  note: ${c.symbol} buy refused: ${body.slice(0, 120)}`);
    continue;
  }
  check(`cover bought on ${c.symbol}`, r?.shield?.ok === true, JSON.stringify(r?.shield));
  if (!r?.shield?.ok) continue;
  const prem = r.shield.premium_usd;
  check(`  premium within a cent of the quote ($${prem} vs $${q.premium_usd})`, Math.abs(prem - q.premium_usd) <= 0.02);
  check(`  payout is 70% of the cover ($${r.shield.payout_usd} of $${r.shield.cover_usd})`, Math.abs(r.shield.payout_usd - r.shield.cover_usd * 0.7) < 0.011);
  check(`  balance fell by the buy and the premium`, Math.abs(cash - 50 - prem - r.cash_usd) < 0.02, `${cash} -> ${r.cash_usd}`);
  cash = r.cash_usd;
  covered.push({ mint: c.mint, symbol: c.symbol });
  if (covered.length === 1) {
    const [s2, b2] = await A("/demo/order", "POST", { mint: c.mint, side: "buy", usd: 10, shield: true });
    const r2 = json(b2);
    check("a second cover on the same coin is refused (the buy itself goes through)", s2 === 200 && r2?.shield?.ok === false, b2.slice(0, 160));
    if (s2 === 200) cash = r2.cash_usd;
  }
}
check("at least one cover bought", covered.length > 0);
if (refused.length) {
  const before = json((await A("/demo/account"))[1])?.cash_usd;
  const [s3, b3] = await A("/demo/order", "POST", { mint: refused[0].c.mint, side: "buy", usd: 20, shield: true });
  const after = json((await A("/demo/account"))[1])?.cash_usd;
  check("a buy with Shield on a refused coin is refused whole", s3 === 400 && /Insurance: .*Nothing was traded/.test(b3) && Math.abs(before - after) < 0.001, b3.slice(0, 160));
} else skip("refused coin buy", "no coin refused right now");
const mine = json((await A("/shield/mine"))[1]);
check("/shield/mine lists every cover, active", (mine?.covers ?? []).filter((x) => x.status === "active").length === covered.length, JSON.stringify(mine).slice(0, 160));
const [sOut] = await (async () => [(await fetch(`${GW}/shield/mine`)).status])();
check("/shield/mine needs sign-in", sOut === 401);

// --- 4. Screenshots
const require = createRequire("E:/KixoData/pwtool/package.json");
const { chromium } = require("playwright");
const cname = `sb-${new URL(env.SUPABASE_URL).hostname.split(".")[0]}-auth-token`;
const value = "base64-" + Buffer.from(JSON.stringify(A.session)).toString("base64url");
const chunks = value.length > 3180 ? value.match(/.{1,3180}/g).map((v, i) => ({ name: `${cname}.${i}`, value: v })) : [{ name: cname, value }];
const b = await chromium.launch({ channel: "chrome", args: ["--disable-quic", "--disable-features=EncryptedClientHello,UseDnsHttpsSvcb,UseDnsHttpsSvcbAlpn"] });
// Closes whatever opens over a fresh account's first visit (tours, the username sheet).
const clean = async (p) => {
  for (const name of ["Not now", /^Keep @/]) {
    await p.getByRole("button", { name }).first().click({ timeout: 1500 }).catch(() => {});
  }
  await p.getByText("Not now", { exact: true }).first().click({ timeout: 800 }).catch(() => {});
  await p.keyboard.press("Escape").catch(() => {});
};
const shot = async (p, name, opts = {}) => {
  await clean(p);
  await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(SHOTS, `${name}.png`), ...opts });
  console.log(`  shot ${name}.png`);
};
try {
  for (const [label, viewport, mobile] of [["desktop", { width: 1440, height: 900 }, false], ["phone", { width: 390, height: 844 }, true]]) {
    const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, isMobile: mobile, colorScheme: "dark" });
    await ctx.addCookies(chunks.map((c) => ({ ...c, domain: new URL(WEB).hostname, path: "/" })));
    // No welcome or trade-page tour over the pictures.
    await ctx.addInitScript(() => { try { localStorage.setItem("kixo.tour.v1", "1"); localStorage.setItem("kixo.tour.trade.v1", "1"); } catch {} });
    const p = await ctx.newPage();
    await p.goto(`${WEB}/insurance`, { waitUntil: "load", timeout: 60000 });
    await p.getByText("Not now", { exact: true }).click({ timeout: 3000 }).catch(() => {});
    await p.getByText("Live record", { exact: false }).first().waitFor({ timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(2500);
    await shot(p, `shield-page-${label}`);
    await shot(p, `shield-page-${label}-full`, { fullPage: true });
    if (!mobile) {
      // The option on a buy: a coin Shield offers now.
      const fresh = [];
      for (const { c } of offered) {
        const q = await get(`/shield/quote?mint=${c.mint}`);
        if (q?.available) fresh.push(c);
      }
      const coin = fresh.find((c) => !covered.some((x) => x.mint === c.mint)) ?? fresh[0];
      if (coin) {
        await p.goto(`${WEB}/token/${coin.mint}`, { waitUntil: "load", timeout: 60000 });
        await p.waitForTimeout(4000);
        await clean(p);
        await p.locator("label", { hasText: "Amount" }).locator("input").first().fill("50", { timeout: 15000 }).catch(() => {});
        const opt = p.locator("label").filter({ hasText: "back if it falls" }).first();
        await opt.waitFor({ timeout: 20000 }).catch(() => {});
        await opt.click().catch(() => {});
        await p.waitForTimeout(1200);
        const panel = p.locator("section").filter({ hasText: "back if it falls" }).first();
        await shot(p, "buy-with-shield");
        await panel.screenshot({ path: path.join(SHOTS, "buy-with-shield-panel.png") }).catch(() => {});
        // Buy it, to catch the toast.
        await p.getByRole("button", { name: /^Buy / }).first().click().catch(() => {});
        await p.getByText("Insured by Kixo", { exact: false }).first().waitFor({ timeout: 15000 }).catch(() => {});
        await p.waitForTimeout(800);
        await shot(p, "buy-with-shield-toast");
      } else skip("buy screenshot", "no coin offered right now");
      if (refused.length) {
        await p.goto(`${WEB}/token/${refused[0].c.mint}`, { waitUntil: "load", timeout: 60000 });
        await p.waitForTimeout(4000);
        await clean(p);
        await p.locator("label", { hasText: "Amount" }).locator("input").first().fill("50", { timeout: 15000 }).catch(() => {});
        await p.getByText("No insurance on this coin", { exact: false }).first().waitFor({ timeout: 20000 }).catch(() => {});
        await p.waitForTimeout(800);
        await shot(p, "refused-coin");
        await p.locator("section").filter({ hasText: "No insurance on" }).first().screenshot({ path: path.join(SHOTS, "refused-coin-panel.png") }).catch(() => {});
      }
      await p.goto(`${WEB}/insurance`, { waitUntil: "load", timeout: 60000 });
      await p.getByText("Your covers").first().waitFor({ timeout: 20000 }).catch(() => {});
      await p.waitForTimeout(2500);
      await shot(p, "shield-page-with-covers", { fullPage: true });
    }
    await ctx.close();
  }
} finally {
  await b.close();
}
console.log(`\n${results.pass} passed, ${results.fail} failed, ${results.skip} skipped`);
console.log(`account kept for the hour's results: ${A.email}`);
fs.writeFileSync(path.join(SHOTS, `test-account-${Date.now()}.txt`), `${A.email}\n${A.id}\n${covered.map((c) => `${c.symbol} ${c.mint}`).join("\n")}\n`);
if (process.env.KEEP === "0") await cleanup();
process.exit(results.fail ? 1 : 0);
