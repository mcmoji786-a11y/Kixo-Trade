"use client";

import { useFeatures } from "@/lib/features";
import { useEffect, useRef, useState } from "react";
import { useRadarFeed } from "@/components/radar/use-radar-feed";
import { dropPosition, pnl, realSpent24h, recordFill, sniperPositions, sniperStep, snipeShare, useSniper, type SniperEvent, type SniperSettings } from "@/lib/sniper";
import { openShareCard } from "@/lib/share";
import { money, signed, tinyPrice } from "@/components/trade/trade-panel";
import { orderError, placeOrder, presetOrder, useMode } from "@/lib/demo";
import { useAccount } from "@/lib/account";
import { kixoAddress, useKixoWallet } from "@/lib/kixo-wallet";
import { feeParams, getQuote, signAndSend, tradeConfig, TradeFail, waitForTrade } from "@/lib/trade";
import { getSettings } from "@/lib/settings";
import { feeAt } from "@/components/trade/fee-presets";

/** The fee preset the sniper picked for a side (P1 to P3 of the account). */
const sniperFee = (side: "buy" | "sell", s: Pick<SniperSettings, "buyFee" | "sellFee">) => feeAt(getSettings().trading, side, side === "buy" ? s.buyFee : s.sellFee);
import { launchSignals, safetyScore } from "@/lib/safety";
import { pushToast } from "@/lib/toast";
import { tokenHref } from "@/lib/open-token";

const STEP_MS = 2_000;

/** Where the sniper's buys and sells go right now. */
export type SniperAccount = "paper" | "demo" | "real";

/** Real snipes need all three: real trading open in the admin, the user's "Use real SOL"
 *  switch, and an unlocked Kixo wallet in this tab. Anything else stays demo or paper. */
export function useSniperAccount(): { account: SniperAccount; why: string | null } {
  const { settings } = useSniper();
  const mode = useMode();
  const auth = useAccount();
  const features = useFeatures();
  const wallet = useKixoWallet();
  if (auth.status !== "signed-in") return { account: "paper", why: "Sign in to trade the sniper's picks" };
  if (mode === "demo") return { account: "demo", why: null };
  if (!settings.realEnabled) return { account: "paper", why: "Real mode: turn on Use real SOL to let the sniper trade your Kixo wallet" };
  if (!features.real_trading) return { account: "paper", why: "Real trading opens after Kixo's security review. Until then snipes are on paper" };
  if (wallet.status !== "unlocked") return { account: "paper", why: "Unlock your Kixo wallet (balance at the top) so the sniper can sign" };
  return { account: "real", why: null };
}

/** Mounted once in the app shell: runs the sniper on the live feed while Kixo is open,
 *  whatever page the user is on, and announces every buy and sell. */
function SniperEngineInner() {
  const { settings, positions } = useSniper();
  const feed = useRadarFeed();
  const { account } = useSniperAccount();
  const where = useRef<SniperAccount>("paper");
  useEffect(() => {
    where.current = account;
  }, [account]);
  const latest = useRef(feed);
  const prefs = useRef(settings);
  useEffect(() => {
    latest.current = feed;
    prefs.current = settings;
  }, [feed, settings]);
  const wallet = useKixoWallet();
  const unlocked = useRef(false);
  useEffect(() => {
    unlocked.current = wallet.status === "unlocked";
  }, [wallet.status]);
  const lead = useEngineLock();
  const pendingSells = positions.some((p) => p.sellPending);
  const active = lead && (settings.enabled || positions.some((p) => !p.exitTs) || pendingSells);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      const { tokens, markets, smart, solUsd } = latest.current;
      if (!tokens.length) return;
      const counts = new Map<string, number>();
      for (const t of tokens) counts.set(t.symbol.trim().toUpperCase(), (counts.get(t.symbol.trim().toUpperCase()) ?? 0) + 1);
      const copied = (t: (typeof tokens)[number]) => (counts.get(t.symbol.trim().toUpperCase()) ?? 0) > 1;
      const nowSecs = Date.now() / 1000;
      const safetyOf = (t: (typeof tokens)[number]) =>
        safetyScore(launchSignals(t, markets[t.mint] ?? null, { copyOfReal: false, sameSymbol: copied(t), sameXAccount: false, smart: smart[t.mint] ?? 0, nowSecs })).score;
      const events = sniperStep(tokens, copied, solUsd, safetyOf);
      // Real sells that did not land are tried again while the wallet is unlocked.
      if (unlocked.current) retryRealSells(prefs.current);
      if (!events.length) return;
      const acc = where.current;
      // New buys carry the account they were made on; sells follow their buy.
      for (const e of events) if (e.kind === "buy") recordFill(e.position.id, { account: acc });
      announce(events, prefs.current, solUsd, acc);
      for (const e of events) {
        const on = e.kind === "buy" ? acc : (e.position.account ?? "paper");
        if (on === "demo") void toDemo(e, solUsd, prefs.current);
        else if (on === "real") enqueue({ id: e.position.id, kind: e.kind, run: () => toReal(e, prefs.current) });
      }
    }, STEP_MS);
    return () => clearInterval(id);
  }, [active]);

  return null;
}

function announce(events: SniperEvent[], s: { notifyToast: boolean; notifySound: boolean; notifyDesktop: boolean }, solUsd: number | null, acc: SniperAccount) {
  for (const e of events.slice(0, 4)) {
    const p = e.position;
    const on = e.kind === "buy" ? acc : (p.account ?? "paper");
    const tag = on === "real" ? " · real SOL" : on === "demo" ? " · demo" : " · paper";
    const usd = (sol: number) => (solUsd ? ` ($${Math.abs(sol * solUsd).toFixed(2)})` : "");
    let title: string;
    let body: string;
    let tone: "good" | "bad" | "info";
    if (e.kind === "buy") {
      title = `Sniper bought ${p.symbol || "a coin"}${tag}`;
      body = `${p.sizeSol.toFixed(3)} SOL${usd(p.sizeSol)} · MC ${p.entryMcSol.toFixed(1)} SOL${p.entrySafety != null ? ` · safety ${p.entrySafety}%` : ""}`;
      tone = "info";
    } else {
      const r = pnl(p, null);
      const win = (r.sol ?? 0) >= 0;
      title = `Sniper sold ${p.symbol || "a coin"} · ${p.reason}${tag}`;
      body = `${win ? "+" : "−"}${Math.abs(r.sol ?? 0).toFixed(3)} SOL${usd(r.sol ?? 0)} · ${r.pct != null ? `${r.pct >= 0 ? "+" : ""}${r.pct.toFixed(0)}%` : ""}${on !== "paper" ? " · final figure after the order fills" : ""}`;
      tone = win ? "good" : "bad";
    }
    // A demo sell gets its notification when the order fills (real figure and share card).
    const demoSell = e.kind === "sell" && on === "demo";
    if (s.notifyToast && !demoSell) pushToast({ kind: "sniper", tone, title, body, href: tokenHref(p.mint) });
    if (s.notifyDesktop && typeof Notification !== "undefined" && Notification.permission === "granted") {
      const n = new Notification(`Kixo · ${title}`, { body, tag: `${p.id}:${e.kind}` });
      n.onclick = () => {
        window.focus();
        window.location.assign(tokenHref(p.mint));
      };
    }
  }
  if (s.notifySound) chime(events.some((e) => e.kind === "buy"));
}

/** When the daily loss limit was last announced, so it is said once per half hour. */
let limitToldAt = 0;

/** Demo: every buy and sell is a demo order, and its real fill replaces the estimate. */
async function toDemo(e: SniperEvent, solUsd: number | null, s: SniperSettings) {
  const p = e.position;
  const toast = s.notifyToast;
  // The picked preset's priority fee and tip are paid on the demo fill, as on chain.
  const fee = presetOrder(sniperFee(e.kind, s));
  delete fee.slippage_bps;
  try {
    if (e.kind === "buy") {
      if (!solUsd) throw new Error("SOL price not loaded");
      const r = await placeOrder({ mint: p.mint, side: "buy", usd: p.sizeSol * solUsd, source: "sniper", ...fee });
      recordFill(p.id, { entryUsd: r.fill.usd });
    } else {
      const r = await placeOrder({ mint: p.mint, side: "sell", fraction: 1, source: "sniper", ...fee });
      const f = r.fill;
      recordFill(p.id, { exitUsd: f.usd, pnlUsd: r.realized_usd ?? undefined, exitTokens: f.tokens, exitPriceUsd: f.price_usd, exitFeeUsd: f.fee_usd, exitSol: f.sol });
      // The result from the actual fill, with the share card one click away (as for a
      // manual sell). It replaces the estimate announced when the sniper decided to sell.
      const pnlUsd = r.realized_usd ?? 0;
      const cost = f.usd - pnlUsd;
      const pct = cost > 0 ? (pnlUsd / cost) * 100 : 0;
      const card = snipeShare({ ...p, account: "demo", exitTs: p.exitTs ?? Math.floor(Date.now() / 1000), exitUsd: f.usd, pnlUsd, exitTokens: f.tokens, exitPriceUsd: f.price_usd, exitFeeUsd: f.fee_usd, exitSol: f.sol });
      if (toast) {
        pushToast({
          kind: "trade",
          tone: pnlUsd < 0 ? "bad" : "good",
          title: `Sniper sold ${r.symbol || p.symbol || "a coin"} · ${p.reason ?? "exit"} · demo`,
          figure: `${signed(pnlUsd)}  ${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(2)}%`,
          body: `Received ${money(f.usd)} at ${tinyPrice(f.price_usd)} · fee ${money(f.fee_usd)}`,
          action: card ? { label: "View card", onClick: () => openShareCard(card) } : undefined,
        });
      }
    }
  } catch (err) {
    if (e.kind === "buy") dropPosition(p.id);
    else recordFill(p.id, { error: orderError(err) });
    const text = orderError(err);
    if (/Daily loss limit/.test(text)) {
      if (Date.now() - limitToldAt > 30 * 60_000) {
        limitToldAt = Date.now();
        pushToast({ tone: "bad", title: "Sniper paused for today", body: text });
      }
      return;
    }
    pushToast({ tone: "bad", title: `Sniper demo ${e.kind} not filled: ${p.symbol || "coin"}`, body: text });
  }
}

/** Only one tab runs the sniper: with Kixo open in two tabs, both would otherwise buy the
 *  same launch with the same wallet. The tab that holds the lock runs it; when it closes,
 *  another open tab takes over (the state is shared through storage, lib/sniper.ts). */
function useEngineLock(): boolean {
  const [held, setHeld] = useState(false);
  const supported = typeof navigator !== "undefined" && "locks" in navigator;
  useEffect(() => {
    if (!supported) return;
    const stop = new AbortController();
    let release = () => {};
    navigator.locks
      .request("kixo-sniper-engine", { signal: stop.signal }, () => {
        setHeld(true);
        return new Promise<void>((done) => (release = done));
      })
      .catch(() => {});
    return () => {
      stop.abort();
      release();
      setHeld(false);
    };
  }, [supported]);
  return supported ? held : true;
}

/* Real orders: one wallet, one order at a time, sells ahead of buys (a stop loss must not
   wait behind new entries). A sell that arrives while its buy is still waiting cancels the
   buy: nothing was bought, so nothing is sold. */
type Job = { id: string; kind: "buy" | "sell"; run: () => Promise<void> };
const jobs: Job[] = [];
let working = false;
const inFlight = new Set<string>();

function enqueue(job: Job) {
  if (job.kind === "sell") {
    const waitingBuy = jobs.findIndex((j) => j.id === job.id && j.kind === "buy");
    if (waitingBuy >= 0) {
      jobs.splice(waitingBuy, 1);
      dropPosition(job.id);
      return;
    }
    if (jobs.some((j) => j.id === job.id && j.kind === "sell") || inFlight.has(`${job.id}:sell`)) return;
    const firstBuy = jobs.findIndex((j) => j.kind === "buy");
    jobs.splice(firstBuy < 0 ? jobs.length : firstBuy, 0, job);
  } else {
    jobs.push(job);
  }
  void work();
}

async function work() {
  if (working) return;
  working = true;
  try {
    while (jobs.length) {
      const j = jobs.shift()!;
      inFlight.add(`${j.id}:${j.kind}`);
      try {
        await j.run();
      } catch {
        // Each job reports its own failure.
      } finally {
        inFlight.delete(`${j.id}:${j.kind}`);
      }
    }
  } finally {
    working = false;
  }
}

/** How many times a real sell is tried, and the slippage floor of each try (a coin that is
 *  dumping moves past a tight slippage). */
const SELL_TRIES = 6;
const RETRY_SLIPPAGE_BPS = [0, 2_500, 4_000, 5_000, 5_000, 5_000];
const RETRY_AFTER_MS = 15_000;

function retryRealSells(s: SniperSettings) {
  const now = Date.now();
  for (const p of sniperPositions()) {
    if (p.account !== "real" || !p.exitTs || !p.sellPending) continue;
    if (now - (p.sellTryAt ?? 0) < RETRY_AFTER_MS) continue;
    enqueue({ id: p.id, kind: "sell", run: () => toReal({ kind: "sell", position: p }, s) });
  }
}

/** The same failure is told once every 10 minutes, so an empty wallet does not flood the
 *  screen with one toast per launch. */
const told = new Map<string, number>();
function tellFailure(title: string, body: string) {
  const key = `${title.replace(/:.*$/, "")}|${body}`;
  if (Date.now() - (told.get(key) ?? 0) < 10 * 60_000) return;
  told.set(key, Date.now());
  pushToast({ tone: "bad", title, body });
}

const failText = (e: unknown) => (e instanceof TradeFail ? e.info.message + (e.info.hint ? `. ${e.info.hint}` : "") : e instanceof Error ? e.message : String(e));
const failCode = (e: unknown) => (e instanceof TradeFail ? e.info.code : "");

/** Real: the Kixo wallet signs the same checked transaction a manual trade would. */
async function toReal(e: SniperEvent, s: SniperSettings) {
  const p = e.position;
  const wallet = kixoAddress();
  // The picked preset (P1 to P3): its priority fee and tip, or Kixo's Auto fee at turbo
  // speed, with its slippage (raised on sell retries) and MEV protection.
  const fees = (side: "buy" | "sell", minSlippage = 0) => {
    const f = sniperFee(side, s);
    const base = { ...feeParams(f), ...(f.auto ? { speed: "turbo" as const } : {}) };
    return { ...base, slippage_bps: Math.max(base.slippage_bps, minSlippage) };
  };

  if (e.kind === "buy") {
    try {
      if (!wallet) throw new Error("No Kixo wallet");
      const cfg = await tradeConfig();
      if (!cfg.enabled || !cfg.ready) throw new Error(cfg.not_ready ?? "Real trading is not open");
      // The 24-hour cap counts this snipe too.
      if (realSpent24h() > s.realDailyCapSol + 1e-9) throw new Error(`Daily limit of ${s.realDailyCapSol} SOL reached`);
      const lamports = Math.round(p.sizeSol * 1e9);
      if (lamports > cfg.max_lamports) throw new Error(`Above the ${cfg.max_lamports / 1e9} SOL limit per trade`);
      const q = await getQuote({ wallet, mint: p.mint, side: "buy", lamports, ...fees("buy"), symbol: p.symbol });
      const sig = await signAndSend(q, wallet, cfg, () => {});
      recordFill(p.id, { buySig: sig, realInSol: p.sizeSol });
      const st = await waitForTrade(sig);
      if (st.status === "sent") {
        // Not confirmed in time: it may still have landed. Keep the snipe so its sell runs
        // (a sell with no tokens ends cleanly) instead of forgetting coins in the wallet.
        recordFill(p.id, { error: "Buy not confirmed in time; it may have landed. The sell checks the wallet" });
        return;
      }
      if (st.status !== "confirmed") throw st.error ? new TradeFail(st.error) : new Error(`Buy ${st.status}`);
    } catch (err) {
      dropPosition(p.id);
      tellFailure(`Sniper real buy failed: ${p.symbol || "coin"}`, failText(err));
    }
    return;
  }

  // Sell: tried until it lands, with more slippage each time.
  const cur = sniperPositions().find((x) => x.id === p.id) ?? p;
  const tries = (cur.sellTries ?? 0) + 1;
  try {
    if (!wallet) throw new Error("Unlock your Kixo wallet so the sniper can sell");
    const cfg = await tradeConfig();
    if (!cfg.enabled || !cfg.ready) throw new Error(cfg.not_ready ?? "Real trading is not open");
    const q = await getQuote({ wallet, mint: p.mint, side: "sell", fraction: 1, ...fees("sell", RETRY_SLIPPAGE_BPS[tries - 1] ?? 5_000), symbol: p.symbol });
    const sig = await signAndSend(q, wallet, cfg, () => {});
    recordFill(p.id, { sellSig: sig, realOutSol: (Number(q.sol_lamports) - q.platform_fee_lamports) / 1e9, sellPending: true, sellTries: tries, sellTryAt: Date.now() });
    const st = await waitForTrade(sig);
    if (st.status === "confirmed") {
      recordFill(p.id, { sellPending: false, error: undefined });
      return;
    }
    throw st.error ? new TradeFail(st.error) : new Error(`Sell ${st.status}`);
  } catch (err) {
    // No tokens left: the buy never landed or the coins were sold elsewhere. Nothing to retry.
    if (failCode(err) === "no_tokens") {
      recordFill(p.id, { sellPending: false, sellTries: tries, error: "No tokens to sell in the wallet (the buy did not land, or they were sold elsewhere)" });
      return;
    }
    const more = tries < SELL_TRIES;
    const msg = failText(err);
    recordFill(p.id, {
      sellPending: more,
      sellTries: tries,
      sellTryAt: Date.now(),
      error: more ? `Sell try ${tries} of ${SELL_TRIES} failed: ${msg}. Trying again` : `Sell failed ${SELL_TRIES} times: ${msg}. The coins are still in your wallet: sell them from the coin page`,
    });
    if (!more) pushToast({ tone: "bad", title: `Sniper could not sell ${p.symbol || "a coin"}`, body: "The coins are still in your Kixo wallet. Sell them from the coin page", href: tokenHref(p.mint) });
    else tellFailure(`Sniper real sell retrying: ${p.symbol || "coin"}`, msg);
  }
}

/** A short two-note chime: rising for a buy, falling for a sell. */
function chime(buy: boolean) {
  try {
    const ctx = new AudioContext();
    const notes = buy ? [660, 880] : [660, 440];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.12;
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.05, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.18);
    });
    setTimeout(() => ctx.close(), 600);
  } catch {
    // Audio blocked until the user interacts with the page.
  }
}

/** Hidden when the admin switches "sniper" off (lib/features.ts). */
export function SniperEngine(props: Record<string, never>) {
  const f = useFeatures();
  return f.sniper ? <SniperEngineInner {...props} /> : null;
}
