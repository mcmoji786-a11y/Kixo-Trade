// Kixo proof video, one click (desktop shortcut "Kixo Proof Video", scripts/kixo-proof-video.cmd).
// Asks the live site for Kixo AI's Danger calls that then crashed, picks the biggest coin not
// done yet (market cap at the call: $100K+ first, then $50K, $20K, $5K, any), records its AI
// call video and picture from the coin's replay into
//   E:\Kixo AI Results\<date>\proof-posts\
// and opens that folder. Env: COUNT (default 1), MIN_MC (one fixed tier), MINTS=a,b (these
// coins), BASE / GW (another site or gateway), NO_OPEN=1 (do not open the folder).
// Needs: Chrome, Playwright in E:\KixoData\pwtool, and the repo's .env (a temporary account
// signs in for the recording and is deleted after).
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const require = createRequire("E:/KixoData/pwtool/package.json");
const { chromium } = require("playwright");

const BASE = process.env.BASE ?? "https://demo.kixo.trade";
const GW = process.env.GW ?? `${BASE}/gw`;
process.env.KIXO_GATEWAY ??= GW;
const TIERS = process.env.MIN_MC ? [Number(process.env.MIN_MC)] : [100000, 50000, 20000, 5000, 0];
const COUNT = Number(process.env.COUNT ?? 1);
const FRESH_S = 20 * 3600;
const day = new Date().toLocaleDateString("en-CA");
const OUT = path.join("E:/Kixo AI Results", day, "proof-posts");
fs.mkdirSync(OUT, { recursive: true });
const DONE = path.join("E:/Kixo AI Results", "proof-posts-done.txt");
const done = new Set(fs.existsSync(DONE) ? fs.readFileSync(DONE, "utf8").split(/\s+/).filter(Boolean) : []);
const fresh = (x) => !done.has(x.mint) && x.at > Date.now() / 1000 - FRESH_S;

let pr = { items: [] };
let tierUsed = 0;
const forced = (process.env.MINTS ?? "").split(",").filter(Boolean);
if (!forced.length) {
  for (const tier of TIERS) {
    tierUsed = tier;
    pr = await (await fetch(`${GW}/ai/proofs?min_mc=${tier}`)).json();
    if ((pr.items ?? []).some(fresh)) break;
  }
}
const list = forced.length ? forced.map((mint) => ({ mint, symbol: process.env.SYMBOL ?? "", mc_usd: null, low_x: 0 })) : (pr.items ?? []).filter(fresh);
if (!forced.length) console.log(`Kixo AI, last ${pr.window_h} h: ${pr.danger_crashed} of ${pr.danger_calls} Danger calls crashed. ${list.length} new at $${tierUsed.toLocaleString()}+ market cap`);
if (!list.length) {
  console.log("Nothing new to make right now. Try again later.");
  process.exit(0);
}

const lib = await import(pathToFileURL("E:/Moxnexa Trade/tests/e2e/lib.mjs").href);
const A = await lib.tempUser("proofs");
const cname = `sb-${new URL(lib.env.SUPABASE_URL).hostname.split(".")[0]}-auth-token`;
const value = "base64-" + Buffer.from(JSON.stringify(A.session)).toString("base64url");
const chunks = value.length > 3180 ? value.match(/.{1,3180}/g).map((v, i) => ({ name: `${cname}.${i}`, value: v })) : [{ name: cname, value }];
const b = await chromium.launch({ channel: "chrome", args: ["--disable-quic", "--disable-features=EncryptedClientHello,UseDnsHttpsSvcb,UseDnsHttpsSvcbAlpn"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", acceptDownloads: true });
await ctx.addCookies(chunks.map((c) => ({ ...c, domain: new URL(BASE).hostname, path: "/" })));
const p = await ctx.newPage();
let made = 0;
try {
  for (const c of list) {
    if (made >= COUNT) break;
    const name = `${(c.symbol || c.mint.slice(0, 6)).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${c.mint.slice(0, 4)}`;
    try {
      console.log(`making ${name}...`);
      await p.goto(`${BASE}/token/${c.mint}`, { waitUntil: "load", timeout: 60000 });
      await p.waitForTimeout(5000);
      await p.getByText("Not now", { exact: true }).click({ timeout: 2500 }).catch(() => {});
      await p.getByRole("button", { name: "Replay this coin from launch" }).click({ timeout: 40000 });
      const dlg = p.getByRole("dialog").last();
      await dlg.getByRole("button", { name: "Picture" }).waitFor({ timeout: 30000 });
      const fmt = dlg.getByRole("button", { name: "AI call video" });
      if (!(await fmt.count())) throw new Error("no AI call in this replay (its chart is no longer kept)");
      await fmt.click();
      const [pic] = await Promise.all([p.waitForEvent("download", { timeout: 30000 }), dlg.getByRole("button", { name: "Picture" }).click()]);
      await pic.saveAs(path.join(OUT, `${name}.png`));
      const [vid] = await Promise.all([p.waitForEvent("download", { timeout: 90000 }), dlg.getByRole("button", { name: "Video", exact: true }).click()]);
      const ext = vid.suggestedFilename().split(".").pop();
      await vid.saveAs(path.join(OUT, `${name}.${ext}`));
      fs.appendFileSync(DONE, `${c.mint}\n`);
      made++;
      const mc = c.mc_usd ? `, market cap at the call $${Math.round(c.mc_usd).toLocaleString()}` : "";
      console.log(`made ${name}${mc}, fell ${Math.round((1 - c.low_x) * 100)}%`);
    } catch (e) {
      console.log(`skipped ${name}: ${e.message.split("\n")[0].slice(0, 120)}`);
    }
  }
} finally {
  await b.close();
  await lib.cleanup();
}
console.log(`${made} video(s) in ${OUT}`);
if (made && !process.env.NO_OPEN) spawn("explorer.exe", [OUT.replaceAll("/", "\\")], { detached: true, stdio: "ignore" }).unref();
