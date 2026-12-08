"use client";

import { GATEWAY_HTTP } from "./gateway";
import { accessToken } from "./account";

/* Kixo Pay (gateway pay.rs): SOL from your Kixo wallet to another user's, by @handle. The
   transfer is signed in your browser (lib/kixo-wallet.ts payHandle); Kixo never holds it. */

export type Payee = { handle: string; name: string; address: string; paid_before: boolean; fee_bps: number; min_sol: number; max_sol: number; open: boolean };
export type Payment = {
  id: number;
  direction: "sent" | "received";
  other: string;
  lamports: number;
  fee_lamports: number;
  note: string;
  signature: string;
  status: "sent" | "confirmed" | "failed";
  created_at: string;
};

async function get<T>(path: string): Promise<T> {
  const t = accessToken();
  if (!t) throw new Error("Sign in first");
  const res = await fetch(`${GATEWAY_HTTP}${path}`, { headers: { authorization: `Bearer ${t}` }, cache: "no-store" });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try {
      msg = (JSON.parse(text) as { message?: string }).message ?? text;
    } catch {}
    throw new Error(msg || `Request failed (${res.status})`);
  }
  return JSON.parse(text) as T;
}

export const lookupPayee = (handle: string) => get<Payee>(`/pay/lookup?handle=${encodeURIComponent(handle.replace(/^@/, "").trim().toLowerCase())}`);
export const payHistory = () => get<{ payments: Payment[]; open: boolean; fee_bps: number }>("/pay/history");

/** A link that opens Kixo Pay ready to pay `handle` (a payment request). */
export function requestLink(handle: string, sol?: number, note?: string) {
  const u = new URL("/pay", window.location.origin);
  u.searchParams.set("to", handle);
  if (sol && sol > 0) u.searchParams.set("sol", String(sol));
  if (note) u.searchParams.set("note", note.slice(0, 80));
  return u.toString();
}

export const fmtSol = (lamports: number) => (lamports / 1e9).toLocaleString("en-US", { maximumFractionDigits: 6 });
