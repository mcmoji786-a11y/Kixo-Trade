"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { adminFetch } from "@/lib/admin";

type Added = { ip: string; label: string; added: number };
type Reply = { you: string; listed?: boolean; server: string[]; added: Added[]; max: number };

const isLoopback = (ip: string) => ip.startsWith("127.") || ip === "::1";
const date = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Admin: the internet addresses that can open the admin. The server's own list is fixed;
 *  more can be added here with a label, and removed (never the one in use). */
export function AdminIps() {
  const [data, setData] = useState<Reply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ip, setIp] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    adminFetch<Reply>("/admin/ips")
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);

  const run = async (key: string, call: () => Promise<Reply>, done: string) => {
    setBusy(key);
    setMsg(null);
    try {
      setData(await call());
      setMsg({ ok: true, text: done });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed" });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const add = async (addr: string, name: string) => {
    if (await run("add", () => adminFetch<Reply>("/admin/ips", { method: "POST", body: { ip: addr.trim(), label: name.trim() } }), `${addr.trim()} can open the admin now`)) {
      setIp("");
      setLabel("");
    }
  };
  const remove = (addr: string) => run(addr, () => adminFetch<Reply>(`/admin/ips/${encodeURIComponent(addr)}`, { method: "DELETE" }), `${addr} removed`);

  if (!data)
    return (
      <section className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-text-2">
        {error ?? <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-muted" aria-label="Loading addresses" />}
      </section>
    );

  const listed = data.listed ?? (data.server.includes(data.you) || data.added.some((a) => a.ip === data.you));
  const server = data.server.filter((s) => !isLoopback(s));

  return (
    <section className="rounded-xl border border-border bg-surface">
      <header className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-text">Admin access by IP</h2>
        <p className="mt-0.5 text-xs text-text-2">Only these internet addresses can open the admin; everyone else gets “not found”. The admin key is still needed, and 5 wrong keys lock an address out for 30 minutes</p>
      </header>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-3 text-sm">
        <span className="text-text-2">You are on</span>
        <span className="font-mono text-text">{data.you}</span>
        <span className={`text-xs ${listed ? "text-positive" : "text-warning"}`}>{listed ? "on the list" : "not on the list"}</span>
        {!listed && !isLoopback(data.you) && (
          <button
            type="button"
            disabled={busy != null || data.added.length >= data.max}
            onClick={() => add(data.you, "This device")}
            className="ml-auto h-8 rounded-lg border border-border px-3 text-xs text-text hover:bg-surface-3 disabled:opacity-40"
          >
            Add this address
          </button>
        )}
      </div>

      <ul className="divide-y divide-border">
        {server.map((s) => (
          <li key={s} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <span className="font-mono text-text">{s}</span>
            <span className="text-xs text-muted">Server list · changed on the server only</span>
          </li>
        ))}
        {data.added.map((a) => (
          <li key={a.ip} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <span className="font-mono text-text">{a.ip}</span>
            <span className="min-w-0 truncate text-text-2">{a.label || "No label"}</span>
            <span className="text-xs text-muted">added {date(a.added)}</span>
            {a.ip === data.you ? (
              <span className="ml-auto text-xs text-muted">in use now</span>
            ) : (
              <button
                type="button"
                disabled={busy != null}
                onClick={() => remove(a.ip)}
                aria-label={`Remove ${a.ip}`}
                className="ml-auto flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs text-text-2 hover:bg-surface-3 hover:text-negative disabled:opacity-40"
              >
                {busy === a.ip ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Trash2 size={14} strokeWidth={1.5} />}
                Remove
              </button>
            )}
          </li>
        ))}
        {server.length === 0 && data.added.length === 0 && <li className="px-4 py-3 text-sm text-warning">No list yet: any address with the admin key can open the admin</li>}
      </ul>

      <form
        className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ip.trim()) void add(ip, label);
        }}
      >
        <input value={ip} onChange={(e) => setIp(e.target.value)} placeholder="IP address" aria-label="IP address" className="h-9 w-48 rounded-lg border border-border bg-bg px-3 font-mono text-sm text-text outline-none focus:border-emerald/50" />
        <input value={label} onChange={(e) => setLabel(e.target.value.slice(0, 40))} placeholder="Label, e.g. Office" aria-label="Label" className="h-9 w-48 rounded-lg border border-border bg-bg px-3 text-sm text-text outline-none focus:border-emerald/50" />
        <button type="submit" disabled={busy != null || !ip.trim() || data.added.length >= data.max} className="flex h-9 items-center gap-1.5 rounded-lg bg-surface-3 px-3 text-sm text-text hover:bg-surface-2 disabled:opacity-40">
          {busy === "add" ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Plus size={14} strokeWidth={1.5} />}
          Add
        </button>
        <span className="text-xs text-muted">
          {data.added.length} of {data.max} added
        </span>
        {msg && <span className={`w-full text-xs ${msg.ok ? "text-positive" : "text-negative"}`}>{msg.text}</span>}
      </form>
    </section>
  );
}
