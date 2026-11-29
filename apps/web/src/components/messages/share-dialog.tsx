"use client";
/* Sending a post to someone in chat: the latest chats, one tap each. */
import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { getInbox, sendMessage, DM_EVENT, type ChatSummary } from "@/lib/messages";
import { pushToast } from "@/lib/toast";
import { TraderAvatar } from "@/components/social/social-bits";
import { SmallDialog } from "@/components/social/posts/menu";

export function ShareToChat({ postId, onClose }: { postId: number; onClose: () => void }) {
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    getInbox("inbox")
      .then((r) => setChats(r.items.slice(0, 12)))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, []);
  const send = async (c: ChatSummary) => {
    setBusy(c.id);
    try {
      await sendMessage(c.id, { body: "", post_id: postId });
      setSent((s) => new Set(s).add(c.id));
      window.dispatchEvent(new Event(DM_EVENT));
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not send" });
    } finally {
      setBusy(null);
    }
  };
  return (
    <SmallDialog title="Send in a message" onClose={onClose}>
      {err ? (
        <p className="text-sm text-text-2">{err}</p>
      ) : !chats ? (
        <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-muted" />
      ) : chats.length === 0 ? (
        <p className="text-sm text-text-2">No chats yet. Open a trader&apos;s profile and tap Message first</p>
      ) : (
        <ul className="-mx-2 flex max-h-80 flex-col overflow-y-auto">
          {chats.map((c) => (
            <li key={c.id} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-surface-2">
              <TraderAvatar handle={c.with.handle} src={c.with.avatar_url} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-text">{c.with.display_name || `@${c.with.handle}`}</span>
                <span className="block truncate font-mono text-xs text-muted">@{c.with.handle}</span>
              </span>
              <button type="button" disabled={busy === c.id || sent.has(c.id)} onClick={() => void send(c)} className="flex h-8 items-center gap-1.5 rounded-full bg-text px-3.5 text-xs font-medium text-bg disabled:bg-surface-3 disabled:text-text-2">
                {busy === c.id ? <Loader2 size={13} className="animate-spin" /> : sent.has(c.id) ? <Check size={13} strokeWidth={2} /> : null}
                {sent.has(c.id) ? "Sent" : "Send"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </SmallDialog>
  );
}
