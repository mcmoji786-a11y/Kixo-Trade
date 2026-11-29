"use client";
/* Chat between traders (gateway messages.rs, migration 0026). */
import { useEffect, useState } from "react";
import { GATEWAY_HTTP } from "./gateway";
import { accessToken, useAccount } from "./account";
import { useFeatures } from "./features";
import type { CallerRank, CoinCard, Post } from "./posts";

export type ChatPerson = { handle: string; display_name: string; avatar_url: string; rank?: CallerRank | null };
export type ChatSummary = { id: number; with: ChatPerson; last_body: string; last_mine: boolean; last_at: number; unread: boolean; request: boolean };
export type ChatMessage = {
  id: number;
  mine: boolean;
  body: string;
  image_url: string;
  coin: CoinCard | null;
  post: Post | null;
  reply: { id: number; mine: boolean; body: string } | null;
  reply_to: number | null;
  hearted: boolean;
  unsent: boolean;
  created_at: number;
};
export type ChatInfo = { id: number; with: ChatPerson; request: boolean; accepted: boolean; started_by_me: boolean; i_blocked: boolean; blocked_me: boolean; seen_at: number; typing: boolean };
export type DmFrom = "everyone" | "following" | "nobody";

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = accessToken();
  if (!token) throw new Error("Sign in first");
  const res = await fetch(`${GATEWAY_HTTP}${path}`, {
    ...init,
    cache: "no-store",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(/not set up/i.test(text) ? "Chat opens after Kixo's database update (migration 0026)" : text || `Request failed (${res.status})`);
  return JSON.parse(text) as T;
}

export const getInbox = (box: "inbox" | "requests") => call<{ items: ChatSummary[] }>(`/dm?box=${box}`);
export const getUnread = () => call<{ chats: number; requests: number }>("/dm/unread");
export const canMessage = (handle: string) => call<{ can: boolean; reason: string | null; conversation: number | null; blocked: boolean }>(`/dm/can/${encodeURIComponent(handle)}`);
export const openChat = (handle: string) => call<{ id: number }>(`/dm/to/${encodeURIComponent(handle)}`, { method: "POST" });
export const getChat = (id: number, opts: { after?: number; before?: number } = {}) =>
  call<{ conversation: ChatInfo; messages: ChatMessage[]; more: boolean }>(`/dm/${id}${opts.after ? `?after=${opts.after}` : opts.before ? `?before=${opts.before}` : ""}`);
export const sendMessage = (id: number, b: { body: string; image_url?: string; mint?: string; post_id?: number; reply_to?: number }) => call<ChatMessage>(`/dm/${id}`, { method: "POST", body: JSON.stringify(b) });
export const acceptChat = (id: number) => call<{ accepted: boolean }>(`/dm/${id}/accept`, { method: "POST" });
export const sayTyping = (id: number) => call<{ ok: boolean }>(`/dm/${id}/typing`, { method: "POST" });
export const clearChat = (id: number) => call<{ cleared: boolean }>(`/dm/${id}`, { method: "DELETE" });
export const unsendMessage = (mid: number) => call<{ unsent: boolean }>(`/dm/m/${mid}`, { method: "DELETE" });
export const heartMessage = (mid: number, on: boolean) => call<{ hearted: boolean }>(`/dm/m/${mid}/heart`, { method: "POST", body: JSON.stringify({ on }) });
export const reportMessage = (mid: number, reason: string) => call<{ reported: boolean }>(`/dm/m/${mid}/report`, { method: "POST", body: JSON.stringify({ reason }) });
export const blockTrader = (handle: string, on: boolean) => call<{ blocked: boolean }>(`/block/${encodeURIComponent(handle)}`, { method: on ? "POST" : "DELETE" });
export const getDmSettings = () => call<{ dm_from: DmFrom; blocked: ChatPerson[] }>("/dm/settings");
export const saveDmSettings = (dm_from: DmFrom) => call<{ dm_from: DmFrom }>("/dm/settings", { method: "PUT", body: JSON.stringify({ dm_from }) });

/** Fired after reading or sending, so unread counts refresh at once. */
export const DM_EVENT = "kixo:dm";

/** Chats with something new and requests waiting, every 20 seconds while signed in. */
export function useUnreadDm() {
  const auth = useAccount();
  const on = useFeatures().messages && auth.status === "signed-in";
  const [n, setN] = useState({ chats: 0, requests: 0 });
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const load = () =>
      getUnread()
        .then((r) => alive && setN(r))
        .catch(() => {});
    void load();
    const id = setInterval(load, 20_000);
    window.addEventListener(DM_EVENT, load);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener(DM_EVENT, load);
    };
  }, [on]);
  return on ? n : { chats: 0, requests: 0 };
}

/** A link in a message: shown with a warning, since wallet-draining sites spread by DM. */
export const LINK_RE = /(https?:\/\/[^\s]+|www\.[^\s]+)/i;
