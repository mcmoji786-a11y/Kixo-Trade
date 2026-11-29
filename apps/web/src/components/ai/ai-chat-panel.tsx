"use client";
/* Ask Kixo AI: a ChatGPT-style chat over Kixo's live data. The answer streams in as the
   model writes it (gateway /ai/chat/stream), shown as formatted text; coins it mentions
   come with their actions (open, watch, quick buy). Without a model, Kixo's own answer
   from live data is the reply (lib/ai-chat.ts). The conversation stays in this browser. */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, BookOpen, Check, Copy, ShieldAlert, Sparkles, SquarePen, Square, TrendingUp, Trophy } from "lucide-react";
import { answer, looksSecret, SECRET_REPLY, streamModel, type AiOverview, type ChatCoin } from "@/lib/ai-chat";
import { riskTitle, verdict } from "@/lib/ai-risk";
import { tokenHref } from "@/lib/open-token";
import { useRadarFeed } from "@/components/radar/use-radar-feed";
import { TokenLogo } from "@/components/token/token-bits";
import { StarButton } from "@/components/token/star-button";
import { QuickBuy } from "@/components/trade/quick-buy";

type Msg = { id: number; role: "user"; text: string } | { id: number; role: "ai"; text: string; coins?: ChatCoin[]; suggestions?: string[]; streaming?: boolean };

const STORE = "kixo.ai.chat";
const HISTORY = 16;

const STARTER_CARDS = [
  { Icon: TrendingUp, title: "Best coins right now", sub: "What the AI likes and why" },
  { Icon: ShieldAlert, title: "Which coins may rug?", sub: "The riskiest launches now" },
  { Icon: Trophy, title: "How accurate is Kixo AI?", sub: "Its real record, last 24 hours" },
  { Icon: BookOpen, title: "Explain bundles and snipers simply", sub: "Learn the red flags" },
];

function loadChat(): Msg[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "[]") as Msg[];
    return Array.isArray(v) ? v.map((m) => (m.role === "ai" ? { ...m, streaming: false } : m)) : [];
  } catch {
    return [];
  }
}

export function AiChatPanel({ overview }: { overview: AiOverview | null }) {
  const feed = useRadarFeed();
  const [msgs, setMsgs] = useState<Msg[]>(loadChat);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stop = useRef<AbortController | null>(null);

  // Follow the answer as it is written, and keep the chat for the next visit.
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [msgs]);
  useEffect(() => {
    if (busy) return;
    try {
      localStorage.setItem(STORE, JSON.stringify(msgs.slice(-40)));
    } catch {
      // Storage blocked: the chat lasts for this visit.
    }
  }, [msgs, busy]);

  const grow = () => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(200, el.scrollHeight)}px`;
  };

  const ask = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    setQ("");
    requestAnimationFrame(grow);
    const userId = Math.max(0, ...msgs.map((m) => m.id)) + 1;
    const aiId = userId + 1;
    const history = msgs.slice(-HISTORY).map((m) => ({ role: m.role === "user" ? ("user" as const) : ("assistant" as const), content: m.text }));
    setMsgs((m) => [...m, { id: userId, role: "user", text: t }, { id: aiId, role: "ai", text: "", streaming: true }]);
    setBusy(true);
    const patch = (p: Partial<Extract<Msg, { role: "ai" }>>) => setMsgs((m) => m.map((x) => (x.id === aiId && x.role === "ai" ? { ...x, ...p } : x)));

    if (looksSecret(t)) {
      patch({ text: SECRET_REPLY.text.join("\n\n"), suggestions: SECRET_REPLY.suggestions, streaming: false });
      setBusy(false);
      return;
    }
    const ctrl = new AbortController();
    stop.current = ctrl;
    // Kixo's own answer runs alongside: its coins (with actions) and next questions, and the
    // whole reply when no model answers.
    const local = answer(t, { tokens: feed.tokens, overview });
    let written = "";
    const end = await streamModel(
      t,
      history,
      (piece) => {
        written += piece;
        setMsgs((m) => m.map((x) => (x.id === aiId && x.role === "ai" ? { ...x, text: x.text + piece } : x)));
      },
      ctrl.signal,
    );
    const own = await local;
    if ("refused" in end) patch({ text: SECRET_REPLY.text.join("\n\n"), suggestions: SECRET_REPLY.suggestions, streaming: false });
    else if ("fallback" in end) patch({ text: own.text.join("\n\n"), coins: own.coins, suggestions: own.suggestions, streaming: false });
    else {
      // Coin cards only for coins the answer is about: named in it, or pasted by the user.
      const said = written.toLowerCase();
      const coins = own.coins?.filter((c) => t.includes(c.mint) || (c.symbol.length > 1 && said.includes(c.symbol.toLowerCase()))).slice(0, 3);
      patch({ coins, suggestions: own.suggestions, streaming: false });
    }
    stop.current = null;
    setBusy(false);
  };

  const last = [...msgs].reverse().find((m) => m.role === "ai");
  const chips = !busy && last?.role === "ai" ? (last.suggestions ?? []).slice(0, 4) : [];

  return (
    <section className="flex h-[calc(100dvh-240px)] min-h-140 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <span className="grid size-7 place-items-center rounded-lg bg-emerald/12 text-emerald">
          <Sparkles size={14} strokeWidth={1.75} />
        </span>
        <h2 className="text-sm font-medium text-text">Kixo AI</h2>
        <span className="hidden text-xs text-muted sm:inline">knows the live market, Solana and Kixo</span>
        {msgs.length > 0 && (
          <button
            type="button"
            onClick={() => {
              stop.current?.abort();
              setMsgs([]);
            }}
            className="ml-auto flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs text-text-2 transition-colors hover:bg-surface-3 hover:text-text"
          >
            <SquarePen size={13} strokeWidth={1.75} />
            New chat
          </button>
        )}
      </div>

      <div ref={box} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
          {msgs.length === 0 ? (
            <div className="flex flex-col items-center pt-[8vh] text-center">
              <span className="grid size-12 place-items-center rounded-2xl bg-emerald/12 text-emerald">
                <Sparkles size={22} strokeWidth={1.75} />
              </span>
              <h3 className="mt-4 text-xl font-medium text-text">What can I help with?</h3>
              <p className="mt-1 max-w-md text-sm text-text-2">Ask about any coin, the market, how something on Solana works, or just chat. Paste a contract address for a full breakdown</p>
              <div className="mt-8 grid w-full gap-2 sm:grid-cols-2">
                {STARTER_CARDS.map(({ Icon, title, sub }) => (
                  <button key={title} type="button" onClick={() => void ask(title)} className="flex items-start gap-3 rounded-xl border border-border bg-bg/40 px-4 py-3 text-left transition-colors hover:border-text/20 hover:bg-surface-2">
                    <Icon size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-text-2" />
                    <span>
                      <span className="block text-sm text-text">{title}</span>
                      <span className="block text-xs text-muted">{sub}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            msgs.map((m) => (m.role === "user" ? <UserBubble key={m.id} text={m.text} /> : <AiMessage key={m.id} m={m} />))
          )}
        </div>
      </div>

      <div className="mx-auto w-full max-w-3xl px-4 pb-4">
        {chips.length > 0 && (
          <div className="no-scrollbar mb-2 flex gap-1.5 overflow-x-auto">
            {chips.map((c) => (
              <button key={c} type="button" onClick={() => void ask(c)} className="h-8 shrink-0 rounded-full border border-border px-3 text-xs whitespace-nowrap text-text-2 transition-colors hover:border-emerald/40 hover:text-text">
                {c}
              </button>
            ))}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(q);
          }}
          className="flex items-end gap-2 rounded-2xl border border-border bg-bg p-2 transition-colors focus-within:border-emerald/40"
        >
          <textarea
            ref={input}
            value={q}
            rows={1}
            onChange={(e) => {
              setQ(e.target.value);
              grow();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask(q);
              }
            }}
            placeholder="Message Kixo AI"
            aria-label="Message Kixo AI"
            maxLength={1500}
            className="max-h-50 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-6 text-text outline-none placeholder:text-muted"
          />
          {busy ? (
            <button type="button" onClick={() => stop.current?.abort()} aria-label="Stop" className="grid size-9 shrink-0 place-items-center rounded-full bg-text text-bg">
              <Square size={12} strokeWidth={2} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" disabled={!q.trim()} aria-label="Send" className="grid size-9 shrink-0 place-items-center rounded-full bg-text text-bg transition-opacity disabled:opacity-30">
              <ArrowUp size={16} strokeWidth={2} />
            </button>
          )}
        </form>
        <p className="mt-2 text-center text-[11px] text-muted">Enter to send, Shift + Enter for a new line. Kixo AI can be wrong and is not financial advice. Never share your seed phrase</p>
      </div>
    </section>
  );
}

function UserBubble({ text }: { text: string }) {
  return <p className="max-w-[80%] self-end rounded-2xl rounded-br-md bg-surface-3 px-4 py-2.5 text-sm leading-6 whitespace-pre-wrap text-text">{text}</p>;
}

function AiMessage({ m }: { m: Extract<Msg, { role: "ai" }> }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-emerald/12 text-emerald">
        <Sparkles size={13} strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        {m.streaming && !m.text ? (
          <span className="flex h-6 items-center gap-1" aria-label="Kixo AI is writing">
            <span className="typing-dot size-1.5 rounded-full bg-text-2" />
            <span className="typing-dot size-1.5 rounded-full bg-text-2 [animation-delay:150ms]" />
            <span className="typing-dot size-1.5 rounded-full bg-text-2 [animation-delay:300ms]" />
          </span>
        ) : (
          <Markdown text={m.text} streaming={!!m.streaming} />
        )}

        {m.coins && m.coins.length > 0 && (
          <div className="mt-3 flex flex-col gap-2">
            {m.coins.map((c) => (
              <div key={c.mint} className="flex items-center gap-2.5 rounded-xl border border-border bg-bg/40 px-3 py-2">
                <Link href={tokenHref(c.mint)} className="flex min-w-0 flex-1 items-center gap-2.5">
                  <TokenLogo src={c.image} symbol={c.symbol} size={28} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm text-text">{c.symbol}</span>
                    {c.line && <span className="truncate font-mono text-[11px] text-muted">{c.line}</span>}
                  </span>
                </Link>
                {c.risk && (
                  <span className={`flex h-6 shrink-0 items-center rounded-full border px-2 text-[11px] ${verdict(c.risk).className}`} title={riskTitle(c.risk)}>
                    {verdict(c.risk).label}
                  </span>
                )}
                <StarButton mint={c.mint} size={14} />
                <QuickBuy mint={c.mint} symbol={c.symbol} />
              </div>
            ))}
          </div>
        )}

        {!m.streaming && m.text && (
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(m.text).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
            className="mt-2 flex h-7 items-center gap-1.5 rounded-md px-1.5 text-xs text-muted transition-colors hover:bg-surface-3 hover:text-text"
          >
            {copied ? <Check size={13} strokeWidth={1.75} /> : <Copy size={13} strokeWidth={1.75} />}
            {copied ? "Copied" : "Copy"}
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- A small, safe Markdown renderer (no HTML is ever injected) ---------- */

type Block = { kind: "p" | "h" | "code"; text: string } | { kind: "ul" | "ol"; items: string[] };

function blocks(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r/g, "").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "p", text: para.join(" ") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    const bullet = line.match(/^\s*(?:[-*•])\s+(.*)$/);
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const head = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (bullet || num) {
      flush();
      const kind = bullet ? "ul" : "ol";
      const prev = out[out.length - 1];
      const item = (bullet ?? num)![1];
      if (prev && prev.kind === kind) prev.items.push(item);
      else out.push({ kind, items: [item] });
    } else if (head) {
      flush();
      out.push({ kind: "h", text: head[1] });
    } else if (!line.trim()) {
      flush();
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return out;
}

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g);
  return (
    <>
      {parts.map((p, i) => {
        if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i} className="font-medium text-text">{p.slice(2, -2)}</strong>;
        if (/^`[^`]+`$/.test(p)) return <code key={i} className="rounded bg-surface-3 px-1 py-0.5 font-mono text-[0.85em] break-all text-text">{p.slice(1, -1)}</code>;
        const link = p.match(/^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/);
        if (link)
          return (
            <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer" className="text-cyan underline-offset-2 hover:underline">
              {link[1]}
            </a>
          );
        return <span key={i}>{p.replace(/(^|\s)\*(\S[^*]*?)\*(?=\s|$)/g, "$1$2")}</span>;
      })}
    </>
  );
}

function Markdown({ text, streaming }: { text: string; streaming: boolean }) {
  const list = blocks(text);
  return (
    <div className="flex flex-col gap-3 text-sm leading-6 text-text-2">
      {list.map((b, i) => {
        const caret = streaming && i === list.length - 1 ? <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse bg-text-2" /> : null;
        if (b.kind === "p")
          return (
            <p key={i}>
              <Inline text={b.text} />
              {caret}
            </p>
          );
        if (b.kind === "h")
          return (
            <p key={i} className="font-medium text-text">
              <Inline text={b.text} />
            </p>
          );
        if (b.kind === "code")
          return (
            <pre key={i} className="overflow-x-auto rounded-lg border border-border bg-bg px-3 py-2 font-mono text-xs text-text">
              {b.text}
            </pre>
          );
        const Tag = b.kind === "ul" ? "ul" : "ol";
        const items = (b as Extract<Block, { kind: "ul" | "ol" }>).items;
        return (
          <Tag key={i} className={`flex flex-col gap-1 pl-5 ${b.kind === "ul" ? "list-disc" : "list-decimal"} marker:text-muted`}>
            {items.map((it, j) => (
              <li key={j}>
                <Inline text={it} />
                {j === items.length - 1 && caret}
              </li>
            ))}
          </Tag>
        );
      })}
    </div>
  );
}
