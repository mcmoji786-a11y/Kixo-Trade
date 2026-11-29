import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/** Search engines may read the public site and the guides; account pages stay out (the admin is not listed: its address is secret, proxy.ts). */
export default function robots(): MetadataRoute.Robots {
  // The public demo (a second copy of the app) stays out of search: kixo.trade is the site.
  if (process.env.NEXT_PUBLIC_NOINDEX === "1") return { rules: [{ userAgent: "*", disallow: "/" }] };
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/auth/", "/login", "/settings", "/portfolio"] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
