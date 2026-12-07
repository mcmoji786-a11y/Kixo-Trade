"use client";

import { useEffect, useSyncExternalStore } from "react";
import { GATEWAY_HTTP } from "./gateway";
import { accessToken, currentUserId, useAccount } from "./account";

/* The user's settings, kept in their account (gateway settings.rs) so they follow them
   to every device. A copy is cached per user in the browser so pages open with them at
   once; the gateway's copy wins when it arrives. */

/** How a real trade pays to land: Kixo picks a low fee from the network (`auto`), or the
 *  user's own priority fee and tip, in SOL. Three for buying and three for selling. */
export type FeePreset = { auto: boolean; priority_sol: number; tip_sol: number; slippage_bps: number; mev: boolean };

export const DEFAULT_FEES: FeePreset[] = [
  { auto: true, priority_sol: 0.0002, tip_sol: 0.00001, slippage_bps: 1000, mev: true },
  { auto: false, priority_sol: 0.001, tip_sol: 0.001, slippage_bps: 1500, mev: true },
  { auto: false, priority_sol: 0.005, tip_sol: 0.003, slippage_bps: 2000, mev: false },
];

export type Settings = {
  trading: {
    slippage_bps: number;
    speed: "fast" | "turbo";
    mev: boolean;
    buy_presets: number[];
    sell_presets: number[];
    confirm_above_sol: number;
    quick_buy_sol: number;
    buy_fees: FeePreset[];
    sell_fees: FeePreset[];
    /** Which preset is in use (0 to 2). */
    buy_fee: number;
    sell_fee: number;
  };
  demo: { buy_presets_usd: number[]; quick_buy_usd: number };
  notifications: { trades: boolean; exits: boolean; sniper: boolean; sound: boolean; ai_alerts: boolean };
  general: { start_mode: "last" | "demo" | "real" };
  /** Daily loss limit in USD (0: off), where the day starts (minutes east of UTC), and the Danger warning. */
  safety: { daily_loss_limit_usd: number; day_offset_min: number; warn_danger: boolean; rug_exit: boolean; rug_exit_dev: boolean; rug_exit_ai: boolean; auto_insure: boolean };
};

export const DEFAULTS: Settings = {
  trading: { slippage_bps: 1000, speed: "fast", mev: true, buy_presets: [0.05, 0.1, 0.25, 0.5, 1], sell_presets: [25, 50, 75, 100], confirm_above_sol: 1, quick_buy_sol: 0.1, buy_fees: DEFAULT_FEES, sell_fees: DEFAULT_FEES, buy_fee: 0, sell_fee: 0 },
  demo: { buy_presets_usd: [10, 50, 100, 500], quick_buy_usd: 25 },
  notifications: { trades: true, exits: true, sniper: true, sound: false, ai_alerts: true },
  general: { start_mode: "last" },
  safety: { daily_loss_limit_usd: 0, day_offset_min: 0, warn_danger: true, rug_exit: false, rug_exit_dev: true, rug_exit_ai: true, auto_insure: false },
};

export type SaveState = "idle" | "saving" | "saved" | "error";
type Store = { owner: string | null; settings: Settings; loaded: boolean; save: SaveState };

let store: Store = { owner: null, settings: DEFAULTS, loaded: false, save: "idle" };
const listeners = new Set<() => void>();
const set = (s: Partial<Store>) => {
  store = { ...store, ...s };
  listeners.forEach((l) => l());
};
const SERVER: Store = { owner: null, settings: DEFAULTS, loaded: false, save: "idle" };
const cacheKey = (uid: string) => `mx.settings.${uid}`;

function merge(s: Partial<Settings> | null | undefined): Settings {
  return {
    trading: {
      ...DEFAULTS.trading,
      ...s?.trading,
      buy_fees: DEFAULT_FEES.map((d, i) => ({ ...d, ...s?.trading?.buy_fees?.[i] })),
      sell_fees: DEFAULT_FEES.map((d, i) => ({ ...d, ...s?.trading?.sell_fees?.[i] })),
    },
    demo: { ...DEFAULTS.demo, ...s?.demo },
    notifications: { ...DEFAULTS.notifications, ...s?.notifications },
    general: { ...DEFAULTS.general, ...s?.general },
    safety: { ...DEFAULTS.safety, ...s?.safety },
  };
}

/** The fee preset in use for a side. */
export function activeFee(t: Settings["trading"], side: "buy" | "sell"): FeePreset {
  return side === "buy" ? (t.buy_fees[t.buy_fee] ?? DEFAULT_FEES[0]) : (t.sell_fees[t.sell_fee] ?? DEFAULT_FEES[0]);
}

/** The current settings outside React (toasts, sounds). Defaults when signed out. */
export function getSettings(): Settings {
  return store.owner && store.owner === currentUserId() ? store.settings : DEFAULTS;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = accessToken();
  if (!token) throw new Error("Sign in first");
  const res = await fetch(`${GATEWAY_HTTP}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(text || `Request failed (${res.status})`);
  return JSON.parse(text) as T;
}

let loading: string | null = null;
let startApplied = false;
/** Loads the signed-in user's settings: the cached copy at once, the account's after. */
async function load(uid: string, onStart?: (mode: "demo" | "real") => void) {
  if (loading === uid || (store.owner === uid && store.loaded)) return;
  loading = uid;
  try {
    const cached = localStorage.getItem(cacheKey(uid));
    set({ owner: uid, settings: merge(cached ? JSON.parse(cached) : null), loaded: false });
  } catch {
    set({ owner: uid, settings: DEFAULTS, loaded: false });
  }
  try {
    const s = merge(await call<Settings>("GET", "/account/settings"));
    if (currentUserId() !== uid) return;
    set({ settings: s, loaded: true });
    try {
      localStorage.setItem(cacheKey(uid), JSON.stringify(s));
    } catch {}
    // Start mode applies once per visit, right after signing in.
    if (!startApplied && onStart && s.general.start_mode !== "last") {
      startApplied = true;
      onStart(s.general.start_mode);
    }
  } catch {
    set({ loaded: true });
  } finally {
    loading = null;
  }
}

/** The signed-in user's settings, loading them on first use. */
export function useSettings(onStart?: (mode: "demo" | "real") => void) {
  const s = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => store,
    () => SERVER,
  );
  const account = useAccount();
  const uid = account.status === "signed-in" ? (account.me?.id ?? currentUserId()) : null;
  useEffect(() => {
    if (uid) load(uid, onStart);
  }, [uid, onStart]);
  const mine = uid !== null && s.owner === uid;
  return { settings: mine ? s.settings : DEFAULTS, loaded: mine && s.loaded, save: s.save };
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** Changes settings at once in the page and saves them to the account shortly after. */
export function updateSettings(patch: (s: Settings) => Settings) {
  const uid = currentUserId();
  if (!uid || store.owner !== uid) return;
  const next = patch(store.settings);
  set({ settings: next, save: "saving" });
  try {
    localStorage.setItem(cacheKey(uid), JSON.stringify(next));
  } catch {}
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const saved = merge(await call<Settings>("PUT", "/account/settings", next));
      if (currentUserId() !== uid) return;
      // The gateway clamps values; show what it stored.
      set({ settings: saved, save: "saved" });
      try {
        localStorage.setItem(cacheKey(uid), JSON.stringify(saved));
      } catch {}
    } catch {
      set({ save: "error" });
    }
  }, 600);
}

/** Downloads everything Kixo stores about the user as a JSON file. */
export async function downloadMyData() {
  const data = await call<unknown>("GET", "/account/export");
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `monexa-data-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export const deleteMyAccount = () => call<{ ok: boolean }>("POST", "/account/delete", { confirm: "DELETE" });

/** A short tone for trade and exit pop-ups, when the user turned sounds on. */
export function playTone(good: boolean) {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = good ? 880 : 330;
    g.gain.setValueAtTime(0.06, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.2);
    o.onended = () => ctx.close();
  } catch {}
}
