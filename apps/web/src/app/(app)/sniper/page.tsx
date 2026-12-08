import { permanentRedirect } from "next/navigation";

/** The Sniper was removed (founder, 2026-12-08); old links land on Sol Radar. */
export default function SniperPage() {
  permanentRedirect("/radar");
}
