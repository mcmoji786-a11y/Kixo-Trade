import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPreview } from "@/components/admin/admin-preview";

/* The admin lives at a secret address: /<ADMIN_PATH> (server env only, never sent to
   browsers). Any other single-segment address that is not a page answers "not found", as
   before, so the admin cannot be found by guessing or from robots.txt; without ADMIN_PATH
   (16+ characters) there is no way in at all. The gateway still checks the admin key, the
   allowed addresses and the lockout on every admin call (admin_guard.rs).
   (It used to be a rewrite in proxy.ts to /admin-preview; behind nginx Next fetched that
   over TLS from itself and failed with 500.) */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false }, referrer: "no-referrer" };

function adminPath() {
  const p = process.env.ADMIN_PATH?.trim().replace(/^\/+|\/+$/g, "") ?? "";
  return p.length >= 16 ? p : null;
}

/** The admin. Nothing shows without the admin key, every admin route checks it on the
 *  gateway, and money or API-key changes also need the owner's emailed code. */
export default async function SecretPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  const want = adminPath();
  if (!want || decodeURIComponent(secret) !== want) notFound();
  return <AdminPreview />;
}
