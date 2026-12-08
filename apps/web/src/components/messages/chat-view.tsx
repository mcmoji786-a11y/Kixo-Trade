"use client";
/* Messages: chats on the left (Inbox and Requests), the open chat on the right; on phones
   one at a time. A chat shows bubbles by day, replies, hearts, pictures, coin cards with
   Quick Buy and shared posts; "Seen" under my last message and "typing" while the other
   person writes. Links from others come with a warning, since wallet-draining sites
   spread by DM. A request (someone you do not follow) waits for Accept. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Ban, Flag, Heart, ImagePlus, Loader2, MessageCircle, MoreHorizontal, Reply, Search, Send, Settings2, ShieldAlert, Trash2, Undo2, UserRound, X } from "lucide-react";
import { useAccount, openLogin } from "@/lib/account";
import {
  acceptChat,
  blockTrader,
  clearChat,
  DM_EVENT,
  getChat,
  getDmSettings,
  getInbox,
  heartMessage,
  LINK_RE,
  reportMessage,
  saveDmSettings,
  sayTyping,
  sendMessage,
  unsendMessage,
  useUnreadDm,
  type ChatInfo,
  type ChatMessage,
  type ChatPerson,
  type ChatSummary,
  type DmFrom,
} from "@/lib/messages";
import { ago } from "@/lib/posts";
import { uploadPostImage } from "@/lib/profile-media";
import { pushToast } from "@/lib/toast";
import { useFeatures } from "@/lib/features";
import { TraderAvatar } from "@/components/social/social-bits";
import { CoinChip, PostCard, RankChip } from "@/components/social/posts/post-card";
import { ConfirmDialog, MenuItem, MenuLine, Popover, ReportDialog, SmallDialog } from "@/components/social/posts/menu";

export function MessagesView() {
  const auth = useAccount();
  const router = useRouter();
  const params = useSearchParams();
  const open = Number(params.get("c")) || null;
  const [box, setBox] = useState<"inbox" | "requests">("inbox");
  const [settings, setSettings] = useState(false);
  const pick = (id: number | null) => router.replace(id ? `/messages?c=${id}` : "/messages", { scroll: false });

  if (auth.status !== "signed-in") {
    return (
      <section className="flex flex-col items-center gap-3 py-24 text-center">
        <MessageCircle size={28} strokeWidth={1.5} className="text-muted" />
        <p className="text-base text-text">Your messages</p>
        <p className="max-w-sm text-sm text-text-2">Sign in to chat with Kixo traders</p>
        <button type="button" onClick={() => openLogin("/messages")} className="mt-2 h-10 rounded-full bg-text px-5 text-sm font-medium text-bg">
          Sign in
        </button>
      </section>
    );
  }

  return (
    <section className="flex h-[calc(100dvh-7rem)] min-h-[520px] w-full overflow-hidden rounded-2xl border border-border bg-surface">
      <div className={`flex w-full flex-col border-r border-border md:w-[360px] md:shrink-0 ${open ? "hidden md:flex" : "flex"}`}>
        <ChatList box={box} setBox={setBox} active={open} onPick={pick} onSettings={() => setSettings(true)} />
      </div>
      <div className={`min-w-0 flex-1 flex-col ${open ? "flex" : "hidden md:flex"}`}>
        {open ? (
          <ChatPane key={open} id={open} onBack={() => pick(null)} onGone={() => pick(null)} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <span className="flex size-16 items-center justify-center rounded-full border border-border">
              <MessageCircle size={28} strokeWidth={1.5} className="text-text-2" />
            </span>
            <p className="text-lg font-medium text-text">Your messages</p>
            <p className="max-w-sm text-sm text-text-2">Talk coins with other traders. Open a trader&apos;s profile and tap Message to start a chat</p>
            <Link href="/community" className="mt-1 h-10 rounded-full bg-text px-5 text-sm leading-10 font-medium text-bg hover:opacity-90">
              Find traders
            </Link>
          </div>
        )}
      </div>
      {settings && <DmSettingsDialog onClose={() => setSettings(false)} />}
    </section>
  );
}

function ChatList({ box, setBox, active, onPick, onSettings }: { box: "inbox" | "requests"; setBox: (b: "inbox" | "requests") => void; active: number | null; onPick: (id: number) => void; onSettings: () => void }) {
  const [items, setItems] = useState<ChatSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const unread = useUnreadDm();
  const load = useCallback(() => {
    getInbox(box)
      .then((r) => (setItems(r.items), setErr(null)))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [box]);
  useEffect(() => {
    load();
    const id = setInterval(load, 8000);
    window.addEventListener(DM_EVENT, load);
    return () => {
      clearInterval(id);
      window.removeEventListener(DM_EVENT, load);
    };
  }, [load]);
  const shown = (items ?? []).filter((c) => !q.trim() || `${c.with.display_name} ${c.with.handle}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <>
      <header className="flex items-center justify-between px-4 pt-4 pb-3">
        <h1 className="text-xl font-semibold text-text">Messages</h1>
        <button type="button" onClick={onSettings} aria-label="Chat settings" title="Who can message you, blocked traders" className="flex size-9 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-surface-2 hover:text-text">
          <Settings2 size={18} strokeWidth={1.75} />
        </button>
      </header>
      <div className="px-4 pb-3">
        <label className="flex h-10 items-center gap-2 rounded-full border border-border bg-bg px-3.5 focus-within:border-emerald/50">
          <Search size={15} strokeWidth={1.75} className="text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" aria-label="Search chats" className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted" />
        </label>
      </div>
      <div className="flex border-b border-border px-2" role="tablist">
        {(
          [
            ["inbox", "Chats", unread.chats],
            ["requests", "Requests", unread.requests],
          ] as const
        ).map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={box === k} onClick={() => (setItems(null), setBox(k))} className={`-mb-px flex h-11 flex-1 items-center justify-center gap-2 border-b-2 text-sm transition-colors ${box === k ? "border-emerald font-medium text-text" : "border-transparent text-text-2 hover:text-text"}`}>
            {label}
            {n > 0 && <span className="min-w-5 rounded-full bg-emerald px-1.5 font-mono text-[11px] leading-5 text-bg">{n}</span>}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {err ? (
          <p className="px-6 py-10 text-center text-sm text-text-2">{err}</p>
        ) : !items ? (
          <ul className="flex flex-col gap-1 p-2">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="h-16 animate-pulse rounded-xl bg-surface-2/60" />
            ))}
          </ul>
        ) : shown.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-text-2">{box === "requests" ? "No message requests. Messages from traders you do not follow land here first" : q ? "No chat matches" : "No chats yet"}</p>
        ) : (
          <ul className="flex flex-col p-2">
            {shown.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onPick(c.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${active === c.id ? "bg-surface-3" : "hover:bg-surface-2"}`}
                >
                  <TraderAvatar handle={c.with.handle} src={c.with.avatar_url} size={48} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className={`truncate text-sm ${c.unread ? "font-semibold text-text" : "font-medium text-text"}`}>{c.with.display_name || `@${c.with.handle}`}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted">{ago(c.last_at)}</span>
                    </span>
                    <span className={`block truncate text-[13px] ${c.unread ? "font-medium text-text" : "text-text-2"}`}>
                      {c.last_mine ? "You: " : ""}
                      {c.last_body}
                    </span>
                  </span>
                  {c.unread && <span className="size-2.5 shrink-0 rounded-full bg-emerald" aria-label="New" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function dayLabel(unix: number) {
  const d = new Date(unix * 1000);
  const today = new Date();
  const y = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function ChatPane({ id, onBack, onGone }: { id: number; onBack: () => void; onGone: () => void }) {
  const router = useRouter();
  const [info, setInfo] = useState<ChatInfo | null>(null);
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const payOn = useFeatures().kixo_pay;
  const [dialog, setDialog] = useState<null | "delete" | "block" | { report: number }>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const lastId = useRef(0);

  const full = useCallback(() => {
    getChat(id)
      .then((r) => {
        setInfo(r.conversation);
        setMsgs((cur) => {
          // Keep older pages loaded above the latest 50.
          const older = (cur ?? []).filter((m) => m.id < (r.messages[0]?.id ?? Infinity));
          return [...older, ...r.messages];
        });
        setMore((m) => m || r.more);
        lastId.current = r.messages.at(-1)?.id ?? lastId.current;
        setErr(null);
        window.dispatchEvent(new Event(DM_EVENT));
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [id]);

  // New messages every 3 seconds; everything (hearts, unsends, seen) every 15.
  useEffect(() => {
    full();
    let n = 0;
    const tick = setInterval(() => {
      n += 1;
      if (n % 5 === 0) return full();
      getChat(id, { after: lastId.current || undefined })
        .then((r) => {
          setInfo(r.conversation);
          if (r.messages.length) {
            setMsgs((cur) => {
              const have = new Set((cur ?? []).map((m) => m.id));
              return [...(cur ?? []), ...r.messages.filter((m) => !have.has(m.id))];
            });
            lastId.current = r.messages.at(-1)!.id;
            window.dispatchEvent(new Event(DM_EVENT));
          }
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(tick);
  }, [id, full]);

  // Stay at the bottom while the reader is there.
  useEffect(() => {
    const el = scroller.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [msgs, info?.typing]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const older = async () => {
    const first = msgs?.[0]?.id;
    if (!first) return;
    const el = scroller.current;
    const before = el?.scrollHeight ?? 0;
    const r = await getChat(id, { before: first });
    setMsgs((cur) => [...r.messages, ...(cur ?? [])]);
    setMore(r.more);
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - before;
    });
  };

  const patch = (mid: number, p: Partial<ChatMessage>) => setMsgs((cur) => (cur ?? []).map((m) => (m.id === mid ? { ...m, ...p } : m)));
  const added = (m: ChatMessage) => {
    nearBottom.current = true;
    setMsgs((cur) => [...(cur ?? []).filter((x) => x.id !== m.id), m]);
    lastId.current = Math.max(lastId.current, m.id);
    window.dispatchEvent(new Event(DM_EVENT));
  };

  if (err) return <p className="m-auto px-6 text-center text-sm text-text-2">{err}</p>;
  if (!info || !msgs)
    return (
      <div className="m-auto">
        <Loader2 size={20} strokeWidth={1.5} className="animate-spin text-muted" />
      </div>
    );
  const p = info.with;
  const lastMine = [...msgs].reverse().find((m) => m.mine);
  const blockedReason = info.i_blocked ? "You blocked this trader" : info.blocked_me ? "You cannot message this trader" : null;

  return (
    <>
      <header className="flex items-center gap-3 border-b border-border px-3 py-2.5 sm:px-4">
        <button type="button" onClick={onBack} aria-label="Back to chats" className="flex size-9 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text md:hidden">
          <ArrowLeft size={18} strokeWidth={1.75} />
        </button>
        <Link href={`/u/${p.handle}`} className="flex min-w-0 items-center gap-3">
          <TraderAvatar handle={p.handle} src={p.avatar_url} size={40} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[15px] font-semibold text-text">{p.display_name || `@${p.handle}`}</span>
              <RankChip rank={p.rank} />
            </span>
            <span className="block truncate text-xs text-text-2">{info.typing ? <span className="text-emerald">typing…</span> : `@${p.handle}`}</span>
          </span>
        </Link>
        <span className="ml-auto flex items-center gap-1">
          {payOn && (
            <Link href={`/pay?to=${p.handle}`} className="flex h-9 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm text-text transition-colors hover:bg-surface-2">
              <Send size={15} strokeWidth={1.75} />
              Pay
            </Link>
          )}
          <Link href={`/u/${p.handle}`} className="hidden h-9 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm text-text transition-colors hover:bg-surface-2 sm:flex">
            <UserRound size={15} strokeWidth={1.75} />
            Profile
          </Link>
          <button type="button" onClick={(e) => setMenu(menu ? null : e.currentTarget)} aria-label="Chat options" className="flex size-9 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text">
            <MoreHorizontal size={18} strokeWidth={1.75} />
          </button>
        </span>
        {menu && (
          <Popover anchor={menu} onClose={() => setMenu(null)} align="right" label="Chat options">
            <MenuItem icon={<UserRound size={17} strokeWidth={1.75} />} label="View profile" onClick={() => (setMenu(null), router.push(`/u/${p.handle}`))} />
            <MenuItem
              icon={<Ban size={17} strokeWidth={1.75} />}
              label={info.i_blocked ? `Unblock @${p.handle}` : `Block @${p.handle}`}
              hint={info.i_blocked ? "They can message you again" : "They cannot message you or see your chats"}
              onClick={() => (setMenu(null), info.i_blocked ? void blockTrader(p.handle, false).then(full) : setDialog("block"))}
            />
            <MenuLine />
            <MenuItem icon={<Trash2 size={17} strokeWidth={1.75} />} label="Delete chat" hint="For you only; they keep theirs" danger onClick={() => (setMenu(null), setDialog("delete"))} />
          </Popover>
        )}
      </header>

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
        {/* Who this is, at the top of a new chat. */}
        {!more && (
          <div className="mb-6 flex flex-col items-center gap-2 text-center">
            <TraderAvatar handle={p.handle} src={p.avatar_url} size={72} />
            <p className="text-base font-semibold text-text">{p.display_name || `@${p.handle}`}</p>
            <p className="font-mono text-xs text-muted">@{p.handle}</p>
            <Link href={`/u/${p.handle}`} className="mt-1 h-8 rounded-full border border-border px-3.5 text-xs leading-8 text-text hover:bg-surface-2">
              View profile
            </Link>
          </div>
        )}
        {more && (
          <div className="mb-3 text-center">
            <button type="button" onClick={() => void older()} className="h-8 rounded-full px-3 text-xs text-text-2 hover:bg-surface-2 hover:text-text">
              Earlier messages
            </button>
          </div>
        )}
        <ol className="flex flex-col gap-1">
          {msgs.map((m, i) => {
            const prev = msgs[i - 1];
            const newDay = !prev || dayLabel(prev.created_at) !== dayLabel(m.created_at);
            const grouped = !!prev && prev.mine === m.mine && !newDay && m.created_at - prev.created_at < 300;
            return (
              <li key={m.id}>
                {newDay && <p className="my-3 text-center text-[11px] text-muted">{dayLabel(m.created_at)}</p>}
                <Bubble
                  m={m}
                  grouped={grouped}
                  other={p}
                  onReply={() => setReply(m)}
                  onHeart={(on) => (patch(m.id, { hearted: on }), void heartMessage(m.id, on).catch(() => patch(m.id, { hearted: !on })))}
                  onUnsend={() => (patch(m.id, { unsent: true, body: "", image_url: "", coin: null, post: null }), void unsendMessage(m.id).catch(full))}
                  onReport={() => setDialog({ report: m.id })}
                />
                {m.mine && m.id === lastMine?.id && info.seen_at >= m.created_at && <p className="mt-0.5 pr-1 text-right text-[11px] text-muted">Seen</p>}
              </li>
            );
          })}
        </ol>
        {info.typing && (
          <div className="mt-2 flex items-center gap-2">
            <TraderAvatar handle={p.handle} src={p.avatar_url} size={24} />
            <span className="flex h-8 items-center gap-1 rounded-2xl bg-surface-3 px-3" aria-label="Typing">
              {[0, 1, 2].map((d) => (
                <span key={d} className="typing-dot size-1.5 rounded-full bg-text-2" style={{ animationDelay: `${d * 160}ms` }} />
              ))}
            </span>
          </div>
        )}
      </div>

      {info.request ? (
        <div className="border-t border-border p-4 text-center">
          <p className="text-sm text-text">@{p.handle} wants to message you</p>
          <p className="mt-1 text-xs text-text-2">They will not know you saw it until you accept. Kixo never asks for your seed phrase or private key</p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <button type="button" onClick={() => setDialog("block")} className="h-10 rounded-full border border-border text-sm text-negative hover:bg-surface-2">
              Block
            </button>
            <button type="button" onClick={() => setDialog("delete")} className="h-10 rounded-full border border-border text-sm text-text hover:bg-surface-2">
              Delete
            </button>
            <button type="button" onClick={() => void acceptChat(id).then(full).then(() => window.dispatchEvent(new Event(DM_EVENT)))} className="h-10 rounded-full bg-text text-sm font-medium text-bg hover:opacity-90">
              Accept
            </button>
          </div>
        </div>
      ) : blockedReason ? (
        <p className="border-t border-border px-4 py-4 text-center text-sm text-text-2">{blockedReason}</p>
      ) : (
        <ChatComposer id={id} reply={reply} clearReply={() => setReply(null)} onSent={added} />
      )}

      {dialog === "delete" && (
        <ConfirmDialog
          title="Delete this chat?"
          body={`It is removed for you. @${p.handle} keeps their copy.`}
          action="Delete"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await clearChat(id);
            window.dispatchEvent(new Event(DM_EVENT));
            onGone();
          }}
        />
      )}
      {dialog === "block" && (
        <ConfirmDialog
          title={`Block @${p.handle}?`}
          body="They will not be able to message you. You can unblock them any time from chat settings."
          action="Block"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await blockTrader(p.handle, true);
            pushToast({ tone: "good", title: `@${p.handle} blocked` });
            full();
          }}
        />
      )}
      {dialog && typeof dialog === "object" && (
        <ReportDialog
          onClose={() => setDialog(null)}
          onSend={async (reason) => {
            await reportMessage(dialog.report, reason);
            pushToast({ tone: "good", title: "Thanks, Kixo will look at it" });
          }}
        />
      )}
    </>
  );
}

function Bubble({ m, grouped, other, onReply, onHeart, onUnsend, onReport }: { m: ChatMessage; grouped: boolean; other: ChatPerson; onReply: () => void; onHeart: (on: boolean) => void; onUnsend: () => void; onReport: () => void }) {
  const hasLink = !m.mine && LINK_RE.test(m.body);
  const tone = m.mine ? "bg-emerald text-bg" : "bg-surface-3 text-text";
  return (
    <div className={`group flex items-end gap-2 ${m.mine ? "flex-row-reverse" : ""} ${grouped ? "" : "mt-2"}`}>
      {!m.mine && <span className={`shrink-0 ${grouped ? "invisible" : ""}`}><TraderAvatar handle={other.handle} src={other.avatar_url} size={28} /></span>}
      <div className={`flex max-w-[78%] flex-col gap-1 sm:max-w-[68%] ${m.mine ? "items-end" : "items-start"}`}>
        {m.reply && (
          <p className="max-w-full truncate rounded-xl border border-border px-3 py-1.5 text-xs text-text-2">
            <Reply size={11} strokeWidth={1.75} className="mr-1 inline" />
            {m.reply.mine ? "You" : `@${other.handle}`}: {m.reply.body || "a message"}
          </p>
        )}
        {m.unsent ? (
          <p className="rounded-2xl border border-border px-3.5 py-2 text-sm text-muted italic">Message unsent</p>
        ) : (
          <>
            {m.image_url && (
              <a href={m.image_url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-2xl border border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.image_url} alt="" loading="lazy" className="max-h-72 w-auto max-w-full object-cover" />
              </a>
            )}
            {m.body && (
              <p
                onDoubleClick={() => !m.mine && onHeart(!m.hearted)}
                className={`relative rounded-[20px] px-3.5 py-2 text-[15px] leading-snug break-words whitespace-pre-wrap ${tone}`}
              >
                {m.body}
              </p>
            )}
            {m.coin && (
              <div className="w-72 max-w-full">
                <CoinChip coin={m.coin} />
              </div>
            )}
            {m.post && (
              <div className="w-80 max-w-full overflow-hidden rounded-2xl border border-border bg-surface">
                <PostCard post={m.post} nested />
              </div>
            )}
          </>
        )}
        {hasLink && (
          <p className="flex items-start gap-1.5 text-[11px] text-warning">
            <ShieldAlert size={12} strokeWidth={1.75} className="mt-0.5 shrink-0" />
            Careful with links: a site that asks you to connect or sign can empty your wallet
          </p>
        )}
        {m.hearted && (
          <span className={`-mt-2 flex size-5 items-center justify-center rounded-full border border-border bg-surface ${m.mine ? "mr-2" : "ml-2"}`} aria-label="Hearted">
            <Heart size={11} strokeWidth={2} fill="currentColor" className="pop text-negative" />
          </span>
        )}
      </div>
      {/* Actions on hover (always shown on touch screens via focus) */}
      {!m.unsent && (
        <span className="flex shrink-0 items-center gap-0.5 self-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <IconBtn label="Reply" onClick={onReply}>
            <Reply size={15} strokeWidth={1.75} />
          </IconBtn>
          {m.mine ? (
            <IconBtn label="Unsend" onClick={onUnsend}>
              <Undo2 size={15} strokeWidth={1.75} />
            </IconBtn>
          ) : (
            <>
              <IconBtn label={m.hearted ? "Remove heart" : "Heart"} onClick={() => onHeart(!m.hearted)}>
                <Heart size={15} strokeWidth={1.75} fill={m.hearted ? "currentColor" : "none"} className={m.hearted ? "text-negative" : ""} />
              </IconBtn>
              <IconBtn label="Report" onClick={onReport}>
                <Flag size={15} strokeWidth={1.75} />
              </IconBtn>
            </>
          )}
        </span>
      )}
      <span className="sr-only">{ago(m.created_at)}</span>
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="flex size-7 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-surface-2 hover:text-text">
      {children}
    </button>
  );
}

function ChatComposer({ id, reply, clearReply, onSent }: { id: number; reply: ChatMessage | null; clearReply: () => void; onSent: (m: ChatMessage) => void }) {
  const [body, setBody] = useState("");
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const lastTyping = useRef(0);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [body]);
  useEffect(() => {
    if (reply) area.current?.focus();
  }, [reply]);

  const typing = () => {
    const t = Date.now();
    if (t - lastTyping.current > 3000) {
      lastTyping.current = t;
      void sayTyping(id).catch(() => {});
    }
  };
  const send = async () => {
    if ((!body.trim() && !image) || busy) return;
    setBusy(true);
    try {
      const m = await sendMessage(id, { body: body.trim(), image_url: image || undefined, reply_to: reply?.id });
      setBody("");
      setImage("");
      clearReply();
      onSent(m);
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not send" });
    } finally {
      setBusy(false);
      area.current?.focus();
    }
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    try {
      setImage(await uploadPostImage("post", f));
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not upload" });
    } finally {
      setUploading(false);
      if (file.current) file.current.value = "";
    }
  };

  return (
    <div className="border-t border-border p-3">
      {reply && (
        <div className="mb-2 flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-xs text-text-2">
          <Reply size={13} strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate">
            Replying to {reply.mine ? "yourself" : "their message"}: {reply.body || "a message"}
          </span>
          <button type="button" onClick={clearReply} aria-label="Cancel reply" className="text-text-2 hover:text-text">
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      )}
      {image && (
        <div className="relative mb-2 inline-block overflow-hidden rounded-xl border border-border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image} alt="" className="max-h-32 w-auto" />
          <button type="button" onClick={() => setImage("")} aria-label="Remove picture" className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-black/60 text-text">
            <X size={12} strokeWidth={1.75} />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2 rounded-3xl border border-border bg-bg px-2 py-1.5 focus-within:border-emerald/50">
        <button type="button" onClick={() => file.current?.click()} disabled={uploading || !!image} aria-label="Send a picture" className="flex size-9 shrink-0 items-center justify-center rounded-full text-emerald hover:bg-emerald/10 disabled:opacity-40">
          {uploading ? <Loader2 size={18} strokeWidth={1.5} className="animate-spin" /> : <ImagePlus size={18} strokeWidth={1.75} />}
        </button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
        <textarea
          ref={area}
          value={body}
          onChange={(e) => (setBody(e.target.value), typing())}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={1}
          maxLength={1000}
          placeholder="Message… paste a coin address to share it"
          aria-label="Message"
          className="max-h-36 min-w-0 flex-1 resize-none bg-transparent py-2 text-[15px] leading-5 text-text outline-none placeholder:text-muted"
        />
        <button type="button" onClick={() => void send()} disabled={(!body.trim() && !image) || busy} aria-label="Send" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald text-bg transition-transform active:scale-95 disabled:bg-surface-3 disabled:text-muted">
          {busy ? <Loader2 size={16} strokeWidth={1.75} className="animate-spin" /> : <Send size={16} strokeWidth={1.75} />}
        </button>
      </div>
    </div>
  );
}

/** Who may message me, and the traders I blocked. */
function DmSettingsDialog({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<{ dm_from: DmFrom; blocked: ChatPerson[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    getDmSettings()
      .then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, []);
  const choose = async (v: DmFrom) => {
    if (!data) return;
    setData({ ...data, dm_from: v });
    try {
      await saveDmSettings(v);
      pushToast({ tone: "good", title: "Saved" });
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not save" });
    }
  };
  const options: [DmFrom, string, string][] = useMemo(
    () => [
      ["everyone", "Everyone", "Anyone on Kixo; people you do not follow land in Requests"],
      ["following", "People you follow", "Only traders you follow can start a chat"],
      ["nobody", "Nobody", "No new chats; the ones you have go on"],
    ],
    [],
  );
  return (
    <SmallDialog title="Chat settings" onClose={onClose}>
      {err ? (
        <p className="text-sm text-text-2">{err}</p>
      ) : !data ? (
        <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-muted" />
      ) : (
        <>
          <p className="text-sm font-medium text-text">Who can message you</p>
          <div className="mt-2 flex flex-col gap-1.5" role="radiogroup" aria-label="Who can message you">
            {options.map(([v, label, hint]) => (
              <button key={v} type="button" role="radio" aria-checked={data.dm_from === v} onClick={() => void choose(v)} className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${data.dm_from === v ? "border-emerald/50 bg-emerald/10" : "border-border hover:bg-surface-2"}`}>
                <span className="block text-sm text-text">{label}</span>
                <span className="block text-xs text-text-2">{hint}</span>
              </button>
            ))}
          </div>
          <p className="mt-5 text-sm font-medium text-text">Blocked</p>
          {data.blocked.length === 0 ? (
            <p className="mt-1 text-xs text-text-2">Nobody blocked</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1">
              {data.blocked.map((b) => (
                <li key={b.handle} className="flex items-center gap-2.5">
                  <TraderAvatar handle={b.handle} src={b.avatar_url} size={32} />
                  <span className="min-w-0 flex-1 truncate text-sm text-text">@{b.handle}</span>
                  <button
                    type="button"
                    onClick={() => void blockTrader(b.handle, false).then(() => setData({ ...data, blocked: data.blocked.filter((x) => x.handle !== b.handle) }))}
                    className="h-8 rounded-full border border-border px-3 text-xs text-text hover:bg-surface-2"
                  >
                    Unblock
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </SmallDialog>
  );
}
