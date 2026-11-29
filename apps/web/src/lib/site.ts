/** The public site: its address and the words people search for. Set NEXT_PUBLIC_SITE_URL
 *  to the real domain (e.g. https://kixo.trade) so links in search results, the sitemap
 *  and share previews point to it. */

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const SITE_NAME = "Kixo";

/** What people type when they look for a tool like Kixo. */
export const KEYWORDS = [
  "memecoin trading terminal",
  "solana memecoin trading terminal",
  "solana trading terminal",
  "memecoin trading",
  "solana memecoin",
  "pump.fun trading",
  "new solana tokens",
  "solana token scanner",
  "memecoin sniper bot",
  "solana sniper",
  "smart money tracker",
  "solana wallet tracker",
  "rug pull checker",
  "memecoin safety score",
  "demo crypto trading",
  "paper trading memecoins",
];

/** Kixo's main pages, as search results should list them under the site (sitelinks): the
 *  sitemap, the landing's menu and footer and its structured data all use this list. */
export const MAIN_PAGES = [
  { path: "/discover", name: "Discover", about: "Trending Solana memecoins, top gainers and new pairs with live prices and safety scores" },
  { path: "/radar", name: "Sol Radar", about: "Every new Solana coin the second it launches, scored by Kixo AI" },
  { path: "/ai", name: "Kixo AI", about: "AI that reads a new coin's first minutes and gives Danger or Good odds" },
  { path: "/callouts", name: "Callouts", about: "Coins traders call, scored by Kixo from the live market" },
  { path: "/community", name: "Community", about: "Kixo traders, their posts, results and calls; follow and copy the ones who win" },
  { path: "/sniper", name: "Sniper", about: "Buy new launches automatically within your rules" },
  { path: "/smart-money", name: "Smart Money", about: "Wallets that win, tracked live, with copy trading" },
  { path: "/competition", name: "Competition", about: "The weekly trading competition on the demo account" },
  { path: "/learn", name: "Learn", about: "Guides to trading Solana memecoins safely" },
] as const;
