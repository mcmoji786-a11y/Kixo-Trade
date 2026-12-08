"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Check, Copy, ExternalLink, Loader2, Send, ShieldAlert } from "lucide-react";
import { useAccount } from "@/lib/account";
import { payHandle, useKixoBalance, useKixoWallet, WalletError } from "@/lib/kixo-wallet";
import { fmtSol, lookupPayee, payHistory, requestLink, type Payee, type Payment } from "@/lib/pay";
import { getMe, getTrader, HANDLE_RE } from "@/lib/social";
import { pushToast } from "@/lib/toast";
import { useRadarFeed } from "@/components/radar/use-radar-feed";
import { WalletPanel } from "@/components/wallet/kixo-wallet-card";
import { TraderAvatar } from "@/components/social/social-bits";

const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
};

/** Kixo Pay: send SOL to anyone on Kixo by @name, ask for a payment with a link, and see
 *  what you sent and received. Signed in your browser; Kixo never holds the money. */
export function PayBoard() {
  const auth = useAccount();
  const w = useKixoWallet();
  const [tab, setTab] = useState<"send" | "request">("send");
  const [history, setHistory] = useState<{ payments: Payment[]; open: boolean } | null>(null);
  const signedIn = auth.status === "signed-in";
  const loadHistory = () => payHistory().then(setHistory).catch(() => setHistory({ payments: [], open: false }));
  useEffect(() => {
    if (!signedIn) return;
    loadHistory();
    const t = setInterval(loadHistory, 20_000);
    return () => clearInterval(t);
  }, [signedIn]);

  if (!signedIn) {
    return (
      <Shell>
        <p className="rounded-2xl border border-border bg-surface p-5 text-sm text-text-2">
          <Link href="/login" className="text-text underline-offset-2 hover:underline">
            Sign in
          </Link>{" "}
          to send SOL to anyone on Kixo by their name
        </p>
      </Shell>
    );
  }
  return (
    <Shell>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="rounded-2xl border border-border bg-surface p-5">
          <div role="tablist" className="flex gap-1 rounded-lg bg-bg p-0.5">
            {(["send", "request"] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`h-8 flex-1 rounded-md text-sm capitalize transition-colors ${tab === t ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}>
                {t}
              </button>
            ))}
          </div>
          {w.status !== "unlocked" ? (
            <div className="mt-5">
              <p className="mb-3 text-xs text-text-2">Kixo Pay sends from your Kixo wallet. {w.status === "none" ? "Set it up first" : "Unlock it to send"}</p>
              <WalletPanel compact />
            </div>
          ) : tab === "send" ? (
            <SendForm open={history?.open ?? false} onSent={loadHistory} />
          ) : (
            <RequestForm />
          )}
        </div>
        <History rows={history?.payments ?? null} />
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-6 pb-8">
      <div>
        <h1 className="text-xl font-medium text-text">Kixo Pay</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-2">Send SOL to anyone on Kixo by their name. It goes from your Kixo wallet straight to theirs on Solana, signed in your browser. Kixo never holds it</p>
      </div>
      {children}
    </section>
  );
}

function SendForm({ open, onSent }: { open: boolean; onSent: () => void }) {
  const params = useSearchParams();
  const { solUsd } = useRadarFeed();
  const balance = useKixoBalance();
  const [to, setTo] = useState(params.get("to") ?? "");
  const [amount, setAmount] = useState(params.get("sol") ?? "");
  const [note, setNote] = useState(params.get("note") ?? "");
  // The last lookup, for the name it was made for (a stale one is ignored).
  const [found, setFound] = useState<{ handle: string; payee?: Payee; avatar?: string | null; err?: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ signature: string; sol: number; handle: string } | null>(null);
  const handle = to.replace(/^@/, "").trim().toLowerCase();
  const current = found?.handle === handle ? found : null;
  const payee = current?.payee ?? null;
  const avatar = current?.avatar ?? null;
  const lookErr = current?.err ?? null;

  // Who that is, looked up as the name is typed.
  useEffect(() => {
    if (!HANDLE_RE.test(handle)) return;
    let alive = true;
    const t = setTimeout(() => {
      lookupPayee(handle)
        .then((p) => {
          if (!alive) return;
          setFound({ handle, payee: p });
          getTrader(p.handle)
            .then((tr) => alive && setFound({ handle, payee: p, avatar: (tr as { avatar_url?: string }).avatar_url ?? null }))
            .catch(() => {});
        })
        .catch((e) => alive && setFound({ handle, err: e instanceof Error ? e.message : "Not found" }));
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [handle]);

  const sol = Number(amount);
  const feeBps = payee?.fee_bps ?? 10;
  const fee = sol > 0 ? Math.ceil(sol * 1e9 * feeBps / 10_000) / 1e9 : 0;
  const total = sol + fee + 0.000005;
  const valid = !!payee && sol >= (payee?.min_sol ?? 0.001) && sol <= (payee?.max_sol ?? 5);
  const tooMuch = balance != null && total > balance;

  const send = async () => {
    if (!payee) return;
    setBusy(true);
    try {
      const r = await payHandle(payee.handle, payee.address, sol, note);
      setDone({ signature: r.signature, sol, handle: payee.handle });
      setConfirm(false);
      setAmount("");
      setNote("");
      onSent();
    } catch (e) {
      pushToast({ tone: "bad", title: "Not sent", body: e instanceof WalletError || e instanceof Error ? e.message.slice(0, 160) : "Try again" });
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="mt-6 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald/15 text-emerald">
          <Check size={22} strokeWidth={1.5} />
        </span>
        <p className="mt-3 text-lg text-text">
          Sent {done.sol} SOL to @{done.handle}
        </p>
        <a href={`https://solscan.io/tx/${done.signature}`} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-text-2 hover:text-text">
          See it on Solscan <ExternalLink size={12} strokeWidth={1.5} />
        </a>
        <button type="button" onClick={() => setDone(null)} className="mt-5 block w-full rounded-lg border border-border py-2 text-sm text-text-2 hover:bg-surface-2 hover:text-text">
          Send another
        </button>
      </div>
    );
  }

  return (
    <div className="mt-5 flex flex-col gap-3">
      {!open && <p className="rounded-lg border border-warning/30 px-3 py-2 text-xs text-warning">Kixo Pay opens soon. It is being tested with small amounts</p>}
      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-muted">To</span>
        <span className="flex h-11 items-center gap-1 rounded-lg border border-border bg-bg px-3 focus-within:border-emerald/50">
          <span className="text-text-2">@</span>
          <input value={to.replace(/^@/, "")} onChange={(e) => (setTo(e.target.value), setConfirm(false))} placeholder="name" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted" />
        </span>
      </label>
      {payee ? (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-bg px-3 py-2.5">
          <TraderAvatar handle={payee.handle} src={avatar} size={36} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-text">{payee.name || `@${payee.handle}`}</span>
            <span className="block truncate font-mono text-[11px] text-muted">
              @{payee.handle} · {payee.address.slice(0, 4)}…{payee.address.slice(-4)}
            </span>
          </span>
          {!payee.paid_before && <span className="text-[11px] text-warning">First payment</span>}
        </div>
      ) : (
        lookErr && HANDLE_RE.test(handle) && <p className="text-xs text-negative">{lookErr}</p>
      )}
      <label className="flex flex-col gap-1.5">
        <span className="flex justify-between text-xs text-muted">
          Amount
          {balance != null && (
            <span className="font-mono">
              {balance.toLocaleString("en-US", { maximumFractionDigits: 4 })} SOL in your wallet
            </span>
          )}
        </span>
        <span className="flex h-11 items-center gap-2 rounded-lg border border-border bg-bg px-3 focus-within:border-emerald/50">
          <input inputMode="decimal" value={amount} onChange={(e) => (setAmount(e.target.value.replace(/[^0-9.]/g, "")), setConfirm(false))} placeholder="0" className="min-w-0 flex-1 bg-transparent font-mono text-lg text-text outline-none placeholder:text-muted" />
          <span className="font-mono text-sm text-text-2">SOL</span>
        </span>
        {sol > 0 && solUsd ? <span className="font-mono text-[11px] text-muted">≈ {usd(sol * solUsd)}</span> : null}
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-muted">Note (optional)</span>
        <input value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder="For the call on $COIN" className="h-10 rounded-lg border border-border bg-bg px-3 text-sm text-text outline-none placeholder:text-muted focus:border-emerald/50" />
      </label>

      {confirm && payee ? (
        <div className="rounded-xl border border-emerald/30 bg-emerald/5 p-3">
          <dl className="flex flex-col gap-1 font-mono text-xs tabular-nums">
            <Row k={`To @${payee.handle}`} v={`${sol} SOL`} />
            <Row k={`Kixo fee (${feeBps / 100}%)`} v={`${fee.toFixed(6)} SOL`} />
            <Row k="Network fee" v="0.000005 SOL" />
            <Row k="Leaves your wallet" v={`${total.toFixed(6)} SOL`} strong />
          </dl>
          {!payee.paid_before && (
            <p className="mt-3 flex gap-2 text-[11px] leading-4 text-warning">
              <ShieldAlert size={14} strokeWidth={1.5} className="shrink-0" />
              You have never paid @{payee.handle}. Solana payments cannot be undone. The Kixo team never asks you to send money
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirm(false)} className="h-10 rounded-lg border border-border text-sm text-text-2 hover:bg-surface-2 hover:text-text">
              Back
            </button>
            <button type="button" disabled={busy} onClick={send} className="flex h-10 items-center justify-center gap-2 rounded-lg bg-text text-sm font-medium text-bg hover:opacity-90 disabled:opacity-50">
              {busy ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <Send size={15} strokeWidth={1.5} />}
              Send
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={!valid || tooMuch}
          onClick={() => setConfirm(true)}
          className="flex h-11 items-center justify-center gap-2 rounded-lg bg-text text-sm font-medium text-bg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {tooMuch ? "Not enough SOL in your Kixo wallet" : payee && sol > 0 ? `Review: ${sol} SOL to @${payee.handle}` : "Review"}
        </button>
      )}
      <p className="text-center text-[11px] text-muted">
        Kixo fee {feeBps / 100}% · between {payee?.min_sol ?? 0.001} and {payee?.max_sol ?? 5} SOL a payment
      </p>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-text-2">{k}</dt>
      <dd className={strong ? "text-text" : "text-text-2"}>{v}</dd>
    </div>
  );
}

function RequestForm() {
  const [me, setMe] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    getMe()
      .then((r) => setMe(r.profile?.handle ?? null))
      .catch(() => setMe(null));
  }, []);
  const link = useMemo(() => (me ? requestLink(me, Number(amount) || undefined, note || undefined) : null), [me, amount, note]);
  if (me === null)
    return (
      <p className="mt-5 text-sm text-text-2">
        Pick your name first in{" "}
        <Link href="/settings" className="text-text underline-offset-2 hover:underline">
          your profile
        </Link>
        : people pay you at @name
      </p>
    );
  const copy = async () => {
    if (!link) return;
    await navigator.clipboard.writeText(link).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="mt-5 flex flex-col gap-3">
      <p className="text-sm text-text-2">
        Anyone on Kixo can pay you at <span className="font-mono text-text">@{me}</span>. Ask for an amount with a link
      </p>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-muted">Amount (optional)</span>
        <span className="flex h-11 items-center gap-2 rounded-lg border border-border bg-bg px-3 focus-within:border-emerald/50">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" className="min-w-0 flex-1 bg-transparent font-mono text-lg text-text outline-none placeholder:text-muted" />
          <span className="font-mono text-sm text-text-2">SOL</span>
        </span>
      </label>
      <input value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder="What it is for (optional)" className="h-10 rounded-lg border border-border bg-bg px-3 text-sm text-text outline-none placeholder:text-muted focus:border-emerald/50" />
      <div className="flex items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-text-2">{link}</span>
        <button type="button" onClick={copy} className="flex h-8 items-center gap-1.5 rounded-md bg-surface-3 px-3 text-xs text-text hover:bg-surface-2">
          {copied ? <Check size={13} strokeWidth={1.5} /> : <Copy size={13} strokeWidth={1.5} />}
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
    </div>
  );
}

function History({ rows }: { rows: Payment[] | null }) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <p className="text-sm text-text">History</p>
      {rows == null ? (
        <p className="mt-4 text-xs text-muted">Loading</p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-sm text-text-2">Payments you send and receive show here</p>
      ) : (
        <ul className="mt-3 flex flex-col">
          {rows.map((p) => (
            <li key={p.id} className="flex items-center gap-3 border-b border-border/60 py-2.5 last:border-0">
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${p.direction === "received" ? "bg-emerald/15 text-emerald" : "bg-surface-3 text-text-2"}`}>
                {p.direction === "received" ? <ArrowDownLeft size={15} strokeWidth={1.5} /> : <ArrowUpRight size={15} strokeWidth={1.5} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-text">
                  {p.direction === "received" ? "From" : "To"} @{p.other || "a Kixo user"}
                </span>
                <span className="block truncate text-[11px] text-muted">
                  {p.note || (p.status === "failed" ? "Did not go through" : p.status === "sent" ? "Confirming on Solana" : "Done")} · {ago(p.created_at)}
                </span>
              </span>
              <a href={`https://solscan.io/tx/${p.signature}`} target="_blank" rel="noreferrer" className={`font-mono text-sm tabular-nums hover:underline ${p.status === "failed" ? "text-muted line-through" : p.direction === "received" ? "text-emerald" : "text-text"}`}>
                {p.direction === "received" ? "+" : "−"}
                {fmtSol(p.lamports)}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
