import type { Metadata } from "next";
import { CalloutsBoard } from "@/components/callouts/callouts-board";

export const metadata: Metadata = {
  title: "Callouts",
  description: "Solana memecoin calls by Kixo traders, each scored from the live market: where it was called, how high it went, whether it doubled before it halved, and whether the caller sold",
  alternates: { canonical: "/callouts" },
  openGraph: { title: "Kixo Callouts · memecoin calls with an honest score", description: "Solana memecoin calls by Kixo traders, each scored from the live market", url: "/callouts" },
};

export default function CalloutsPage() {
  return <CalloutsBoard />;
}
