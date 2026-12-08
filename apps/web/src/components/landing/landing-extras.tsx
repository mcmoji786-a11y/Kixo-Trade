"use client";
/* Landing: the numbers band and the Kixo Insurance section. Numbers come from the gateway where they
   can; the fee and the demo balance are product facts. */
import { useEffect, useState } from "react";
import { GATEWAY_HTTP } from "@/lib/gateway";
import { TradeNowButton } from "@/components/account/auth-gate";
import { buttonClass } from "@/components/ui/button";
import { Reveal } from "./reveal";

type Overview = { model?: { coins?: number } | null; track?: { high_dump?: { coins: number; dumped: number } } | null };

function useOverview() {
  const [o, setO] = useState<Overview | null>(null);
  useEffect(() => {
    fetch(`${GATEWAY_HTTP}/ai/overview`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(setO)
      .catch(() => setO(null));
  }, []);
  return o;
}

export function NumbersBand() {
  const o = useOverview();
  const trained = o?.model?.coins ?? 487_368;
  const danger = o?.track?.high_dump && o.track.high_dump.coins >= 20 ? o.track.high_dump.dumped : null;
  const items = [
    { k: "Launches Kixo AI trained on", to: trained, f: (v: number) => Math.round(v).toLocaleString("en-US") },
    ...(danger != null ? [{ k: "Danger calls that crashed, last 24 hours", to: danger * 100, f: (v: number) => `${Math.round(v)}%` }] : []),
    { k: "Fee per trade. Most terminals charge about 1%", to: 0.5, f: (v: number) => `${v.toFixed(1)}%` },
    { k: "Demo money to start, at live prices", to: 10_000, f: (v: number) => `$${Math.round(v).toLocaleString("en-US")}` },
  ];
  return (
    <section className="mx-auto max-w-300 px-4 py-20 md:px-8">
      <dl className={`grid grid-cols-2 gap-x-6 gap-y-10 ${items.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {items.map((it) => (
          <div key={it.k} className="border-t border-border pt-5">
            <dd className="font-mono text-3xl tabular-nums text-text md:text-4xl">
              {it.f(it.to)}
            </dd>
            <dt className="mt-2 text-sm text-text-2">{it.k}</dt>
          </div>
        ))}
      </dl>
    </section>
  );
}

type Stats = {
  design?: { payout: number; trigger: number } | null;
  record?: { offered: { coins: number; crashed: number | null }; too_risky: { coins: number; crashed: number | null } };
};

/** Kixo Insurance on the landing: the offer and its live record, insured coins against the
 *  ones Kixo AI refused (/shield/stats). Without the record yet, the offer alone. */
export function InsuranceBand() {
  const [st, setSt] = useState<Stats | null>(null);
  useEffect(() => {
    fetch(`${GATEWAY_HTTP}/shield/stats`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(setSt)
      .catch(() => setSt(null));
  }, []);
  const r = st?.record;
  const ready = !!r && r.offered.coins + r.too_risky.coins >= 50;
  const pct = (v: number | null | undefined) => (v == null ? "–" : `${(v * 100).toFixed(1)}%`);
  const row = (label: string, coins: number, crashed: number | null, good: boolean) => (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-4 gap-y-2">
      <p className="text-sm text-text">
        {label} <span className="font-mono text-xs text-muted">· {coins.toLocaleString("en-US")} coins</span>
      </p>
      <p className={`row-span-2 text-right font-mono text-3xl leading-none tabular-nums ${good ? "text-emerald" : "text-negative"}`}>{pct(crashed)}</p>
      <div className="h-2 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full rounded-full" style={{ width: `${Math.max(2, (crashed ?? 0) * 100)}%`, background: good ? "#2ee59d" : "#ff4d5e" }} />
      </div>
    </div>
  );
  return (
    <section className="border-b border-border">
      <div className="mx-auto grid max-w-300 gap-12 px-4 py-20 md:px-8 lg:grid-cols-2 lg:items-center">
        <Reveal>
          <p className="font-mono text-xs text-emerald">Kixo Insurance</p>
          <h2 className="mt-3 text-3xl font-medium leading-tight text-text md:text-4xl">Insure a new coin for cents. Get 70% back if it rugs</h2>
          <p className="mt-4 text-base leading-7 text-text-2">
            Kixo AI prices every new coin from its first two minutes. A calm coin costs cents to insure. If it falls 70% within the hour, 70% of your buy lands in your Insurance wallet, with the chart as proof. Coins the AI expects to crash get no cover at all. Demo money for now.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <TradeNowButton className={buttonClass("primary", "lg")}>Start on demo</TradeNowButton>
            <a href="/insurance" className={buttonClass("ghost", "lg")}>
              See the live record
            </a>
          </div>
        </Reveal>

        <Reveal delay={100}>
          <div className="rounded-2xl border border-border bg-surface p-6">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm text-text">Live record, last 48 hours</p>
              <p className="font-mono text-xs text-muted">crashed within the hour</p>
            </div>
            {ready && r ? (
              <div className="mt-6 flex flex-col gap-6">
                {row("Insured", r.offered.coins, r.offered.crashed, true)}
                {row("Refused by Kixo AI", r.too_risky.coins, r.too_risky.crashed, false)}
              </div>
            ) : (
              <p className="mt-6 text-sm text-text-2">Tested before launch on 458,539 past coins: insurance was offered on 80% of them, and paid out on 0.57% of policies</p>
            )}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
