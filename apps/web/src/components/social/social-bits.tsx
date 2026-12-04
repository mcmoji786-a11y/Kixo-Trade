"use client";
/* Small shared pieces of Community: a trader's avatar, a trade line, the follow button. */
import Link from "next/link";
import { useState } from "react";
import { follow, money, timeAgo, type SocialTrade } from "@/lib/social";
import { ReplayButton } from "@/components/replay/replay-button";
import { openReplay, positionOf, socialMarks } from "@/lib/replay";
import { tokenHref } from "@/lib/open-token";
import { useAccount, openLogin } from "@/lib/account";
import { QuickBuy } from "@/components/trade/quick-buy";
import { pushToast } from "@/lib/toast";
import { GEN_RE, GenCharacter, GenPicture } from "./gen-art";

/** A trader's picture, or the art drawn from their handle when they have none. `tone`
 *  rings it green or red: their last 30 days in profit or at a loss. */
export function TraderAvatar({ handle, size = 32, src, tone }: { handle: string; size?: number; src?: string | null; tone?: "up" | "down" | null }) {
  const ring = tone === "up" ? "ring-2 ring-positive ring-offset-2 ring-offset-bg" : tone === "down" ? "ring-2 ring-negative ring-offset-2 ring-offset-bg" : "";
  return (
    <span
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface-3 ${ring}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {src && GEN_RE.test(src) ? (
        <GenPicture value={src} />
      ) : (
        <>
          <GenCharacter seed={handle} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {src && <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />}
        </>
      )}
    </span>
  );
}

export function TradeLine({ t, now, showTrader = true, all }: { t: SocialTrade; now: number; showTrader?: boolean; /** The trader's other trades, for the Replay button. */ all?: SocialTrade[] }) {
  const buy = t.side === "buy";
  return (
    <li className="group flex min-h-16 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-2/60">
      {showTrader && t.handle && (
        <Link href={`/u/${t.handle}`} aria-label={`@${t.handle}`}>
          <TraderAvatar handle={t.handle} src={t.avatar_url} size={36} />
        </Link>
      )}
      <div className="min-w-0 flex-1 text-sm">
        <p className="truncate text-text-2">
          <span className={`mr-2 inline-block h-1.5 w-1.5 rounded-full align-middle ${buy ? "bg-positive" : "bg-negative"}`} aria-hidden="true" />
          {showTrader && t.handle && (
            <Link href={`/u/${t.handle}`} className="text-text hover:underline">
              @{t.handle}
            </Link>
          )}{" "}
          {buy ? "bought" : "sold"}{" "}
          <Link href={tokenHref(t.mint)} className="text-text hover:underline">
            {t.symbol || t.mint.slice(0, 6)}
          </Link>
        </p>
        <p className="mt-0.5 font-mono text-xs text-muted">
          {t.usd != null && <span className="text-text-2">{money(t.usd)}</span>}
          {!buy && t.realized_usd != null && (
            <span className={t.realized_usd >= 0 ? "text-positive" : "text-negative"}>
              {" "}
              · {t.realized_usd >= 0 ? "+" : ""}
              {money(t.realized_usd)} {t.realized_usd >= 0 ? "profit" : "loss"}
            </span>
          )}
          {!buy && t.realized_usd == null && t.realized_pct != null && (
            <span className={t.realized_pct >= 0 ? "text-positive" : "text-negative"}>
              {t.usd != null ? " · " : ""}
              {t.realized_pct >= 0 ? "+" : ""}
              {t.realized_pct}% {t.realized_pct >= 0 ? "profit" : "loss"}
            </span>
          )}
          {now > 0 && ` · ${timeAgo(t.ts, now)} ago`}
        </p>
      </div>
      <span className="flex items-center gap-2 md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:focus-within:opacity-100">
        {all && <ReplayButton onClick={() => openReplay({ mint: t.mint, symbol: t.symbol, who: t.handle ? `@${t.handle}'s trade` : "This trader's trade", marks: socialMarks(positionOf(all, t)) })} />}
        <QuickBuy mint={t.mint} symbol={t.symbol} />
      </span>
    </li>
  );
}

export function FollowButton({ handle, initial, onChange, quiet = false }: { handle: string; initial: boolean; onChange?: (on: boolean) => void; quiet?: boolean }) {
  const auth = useAccount();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    if (auth.status !== "signed-in") return openLogin(`/u/${handle}`);
    setBusy(true);
    try {
      const r = await follow(handle, !on);
      setOn(r.following);
      onChange?.(r.following);
    } catch (e) {
      pushToast({ tone: "bad", title: "Could not update", body: e instanceof Error ? e.message : "" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={on}
      className={`h-9 shrink-0 rounded-lg px-4 text-sm transition-colors disabled:opacity-60 ${on ? "border border-border text-text-2 hover:bg-surface-2" : quiet ? "border border-border text-text hover:border-text-2 hover:bg-surface-2" : "bg-text font-medium text-bg hover:opacity-90"}`}
    >
      {on ? "Following" : "Follow"}
    </button>
  );
}
