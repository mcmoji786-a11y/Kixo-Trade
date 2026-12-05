import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { SiteNav } from "@/components/landing/site-nav";
import { SiteFooter } from "@/components/landing/sections";
import { buttonClass } from "@/components/ui/button";
import { SharedReplayView } from "@/components/replay/shared-replay";
import { getShared } from "@/lib/replay-server";
import { build, summary } from "@/lib/replay-model";

type Props = { params: Promise<{ id: string }> };

/** A shared replay: a trade or a coin's story with Kixo AI's calls, open to anyone. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const r = await getShared(id);
  if (!r) return { title: "Replay not found", robots: { index: false } };
  const coin = r.data.symbol || r.data.mint.slice(0, 6);
  const title = `${coin} replay on Kixo`;
  const result = summary(r.marks)?.label;
  const description = build(r.data, r.marks, r.created).aiLead ?? (result ? `${r.who}: ${result}, played back with Kixo AI's calls` : `${r.who}, played back with Kixo AI's calls`);
  return {
    title,
    description,
    robots: { index: false },
    openGraph: { title, description, url: `/r/${id}` },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default function ReplayPage({ params }: Props) {
  return (
    <>
      <SiteNav />
      <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:py-14">
        <Suspense fallback={<div className="skel h-[560px] rounded-2xl" />}>
          <Shared params={params} />
        </Suspense>
        <section className="mt-8 rounded-2xl border border-border bg-surface px-6 py-6">
          <h2 className="text-lg font-medium text-text">Kixo AI warns you before a Solana coin crashes</h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-text-2">
            Every new coin is read in its first 30 seconds and again at 2 minutes. Trade with live prices on a free demo account, and replay any trade with the AI&apos;s calls on the chart
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/" className={buttonClass("primary")}>
              Try Kixo free
            </Link>
            <Link href="/learn" className={buttonClass("secondary")}>
              How the AI works
            </Link>
          </div>
          <p className="mt-4 text-xs text-muted">Not financial advice. Kixo AI gives chances from past launches, never certainties</p>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

async function Shared({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await getShared(id);
  if (!r) notFound();
  return <SharedReplayView replay={r} />;
}
