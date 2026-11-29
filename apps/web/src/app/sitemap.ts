import type { MetadataRoute } from "next";
import { GUIDES } from "@/lib/guides";
import { MAIN_PAGES, SITE_URL } from "@/lib/site";

/** The pages search engines should know about: the site, its main pages (they become the
 *  links Google shows under Kixo) and the guides. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, changeFrequency: "weekly", priority: 1 },
    ...MAIN_PAGES.filter((m) => m.path !== "/learn").map((m) => ({ url: `${SITE_URL}${m.path}`, changeFrequency: "daily" as const, priority: 0.9 })),
    { url: `${SITE_URL}/learn`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${SITE_URL}/terms`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/creators`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/developers`, changeFrequency: "monthly", priority: 0.4 },
    { url: `${SITE_URL}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    ...GUIDES.map((g) => ({ url: `${SITE_URL}/learn/${g.slug}`, lastModified: new Date(`${g.updated}T00:00:00Z`), changeFrequency: "monthly" as const, priority: 0.7 })),
  ];
}
