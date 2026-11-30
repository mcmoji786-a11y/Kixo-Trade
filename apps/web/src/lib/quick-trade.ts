"use client";
/* One-click trading, shared by the Instant tab on a coin's page and the buttons on Kixo AI
   alerts: a preset amount bought or a share of the position sold at once, through the same
   path as every other trade (lib/execute.ts) and the same danger check before a buy. */
import { confirmDanger } from "@/components/safety/danger-confirm";
import { execute, tradeErrorText, type Venue } from "./execute";
import { dismissToast, pushToast } from "./toast";
import { tradeToast } from "./trade-toast";

export const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: v >= 100 ? 0 : 2 });

/** Buys `value` (USD on demo, SOL on real) or sells `value`% of the position. False when
 *  it did not trade (danger check declined, or the order failed: a toast says why). */
export async function quickTrade(x: { venue: Venue; mint: string; symbol: string; side: "buy" | "sell"; value: number; solUsd: number | null; openedAt?: string | null }): Promise<boolean> {
  const { venue, mint, symbol, side, value, solUsd } = x;
  if (side === "buy" && !(await confirmDanger(mint, symbol))) return false;
  // Shown the moment the button is pressed; replaced by the fill when it lands.
  const pending = pushToast({ tone: "info", title: side === "buy" ? `Buying ${venue === "demo" ? money(value) : `${value} SOL`} of ${symbol || "coin"}` : `Selling ${value}% of ${symbol || "coin"}`, body: "Filling at the live price" });
  try {
    const f = await execute(venue, {
      mint,
      symbol,
      side,
      ...(side === "buy" ? (venue === "demo" ? { usd: value } : { sol: value }) : { fraction: value / 100 }),
      solUsd,
      source: "quick",
    });
    tradeToast({ venue, side, mint, symbol: f.symbol || symbol, usd: f.usd, sol: f.sol, tokens: f.tokens, priceUsd: f.priceUsd, feeUsd: f.feeUsd, realizedUsd: f.realizedUsd, openedAt: side === "sell" ? (x.openedAt ?? null) : null, source: "quick" });
    return true;
  } catch (e) {
    pushToast({ tone: "bad", title: `${side === "buy" ? "Buy" : "Sell"} failed: ${symbol || "coin"}`, body: tradeErrorText(e) });
    return false;
  } finally {
    dismissToast(pending);
  }
}
