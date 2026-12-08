// Navigation from MONEXA_MASTER_SPEC.md section 18.
// `phase` is the roadmap phase where the section gets real functionality.
// `live` marks sections that already work with real data.
import type { LucideIcon } from "lucide-react";
import {
  MessageCircle,
  Brain,
  ChartPie,
  Compass,
  Crosshair,
  Gift,
  LifeBuoy,
  Megaphone,
  Newspaper,
  Radar,
  ScanEye,
  ScanSearch,
  Send,
  Settings,
  ShieldCheck,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";

/** `flag`: shown only while that admin switch is on. */
export type NavItem = { slug: string; label: string; phase: string; icon: LucideIcon; live?: boolean; flag?: "kixo_pay" };
export type NavGroup = { label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Markets",
    items: [
      { slug: "discover", label: "Discover", phase: "Phase 1", icon: Compass, live: true },
      { slug: "radar", label: "Sol Radar", phase: "Phase 1", icon: Radar, live: true },
    ],
  },
  {
    label: "Tools",
    items: [
      { slug: "sniper", label: "Sniper", phase: "Phase 1", icon: Crosshair, live: true },
      { slug: "ai", label: "Kixo AI", phase: "Phase 2", icon: ScanSearch, live: true },
      { slug: "insurance", label: "Kixo Insurance", phase: "Phase 2", icon: ShieldCheck, live: true },
      { slug: "smart-money", label: "Smart Money", phase: "Phase 1", icon: Brain, live: true },
      { slug: "tracker", label: "Wallet Tracker", phase: "Phase 1", icon: ScanEye, live: true },
      { slug: "wallets", label: "Wallet Monitor", phase: "Phase 1", icon: Wallet, live: true },
    ],
  },
  {
    label: "Account",
    items: [
      { slug: "portfolio", label: "Portfolio", phase: "Phase 1", icon: ChartPie, live: true },
      { slug: "community", label: "Community", phase: "Phase 2", icon: Users, live: true },
      { slug: "callouts", label: "Callouts", phase: "Phase 2", icon: Megaphone, live: true },
      { slug: "messages", label: "Messages", phase: "Phase 2", icon: MessageCircle, live: true },
      { slug: "pay", label: "Kixo Pay", phase: "Phase 3", icon: Send, live: true, flag: "kixo_pay" },
      { slug: "competition", label: "Competition", phase: "Phase 1", icon: Trophy, live: true },
      { slug: "rewards", label: "Rewards", phase: "Phase 1", icon: Gift, live: true },
    ],
  },
  {
    label: "Help",
    items: [
      { slug: "news", label: "News", phase: "Phase 6", icon: Newspaper, live: true },
      { slug: "support", label: "Support", phase: "Phase 6", icon: LifeBuoy, live: true },
      { slug: "settings", label: "Settings", phase: "Phase 3", icon: Settings, live: true },
    ],
  },
];

export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Sections that have their own page and must not use the placeholder route. */
export const BUILT = new Set(["discover", "radar", "smart-money", "wallets", "tracker", "sniper", "rewards", "portfolio", "competition", "settings", "support", "news", "ai", "community", "kols", "x-tracker", "callouts", "messages"]);
