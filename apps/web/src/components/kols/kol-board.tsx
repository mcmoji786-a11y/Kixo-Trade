"use client";
/* KOL Tracker page: the KOLs (named, with their X accounts) and their trades live. A KOL
   can be added to Wallet Monitor for alerts by Email, Telegram or Discord. */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bell, BellOff, ExternalLink, Search } from "lucide-react";
import { GATEWAY_WS, type TradeRow } from "@/lib/gateway";
import { getKols, xUrl, type Kol, type KolName } from "@/lib/kols";
import { tokenHref } from "@/lib/open-token";
import { useMonitor } from "@/lib/prefs";
import { TokenLogo } from "@/components/token/token-bits";
import { formatAge, useNow } from "@/components/radar/use-radar-feed";
import { getFeed, getLeaders, timeAgo, type Leader, type SocialTrade } from "@/lib/social";
import { TraderAvatar } from "@/components/social/social-bits";
import { CopyTrader } from "@/components/social/trader-view";
import { CopyButton } from "@/components/smart/copy-trading";

type Row = { key: string; mint: string; symbol: string | null; image: string | null; trade: TradeRow; usd: number | null; kol: KolName | null };

export function KolBoard() {
  const [kols, setKols] = useState<Kol[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<string | null>(null);
  // Well-known traders on X, or Kixo's own traders (demo account, public profiles).
  const [who, setWho] = useState<"x" | "kixo">("x");
  const rows = useKolTrades();
  const now = useNow();
  const monitor = useMonitor();

  useEffect(() => {
    let alive = true;
    const load = () =>
      getKols()
        .then((k) => alive && (setKols(k), setErr(null)))
        .catch((e) => alive && setErr(e instanceof Error ? e.message : "Could not load"));
    void load();
    const id = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const list = useMemo(
    () => (kols ?? []).filter((k) => !q || `${k.name} ${k.x}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => (b.last_trade ?? 0) - (a.last_trade ?? 0)),
    [kols, q],
  );
  const shown = only ? rows.filter((r) => r.trade.wallet === only) : rows;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-text-2">{who === "x" ? "Well-known traders, named with their X accounts, and every trade they make on new Solana coins. The bell sends their trades to your alerts; Copy follows their buys and sells" : "Kixo's own traders, ranked by what they made on the demo account this week. Copy one and their new buys and sells are made on your demo account too"}</p>
        <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Who">
          {(
            [
              ["x", "KOLs on X"],
              ["kixo", "Kixo traders"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={who === k} onClick={() => setWho(k)} className={`h-8 rounded-md px-3 text-sm transition-colors ${who === k ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <section className="flex max-h-180 flex-col rounded-2xl border border-border bg-surface">
          {who === "kixo" ? (
            <KixoTraders />
          ) : (
          <>
          <label className="flex h-11 items-center gap-2 border-b border-border px-3">
            <Search size={14} strokeWidth={1.5} className="text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search KOLs" aria-label="Search KOLs" className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted" />
          </label>
          {err ? (
            <p className="px-4 py-8 text-sm text-muted">{err}</p>
          ) : !kols ? (
            <p className="px-4 py-8 text-sm text-muted">Loading</p>
          ) : kols.length === 0 ? (
            <p className="px-4 py-8 text-sm leading-6 text-text-2">No KOLs listed yet. Kixo adds well-known traders here once their wallets are confirmed</p>
          ) : (
            <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
              {list.map((k) => {
                const watched = monitor.has(k.address);
                return (
                  <li key={k.address} className={`flex items-center gap-3 px-3 py-2.5 ${only === k.address ? "bg-surface-2" : ""}`}>
                    <button type="button" onClick={() => setOnly(only === k.address ? null : k.address)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-pressed={only === k.address}>
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-3 text-xs text-text-2">{k.name.slice(0, 1).toUpperCase()}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-text">{k.name}</span>
                        <span className="block truncate font-mono text-[11px] text-muted">
                          {k.buys_24h} buys · {k.sells_24h} sells · {k.last_trade && now ? `${formatAge(now / 1000 - k.last_trade)} ago` : "quiet today"}
                        </span>
                      </span>
                    </button>
                    {k.x && (
                      <a href={xUrl(k.x)} target="_blank" rel="noopener noreferrer" aria-label={`@${k.x} on X`} className="text-muted hover:text-text">
                        <ExternalLink size={13} strokeWidth={1.5} />
                      </a>
                    )}
                    <CopyButton leader={{ wallet: k.address, coins: 0, win_rate: 0, realized_sol: 0, copy_coins: 0, copy_return_pct: null }} label={k.name} />
                    <button
                      type="button"
                      onClick={() => (watched ? monitor.remove(k.address) : monitor.add(k.address, k.name))}
                      title={watched ? "Stop alerts for this KOL" : "Alert me when this KOL trades (Wallet Monitor)"}
                      aria-label={watched ? "Stop alerts" : "Alert me"}
                      className={`flex h-7 w-7 items-center justify-center rounded-md border ${watched ? "border-emerald/40 text-emerald" : "border-border text-text-2 hover:text-text"}`}
                    >
                      {watched ? <BellOff size={12} strokeWidth={1.5} /> : <Bell size={12} strokeWidth={1.5} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          </>
          )}
        </section>

        <section className="rounded-2xl border border-border bg-surface">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="text-sm text-text">{who === "kixo" ? "Kixo traders, live" : only ? `Trades by ${kols?.find((k) => k.address === only)?.name ?? "this KOL"}` : "Live KOL trades"}</p>
            {who === "x" && only && (
              <button type="button" onClick={() => setOnly(null)} className="text-xs text-text-2 hover:text-text">
                Show all
              </button>
            )}
          </div>
          {who === "kixo" ? (
            <KixoTrades />
          ) : shown.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-muted">{kols?.length ? "No KOL trades in the last while. New ones appear here the moment they confirm" : "Trades appear here once KOLs are listed"}</p>
          ) : (
            <ul className="max-h-168 divide-y divide-border overflow-y-auto">
              {shown.map((r) => (
                <li key={r.key} className="row-in flex min-h-12 items-center gap-3 px-4 py-2 text-sm">
                  <span className="w-28 shrink-0 truncate text-text">{r.kol?.name ?? "KOL"}</span>
                  <span className={`w-9 shrink-0 text-xs ${r.trade.is_buy ? "text-positive" : "text-negative"}`}>{r.trade.is_buy ? "Buy" : "Sell"}</span>
                  <Link href={tokenHref(r.mint)} className="flex min-w-0 flex-1 items-center gap-2 hover:underline">
                    <TokenLogo src={r.image} symbol={r.symbol ?? "?"} size={22} />
                    <span className="truncate text-text">{r.symbol ?? `${r.mint.slice(0, 4)}…`}</span>
                  </Link>
                  <span className="w-24 text-right font-mono text-xs text-text">
                    {r.trade.sol.toFixed(2)} SOL
                    {r.usd != null && <span className="block text-[11px] text-muted">${r.usd >= 1000 ? `${(r.usd / 1000).toFixed(1)}K` : r.usd.toFixed(0)}</span>}
                  </span>
                  <span className="w-10 text-right font-mono text-xs text-muted">{now ? formatAge(now / 1000 - r.trade.ts) : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}

/** The KOLs' trades: recent ones first, then each new one (gateway /ws/kols). */
function useKolTrades() {
  const [rows, setRows] = useState<Row[]>([]);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let stop = false;
    const toRow = (m: { mint: string; symbol: string | null; image: string | null; trade: TradeRow; sol_usd: number | null; kol: KolName | null }): Row => ({
      key: m.trade.signature + m.trade.wallet,
      mint: m.mint,
      symbol: m.symbol,
      image: m.image,
      trade: m.trade,
      usd: m.sol_usd ? m.trade.sol * m.sol_usd : null,
      kol: m.kol,
    });
    const open = () => {
      ws = new WebSocket(`${GATEWAY_WS}/ws/kols`);
      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data);
          if (m.type === "history") setRows((m.trades as Parameters<typeof toRow>[0][]).map(toRow).sort((a, b) => b.trade.ts - a.trade.ts).slice(0, 200));
          else if (m.type === "trade") setRows((cur) => [toRow(m), ...cur.filter((r) => r.key !== m.trade.signature + m.trade.wallet)].slice(0, 200));
        } catch {}
      };
      ws.onclose = () => {
        if (!stop) retry.current = setTimeout(open, 5_000);
      };
    };
    open();
    return () => {
      stop = true;
      clearTimeout(retry.current);
      ws?.close();
    };
  }, []);
  return rows;
}

/** Kixo's own traders: the best of the last 7 days on the demo account, to follow and copy. */
function KixoTraders() {
  const [rows, setRows] = useState<Leader[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    let alive = true;
    const load = () =>
      getLeaders("7d")
        .then(async (r) => (r.leaders.length ? r : getLeaders("all")))
        .then((r) => alive && setRows(r.leaders))
        .catch(() => alive && setRows([]));
    void load();
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  const list = (rows ?? []).filter((l) => !q || `${l.display_name} ${l.handle}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <label className="flex h-11 items-center gap-2 border-b border-border px-3">
        <Search size={14} strokeWidth={1.5} className="text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Kixo traders" aria-label="Search Kixo traders" className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted" />
      </label>
      {!rows ? (
        <p className="px-4 py-8 text-sm text-muted">Loading</p>
      ) : list.length === 0 ? (
        <p className="px-4 py-8 text-sm leading-6 text-text-2">No Kixo traders ranked yet. Traders show here once they close demo trades with a public profile</p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
          {list.map((l) => (
            <li key={l.handle} className="flex items-center gap-3 px-3 py-2.5">
              <Link href={`/u/${l.handle}`} className="flex min-w-0 flex-1 items-center gap-3">
                <TraderAvatar handle={l.handle} src={l.avatar_url} size={32} />
                <span className="min-w-0">
                  <span className="block truncate text-sm text-text">{l.display_name || l.handle}</span>
                  <span className="block truncate font-mono text-[11px] text-muted">
                    <span className={(l.realized_usd ?? 0) >= 0 ? "text-positive" : "text-negative"}>{l.realized_usd == null ? "hidden" : `${l.realized_usd >= 0 ? "+" : "−"}$${Math.abs(l.realized_usd).toFixed(0)}`}</span> · {Math.round(l.win_rate)}% won · {l.trades} trades
                  </span>
                </span>
              </Link>
              <CopyTrader handle={l.handle} compact />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Kixo traders' demo trades as they happen (the public community feed). */
function KixoTrades() {
  const [items, setItems] = useState<SocialTrade[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      getFeed("everyone")
        .then((r) => alive && setItems(r.items))
        .catch(() => alive && setItems((cur) => cur ?? []));
    void load();
    const id = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  if (!items) return <p className="px-6 py-12 text-center text-sm text-muted">Loading</p>;
  if (!items.length) return <p className="px-6 py-12 text-center text-sm text-muted">No trades by Kixo traders yet</p>;
  return (
    <ul className="max-h-168 divide-y divide-border overflow-y-auto">
      {items.slice(0, 80).map((t) => (
        <li key={t.id} className="row-in flex min-h-12 items-center gap-3 px-4 py-2 text-sm">
          <Link href={t.handle ? `/u/${t.handle}` : "#"} className="flex w-32 shrink-0 items-center gap-2 truncate text-text hover:text-cyan">
            {t.handle && <TraderAvatar handle={t.handle} src={t.avatar_url} size={20} />}
            <span className="truncate">{t.display_name || t.handle || "Trader"}</span>
          </Link>
          <span className={`w-9 shrink-0 text-xs ${t.side === "buy" ? "text-positive" : "text-negative"}`}>{t.side === "buy" ? "Buy" : "Sell"}</span>
          <Link href={tokenHref(t.mint)} className="min-w-0 flex-1 truncate text-text hover:underline">
            {t.symbol || `${t.mint.slice(0, 4)}…`}
          </Link>
          <span className="w-24 text-right font-mono text-xs text-text">
            {t.usd != null ? `$${t.usd.toFixed(t.usd >= 100 ? 0 : 2)}` : "—"}
            {t.side === "sell" && t.realized_pct != null && <span className={`block text-[11px] ${t.realized_pct >= 0 ? "text-positive" : "text-negative"}`}>{`${t.realized_pct >= 0 ? "+" : ""}${t.realized_pct.toFixed(0)}%`}</span>}
          </span>
          <span className="w-12 text-right font-mono text-xs text-muted">{timeAgo(t.ts)}</span>
        </li>
      ))}
    </ul>
  );
}
