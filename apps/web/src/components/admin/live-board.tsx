"use client";
/* Admin, Live: everything at a glance, refreshed every 5 seconds from /admin/live. People
   (accounts, online now with the last 24 hours as the one chart, pages open), trading and
   money (demo and real, fees earned), community, what waits for moderation, the engine,
   system health (uptime, RPC nodes, recent errors) and the switches. */
import { useEffect, useState } from "react";
import { AlertTriangle, CircleDot, Coins, Cpu, Flag, MessagesSquare, Radio, ShieldCheck, Users } from "lucide-react";
import { adminFetch } from "@/lib/admin";

type Live = {
  at: number;
  people: { accounts: number | null; new_today: number | null; new_7d: number | null; profiles: number | null; follows_24h: number | null; online: number; peak_today: number; visitors_today: number; trade_pages_open: number; live_24h: [number, number][]; pages: { page: string; people: number }[] };
  trading: { demo_trades_24h: number | null; demo_volume_24h: number; demo_profit_24h: number; real_trades_24h: number | null; real_volume_sol_24h: number; fees_sol_24h: number; fees_usd_24h: number | null; sol_usd: number | null; real_trading_on: boolean; halted: string[] };
  community: { posts_24h: number | null; stories_live: number | null; messages_24h: number | null; chats: number | null; calls_24h: number | null };
  moderation: { post_reports: number | null; message_reports: number | null; posts_hidden: number | null; support_unread: number | null };
  engine: { uptime_secs: number; launches_detected: number; trades_decoded: number; launches_on_radar: number; coins_on_discover: number; stream_connected: boolean };
  system: { uptime_24h: number | null; last: { t: number; database: boolean; rpc: boolean; stream: boolean } | null; error_groups: number; errors_last_hour: number; recent: { level: string; source: string; message: string; count: number; last: number }[] };
  rpc: { active?: string; nodes?: { name: string; healthy?: boolean; ok?: boolean; latency_ms?: number | null }[] } & Record<string, unknown>;
  features: { total: number; off: number; maintenance: string[]; site_maintenance: boolean };
};

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString());
const usd = (v: number | null | undefined) => (v == null ? "—" : `$${v.toLocaleString(undefined, { maximumFractionDigits: v >= 100 ? 0 : 2 })}`);
const dur = (s: number) => (s >= 86_400 ? `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`);
const ago = (t: number, now: number) => {
  const s = Math.max(0, now - t);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
};

export function LiveBoard({ go }: { go: (view: string) => void }) {
  const [d, setD] = useState<Live | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      adminFetch<Live>("/admin/live")
        .then((v) => alive && (setD(v), setErr(null), setNow(Math.floor(Date.now() / 1000))))
        .catch((e) => alive && setErr(e instanceof Error ? e.message : "Could not load"));
    void load();
    const id = setInterval(load, 5000);
    const tick = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => {
      alive = false;
      clearInterval(id);
      clearInterval(tick);
    };
  }, []);

  if (err && !d) return <p className="text-sm text-negative">{err}</p>;
  if (!d) return <div className="h-96 animate-pulse rounded-2xl border border-border bg-surface" />;
  const ok = !!d.system.last && d.system.last.database && d.system.last.rpc && d.system.last.stream;
  const toModerate = (d.moderation.post_reports ?? 0) + (d.moderation.message_reports ?? 0) + (d.moderation.support_unread ?? 0);

  return (
    <div className="flex flex-col gap-5">
      {/* Status line */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <h1 className="text-xl font-semibold text-text">Live</h1>
        <span className={`flex items-center gap-1.5 text-sm ${ok ? "text-positive" : "text-negative"}`}>
          <span className="relative flex size-2">
            <span className={`absolute inline-flex size-full animate-ping rounded-full ${ok ? "bg-positive/60" : "bg-negative/60"} motion-reduce:hidden`} />
            <span className={`relative inline-flex size-2 rounded-full ${ok ? "bg-positive" : "bg-negative"}`} />
          </span>
          {ok ? "All systems working" : "Something is down"}
        </span>
        {d.features.site_maintenance && <span className="text-sm text-warning">Whole site in maintenance</span>}
        {d.trading.halted.length > 0 && <span className="text-sm text-negative">Trading stopped</span>}
        <span className="ml-auto font-mono text-xs text-muted">Updated {ago(d.at, now)} · every 5 s</span>
      </div>

      {/* People: the one chart */}
      <section className="rounded-2xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
          <div>
            <p className="flex items-center gap-1.5 text-xs text-text-2">
              <Users size={14} strokeWidth={1.75} /> Online now
            </p>
            <p className="mt-1 font-mono text-5xl text-text tabular-nums">{d.people.online}</p>
          </div>
          <Fig k="Peak today" v={n(d.people.peak_today)} />
          <Fig k="Visitors today" v={n(d.people.visitors_today)} />
          <Fig k="Trade pages open" v={n(d.people.trade_pages_open)} />
          <Fig k="Accounts" v={n(d.people.accounts)} />
          <Fig k="New today" v={n(d.people.new_today)} tone="text-positive" />
          <Fig k="New, 7 days" v={n(d.people.new_7d)} />
          <Fig k="Trader profiles" v={n(d.people.profiles)} />
        </div>
        <OnlineChart points={d.people.live_24h} />
        {d.people.pages.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {d.people.pages.map((p) => (
              <span key={p.page} className="rounded-full border border-border px-2.5 py-1 font-mono text-xs text-text-2">
                {p.page} <span className="text-text">{p.people}</span>
              </span>
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Box title="Trading, 24 hours" icon={<Coins size={15} strokeWidth={1.75} />}>
          <Row k="Demo trades" v={n(d.trading.demo_trades_24h)} />
          <Row k="Demo volume" v={usd(d.trading.demo_volume_24h)} />
          <Row k="Demo profit taken" v={usd(d.trading.demo_profit_24h)} tone={d.trading.demo_profit_24h >= 0 ? "text-positive" : "text-negative"} />
          <Row k="Real trades" v={n(d.trading.real_trades_24h)} />
          <Row k="Real volume" v={`${d.trading.real_volume_sol_24h.toFixed(2)} SOL`} />
          <Row k="Fees earned" v={`${d.trading.fees_sol_24h.toFixed(4)} SOL`} sub={usd(d.trading.fees_usd_24h)} tone="text-positive" />
          <Row k="Real trading" v={d.trading.real_trading_on ? "On" : "Off"} tone={d.trading.real_trading_on ? "text-positive" : "text-text-2"} />
        </Box>
        <Box title="Community, 24 hours" icon={<MessagesSquare size={15} strokeWidth={1.75} />}>
          <Row k="Posts" v={n(d.community.posts_24h)} />
          <Row k="Stories live" v={n(d.community.stories_live)} />
          <Row k="Messages" v={n(d.community.messages_24h)} />
          <Row k="Chats, all time" v={n(d.community.chats)} />
          <Row k="Calls" v={n(d.community.calls_24h)} />
          <Row k="New follows" v={n(d.people.follows_24h)} />
        </Box>
        <Box title="Waiting for you" icon={<Flag size={15} strokeWidth={1.75} />} alert={toModerate > 0}>
          <Row k="Reported posts" v={n(d.moderation.post_reports)} tone={(d.moderation.post_reports ?? 0) > 0 ? "text-warning" : ""} onClick={() => go("posts")} />
          <Row k="Reported messages" v={n(d.moderation.message_reports)} tone={(d.moderation.message_reports ?? 0) > 0 ? "text-warning" : ""} />
          <Row k="Posts hidden" v={n(d.moderation.posts_hidden)} />
          <Row k="Support, unread" v={n(d.moderation.support_unread)} tone={(d.moderation.support_unread ?? 0) > 0 ? "text-warning" : ""} onClick={() => go("support")} />
          <Row k="Features off" v={`${d.features.off} of ${d.features.total}`} onClick={() => go("features")} />
          <Row k="In maintenance" v={d.features.maintenance.length ? d.features.maintenance.join(", ") : "None"} tone={d.features.maintenance.length ? "text-warning" : ""} onClick={() => go("features")} />
        </Box>
        <Box title="Engine" icon={<Cpu size={15} strokeWidth={1.75} />}>
          <Row k="Running for" v={dur(d.engine.uptime_secs)} />
          <Row k="Launches seen" v={n(d.engine.launches_detected)} />
          <Row k="Trades decoded" v={n(d.engine.trades_decoded)} />
          <Row k="On Sol Radar" v={n(d.engine.launches_on_radar)} />
          <Row k="On Discover" v={n(d.engine.coins_on_discover)} />
          <Row k="Live stream" v={d.engine.stream_connected ? "Connected" : "Down"} tone={d.engine.stream_connected ? "text-positive" : "text-negative"} />
          <Row k="SOL" v={usd(d.trading.sol_usd)} />
        </Box>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Box title="System" icon={<ShieldCheck size={15} strokeWidth={1.75} />}>
          <Row k="Uptime, 24 hours" v={d.system.uptime_24h == null ? "—" : `${(d.system.uptime_24h * 100).toFixed(2)}%`} tone="text-positive" />
          <Row k="Database" v={d.system.last?.database ? "OK" : "Down"} tone={d.system.last?.database ? "text-positive" : "text-negative"} />
          <Row k="RPC" v={d.system.last?.rpc ? "OK" : "Down"} tone={d.system.last?.rpc ? "text-positive" : "text-negative"} />
          <Row k="Stream" v={d.system.last?.stream ? "OK" : "Down"} tone={d.system.last?.stream ? "text-positive" : "text-negative"} />
          <Row k="RPC node in use" v={String(d.rpc.active ?? "—")} />
          <Row k="Errors, last hour" v={n(d.system.errors_last_hour)} tone={d.system.errors_last_hour > 0 ? "text-warning" : ""} onClick={() => go("system")} />
        </Box>
        <Box title="Recent warnings and errors" icon={<AlertTriangle size={15} strokeWidth={1.75} />}>
          {d.system.recent.length === 0 ? (
            <p className="py-6 text-center text-xs text-text-2">Nothing logged</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {d.system.recent.map((e, i) => (
                <li key={i} className="flex items-start gap-2 py-2 text-xs">
                  <CircleDot size={12} strokeWidth={2} className={`mt-0.5 shrink-0 ${e.level === "ERROR" ? "text-negative" : "text-warning"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-text" title={e.message}>
                      {e.message}
                    </span>
                    <span className="font-mono text-muted">
                      {e.source} · {e.count}× · {ago(e.last, now)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Box>
      </div>
      <p className="flex items-center gap-1.5 text-[11px] text-muted">
        <Radio size={12} strokeWidth={1.75} /> Counts come straight from the database; online numbers from the gateway. People are never named here
      </p>
    </div>
  );
}

function Fig({ k, v, tone = "" }: { k: string; v: string; tone?: string }) {
  return (
    <div>
      <p className="text-xs text-text-2">{k}</p>
      <p className={`mt-1 font-mono text-xl tabular-nums ${tone || "text-text"}`}>{v}</p>
    </div>
  );
}

function Box({ title, icon, alert = false, children }: { title: string; icon: React.ReactNode; alert?: boolean; children: React.ReactNode }) {
  return (
    <section className={`rounded-2xl border bg-surface ${alert ? "border-warning/40" : "border-border"}`}>
      <h2 className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm font-medium text-text">
        <span className={alert ? "text-warning" : "text-text-2"}>{icon}</span>
        {title}
      </h2>
      <div className="px-4 py-2">{children}</div>
    </section>
  );
}

function Row({ k, v, sub, tone = "", onClick }: { k: string; v: string; sub?: string; tone?: string; onClick?: () => void }) {
  const inner = (
    <>
      <span className="text-text-2">{k}</span>
      <span className="ml-auto text-right">
        <span className={`font-mono tabular-nums ${tone || "text-text"}`}>{v}</span>
        {sub && <span className="ml-2 font-mono text-xs text-muted">{sub}</span>}
      </span>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-md py-1.5 text-left text-sm hover:bg-surface-2/60">
      {inner}
    </button>
  ) : (
    <div className="flex items-center gap-3 py-1.5 text-sm">{inner}</div>
  );
}

/** Online people over the last 24 hours: one line, the latest point marked. */
function OnlineChart({ points }: { points: [number, number][] }) {
  if (points.length < 2) return <p className="mt-4 text-xs text-muted">The online chart fills in over the day</p>;
  const w = 1000;
  const h = 120;
  const max = Math.max(1, ...points.map((p) => p[1]));
  const t0 = points[0][0];
  const t1 = points[points.length - 1][0];
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * w;
  const y = (v: number) => h - (v / max) * (h - 10) - 4;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="mt-5 h-32 w-full" aria-label="Online people, last 24 hours">
      {[0.25, 0.5, 0.75].map((g) => (
        <line key={g} x1="0" x2={w} y1={h * g} y2={h * g} stroke="currentColor" className="text-border" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      <path d={`${line} L${w} ${h} L0 ${h}Z`} className="fill-emerald/10" />
      <path d={line} fill="none" className="stroke-emerald" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      <circle cx={x(last[0])} cy={y(last[1])} r="4" className="fill-emerald" />
    </svg>
  );
}
