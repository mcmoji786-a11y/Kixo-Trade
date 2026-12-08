import { Suspense } from "react";
import type { Metadata } from "next";
import { PayBoard } from "@/components/pay/pay-board";

export const metadata: Metadata = {
  title: "Kixo Pay",
  description: "Send SOL to anyone on Kixo by their name, from your Kixo wallet to theirs, signed in your browser",
  alternates: { canonical: "/pay" },
};

export default function PayPage() {
  // The form reads ?to=&sol=&note= (a payment request link), which needs a Suspense boundary.
  return (
    <Suspense>
      <PayBoard />
    </Suspense>
  );
}
