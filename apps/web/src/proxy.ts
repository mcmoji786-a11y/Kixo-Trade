import { NextResponse, type NextRequest } from "next/server";

/* The admin lives at a secret address: /<ADMIN_PATH> (server env only, never sent to
   browsers; 16+ characters, else there is no way in at all). Opening it gives this browser
   a pass (an httpOnly cookie holding a hash of the address) and sends it on to the admin
   page, /admin-preview, which answers "not found" to anyone without the pass, so the admin
   cannot be found by guessing or from robots.txt. The gateway still checks the admin key,
   the allowed addresses and the lockout on every admin call (admin_guard.rs).
   No rewrites: behind nginx (X-Forwarded-Proto https) Next treated a rewrite to its own
   page as external and fetched https://localhost:3103 over TLS from itself (500). */

const HIDDEN = "/admin-preview";
const PASS = "kixo_admin_pass";
/** The pass lasts half a day. */
const PASS_SECS = 12 * 3600;

function secretPath() {
  const s = process.env.ADMIN_PATH?.trim().replace(/^\/+|\/+$/g, "") ?? "";
  return s.length >= 16 ? s : null;
}

async function passFor(secret: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`kixo-admin:${secret}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

const notFound = () =>
  new NextResponse("<!doctype html><title>Not found</title><p style=\"font-family:sans-serif;color:#888\">Not found</p>", {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" },
  });

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const secret = secretPath();

  if (secret && path === `/${secret}`) {
    // The address the visitor used (Host and the forwarded scheme), not Next's own view
    // (https://localhost:3103 behind nginx).
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host;
    const scheme = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.nextUrl.protocol.replace(":", "");
    const res = new NextResponse(null, { status: 302, headers: { location: `${scheme}://${host}${HIDDEN}`, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" } });
    res.cookies.set(PASS, await passFor(secret), { httpOnly: true, secure: true, sameSite: "strict", path: HIDDEN, maxAge: PASS_SECS });
    return res;
  }
  if (path === HIDDEN || path.startsWith(`${HIDDEN}/`)) {
    const pass = req.cookies.get(PASS)?.value;
    if (!secret || !pass || pass !== (await passFor(secret))) return notFound();
    const res = NextResponse.next();
    res.headers.set("x-robots-tag", "noindex, nofollow");
    res.headers.set("cache-control", "no-store");
    res.headers.set("referrer-policy", "no-referrer");
    return res;
  }
  return NextResponse.next();
}

export const config = {
  // Pages only: not Next's own files, images or other static files.
  matcher: ["/((?!_next/|.*\\.[a-zA-Z0-9]+$).*)"],
};
