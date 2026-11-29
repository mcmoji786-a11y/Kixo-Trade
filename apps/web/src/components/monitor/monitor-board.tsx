"use client";

import { WalletLink } from "@/components/tracker/wallet-tracker";
import { Fragment, useEffect, useState } from "react";
import { Activity as ActivityIcon, Bell, ChevronDown, Eye, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { tokenHref } from "@/lib/open-token";
import { formatAge } from "@/components/radar/use-radar-feed";
import { useCopies } from "@/lib/copy";
import { CopyButton, CopyTrades } from "@/components/smart/copy-trading";
import { Switch } from "@/components/sniper/sniper-menu";
import { AlertChannels } from "@/components/alerts/alert-channels";
import { GATEWAY_WS, sol, type TradeRow } from "@/lib/gateway";
import { MAX_MONITORED, useMonitor, type MonitoredWallet } from "@/lib/prefs";
import { useNow } from "@/components/radar/use-radar-feed";
import { Tick } from "@/components/token/tick";
import { WalletDot } from "./wallet-dot";
import { TradesToggle, WalletTradesPanel } from "./wallet-trades";

type Activity = { mint: string; symbol: string | null; trade: TradeRow };
const isAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const MAX_ROWS = 200;

/** Wallet Monitor: follow wallets, see their trades live, get alerts on big buys and
 *  sells, and copy any of them. Trades come from Kixo's own decoder (every coin it tracks). */
export function MonitorBoard() {
  const m = useMonitor();
  const now = useNow();
  const copies = useCopies();
  const wallets = m.prefs.wallets;
  const { activity, live, fresh } = useWalletActivity(wallets);
  const bought = activity.filter((a) => a.trade.is_buy).reduce((s, a) => s + a.trade.sol, 0);
  const sold = activity.filter((a) => !a.trade.is_buy).reduce((s, a) => s + a.trade.sol, 0);
  const copying = copies.filter((c) => c.status === "running").length;
  const label = (w: string) => wallets.find((x) => x.address === w)?.label || `${w.slice(0, 4)}…${w.slice(-4)}`;

  return (
    <section className="flex flex-col gap-4">
      <div className="rounded-2xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className={`grid size-11 place-items-center rounded-xl ${live ? "bg-emerald/12 text-emerald" : "bg-surface-3 text-text-2"}`}>
              <Eye size={22} strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-base font-medium text-text">Your wallets</p>
              <p className={`mt-0.5 flex items-center gap-1.5 text-xs ${live ? "text-emerald" : "text-muted"}`}>
                <span className={`size-1.5 rounded-full ${live ? "live-ring bg-emerald" : "bg-muted"}`} />
                {wallets.length === 0 ? "Add a wallet to start" : live ? "Live: buys and sells the moment they confirm" : "Connecting"}
              </p>
            </div>
          </div>
          <dl className="grid w-full grid-cols-3 gap-x-4 gap-y-3 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap sm:items-center sm:gap-x-8">
            <HeadStat label="Wallets" value={`${wallets.length}/${MAX_MONITORED}`} />
            <HeadStat label="Copying" value={String(copying)} tone={copying ? "text-emerald" : "text-text"} />
            <HeadStat label="Trades seen" value={activity.length.toLocaleString()} raw={activity.length} />
            <HeadStat label="Bought" value={sol(bought)} raw={bought} tone="text-positive" />
            <HeadStat label="Sold" value={sol(sold)} raw={sold} tone="text-negative" />
          </dl>
        </div>
        <AddWallet onAdd={m.add} count={wallets.length} />
      </div>

      <CopyTrades leaders={[]} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <WalletList wallets={wallets} update={m.update} remove={m.remove} activity={activity} now={now} fresh={fresh} />
        <aside className="flex flex-col gap-4">
          <ActivityFeed activity={activity} now={now} label={label} />
          <Delivery />
        </aside>
      </div>
    </section>
  );
}

function AddWallet({ onAdd, count }: { onAdd: (a: string, l?: string) => boolean; count: number }) {
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const a = address.trim();
    if (!isAddress(a)) return setError("That is not a Solana wallet address");
    if (count >= MAX_MONITORED) return setError(`Up to ${MAX_MONITORED} wallets`);
    if (!onAdd(a, label.trim())) return setError("Already monitored");
    setAddress("");
    setLabel("");
    setError(null);
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Paste a Solana wallet to follow" aria-label="Wallet address" spellCheck={false} className="h-9 min-w-64 flex-1 rounded-lg border border-border bg-bg px-3 font-mono text-sm text-text outline-none placeholder:font-sans placeholder:text-muted focus:border-emerald/50" />
      <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name (optional)" aria-label="Name" className="h-9 w-40 rounded-lg border border-border bg-bg px-3 text-sm text-text outline-none placeholder:text-muted focus:border-emerald/50" />
      <button type="submit" className="flex h-9 items-center gap-1.5 rounded-lg bg-emerald px-4 text-sm font-medium text-bg transition-opacity hover:opacity-90">
        <Plus size={14} strokeWidth={2} />
        Follow
      </button>
      <p className={`basis-full text-[11px] ${error ? "text-negative" : "text-muted"}`}>{error ?? `${count} of ${MAX_MONITORED}. You can also follow wallets from Smart Money and KOLs`}</p>
    </form>
  );
}

function WalletList({
  wallets,
  update,
  remove,
  activity,
  now,
  fresh,
}: {
  wallets: MonitoredWallet[];
  update: (a: string, p: Partial<MonitoredWallet>) => void;
  remove: (a: string) => void;
  activity: Activity[];
  now: number;
  fresh: Set<string>;
}) {
  // One wallet open at a time; its trades show under its row.
  const [open, setOpen] = useState<string | null>(null);
  const tradesOf = (w: string) => activity.filter((a) => a.trade.wallet === w);
  if (!wallets.length) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-8 py-14 text-center">
        <Eye size={20} strokeWidth={1.5} className="text-muted" />
        <p className="text-sm text-text">No wallets yet</p>
        <p className="max-w-sm text-xs text-muted">Paste a wallet above, or follow one from Smart Money or the KOLs tab. Its trades show here live, with alerts and one-click copy</p>
      </div>
    );
  }
  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="overflow-x-auto">
        <table className="w-full min-w-180 text-sm whitespace-nowrap">
          <thead>
            <tr className="h-9 border-b border-border text-left text-[11px] text-muted">
              <th className="pl-4 font-normal">Wallet</th>
              <th className="px-3 font-normal">Last trade</th>
              <th className="px-3 font-normal" title="Alert when this wallet buys at least this much">
                Alert on buys over
              </th>
              <th className="px-3 font-normal">Sells</th>
              <th className="pr-4" />
            </tr>
          </thead>
          <tbody>
            {wallets.map((w) => {
              const t = tradesOf(w.address);
              const last = t[0]?.trade.ts ?? null;
              const recent = last != null && now > 0 && now / 1000 - last < 120;
              return (
                <Fragment key={w.address}>
                  <tr className={`row-in h-14 border-b border-border hover:bg-surface-2 ${open === w.address ? "bg-surface-2" : ""}`}>
                    <td className="pl-4">
                      <span className="flex items-center gap-2.5">
                        <WalletDot address={w.address} size={26} />
                        <span className="flex flex-col">
                          <input value={w.label} onChange={(e) => update(w.address, { label: e.target.value })} placeholder="Add a name" aria-label="Wallet name" className="h-6 w-40 rounded border border-transparent bg-transparent px-1 text-sm text-text outline-none placeholder:text-muted hover:border-border focus:border-emerald/50" />
                          <span className="px-1">
                            <WalletLink address={w.address} />
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className={`px-3 font-mono text-xs ${recent ? "text-emerald" : "text-text-2"}`}>
                      {last != null && now ? (
                        <span className="flex items-center gap-1.5">
                          {recent && <span className="live-ring size-1.5 rounded-full bg-emerald" />}
                          {formatAge(now / 1000 - last)} ago
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3">
                      <span className="flex items-center gap-1.5 font-mono text-xs text-muted">
                        <input type="number" min={0} step={0.1} value={w.minBuySol} onChange={(e) => update(w.address, { minBuySol: Math.max(0, Number(e.target.value) || 0) })} aria-label="Minimum buy in SOL" className="h-8 w-20 rounded-md border border-border bg-bg px-2 text-sm text-text outline-none focus:border-emerald/50" />
                        SOL
                      </span>
                    </td>
                    <td className="px-3">
                      <Switch on={w.sells} onChange={() => update(w.address, { sells: !w.sells })} label="Alert on sells" />
                    </td>
                    <td className="pr-4">
                      <span className="flex items-center justify-end gap-1.5">
                        <CopyButton leader={{ wallet: w.address, coins: 0, win_rate: 0, realized_sol: 0, copy_coins: 0, copy_return_pct: null }} label={w.label || undefined} />
                        <TradesToggle open={open === w.address} count={t.length} onClick={() => setOpen((o) => (o === w.address ? null : w.address))} />
                        <button type="button" onClick={() => remove(w.address)} aria-label="Stop following" title="Stop following" className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-3 hover:text-negative">
                          <Trash2 size={14} strokeWidth={1.5} />
                        </button>
                      </span>
                    </td>
                  </tr>
                  {open === w.address && (
                    <tr className="border-b border-border">
                      <td colSpan={5} className="p-0">
                        <WalletTradesPanel trades={t} now={now} fresh={fresh} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Every trade of the followed wallets as it happens. */
function ActivityFeed({ activity, now, label }: { activity: Activity[]; now: number; label: (w: string) => string }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text">
          <ActivityIcon size={15} strokeWidth={1.75} className="text-text-2" />
          Live trades
        </h2>
        <span className="text-[11px] text-muted">{activity.length} seen</span>
      </div>
      {activity.length === 0 ? (
        <p className="px-4 py-10 text-center text-xs text-muted">Trades of the wallets you follow show here as they happen</p>
      ) : (
        <ul className="max-h-[460px] divide-y divide-border overflow-y-auto">
          {activity.slice(0, 60).map((a) => (
            <li key={a.trade.signature + a.trade.wallet} className="row-in flex items-center gap-2.5 px-4 py-2 text-xs">
              <span className={`w-9 shrink-0 rounded px-1 text-center font-medium ${a.trade.is_buy ? "bg-positive/12 text-positive" : "bg-negative/12 text-negative"}`}>{a.trade.is_buy ? "Buy" : "Sell"}</span>
              <Link href={tokenHref(a.mint)} className="min-w-0 flex-1 truncate text-text hover:text-cyan">
                {a.symbol || `${a.mint.slice(0, 4)}…`}
              </Link>
              <span className="font-mono text-text-2">{sol(a.trade.sol)}</span>
              <span className="flex max-w-24 items-center gap-1 truncate text-muted">
                <WalletDot address={a.trade.wallet} size={12} />
                {label(a.trade.wallet)}
              </span>
              <span className="w-9 shrink-0 text-right font-mono text-muted">{now ? formatAge(now / 1000 - a.trade.ts) : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Live trades of the monitored wallets (their alerts come from LiveNotifier). */
function useWalletActivity(wallets: MonitoredWallet[]) {
  const key = wallets
    .map((w) => w.address)
    .sort()
    .join(",");
  const [activity, setActivity] = useState<Activity[]>([]);
  const [live, setLive] = useState(false);
  // Signatures that arrived live (not history), so they animate in once.
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!key) return;
    const ws = new WebSocket(
      `${GATEWAY_WS}/ws/wallets?w=${encodeURIComponent(key)}`,
    );
    ws.onopen = () => setLive(true);
    ws.onclose = () => setLive(false);
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "history") setActivity(msg.trades);
      if (msg.type === "trade") {
        const a: Activity = {
          mint: msg.mint,
          symbol: msg.symbol,
          trade: msg.trade,
        };
        setActivity((cur) => [a, ...cur].slice(0, MAX_ROWS));
        setFresh((cur) => new Set([...cur, a.trade.signature].slice(-50)));
        // Alerts for these trades come from LiveNotifier, on every page.
      }
    };
    return () => {
      ws.onclose = null;
      // A socket still connecting is closed once it opens (avoids a console warning).
      if (ws.readyState === WebSocket.CONNECTING) ws.onopen = () => ws.close();
      else ws.close();
    };
  }, [key]);

  return { activity: key ? activity : [], live: key ? live : false, fresh };
}

/** Where alerts go: the browser while Kixo is open, and Email, Telegram or Discord
 *  when it is closed (sent by the gateway, components/alerts). */
function Delivery() {
  const m = useMonitor();
  const enableBrowser = async () => {
    if (
      !m.prefs.browser &&
      typeof Notification !== "undefined" &&
      Notification.permission !== "granted"
    ) {
      if ((await Notification.requestPermission()) !== "granted") return;
    }
    m.set({ browser: !m.prefs.browser });
  };

  return (
    <details className="group w-full rounded-2xl border border-border bg-surface p-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-text">
        <span className="flex items-center gap-2">
          <Bell size={15} strokeWidth={1.75} className="text-text-2" />
          Alert delivery
        </span>
        <span className="flex items-center gap-1.5 text-xs font-normal text-muted">
          Browser {m.prefs.browser ? "on" : "off"}
          <ChevronDown size={14} strokeWidth={1.75} className="transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="mt-4 flex flex-col gap-4">

      <Channel
        icon={Bell}
        title="Browser"
        state={m.prefs.browser ? "On" : "Off"}
        on={m.prefs.browser}
      >
        <label className="flex items-center justify-between text-sm text-text-2">
          Notify while Kixo is open
          <input
            type="checkbox"
            checked={m.prefs.browser}
            onChange={enableBrowser}
            className="h-4 w-4 accent-emerald"
          />
        </label>
      </Channel>

      <div className="-mx-4 border-t border-border">
        <p className="px-5 pt-4 text-sm text-text">When Kixo is closed</p>
        <AlertChannels />
      </div>
      </div>
    </details>
  );
}

function Channel({
  icon: Icon,
  title,
  state,
  on,
  children,
}: {
  icon: typeof Bell;
  title: string;
  state: string;
  on: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm text-text">
          <Icon size={14} strokeWidth={1.5} className="text-muted" />
          {title}
        </span>
        <span className={`text-xs ${on ? "text-emerald" : "text-muted"}`}>
          {state}
        </span>
      </div>
      {children}
    </div>
  );
}

function HeadStat({
  label,
  value,
  raw,
  tone = "text-text",
}: {
  label: string;
  value: string;
  raw?: number;
  tone?: string;
}) {
  return (
    <div>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`font-mono text-base tabular-nums ${tone}`}>
        <Tick value={raw}>{value}</Tick>
      </dd>
    </div>
  );
}
