"use client";
/* "Message" on a trader's profile: opens (or starts) the chat with them. If they do not
   take messages from you, it says why. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, MessageCircle } from "lucide-react";
import { useAccount, openLogin } from "@/lib/account";
import { useFeatures } from "@/lib/features";
import { openChat } from "@/lib/messages";
import { pushToast } from "@/lib/toast";

export function MessageButton({ handle }: { handle: string }) {
  const auth = useAccount();
  const on = useFeatures().messages;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!on) return null;
  const go = async () => {
    if (auth.status !== "signed-in") return openLogin(`/u/${handle}`);
    setBusy(true);
    try {
      const r = await openChat(handle);
      router.push(`/messages?c=${r.id}`);
    } catch (e) {
      pushToast({ tone: "bad", title: e instanceof Error ? e.message : "Could not open the chat" });
      setBusy(false);
    }
  };
  return (
    <button type="button" onClick={() => void go()} disabled={busy} className="flex h-9 items-center gap-1.5 rounded-full border border-border px-4 text-sm text-text transition-colors hover:bg-surface-2 disabled:opacity-60">
      {busy ? <Loader2 size={15} strokeWidth={1.75} className="animate-spin" /> : <MessageCircle size={15} strokeWidth={1.75} />}
      Message
    </button>
  );
}
