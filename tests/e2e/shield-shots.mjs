// Kixo Shield pictures for the founder's video (E:\Kixo AI Results\<date>\shield-shots):
// a coin Kixo AI read moments ago with the Shield option ticked, the buy's toast, a coin
// the AI refused, and the Shield page on desktop and phone. Each picture is taken the
// moment a fitting coin is live, so the offer on screen is real.
// Run: KIXO_GATEWAY=https://demo.kixo.trade/gw KIXO_WEB=https://demo.kixo.trade node tests/e2e/shield-shots.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { tempUser, json, sleep, GW, WEB, env } from "./lib.mjs";

const day = new Date().toLocaleDateString("en-CA");
const SHOTS = path.join("E:/Kixo AI Results", day, "shield-shots");
fs.mkdirSync(SHOTS, { recursive: true });
const get = async (p) => json(await (await fetch(GW + p)).text());

/** A coin read in the last moments whose quote matches `want`, with time left on the offer. */
async function findCoin(want, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const ov = await get("/ai/overview");
    for (const c of (ov?.latest ?? []).slice(0, 12)) {
      const q = await get(`/shield/quote?mint=${c.mint}&usd=50`);
      await sleep(250);
      if (q && want(q)) return { c, q };
    }
    await sleep(20000);
  }
  return null;
}

const A = await tempUser("shots");
const require = createRequire("E:/KixoData/pwtool/package.json");
const { chromium } = require("playwright");
const cname = `sb-${new URL(env.SUPABASE_URL).hostname.split(".")[0]}-auth-token`;
const value = "base64-" + Buffer.from(JSON.stringify(A.session)).toString("base64url");
const chunks = value.length > 3180 ? value.match(/.{1,3180}/g).map((v, i) => ({ name: `${cname}.${i}`, value: v })) : [{ name: cname, value }];
const b = await chromium.launch({ channel: "chrome", args: ["--disable-quic", "--disable-features=EncryptedClientHello,UseDnsHttpsSvcb,UseDnsHttpsSvcbAlpn"] });
const context = async (viewport, isMobile) => {
  const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, isMobile, colorScheme: "dark" });
  await ctx.addCookies(chunks.map((c) => ({ ...c, domain: new URL(WEB).hostname, path: "/" })));
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("kixo.tour.v1", "1");
      localStorage.setItem("kixo.tour.trade.v1", "1");
    } catch {}
  });
  return ctx;
};
const clean = async (p) => {
  for (const name of ["Not now", /^Keep @/]) await p.getByRole("button", { name }).first().click({ timeout: 1200 }).catch(() => {});
  await p.keyboard.press("Escape").catch(() => {});
};
const shot = async (target, name, opts = {}) => {
  await target.screenshot({ path: path.join(SHOTS, `${name}.png`), ...opts });
  console.log(`  ${name}.png`);
};
const openCoin = async (p, mint) => {
  await p.goto(`${WEB}/token/${mint}`, { waitUntil: "load", timeout: 60000 });
  await p.waitForTimeout(3000);
  await clean(p);
  await p.locator("label", { hasText: "Amount" }).locator("input").first().fill("50", { timeout: 15000 });
  await p.waitForTimeout(1500);
};
const panel = (p, text) => p.locator("section").filter({ hasText: text }).first();

try {
  const ctx = await context({ width: 1440, height: 900 }, false);
  const p = await ctx.newPage();
  await p.goto(`${WEB}/insurance`, { waitUntil: "load", timeout: 60000 });
  await p.waitForTimeout(2000);
  await clean(p);

  // 1. A coin Shield covers, offer fresh: the option ticked, then the buy and its toast.
  const good = await findCoin((q) => q.available && q.offer_ends_in >= 90 && q.premium_rate <= 0.03);
  if (good) {
    console.log(`covered coin: ${good.c.symbol} (${(good.q.premium_rate * 100).toFixed(2)}%)`);
    await openCoin(p, good.c.mint);
    const opt = p.locator("label").filter({ hasText: "back if it falls" }).first();
    await opt.waitFor({ timeout: 20000 }).catch(async (e) => {
      await shot(p, "debug-no-option");
      throw e;
    });
    await opt.locator("input[type=checkbox]").check();
    await p.waitForTimeout(800);
    await shot(p, "1-buy-with-shield");
    await shot(panel(p, "back if it falls"), "1-buy-with-shield-panel");
    await p.getByRole("button", { name: /^Buy / }).first().click();
    await p.getByText("Insured by Kixo").first().waitFor({ timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(600);
    await shot(p, "2-shield-on-toast");
  } else console.log("no fresh coin to cover right now");

  // 2. A coin the AI refuses (fresh, so the refusal is the AI's).
  const bad = await findCoin((q) => !q.available && /too likely to crash/.test(q.why), 20);
  if (bad) {
    console.log(`refused coin: ${bad.c.symbol} (crash chance ${(bad.c.dump * 100).toFixed(0)}%)`);
    await openCoin(p, bad.c.mint);
    await p.getByText("No insurance on this coin").first().waitFor({ timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(600);
    await shot(p, "3-refused-coin");
    await shot(panel(p, "No insurance on"), "3-refused-coin-panel");
  } else console.log("no refused coin right now");

  // 3. Auto-insure on the Instant tab.
  if (good) {
    await p.goto(`${WEB}/token/${good.c.mint}`, { waitUntil: "load", timeout: 60000 });
    await p.waitForTimeout(3000);
    await clean(p);
    await p.getByRole("button", { name: "Instant", exact: true }).first().click().catch(() => {});
    await p.getByRole("switch", { name: "Auto-insure every buy" }).first().click({ timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(1200);
    await shot(p, "4-instant-auto-insure");
    await shot(p.getByRole("switch", { name: "Auto-insure every buy" }).first().locator("xpath=.."), "4-instant-auto-insure-panel").catch(() => {});
  }

  // 4. The Insurance page: the top, the wallet and policies, and one policy's proof.
  await p.goto(`${WEB}/insurance`, { waitUntil: "load", timeout: 60000 });
  await p.getByText("Your policies").first().waitFor({ timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(2500);
  await clean(p);
  await shot(p, "5-insurance-page");
  await shot(p, "5-insurance-page-full", { fullPage: true });
  const policy = p.locator("button").filter({ hasText: /left|Paid|Ended/ }).first();
  if (await policy.count()) {
    await policy.click();
    await p.getByRole("dialog").waitFor({ timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(2000);
    await shot(p, "6-policy-proof");
    await shot(p.getByRole("dialog").locator("> div").first(), "6-policy-proof-card");
  }
  await ctx.close();

  const phone = await context({ width: 390, height: 844 }, true);
  const m = await phone.newPage();
  await m.goto(`${WEB}/insurance`, { waitUntil: "load", timeout: 60000 });
  await m.waitForTimeout(3000);
  await clean(m);
  await m.waitForTimeout(800);
  await shot(m, "7-insurance-page-phone");
  await shot(m, "7-insurance-page-phone-full", { fullPage: true });
  await phone.close();
} finally {
  await b.close();
}
fs.writeFileSync(path.join(SHOTS, `shots-account-${Date.now()}.txt`), `${A.email}\n${A.id}\n`);
console.log(`pictures in ${SHOTS}`);
