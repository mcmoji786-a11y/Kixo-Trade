"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useAccount } from "@/lib/account";
import { myCovers, shieldStats, type ShieldCover, type ShieldStats } from "@/lib/shield";

const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const pct = (v: number | null | undefined, d = 1) => (v == null ? "–" : `${(v * 100).toFixed(d)}%`);
const time = (s: number) => new Date(s * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** Kixo Shield: how the cover works, its live record against what really happened, the
 *  coins it refused that then crashed, the demo pool and the user's own covers. */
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
    <section className="flex flex-col gap-6">
      <div>
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-medium text-text">Kixo Shield</h1>
          <span className="rounded-md border border-warning/30 px-2 py-0.5 text-xs text-warning">Demo</span>
          {s && <Status s={s} />}
        </div>
        <p className="mt-1 max-w-2xl text-sm text-text-2">
          Rug cover for new coins, priced by Kixo AI. Add it to a buy and get {payout}% back if the coin falls {fall}% within the hour. Calm coins cost little to cover, and coins the AI expects to crash get no cover at all
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <Fact k="Pays" v={`${payout}% back`} sub={`if the price falls ${fall}% from your buy within the hour, paid the moment it happens`} />
        <Fact k="Costs" v="Kixo AI's crash chance" sub={`× ${payout}% × ${d ? (1 + d.load).toFixed(1) : "1.5"}, adjusted every hour to the last ${d?.look_h ?? 24} hours of real crashes`} />
        <Fact k="Sold" v="3 minutes after the read" sub="Kixo AI reads a coin at 2 minutes; Shield is sold in the 3 minutes after, while the read is fresh" />
      </div>

      {err && !s && <p className="text-sm text-muted">The Shield record is not available right now</p>}
      {s && <Record s={s} />}
      {s && s.refused_crashed.length > 0 && <Refused s={s} />}
      {s?.pool && <Pool p={s.pool} />}
      <Mine />

      <p className="max-w-2xl text-xs leading-5 text-muted">
        Tested before launch on 458,539 past coins, each priced by a model that had never seen it: Shield was offered on 82% of coins at 1.43% on average, paid out on 0.91% of covers, and claims came to 45% of premiums. It paid for itself in every period of the test, including a week when crashes jumped eightfold. Demo only: no real money is covered
      </p>
    </section>
  );
}

function Status({ s }: { s: ShieldStats }) {
  if (!s.on) return <span className="text-xs text-muted">Off</span>;
  if (s.paused) return <span className="text-xs text-warning">Paused: coins are crashing more than Kixo AI expected</span>;
  return (
    <span className="flex items-center gap-1.5 text-xs text-text-2">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald" aria-hidden="true" />
      Live
    </span>
  );
}

function Fact({ k, v, sub }: { k: string; v: string; sub: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <p className="text-xs text-muted">{k}</p>
      <p className="mt-1 text-sm text-text">{v}</p>
      <p className="mt-1 text-xs leading-5 text-text-2">{sub}</p>
    </div>
  );
}

/** The record: covered coins against refused ones, over the last 48 hours. */
function Record({ s }: { s: ShieldStats }) {
  const r = s.record;
  const covered = r.offered;
  const per100 = covered.coins > 0 ? { prem: (covered.premiums / covered.coins) * 100, paid: (covered.payouts / covered.coins) * 100 } : null;
  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <p className="flex items-center gap-2 text-sm text-text">
        <ShieldCheck size={16} strokeWidth={1.5} className="text-emerald" />
        Live record, last {s.window_h} hours
      </p>
      <p className="mt-1 text-xs text-muted">Every coin Kixo AI read at 2 minutes, and what it did in the hour after. Crashed means it fell {s.design ? Math.round((1 - s.design.trigger) * 100) : 70}% or more</p>
      {r.scored === 0 ? (
        <p className="mt-4 text-sm text-text-2">The record starts filling an hour after Shield went live</p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Side label="Shield offered" coins={covered.coins} crashed={covered.crashed} good />
            <Side label="Shield refused: too likely to crash" coins={r.too_risky.coins} crashed={r.too_risky.crashed} />
          </div>
          {per100 && (
            <p className="mt-3 text-xs leading-5 text-text-2">
              If every offered coin had been covered for $100: premiums <span className="font-mono tabular-nums text-text">{money(per100.prem)}</span>, payouts{" "}
              <span className="font-mono tabular-nums text-text">{money(per100.paid)}</span> a coin on average
              {covered.loss_ratio != null && <> · claims came to <span className="font-mono tabular-nums text-text">{pct(covered.loss_ratio, 0)}</span> of premiums</>}
              {r.paused.coins > 0 && <> · {r.paused.coins.toLocaleString()} coins came while Shield was paused</>}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Side({ label, coins, crashed, good }: { label: string; coins: number; crashed: number | null; good?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-bg px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 font-mono text-2xl tabular-nums ${good ? "text-emerald" : "text-negative"}`}>{pct(crashed)}</p>
      <p className="text-xs text-text-2">
        crashed, of <span className="font-mono tabular-nums">{coins.toLocaleString()}</span> coins
      </p>
    </div>
  );
}

function Refused({ s }: { s: ShieldStats }) {
  return (
    <section>
      <h2 className="text-sm text-text">Refused, then crashed</h2>
      <p className="mt-0.5 text-xs text-muted">Coins Shield would not cover because Kixo AI expected them to crash, and how far they fell within the hour</p>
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
              <td className="py-2 text-right font-mono text-text-2">{time(c.at)}</td>
              <td className="py-2 text-right font-mono text-text-2">{pct(c.chance, 0)}</td>
              <td className="py-2 text-right font-mono text-negative">−{pct(1 - c.low_x, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Pool({ p }: { p: NonNullable<ShieldStats["pool"]> }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <p className="text-sm text-text">Demo pool</p>
      <p className="mt-0.5 text-xs text-muted">Every cover traders bought on their demo accounts</p>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat k="Covers" v={p.covers.toLocaleString()} sub={`${p.active} running now`} />
        <Stat k="Paid out" v={p.paid.toLocaleString()} sub="covers" />
        <Stat k="Premiums" v={money(p.premiums_usd)} />
        <Stat k="Payouts" v={money(p.payouts_usd)} />
      </dl>
    </section>
  );
}

function Stat({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-border bg-bg px-3 py-2.5">
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="mt-0.5 font-mono text-base tabular-nums text-text">{v}</dd>
      {sub && <dd className="text-[11px] text-muted">{sub}</dd>}
    </div>
  );
}

const STATUS: Record<ShieldCover["status"], { label: string; tone: string }> = {
  active: { label: "Covering", tone: "text-emerald" },
  paid: { label: "Paid", tone: "text-emerald" },
  expired: { label: "Ended, no rug", tone: "text-text-2" },
  void: { label: "Account reset", tone: "text-muted" },
};

function Mine() {
  const auth = useAccount();
  const [rows, setRows] = useState<ShieldCover[] | null>(null);
  const signedIn = auth.status === "signed-in";
  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    const load = () => myCovers().then((v) => alive && setRows(v)).catch(() => alive && setRows([]));
    load();
    const t = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [signedIn]);
  if (!signedIn) return null;
  return (
    <section>
      <h2 className="text-sm text-text">Your covers</h2>
      {rows == null ? (
        <p className="mt-2 text-xs text-muted">Loading</p>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-xs text-text-2">None yet. On a coin Kixo AI has just read, tick Kixo Shield under the buy amount</p>
      ) : (
        <table className="mt-3 w-full text-xs tabular-nums">
          <thead>
            <tr className="border-b border-border text-left text-muted">
              <th className="py-2 font-normal">Coin</th>
              <th className="py-2 text-right font-normal">Covered</th>
              <th className="py-2 text-right font-normal">Premium</th>
              <th className="py-2 text-right font-normal">Lowest</th>
              <th className="py-2 text-right font-normal">Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const st = STATUS[c.status];
              return (
                <tr key={c.id} className="border-b border-border/60">
                  <td className="py-2">
                    <Link href={`/token/${c.mint}`} className="text-text hover:text-emerald">
                      {c.symbol || `${c.mint.slice(0, 4)}…`}
                    </Link>
                  </td>
                  <td className="py-2 text-right font-mono text-text-2">{money(Number(c.cover_usd))}</td>
                  <td className="py-2 text-right font-mono text-text-2">{money(Number(c.premium_usd))}</td>
                  <td className="py-2 text-right font-mono text-text-2">{c.low_x == null ? "–" : Number(c.low_x) >= 1 ? "0%" : `−${pct(1 - Number(c.low_x), 0)}`}</td>
                  <td className={`py-2 text-right ${st.tone}`}>
                    {st.label}
                    {c.status === "paid" && c.payout_usd != null && <span className="font-mono"> {money(Number(c.payout_usd))}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
