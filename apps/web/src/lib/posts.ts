"use client";
/* Posts and stories (gateway posts.rs, migration 0024): the For You, Following and Latest
   feeds, threads, writing, likes, reposts and quotes, reports, and 24-hour stories. */
import { GATEWAY_HTTP } from "./gateway";
import { accessToken } from "./account";
import type { Callout } from "./callouts";

/** A caller's earned rank (from their whole record of calls). */
export type CallerRank = { key: "new" | "caller" | "pro" | "top"; label: string; score: number; calls: number };
export type PostAuthor = { handle: string; display_name: string; avatar_url: string; rank?: CallerRank | null };
export type CoinCard = { mint: string; symbol: string; image: string | null; mc: number | null; change_1h_pct: number | null };

export type Post = {
  id: number;
  kind: "post" | "reply" | "repost" | "quote";
  author: PostAuthor;
  body: string;
  image_url: string;
  /** A short clip (migration 0025); empty when none. */
  video_url?: string;
  coin: CoinCard | null;
  call: Callout | null;
  reply_to: number | null;
  reply_to_handle: string | null;
  /** The reposted or quoted post. */
  original?: Post;
  likes: number;
  /** How many signed-in people saw it (migration 0027); null before. */
  views?: number | null;
  replies: number;
  reposts: number;
  liked: boolean;
  reposted: boolean;
  own: boolean;
  /** Unix seconds. */
  created_at: number;
};

export type FeedTab = "foryou" | "following" | "latest";
export type StoryItem = { id: number; image_url: string; body: string; coin: CoinCard | null; post?: Post | null; created_at: number; seen: boolean; views?: number | null };
export type StoryPerson = { author: PostAuthor; items: StoryItem[]; all_seen: boolean; own: boolean };

async function call<T>(path: string, init: RequestInit = {}, auth = false): Promise<T> {
  const token = accessToken();
  if (auth && !token) throw new Error("Sign in first");
  const res = await fetch(`${GATEWAY_HTTP}${path}`, {
    ...init,
    cache: "no-store",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(/not set up/i.test(text) ? "Posts open after Kixo's database update (migration 0024)" : text || `Request failed (${res.status})`);
  return JSON.parse(text) as T;
}

export const getPosts = (tab: FeedTab, cursor?: number) =>
  call<{ items: Post[]; more: boolean }>(`/posts?tab=${tab}${cursor != null ? (tab === "foryou" ? `&page=${cursor}` : `&before=${cursor}`) : ""}`, {}, tab === "following");
export const getThread = (id: number) => call<{ post: Post; parent: Post | null; replies: Post[] }>(`/posts/${id}`);
export const getUserPosts = (handle: string, replies = false, before?: number) =>
  call<{ items: Post[]; more: boolean }>(`/posts/u/${encodeURIComponent(handle)}?replies=${replies}${before ? `&before=${before}` : ""}`);
export const createPost = (b: { body: string; image_url?: string; video_url?: string; mint?: string; reply_to?: number; repost_of?: number; callout_id?: number }) =>
  call<Post>("/posts", { method: "POST", body: JSON.stringify(b) }, true);
export const deletePost = (id: number) => call<{ deleted: number }>(`/posts/${id}`, { method: "DELETE" }, true);
export const likePost = (id: number, on: boolean) => call<{ liked: boolean }>(`/posts/${id}/like`, { method: on ? "POST" : "DELETE" }, true);
export const undoRepost = (id: number) => call<{ reposted: boolean }>(`/posts/${id}/repost`, { method: "DELETE" }, true);
/** Posts the viewer has seen (each counted once per viewer). */
export const markSeen = (ids: number[]) => call<{ seen: number }>("/posts/seen", { method: "POST", body: JSON.stringify({ ids }) }, true);
export const reportPost = (id: number, reason: string) => call<{ reported: boolean }>(`/posts/${id}/report`, { method: "POST", body: JSON.stringify({ reason }) }, true);

export const getStories = (handle?: string) => call<{ people: StoryPerson[] }>(`/stories${handle ? `?handle=${encodeURIComponent(handle)}` : ""}`);
export const createStory = (b: { image_url?: string; body?: string; mint?: string; post_id?: number }) => call<{ story: number }>("/stories", { method: "POST", body: JSON.stringify(b) }, true);
export const deleteStory = (id: number) => call<{ deleted: number }>(`/stories/${id}`, { method: "DELETE" }, true);
export const seeStory = (id: number) => call<{ seen: boolean }>(`/stories/${id}/seen`, { method: "POST" }, true);

/** Fired after the viewer posts, so feeds reload. */
export const POSTED_EVENT = "kixo:posted";
export const BODY_MAX = 500;
export const STORY_MAX = 200;

export function ago(unix: number, now = Date.now() / 1000) {
  const s = Math.max(0, now - unix);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d`;
  return new Date(unix * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
