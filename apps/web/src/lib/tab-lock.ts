"use client";
/* One tab runs a background engine: with Kixo open in two tabs, both would otherwise place
   the same orders. The tab holding the Web Lock runs it; when it closes, another open tab
   takes over. Browsers without Web Locks run it in every tab, as before. */
import { useEffect, useState } from "react";

export function useTabLock(name: string): boolean {
  const [held, setHeld] = useState(false);
  const supported = typeof navigator !== "undefined" && "locks" in navigator;
  useEffect(() => {
    if (!supported) return;
    const stop = new AbortController();
    let release = () => {};
    navigator.locks
      .request(name, { signal: stop.signal }, () => {
        setHeld(true);
        return new Promise<void>((done) => (release = done));
      })
      .catch(() => {});
    return () => {
      stop.abort();
      release();
      setHeld(false);
    };
  }, [name, supported]);
  return supported ? held : true;
}
