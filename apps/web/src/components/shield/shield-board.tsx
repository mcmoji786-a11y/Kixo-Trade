"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Loader2, ShieldCheck, X } from "lucide-react";
import { useAccount } from "@/lib/account";
import { refreshDemo } from "@/lib/demo";
import { updateSettings, useSettings } from "@/lib/settings";
import { pushToast } from "@/lib/toast";
import { claimProof, moveClaims, myInsurance, shieldFeed, shieldStats, type ClaimProof, type FeedItem, type Mine, type ShieldCover, type ShieldStats } from "@/lib/shield";
import { TraderAvatar } from "@/components/social/social-bits";

const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const pct = (v: number | null | undefined, d = 1) => (v == null ? "–" : `${(v * 100).toFixed(d)}%`);
const utc = (s: number) => new Date(s * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const tsOf = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const GREEN = "#2ee59d";
const RED = "#ff4d5e";

/** Kixo Insurance: the offer, the live record as a picture (insured coins against refused
 *  ones), the user's Insurance wallet and policies with the proof of each claim, how it
 *  works, and the coins it refused that then crashed. */
export function ShieldBoard() {
  const [s, setS] = useState<ShieldStats | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => shieldStats().then((v) => alive && (setS(v), setErr(false))).catch(() => alive && setErr(true));
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  const d = s?.design;
  const payout = d ? Math.round(d.payout * 100) : 70;
  const fall = d ? Math.round((1 - d.trigger) * 100) : 70;

  return (
    <section className="flex flex-col gap-10 pb-8">
      <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div>
          <div className="flex items-center gap-3 text-xs">
            <span className="rounded-md border border-warning/30 px-2 py-0.5 text-warning">Demo · virtual money</span>
            {s && <Status s={s} />}
          </div>
          <h1 className="mt-4 text-3xl leading-tight font-medium text-text sm:text-4xl">Insure a new coin for cents. Get {payout}% back if it rugs</h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-text-2">
            Kixo AI prices every new coin from its first two minutes. Calm coins cost little to insure, and coins it expects to crash get no cover at all. If an insured coin falls {fall}% within the hour, {payout}% of what you put in lands in your Insurance wallet
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link href="/radar" className="flex h-10 items-center gap-2 rounded-lg bg-text px-4 text-sm font-medium text-bg transition-opacity hover:opacity-90">
              Find a coin to insure <ArrowRight size={16} strokeWidth={1.5} />
            </Link>
            <AutoInsureButton />
          </div>
        </div>
        <Picture s={s} err={err} />
      </div>

      <Wallet />

      <Feed />

      <Steps payout={payout} fall={fall} />

      {s && s.refused_crashed.length > 0 && <Refused s={s} />}

      <Proof s={s} />
    </section>
  );
}

function Status({ s }: { s: ShieldStats }) {
  if (!s.on) return <span className="text-muted">Off</span>;
  if (s.paused) return <span className="text-warning">Paused: coins are crashing more than Kixo AI expected</span>;
  return (
    <span className="flex items-center gap-1.5 text-text-2">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald" aria-hidden="true" />
      Live
    </span>
  );
}

function AutoInsureButton() {
  const auth = useAccount();
  const { settings } = useSettings();
  if (auth.status !== "signed-in") return null;
  const on = settings.safety.auto_insure;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => updateSettings((cur) => ({ ...cur, safety: { ...cur.safety, auto_insure: !cur.safety.auto_insure } }))}
      className={`flex h-10 items-center gap-2 rounded-lg border px-4 text-sm transition-colors ${on ? "border-emerald/40 text-text" : "border-border text-text-2 hover:bg-surface-2 hover:text-text"}`}
    >
      <ShieldCheck size={16} strokeWidth={1.5} className={on ? "text-emerald" : ""} aria-hidden="true" />
      Auto-insure {on ? "on" : "off"}
    </button>
  );
}

/** The live record: every coin Kixo AI read in the window, insured or refused, split by how
 *  far it fell in the hour after the read. */
function Picture({ s, err }: { s: ShieldStats | null; err: boolean }) {
  const dots = s?.dots ?? [];
  const trigger = s?.design?.trigger ?? 0.3;
  const r = s?.record;
  const ready = !!r && r.offered.coins + r.too_risky.coins >= 12;
  const split = (ok: number) => {
    const xs = dots.filter((d) => d[0] === ok).map((d) => d[1]);
    const n = xs.length || 1;
    return { calm: xs.filter((x) => x > 0.7).length / n, dip: xs.filter((x) => x <= 0.7 && x > trigger).length / n, crash: xs.filter((x) => x <= trigger).length / n, n: xs.length };
  };
  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-text">Live record, last {s?.window_h ?? 48} hours</p>
        <p className="text-[11px] text-muted">Every coin Kixo AI read, and how far it fell in the hour after</p>
      </div>
      {!ready ? (
        <p className="my-10 text-center text-sm text-text-2">{err ? "The live record is not available right now" : "The record fills as the first insured hour ends"}</p>
      ) : (
        <>
          <div className="mt-6 flex flex-col gap-6">
            <Group label="Insured" coins={r.offered.coins} crashed={r.offered.crashed} mix={split(1)} good />
            <Group label="Refused by Kixo AI" coins={r.too_risky.coins} crashed={r.too_risky.crashed} mix={split(0)} />
          </div>
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-3 text-[11px] text-muted">
            <Key color="#2ee59d" opacity={0.55} label="fell under 30%" />
            <Key color="#7b807c" label="fell 30 to 70%" />
            <Key color={RED} label={`fell ${Math.round((1 - trigger) * 100)}% or more: insurance pays`} />
          </div>
        </>
      )}
    </div>
  );
}

function Key({ color, label, opacity = 1 }: { color: string; label: string; opacity?: number }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-2 w-3 rounded-sm" style={{ background: color, opacity }} aria-hidden="true" />
      {label}
    </span>
  );
}

function Group({ label, coins, crashed, mix, good }: { label: string; coins: number; crashed: number | null; mix: { calm: number; dip: number; crash: number; n: number }; good?: boolean }) {
  // Without a sample, the bar shows only the share that crashed.
  const crash = mix.n ? mix.crash : (crashed ?? 0);
  const dip = mix.n ? mix.dip : 0;
  const calm = Math.max(0, 1 - crash - dip);
  const seg = (w: number, color: string, opacity = 1) => (w > 0 ? <span style={{ width: `${w * 100}%`, background: color, opacity }} className="h-full" /> : null);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-4 gap-y-2">
      <p className="text-xs text-text-2">
        <span className="text-sm text-text">{label}</span> · <span className="font-mono tabular-nums">{coins.toLocaleString()}</span> coins
      </p>
      <p className={`row-span-2 text-right font-mono text-3xl leading-none tabular-nums ${good ? "text-emerald" : "text-negative"}`}>
        {pct(crashed, 1)}
        <span className="mt-1 block text-[11px] font-normal text-muted">crashed</span>
      </p>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-surface-3" role="img" aria-label={`${label}: ${pct(crashed, 1)} crashed`}>
        {seg(calm, GREEN, 0.55)}
        {seg(dip, "#7b807c")}
        {seg(crash, RED)}
      </div>
    </div>
  );
}

/** The Insurance wallet and the user's policies. */
function Wallet() {
  const auth = useAccount();
  const signedIn = auth.status === "signed-in";
  const [m, setM] = useState<Mine | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<ShieldCover | null>(null);
  const load = useCallback(() => myInsurance().then(setM).catch(() => setM({ covers: [], wallet_usd: 0, claims_waiting: 0, wallet_ready: true })), []);
  useEffect(() => {
    if (!signedIn) return;
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [signedIn, load]);

  const moveAll = async () => {
    setBusy(true);
    try {
      const r = await moveClaims();
      pushToast({ tone: "good", title: "Moved to your main wallet", body: `${money(r.moved_usd)} from ${r.claims} claim${r.claims === 1 ? "" : "s"}` });
      refreshDemo();
      await load();
    } catch (e) {
      pushToast({ tone: "bad", title: "Nothing moved", body: e instanceof Error ? e.message.slice(0, 140) : "Try again" });
    } finally {
      setBusy(false);
    }
  };

  if (!signedIn) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-5 text-sm text-text-2">
        <Link href="/login" className="text-text underline-offset-2 hover:underline">
          Sign in
        </Link>{" "}
        to insure demo buys and keep an Insurance wallet
      </div>
    );
  }
  const covers = m?.covers ?? [];
  const active = covers.filter((c) => c.status === "active");
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
      <div className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5">
        <div>
          <p className="flex items-center gap-2 text-sm text-text">
            <ShieldCheck size={16} strokeWidth={1.5} className="text-emerald" aria-hidden="true" />
            Insurance wallet
          </p>
          <p className="mt-4 font-mono text-4xl tabular-nums text-text">{m ? money(m.wallet_usd || 0) : "…"}</p>
          <p className="mt-1 text-xs leading-5 text-text-2">
            {m?.claims_waiting ? `${m.claims_waiting} paid claim${m.claims_waiting === 1 ? "" : "s"} waiting. Check the proof on each, then move it to your main wallet` : "Paid claims wait here until you move them to your main wallet"}
          </p>
        </div>
        <button
          type="button"
          disabled={busy || !m?.claims_waiting}
          onClick={moveAll}
          className="mt-5 flex h-10 items-center justify-center gap-2 rounded-lg bg-text text-sm font-medium text-bg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy && <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />}
          Move all to main wallet
        </button>
        <p className="mt-2 text-center text-[11px] text-muted">Claims only ever move to your own main wallet</p>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-5">
        <div className="flex items-baseline justify-between">
          <p className="text-sm text-text">Your policies</p>
          <p className="text-xs text-muted">{active.length ? `${active.length} covering now` : `${covers.length} in total`}</p>
        </div>
        {m == null ? (
          <p className="mt-4 text-xs text-muted">Loading</p>
        ) : covers.length === 0 ? (
          <p className="mt-4 text-sm text-text-2">
            None yet. Open a coin Kixo AI has just read and tick <span className="text-text">Insure this buy</span> under the amount, or turn on Auto-insure
          </p>
        ) : (
          <div className="mt-4 grid max-h-[460px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {covers.map((c) => (
              <Policy key={c.id} c={c} onOpen={() => setOpen(c)} />
            ))}
          </div>
        )}
      </div>
      {open && <ClaimSheet cover={open} onClose={() => setOpen(null)} onMoved={() => (load(), refreshDemo())} />}
    </div>
  );
}

/** One policy: the coin, what it covers, a ring for the hour left, and its result. */
function Policy({ c, onOpen }: { c: ShieldCover; onOpen: () => void }) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (c.status !== "active") return;
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, [c.status]);
  const from = tsOf(c.bought_at);
  const ends = tsOf(c.ends_at);
  const left = Math.max(0, ends - now);
  const share = c.status === "active" ? left / Math.max(1, ends - from) : 0;
  const waiting = c.status === "paid" && c.moved_at === null;
  const payout = Number(c.cover_usd) * Number(c.payout_rate);
  const label =
    c.status === "active"
      ? `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")} left`
      : c.status === "paid"
        ? waiting
          ? "Paid, in your wallet"
          : "Paid, moved"
        : c.status === "expired"
          ? "Ended, no rug"
          : "Account reset";
  return (
    <button type="button" onClick={onOpen} className="flex items-center gap-3 rounded-xl border border-border bg-bg px-3 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-emerald">
      <Ring share={share} status={c.status} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm text-text">{c.symbol || `${c.mint.slice(0, 4)}…`}</span>
          <span className="font-mono text-xs tabular-nums text-text-2">{money(Number(c.cover_usd))}</span>
        </span>
        <span className="mt-0.5 flex items-baseline justify-between gap-2 text-[11px]">
          <span className={c.status === "paid" ? "text-emerald" : c.status === "active" ? "text-text-2" : "text-muted"}>{label}</span>
          <span className="font-mono tabular-nums text-muted">{c.status === "paid" ? `+${money(Number(c.payout_usd ?? payout))}` : `pays ${money(payout)}`}</span>
        </span>
      </span>
    </button>
  );
}

function Ring({ share, status }: { share: number; status: ShieldCover["status"] }) {
  const R = 15;
  const C = 2 * Math.PI * R;
  const live = status === "active" || status === "paid";
  const col = live ? GREEN : "#5b605c";
  return (
    <svg width="38" height="38" viewBox="0 0 38 38" className="shrink-0" aria-hidden="true">
      <circle cx="19" cy="19" r={R} fill="none" stroke="#ffffff14" strokeWidth="3" />
      {status === "active" && <circle cx="19" cy="19" r={R} fill="none" stroke={col} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${C * share} ${C}`} transform="rotate(-90 19 19)" />}
      {status === "paid" && <circle cx="19" cy="19" r={R} fill="none" stroke={col} strokeWidth="3" />}
      <path d="M19 11.5l5.5 2.2v4.4c0 3.6-2.4 6.3-5.5 7.4-3.1-1.1-5.5-3.8-5.5-7.4v-4.4z" fill="none" stroke={col} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

/** One policy's proof: the chart from the buy through the hour, with the buy, the line it
 *  pays at and the moment it touched it, and the move to the main wallet. */
function ClaimSheet({ cover, onClose, onMoved }: { cover: ShieldCover; onClose: () => void; onMoved: () => void }) {
  const [p, setP] = useState<ClaimProof | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState(cover.moved_at != null);
  useEffect(() => {
    claimProof(cover.id)
      .then(setP)
      .catch((e) => setErr(e instanceof Error ? e.message.slice(0, 120) : "Proof not available"));
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [cover.id, onClose]);
  const c = p?.cover ?? cover;
  const trigger = Number(c.trigger_x);
  const fell = c.low_x == null ? null : Math.max(0, 1 - Number(c.low_x));
  const waiting = c.status === "paid" && !moved;
  const move = async () => {
    setBusy(true);
    try {
      const r = await moveClaims(c.id);
      setMoved(true);
      pushToast({ tone: "good", title: "Moved to your main wallet", body: money(r.moved_usd) });
      onMoved();
    } catch (e) {
      pushToast({ tone: "bad", title: "Not moved", body: e instanceof Error ? e.message.slice(0, 140) : "Try again" });
    } finally {
      setBusy(false);
    }
  };
  const verdict =
    c.status === "paid"
      ? `Verified: it fell ${pct(fell, 0)} within the hour, past the ${Math.round((1 - trigger) * 100)}% line`
      : c.status === "active"
        ? "Covering: pays the moment the price touches the line"
        : c.status === "expired"
          ? "The hour ended without a rug. Your coin held"
          : "The demo account was reset, so this policy ended";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={`Policy ${c.id}`} onClick={onClose}>
      <div className="w-full max-w-2xl rounded-t-2xl border border-border bg-surface p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs text-muted">Policy #{c.id}</p>
            <p className="mt-0.5 text-lg text-text">
              <Link href={`/token/${c.mint}`} className="hover:text-emerald">
                {c.symbol || c.mint.slice(0, 6)}
              </Link>
            </p>
            <p className={`mt-1 text-sm ${c.status === "paid" ? "text-emerald" : "text-text-2"}`}>{verdict}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-text">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-border bg-bg p-3">
          {err ? <p className="py-10 text-center text-xs text-muted">{err}</p> : !p ? <p className="py-10 text-center text-xs text-muted">Loading the chart</p> : <ProofChart p={p} trigger={trigger} />}
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-3">
          <Fact k="Bought (UTC)" v={utc(tsOf(c.bought_at))} />
          <Fact k="Covered" v={money(Number(c.cover_usd))} />
          <Fact k="Premium" v={money(Number(c.premium_usd))} />
          <Fact k="Kixo AI crash chance" v={pct(Number(c.chance), 1)} />
          <Fact k="Lowest in the hour" v={fell == null ? "–" : `−${pct(fell, 0)}`} tone={fell != null && fell >= 1 - trigger ? "text-negative" : undefined} />
          <Fact k={c.status === "paid" ? "Paid" : "Pays"} v={money(Number(c.payout_usd ?? Number(c.cover_usd) * Number(c.payout_rate)))} tone={c.status === "paid" ? "text-emerald" : undefined} />
        </dl>

        {c.status === "paid" && (
          <button
            type="button"
            disabled={!waiting || busy}
            onClick={move}
            className="mt-5 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-text text-sm font-medium text-bg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy && <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />}
            {waiting ? `Move ${money(Number(c.payout_usd))} to main wallet` : "Moved to your main wallet"}
          </button>
        )}
      </div>
    </div>
  );
}

function Fact({ k, v, tone }: { k: string; v: string; tone?: string }) {
  return (
    <div>
      <dt className="text-muted">{k}</dt>
      <dd className={`mt-0.5 font-mono tabular-nums ${tone ?? "text-text"}`}>{v}</dd>
    </div>
  );
}

/** The policy's hour as candles, priced against the buy (1 = the buy's price). */
function ProofChart({ p, trigger }: { p: ClaimProof; trigger: number }) {
  const rows = p.chart;
  if (!p.chart_kept) return <p className="py-10 text-center text-xs text-muted">The chart of this coin is no longer kept; the recorded lowest price stands below</p>;
  if (!rows.some((r) => r[0] > p.from)) return <p className="py-10 text-center text-xs text-muted">No trades on this coin since your buy yet. The chart fills as it trades</p>;
  const W = 640;
  const H = 220;
  const pad = { l: 8, r: 70, t: 12, b: 22 };
  const t0 = Math.min(rows[0][0], p.from);
  const t1 = Math.max(rows[rows.length - 1][0], p.from + 60);
  const hi = Math.max(1.1, ...rows.map((r) => r[2]));
  const lo = Math.max(0.0001, Math.min(trigger * 0.8, ...rows.map((r) => r[3])));
  // Log scale: a fall to 30% and a rise to 3x read the same distance.
  const y = (v: number) => pad.t + ((Math.log(hi) - Math.log(Math.max(v, lo))) / (Math.log(hi) - Math.log(lo))) * (H - pad.t - pad.b);
  const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
  const cw = Math.max(1.5, Math.min(8, ((W - pad.l - pad.r) / rows.length) * 0.6));
  const hit = p.cover.low_at ?? rows.find((r) => r[3] <= trigger)?.[0] ?? null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="The coin's price through the policy's hour">
      <line x1={pad.l} x2={W - pad.r} y1={y(1)} y2={y(1)} stroke="#ffffff40" strokeDasharray="4 4" />
      <text x={W - pad.r + 6} y={y(1) + 4} fill="#a3a8a4" fontSize="11">
        Your buy
      </text>
      <line x1={pad.l} x2={W - pad.r} y1={y(trigger)} y2={y(trigger)} stroke={RED} strokeOpacity="0.7" strokeDasharray="4 4" />
      <text x={W - pad.r + 6} y={y(trigger) + 4} fill={RED} fontSize="11">
        Pays here
      </text>
      <line x1={x(p.from)} x2={x(p.from)} y1={pad.t} y2={H - pad.b} stroke="#ffffff20" />
      {rows.map(([t, o, h, l, c]) => {
        const col = c >= o ? GREEN : RED;
        return (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="1" />
            <rect x={x(t) - cw / 2} y={Math.min(y(o), y(c))} width={cw} height={Math.max(1, Math.abs(y(o) - y(c)))} fill={col} />
          </g>
        );
      })}
      {hit != null && (
        <g>
          <circle cx={x(hit)} cy={y(trigger)} r="5" fill="none" stroke={RED} strokeWidth="2" />
          <text x={Math.min(x(hit) + 8, W - pad.r - 80)} y={y(trigger) - 8} fill={RED} fontSize="11">
            Paid {utc(hit)} UTC
          </text>
        </g>
      )}
      <text x={x(p.from)} y={H - 6} fill="#7b807c" fontSize="11" textAnchor="middle">
        {utc(p.from)}
      </text>
      <text x={W - pad.r} y={H - 6} fill="#7b807c" fontSize="11" textAnchor="end">
        {utc(Math.min(p.ends, t1))}
      </text>
    </svg>
  );
}

function Steps({ payout, fall }: { payout: number; fall: number }) {
  const steps = [
    { n: "1", t: "Buy a coin Kixo AI just read", b: "Every new coin gets its read at two minutes. For the next three minutes, a calm coin can be insured" },
    { n: "2", t: "Tick Insure this buy", b: "The premium follows the AI's crash chance, usually cents on $50. Auto-insure does it on every buy, the Instant tab included" },
    { n: "3", t: "If it rugs, you are paid at once", b: `A fall of ${fall}% within the hour puts ${payout}% of your buy in your Insurance wallet. Check the proof, then move it to your main wallet` },
  ];
  return (
    <div>
      <h2 className="text-sm text-text">How it works</h2>
      <ol className="mt-3 grid gap-3 md:grid-cols-3">
        {steps.map((s) => (
          <li key={s.n} className="rounded-xl border border-border px-4 py-4">
            <span className="font-mono text-xs text-emerald">{s.n}</span>
            <p className="mt-2 text-sm text-text">{s.t}</p>
            <p className="mt-1 text-xs leading-5 text-text-2">{s.b}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Refused({ s }: { s: ShieldStats }) {
  return (
    <section>
      <h2 className="text-sm text-text">Refused, then crashed</h2>
      <p className="mt-0.5 text-xs text-muted">Coins Kixo AI would not insure, and how far they fell within the hour</p>
      <table className="mt-3 w-full text-xs tabular-nums">
        <thead>
          <tr className="border-b border-border text-left text-muted">
            <th className="py-2 font-normal">Coin</th>
            <th className="py-2 text-right font-normal">Read at (UTC)</th>
            <th className="py-2 text-right font-normal">Crash chance</th>
            <th className="py-2 text-right font-normal">Fell</th>
          </tr>
        </thead>
        <tbody>
          {s.refused_crashed.map((c) => (
            <tr key={c.mint} className="border-b border-border/60">
              <td className="py-2">
                <Link href={`/token/${c.mint}`} className="text-text hover:text-emerald">
                  {c.symbol || `${c.mint.slice(0, 4)}…`}
                </Link>
              </td>
              <td className="py-2 text-right font-mono text-text-2">{utc(c.at)}</td>
              <td className="py-2 text-right font-mono text-text-2">{pct(c.chance, 0)}</td>
              <td className="py-2 text-right font-mono text-negative">−{pct(1 - c.low_x, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The demo pool and the test before launch. */
function Proof({ s }: { s: ShieldStats | null }) {
  const pool = s?.pool;
  return (
    <div className="grid gap-6 border-t border-border pt-6 md:grid-cols-2">
      <div>
        <h2 className="text-sm text-text">Tested before launch</h2>
        <p className="mt-2 text-xs leading-5 text-text-2">
          On 458,539 past coins, each priced by a model that had never seen it: insurance was offered on 80% of coins at 1.05% on average, paid out on 0.57% of policies, and claims came to 38% of premiums. It paid for itself in every period of the test, including a week when crashes jumped eightfold, because the price follows the last 24 hours of real crashes and pauses when the AI is off
        </p>
      </div>
      {pool && (
        <dl className="grid grid-cols-2 gap-3 self-start">
          <Stat k="Policies on demo" v={pool.covers.toLocaleString()} />
          <Stat k="Covering now" v={pool.active.toLocaleString()} />
          <Stat k="Premiums" v={money(pool.premiums_usd)} />
          <Stat k="Paid out" v={money(pool.payouts_usd)} />
        </dl>
      )}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-xl border border-border px-3 py-2.5">
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="mt-0.5 font-mono text-base tabular-nums text-text">{v}</dd>
    </div>
  );
}

const since = (iso: string) => {
  const t = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return t < 60 ? "just now" : t < 3600 ? `${Math.floor(t / 60)}m ago` : t < 86400 ? `${Math.floor(t / 3600)}h ago` : `${Math.floor(t / 86400)}d ago`;
};

/** Live policies: who on Kixo insured what, and how each ended (public names only). */
function Feed() {
  const [items, setItems] = useState<FeedItem[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      shieldFeed()
        .then((r) => alive && setItems(r.items))
        .catch(() => alive && setItems((x) => x ?? []));
    load();
    const t = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return (
    <section>
      <div className="flex items-baseline justify-between">
        <h2 className="flex items-center gap-2 text-sm text-text">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald" aria-hidden="true" />
          Live policies
        </h2>
        <p className="text-xs text-muted">Demo money · names shown for public profiles</p>
      </div>
      {items == null ? (
        <p className="mt-3 text-xs text-muted">Loading</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-text-2">No policies yet</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-xs tabular-nums">
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th className="py-2 font-normal">Trader</th>
                <th className="py-2 font-normal">Coin</th>
                <th className="py-2 text-right font-normal">Covered</th>
                <th className="py-2 text-right font-normal">Premium</th>
                <th className="py-2 text-right font-normal">Result</th>
                <th className="py-2 text-right font-normal">When</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.id} className="border-b border-border/60">
                  <td className="py-2">
                    {x.handle ? (
                      <Link href={`/u/${x.handle}`} className="flex items-center gap-2 text-text hover:text-emerald">
                        <TraderAvatar handle={x.handle} src={x.avatar} size={22} />@{x.handle}
                      </Link>
                    ) : (
                      <span className="text-text-2">A trader</span>
                    )}
                  </td>
                  <td className="py-2">
                    <Link href={`/token/${x.mint}`} className="text-text hover:text-emerald">
                      {x.symbol || `${x.mint.slice(0, 4)}…`}
                    </Link>
                  </td>
                  <td className="py-2 text-right font-mono text-text-2">{money(Number(x.cover_usd))}</td>
                  <td className="py-2 text-right font-mono text-text-2">{money(Number(x.premium_usd))}</td>
                  <td className="py-2 text-right">
                    {x.status === "active" ? (
                      <span className="text-text-2">Covering</span>
                    ) : x.status === "paid" ? (
                      <span className="text-emerald">Paid {money(Number(x.payout_usd ?? 0))}</span>
                    ) : (
                      <span className="text-muted">Ended, no rug</span>
                    )}
                  </td>
                  <td className="py-2 text-right text-muted">{since(x.bought_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
