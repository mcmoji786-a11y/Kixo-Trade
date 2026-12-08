"use client";
/* Profile pictures and banners: resized in the browser (a square 256 px picture, a 1500 x
   500 banner), saved as WebP to the user's own folder in Supabase Storage
   ("profile-media", migration 0021), and returned as a public URL for the profile. */
import { supabase } from "./supabase";
import { currentUserId } from "./account";

const SIZES = { avatar: { w: 256, h: 256 }, banner: { w: 1500, h: 500 } } as const;
const MAX_INPUT = 15 * 1024 * 1024;

/** Cover-crops the image to the target size (centered) and encodes it as WebP. */
async function resize(file: File, w: number, h: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.max(w / bitmap.width, h / bitmap.height);
  const sw = w / scale, sh = h / scale;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot resize images");
  ctx.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, w, h);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.86));
  if (!blob) throw new Error("Could not prepare the picture");
  return blob;
}

export async function uploadProfileImage(kind: keyof typeof SIZES, file: File): Promise<string> {
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) throw new Error("Use a PNG, JPG, WebP or GIF picture");
  if (file.size > MAX_INPUT) throw new Error("That picture is too large (15 MB at most)");
  const sb = supabase();
  const uid = currentUserId();
  if (!sb || !uid) throw new Error("Sign in first");
  const { w, h } = SIZES[kind];
  const blob = await resize(file, w, h);
  const path = `${uid}/${kind}-${Date.now()}-${crypto.randomUUID().slice(0, 13)}.webp`;
  const { error } = await sb.storage.from("profile-media").upload(path, blob, { contentType: "image/webp", upsert: true, cacheControl: "31536000" });
  if (error) throw new Error(/bucket/i.test(error.message) ? "Pictures open after Kixo's database update (migration 0021)" : error.message);
  return sb.storage.from("profile-media").getPublicUrl(path).data.publicUrl;
}

/** Scales the image down to fit inside w x h (never up, never cropped), as WebP. */
async function fit(file: File, w: number, h: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, w / bitmap.width, h / bitmap.height);
  const cw = Math.round(bitmap.width * scale), ch = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot resize images");
  ctx.drawImage(bitmap, 0, 0, cw, ch);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.85));
  if (!blob) throw new Error("Could not prepare the picture");
  return blob;
}

/** A picture for a post (up to 1600 px) or a story (up to 1080 x 1920), whole, in the
 *  user's own folder. */
export async function uploadPostImage(kind: "post" | "story", file: File): Promise<string> {
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) throw new Error("Use a PNG, JPG, WebP or GIF picture");
  if (file.size > MAX_INPUT) throw new Error("That picture is too large (15 MB at most)");
  const sb = supabase();
  const uid = currentUserId();
  if (!sb || !uid) throw new Error("Sign in first");
  const blob = kind === "post" ? await fit(file, 1600, 1600) : await fit(file, 1080, 1920);
  const path = `${uid}/${kind}-${Date.now()}-${crypto.randomUUID().slice(0, 13)}.webp`;
  const { error } = await sb.storage.from("profile-media").upload(path, blob, { contentType: "image/webp", upsert: true, cacheControl: "31536000" });
  if (error) throw new Error(/bucket/i.test(error.message) ? "Pictures open after Kixo's database update (migration 0021)" : error.message);
  return sb.storage.from("profile-media").getPublicUrl(path).data.publicUrl;
}

const VIDEO_MAX = 30 * 1024 * 1024;
const VIDEO_SECS = 180;

/** How long a clip runs, read from the file in the browser. */
function clipSeconds(file: File): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    const url = URL.createObjectURL(file);
    v.onloadedmetadata = () => (URL.revokeObjectURL(url), resolve(v.duration || 0));
    v.onerror = () => (URL.revokeObjectURL(url), resolve(0));
    v.src = url;
  });
}

/** A short clip for a post (MP4 or WebM, 30 MB and 3 minutes at most), uploaded as is. */
export async function uploadPostVideo(file: File): Promise<string> {
  if (!/^video\/(mp4|webm)$/.test(file.type)) throw new Error("Videos: MP4 or WebM (iPhone: set Camera, Formats to Most Compatible)");
  if (file.size > VIDEO_MAX) throw new Error("That video is too large (30 MB at most)");
  if ((await clipSeconds(file)) > VIDEO_SECS) throw new Error("Videos up to 3 minutes");
  const sb = supabase();
  const uid = currentUserId();
  if (!sb || !uid) throw new Error("Sign in first");
  const ext = file.type === "video/webm" ? "webm" : "mp4";
  const path = `${uid}/video-${Date.now()}-${crypto.randomUUID().slice(0, 13)}.${ext}`;
  const { error } = await sb.storage.from("profile-media").upload(path, file, { contentType: file.type, upsert: true, cacheControl: "31536000" });
  if (error) throw new Error(/mime|size|exceed/i.test(error.message) ? "Videos open after Kixo's database update (migration 0025)" : error.message);
  return sb.storage.from("profile-media").getPublicUrl(path).data.publicUrl;
}
