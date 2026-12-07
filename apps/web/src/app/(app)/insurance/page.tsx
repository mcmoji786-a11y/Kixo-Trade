import type { Metadata } from "next";
import { ShieldBoard } from "@/components/shield/shield-board";

const description = "Kixo Insurance: rug cover for new Solana coins, priced by Kixo AI. Pay a small premium, get 70% back if the coin falls 70% within the hour, with a live record of every coin it insured and refused";

export const metadata: Metadata = {
  title: "Kixo Insurance",
  description,
  alternates: { canonical: "/insurance" },
  openGraph: { title: "Kixo Insurance · rug cover priced by Kixo AI", description, url: "/insurance" },
};

export default function InsurancePage() {
  return <ShieldBoard />;
}
