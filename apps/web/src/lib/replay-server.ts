/* A saved replay read on the server (share page and its preview picture). The gateway is
   reached directly on this machine, not through the public address, so the site's own
   protection never blocks it. Saved replays never change, so they are cached. */
import { cacheLife } from "next/cache";
import type { SharedReplay } from "./replay";

const GATEWAY = (process.env.GATEWAY_INTERNAL_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");

export async function getShared(id: string): Promise<SharedReplay | null> {
  "use cache";
  cacheLife("hours");
  if (!/^[A-Za-z0-9]{10}$/.test(id)) return null;
  try {
    const r = await fetch(`${GATEWAY}/replay/shared/${id}`);
    if (!r.ok) return null;
    return (await r.json()) as SharedReplay;
  } catch {
    return null;
  }
}
