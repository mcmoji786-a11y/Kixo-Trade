import type { Metadata } from "next";
import { ShieldBoard } from "@/components/shield/shield-board";

const description = "Kixo Shield: a rug cover for new Solana coins, priced by Kixo AI. Pays 70% back if the coin falls 70% within the hour, with a live record of every coin it covered and refused";

export const metadata: Metadata = {
  title: "Kixo Shield",
  description,
  alternates: { canonical: "/shield" },
  openGraph: { title: "Kixo Shield · rug cover priced by Kixo AI", description, url: "/shield" },
};

export default function ShieldPage() {
  return <ShieldBoard />;
}
