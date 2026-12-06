"use client";
/* The replay as a video to post (1080 x 1350, 4:5 for X, Instagram and TikTok): a header
   with the coin and whose trade it is, a candlestick chart in market cap with Kixo AI's
   calls and the buys and sells on it, then the result in big numbers and what Kixo AI said
   before the move. Recorded from a canvas: MP4 where the browser can, otherwise WebM. */
import { pushToast } from "@/lib/toast";
import { C, priceAt, type Model } from "@/lib/replay-model";
import type { ReplaySpec } from "@/lib/replay";

const VW = 1080;
const VH = 1350;
/** The proof format (Reels, TikTok, Shorts): 9:16. */
const PW = 1080;
const PH = 1920;
const PLAY_SECS = 10;
const HOLD_SECS = 2.5;
const SLOTS = 54;
const BRAND = { bg: "#0b0c0b", card: "#111311", panel: "#161816", line: "rgba(245,244,239,0.08)", text: "#F5F4EF", muted: "#8A8F8A", green: "#1DBF73" };

/** "card": the trade card (4:5). "proof": what Kixo AI said and what happened (9:16). */
export type VideoFormat = "card" | "proof";

/** Whether a replay has a call worth a proof post (Danger, Careful or Good odds). */
export function hasProof(m: Model) {
  return !!proofCall(m);
}

/** The finished frame as a picture (a screenshot post). */
export async function savePicture(spec: ReplaySpec, m: Model, format: VideoFormat) {
  const { cv, frame } = await setup(spec, m, format);
  frame(1);
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/png"));
  if (!blob) throw new Error("Could not make the picture");
  download(blob, `${fileBase(spec, format)}.png`);
}

async function setup(spec: ReplaySpec, m: Model, format: VideoFormat) {
  const cv = document.createElement("canvas");
  cv.width = format === "proof" ? PW : VW;
  cv.height = format === "proof" ? PH : VH;
  const g = cv.getContext("2d");
  if (!g) throw new Error("No canvas");
  const assets = await loadAssets();
  const story = storyOf(spec, m);
  // The proof shows the call and the hour after it, not a coin's whole day.
  const pm = format === "proof" ? focus(m) : m;
  const frame = (p: number) => (format === "proof" ? paintProof(g, pm, story, assets, p) : paint(g, spec, m, story, assets, p));
  return { cv, frame };
}

const fileBase = (spec: ReplaySpec, format: VideoFormat) => `kixo-${format === "proof" ? "ai-call" : "replay"}-${(spec.symbol || spec.mint.slice(0, 6)).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export async function recordVideo(spec: ReplaySpec, m: Model, tick: (s: number | null) => void, format: VideoFormat = "card") {
  const types = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const type = types.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("This browser cannot record video");
  const { cv, frame } = await setup(spec, m, format);
  frame(0);
  const stream = cv.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(250);
  const total = (PLAY_SECS + HOLD_SECS) * 1000;
  const start = performance.now();
  await new Promise<void>((done) => {
    const step = () => {
      const t = performance.now() - start;
      frame(ease(Math.min(1, t / (PLAY_SECS * 1000))));
      tick(Math.ceil((total - t) / 1000));
      if (t < total) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  });
  await new Promise<void>((r) => {
    rec.onstop = () => r();
    rec.stop();
  });
  const ext = type.startsWith("video/mp4") ? "mp4" : "webm";
  download(new Blob(chunks, { type: type.split(";")[0] }), `${fileBase(spec, format)}.${ext}`);
  if (ext === "webm") pushToast({ tone: "info", title: "Saved as WebM", body: "X takes MP4: convert it, or post on Telegram as is" });
}

/** A little slower at the end, so the result lands. */
const ease = (x: number) => 1 - Math.pow(1 - x, 1.6);

type Assets = { wordmark: HTMLImageElement | null; font: string; mono: string };

async function loadAssets(): Promise<Assets> {
  const body = getComputedStyle(document.body);
  const font = body.fontFamily || "ui-sans-serif, system-ui, sans-serif";
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "ui-monospace, SFMono-Regular, Menlo, monospace";
  const wordmark = await new Promise<HTMLImageElement | null>((res) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = "/brand/kixo-wordmark-on-dark.svg";
  });
  return { wordmark, font, mono };
}

/** What the video says in words and numbers, worked out once. */
type Story = {
  title: string;
  who: string;
  status: string;
  date: string;
  /** Trade: total cost, realised result, when the position closed (null: still open). */
  cost: number;
  pnl: number | null;
  closedAt: number | null;
  entry: number;
};

function storyOf(spec: ReplaySpec, m: Model): Story {
  const buys = spec.marks.filter((x) => x.side === "buy");
  const sells = spec.marks.filter((x) => x.side === "sell");
  const cost = buys.reduce((a, x) => a + (x.usd ?? 0), 0);
  const pnl = sells.length && sells.every((x) => x.realized != null) ? sells.reduce((a, x) => a + (x.realized ?? 0), 0) : null;
  const closedAt = sells.length ? Math.max(...sells.map((x) => x.ts)) : null;
  const when = new Date((spec.marks[0]?.ts ?? m.firstBuy) * 1000);
  return {
    title: spec.symbol || spec.mint.slice(0, 6),
    who: spec.who,
    status: spec.marks.length ? (sells.length ? "Closed" : "Open") : "Coin story",
    date: when.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    cost,
    pnl,
    closedAt,
    entry: priceAt(m.bars, m.firstBuy) || m.ref,
  };
}

function paint(g: CanvasRenderingContext2D, spec: ReplaySpec, m: Model, s: Story, a: Assets, p: number) {
  const F = (w: number, px: number, mono = false) => `${w} ${px}px ${mono ? a.mono : a.font}`;
  const now = m.t0 + (m.t1 - m.t0) * p;
  g.fillStyle = BRAND.bg;
  g.fillRect(0, 0, VW, VH);
  // The card.
  const cx = 40;
  const cy = 40;
  const cw = VW - 80;
  const ch = VH - 190;
  g.fillStyle = BRAND.card;
  rr(g, cx, cy, cw, ch, 40);
  g.fill();
  g.strokeStyle = BRAND.line;
  g.lineWidth = 2;
  g.stroke();

  // Header: coin initial, name, whose trade, status; date on the right.
  const hx = cx + 48;
  const hy = cy + 48;
  g.fillStyle = "#1c1f1c";
  g.beginPath();
  g.arc(hx + 44, hy + 44, 44, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = BRAND.text;
  g.font = F(600, 40);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(s.title.slice(0, 1).toUpperCase(), hx + 44, hy + 46);
  g.textAlign = "start";
  g.textBaseline = "alphabetic";
  g.font = F(600, 46);
  g.fillText(clip(g, s.title, 520), hx + 116, hy + 40);
  g.font = F(400, 28);
  g.fillStyle = BRAND.muted;
  g.fillText(clip(g, s.who, 520), hx + 116, hy + 84);
  g.font = F(400, 28);
  const dw = g.measureText(s.date).width;
  g.fillText(s.date, cx + cw - 48 - dw, hy + 36);
  // Status pill.
  g.font = F(500, 24);
  const sw = g.measureText(s.status).width + 32;
  const sx = cx + cw - 48 - sw;
  g.fillStyle = s.status === "Open" ? "rgba(79,227,255,0.12)" : "rgba(29,191,115,0.12)";
  rr(g, sx, hy + 58, sw, 40, 10);
  g.fill();
  g.fillStyle = s.status === "Open" ? C.cyan : BRAND.green;
  g.fillText(s.status, sx + 16, hy + 86);

  // The chart.
  const chart = { x: cx + 48, y: cy + 262, w: cw - 96 - 150, h: 420 };
  drawCandles(g, m, s, a, chart, now, F);

  // The result panel.
  const px = cx + 48;
  const py = cy + 760;
  const pw = cw - 96;
  const ph = 300;
  g.fillStyle = BRAND.panel;
  rr(g, px, py, pw, ph, 28);
  g.fill();
  g.strokeStyle = BRAND.line;
  g.stroke();
  // Kixo AI's call, the line only Kixo has.
  const call = m.events.filter((e) => (e.kind === "early" || e.kind === "score") && e.t <= now).pop();
  g.font = F(500, 30);
  // The headline is about the first call that says something; its dot takes that call's colour.
  const said = m.events.find((e) => (e.kind === "early" || e.kind === "score") && e.t <= now && !e.text.endsWith("Calm"));
  if (m.aiLead && call) {
    g.fillStyle = (said ?? call).color;
    g.beginPath();
    g.arc(px + 44, py + 56, 9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = BRAND.text;
    wrap(g, m.aiLead, px + 66, py + 66, pw - 100, 40, 2);
  } else if (call) {
    g.fillStyle = call.color;
    g.beginPath();
    g.arc(px + 44, py + 56, 9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = BRAND.text;
    g.fillText(clip(g, call.sub ? `${call.text} · ${call.sub}` : call.text, pw - 100), px + 66, py + 66);
  } else {
    g.fillStyle = BRAND.muted;
    g.fillText("Kixo AI reads every new Solana coin at 30 s and 2 min", px + 44, py + 66);
  }
  // The big number.
  const big = bigNumber(m, s, now);
  g.font = F(600, 104, true);
  g.fillStyle = big.color;
  const bw = g.measureText(big.main).width;
  g.font = F(500, 40, true);
  const subW = big.sub ? g.measureText(big.sub).width + 24 : 0;
  const bx = px + (pw - bw - subW) / 2;
  g.font = F(600, 104, true);
  g.fillText(big.main, bx, py + 222);
  if (big.sub) {
    g.font = F(500, 40, true);
    g.fillStyle = big.color;
    g.fillText(big.sub, bx + bw + 24, py + 216);
  }
  g.font = F(400, 26);
  g.fillStyle = BRAND.muted;
  const lw = g.measureText(big.label).width;
  g.fillText(big.label, px + (pw - lw) / 2, py + 270);

  // Footer: the wordmark and where to try it.
  const fy = VH - 95;
  if (a.wordmark) g.drawImage(a.wordmark, 56, fy - 30, 154, 60);
  else {
    g.fillStyle = BRAND.text;
    g.font = F(600, 52);
    g.fillText("kixo", 56, fy + 18);
  }
  g.fillStyle = BRAND.text;
  g.font = F(500, 32);
  const cta = "Try it free at kixo.trade";
  g.fillText(cta, VW - 56 - g.measureText(cta).width, fy + 2);
  g.fillStyle = BRAND.muted;
  g.font = F(400, 22);
  const nfa = "Not financial advice";
  g.fillText(nfa, VW - 56 - g.measureText(nfa).width, fy + 36);
}

/** The headline number: a trade's result (live while open), or a coin's move from launch. */
function bigNumber(m: Model, s: Story, now: number): { main: string; sub: string | null; label: string; color: string } {
  const at = priceAt(m.bars, Math.min(now, m.t1));
  if (s.closedAt != null && now >= s.closedAt && s.pnl != null) {
    const pct = s.cost > 0 ? (s.pnl / s.cost) * 100 : null;
    return { main: money(s.pnl), sub: pct == null ? null : `(${arrow(pct)})`, label: "Realised result, fees included", color: s.pnl >= 0 ? BRAND.green : C.neg };
  }
  if (s.cost > 0) {
    const pct = s.entry > 0 ? (at / s.entry - 1) * 100 : 0;
    if (now < m.firstBuy) return { main: "Watching", sub: null, label: "Before the first buy", color: BRAND.muted };
    return { main: arrow(pct), sub: null, label: s.closedAt == null ? "Since the buy, still holding" : "Since the buy", color: pct >= 0 ? BRAND.green : C.neg };
  }
  const pct = m.ref > 0 ? (at / m.ref - 1) * 100 : 0;
  return { main: arrow(pct), sub: null, label: "Price move since launch", color: pct >= 0 ? BRAND.green : C.neg };
}

/* ---------------- The proof format: what Kixo AI said, then what happened ---------------- */

type Call = { t: number; word: string; tone: "bad" | "warn" | "good"; color: string; chance: string; kind: "early" | "score" };

/** The first call that says something (Danger, Careful, Good odds). */
function proofCall(m: Model): Call | null {
  const e = m.events.find((x) => (x.kind === "early" || x.kind === "score") && !x.text.endsWith("Calm"));
  if (!e) return null;
  const word = e.text.split(": ")[1] ?? "";
  const tone = word === "Danger" ? "bad" : word === "Careful" ? "warn" : "good";
  return { t: e.t, word, tone, color: e.color, chance: e.sub ?? "", kind: e.kind as "early" | "score" };
}

/** The model cut to the call's story: from the start to a little after the deepest move in
 *  the hour after the call (at least 10 minutes after it). */
function focus(m: Model): Model {
  const c = proofCall(m);
  if (!c) return m;
  const r = afterCall({ ...m, candles: m.candles.filter((x) => x.t <= c.t + 3600) }, c);
  const move = c.tone === "good" ? r.roseIn : r.fellIn;
  const t1 = Math.min(m.t1, c.t + Math.min(3600, Math.max(600, move * 1.4 + 60)));
  if (t1 >= m.t1) return m;
  const bars = m.bars.filter((b) => b.t <= t1);
  const last = bars[bars.length - 1];
  if (last && last.t < t1) bars.push({ t: t1, c: last.c });
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bars) {
    lo = Math.min(lo, b.c);
    hi = Math.max(hi, b.c);
  }
  return { ...m, t1, bars, lo, hi, candles: m.candles.filter((x) => x.t <= t1), events: m.events.filter((e) => e.t <= t1) };
}

/** What happened after the call: the deepest fall (or highest rise) and how long it took. */
function afterCall(m: Model, c: Call) {
  const p0 = priceAt(m.bars, c.t);
  const after = m.candles.filter((x) => x.t >= c.t);
  let low = { v: p0, t: c.t };
  let high = { v: p0, t: c.t };
  for (const x of after) {
    if (x.l < low.v) low = { v: x.l, t: x.t };
    if (x.h > high.v) high = { v: x.h, t: x.t };
  }
  return { p0, fell: p0 > 0 ? (1 - low.v / p0) * 100 : 0, fellIn: low.t - c.t, rose: p0 > 0 ? (high.v / p0 - 1) * 100 : 0, roseIn: high.t - c.t };
}

function paintProof(g: CanvasRenderingContext2D, m: Model, s: Story, a: Assets, p: number) {
  const F = (w: number, px: number, mono = false) => `${w} ${px}px ${mono ? a.mono : a.font}`;
  const now = m.t0 + (m.t1 - m.t0) * p;
  const call = proofCall(m);
  g.fillStyle = BRAND.bg;
  g.fillRect(0, 0, PW, PH);
  const pad = 72;

  // The hook: what the AI said, before anything moves.
  const hook = !call ? `Kixo AI read this coin live` : call.tone === "good" ? `Kixo AI said this coin had good odds` : call.tone === "warn" ? `Kixo AI warned this coin could crash` : `Kixo AI said this coin would crash`;
  g.fillStyle = BRAND.text;
  g.font = F(600, 78);
  g.textBaseline = "alphabetic";
  const lines = wrapLines(g, hook, PW - pad * 2);
  lines.slice(0, 2).forEach((l, i) => g.fillText(l, pad, 230 + i * 92));
  g.font = F(400, 36);
  g.fillStyle = BRAND.muted;
  g.fillText(`${s.title} · Solana · ${s.date}`, pad, 230 + Math.min(2, lines.length) * 92 + 24);

  // The chart.
  const chart = { x: pad, y: 560, w: PW - pad * 2 - 150, h: 640 };
  drawCandles(g, m, s, a, chart, now, F);

  // The counter: the move since the call, live as the chart plays.
  const py = 1300;
  g.fillStyle = BRAND.panel;
  rr(g, pad, py, PW - pad * 2, 320, 32);
  g.fill();
  g.strokeStyle = BRAND.line;
  g.lineWidth = 2;
  g.stroke();
  if (call && now >= call.t) {
    const p0 = priceAt(m.bars, call.t);
    const cur = priceAt(m.bars, Math.min(now, m.t1));
    const mv = p0 > 0 ? (cur / p0 - 1) * 100 : 0;
    g.fillStyle = call.color;
    g.beginPath();
    g.arc(pad + 52, py + 70, 11, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = BRAND.text;
    g.font = F(500, 38);
    g.fillText(`Kixo AI: ${call.word} · ${call.chance}`, pad + 80, py + 83);
    g.font = F(600, 150, true);
    g.fillStyle = mv >= 0 ? BRAND.green : C.neg;
    const txt = arrow(mv);
    g.fillText(txt, pad + (PW - pad * 2 - g.measureText(txt).width) / 2, py + 245);
    g.font = F(400, 30);
    g.fillStyle = BRAND.muted;
    const lab = "Price move since the call";
    g.fillText(lab, pad + (PW - pad * 2 - g.measureText(lab).width) / 2, py + 300);
  } else {
    g.font = F(500, 44);
    g.fillStyle = BRAND.muted;
    const txt = call ? "Waiting for Kixo AI's call" : "Kixo AI is reading the first trades";
    g.fillText(txt, pad + (PW - pad * 2 - g.measureText(txt).width) / 2, py + 180);
  }

  // The result line once the replay has played.
  if (call && p >= 0.999) {
    const r = afterCall(m, call);
    // "after launch" only for a coin's story (a trade's zero is its first buy).
    const at = s.status === "Coin story" ? call.t - m.firstBuy : -1;
    const when = at > 0 && at < 3600 ? `${span(at)} after launch` : "";
    const line =
      call.tone === "good"
        ? `Called ${when || "early"}. Rose ${Math.round(r.rose)}% in ${span(r.roseIn)}`
        : `Called ${when || "early"}. Fell ${r.fell > 99 ? Math.min(r.fell, 99.9).toFixed(1) : Math.round(r.fell)}% in ${span(r.fellIn)}`;
    g.font = F(600, 50);
    g.fillStyle = BRAND.text;
    const ls = wrapLines(g, line, PW - pad * 2);
    ls.slice(0, 2).forEach((l, i) => g.fillText(l, pad, 1712 + i * 62));
  }

  // Footer.
  const fy = PH - 56;
  if (a.wordmark) g.drawImage(a.wordmark, pad, fy - 44, 154, 60);
  g.fillStyle = BRAND.text;
  g.font = F(500, 32);
  const cta = "Free AI rug alerts · kixo.trade";
  g.fillText(cta, PW - pad - g.measureText(cta).width, fy - 8);
  g.fillStyle = BRAND.muted;
  g.font = F(400, 22);
  const nfa = "Not financial advice";
  g.fillText(nfa, PW - pad - g.measureText(nfa).width, fy + 24);
}

function wrapLines(g: CanvasRenderingContext2D, text: string, w: number) {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width > w && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

function span(sec: number) {
  const x = Math.max(0, Math.round(sec));
  if (x < 60) return `${x} seconds`;
  if (x < 3600) return `${Math.round(x / 60)} minute${Math.round(x / 60) === 1 ? "" : "s"}`;
  const h = Math.floor(x / 3600);
  return `${h} hour${h === 1 ? "" : "s"}`;
}

type Box = { x: number; y: number; w: number; h: number };

function drawCandles(g: CanvasRenderingContext2D, m: Model, s: Story, a: Assets, b: Box, now: number, F: (w: number, px: number, mono?: boolean) => string) {
  // Fixed time slots, so the candles have one width; an empty slot repeats the last price.
  const slot = (m.t1 - m.t0) / SLOTS;
  const sorted = m.candles;
  let prev = sorted[0]?.c ?? m.ref;
  const bars: { o: number; h: number; l: number; c: number; t: number }[] = [];
  let k = 0;
  for (let i = 0; i < SLOTS; i++) {
    const s0 = m.t0 + i * slot;
    const s1 = s0 + slot;
    while (k < sorted.length && sorted[k].t < s0) prev = sorted[k++].c;
    const inside: typeof sorted = [];
    let j = k;
    while (j < sorted.length && sorted[j].t < s1) inside.push(sorted[j++]);
    if (inside.length) bars.push({ t: s0, o: prev, h: Math.max(prev, ...inside.map((c) => c.h)), l: Math.min(prev, ...inside.map((c) => c.l)), c: inside[inside.length - 1].c });
    else bars.push({ t: s0, o: prev, h: prev, l: prev, c: prev });
    prev = bars[bars.length - 1].c;
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of bars) {
    lo = Math.min(lo, x.l);
    hi = Math.max(hi, x.h);
  }
  if (!(hi > lo)) hi = lo * 1.01 || 1;
  const log = lo > 0 && hi / lo > 4;
  const k2 = (v: number) => (log ? Math.log(Math.max(v, lo)) : v);
  const kLo = k2(lo);
  const kR = k2(hi) - kLo || 1;
  const Y = (v: number) => b.y + (1 - (k2(v) - kLo) / kR) * b.h;
  const X = (t: number) => b.x + ((t - m.t0) / (m.t1 - m.t0)) * b.w;
  const label = (v: number) => (m.usdPer ? usdShort(v * m.usdPer) : `${v / m.ref >= 1 ? "+" : ""}${Math.round((v / m.ref - 1) * 100)}%`);

  // Grid and value labels.
  g.font = F(400, 24, true);
  g.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const kv = kLo + (kR * i) / 4;
    const v = log ? Math.exp(kv) : kv;
    const y = Y(v);
    g.strokeStyle = "rgba(245,244,239,0.05)";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(b.x, y);
    g.lineTo(b.x + b.w, y);
    g.stroke();
    g.fillStyle = BRAND.muted;
    g.fillText(label(v), b.x + b.w + 20, y);
  }
  // Time labels.
  g.textBaseline = "alphabetic";
  for (let i = 0; i <= 3; i++) {
    const t = m.t0 + ((m.t1 - m.t0) * i) / 3;
    const txt = new Date(t * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    const w = g.measureText(txt).width;
    g.fillStyle = BRAND.muted;
    g.fillText(txt, Math.min(Math.max(b.x, X(t) - w / 2), b.x + b.w - w), b.y + b.h + 48);
  }

  // Kixo AI's calls: dashed lines with a chip, once reached (a chip that would cover the one
  // before it goes on a row above).
  let chipEnd = -Infinity;
  let row = 0;
  for (const e of m.events) {
    if ((e.kind !== "early" && e.kind !== "score") || e.t > now) continue;
    const x = X(e.t);
    g.setLineDash([10, 10]);
    g.strokeStyle = e.color;
    g.globalAlpha = 0.8;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, b.y - 10);
    g.lineTo(x, b.y + b.h);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    const txt = `AI ${e.kind === "early" ? "30s" : "2m"} · ${e.text.split(": ")[1]}`;
    g.font = F(500, 24);
    const tw = g.measureText(txt).width + 28;
    const lx = Math.min(Math.max(b.x, x - tw / 2), b.x + b.w - tw);
    row = lx < chipEnd + 8 ? row + 1 : 0;
    chipEnd = lx + tw;
    const cy = b.y - 64 - row * 52;
    g.fillStyle = BRAND.card;
    rr(g, lx, cy, tw, 42, 10);
    g.fill();
    g.strokeStyle = e.color;
    g.stroke();
    g.fillStyle = e.color;
    g.fillText(txt, lx + 14, cy + 29);
  }

  // Candles up to the playhead (the current one still forming).
  const cw = Math.max(3, (b.w / SLOTS) * 0.62);
  let last: { c: number } | null = null;
  for (const x of bars) {
    if (x.t > now) break;
    const part = x.t + slot > now ? partial(m.candles, x, now) : x;
    const up = part.c >= part.o;
    const col = up ? BRAND.green : C.neg;
    const mx = X(x.t + slot / 2);
    g.strokeStyle = col;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(mx, Y(part.h));
    g.lineTo(mx, Y(part.l));
    g.stroke();
    g.fillStyle = col;
    const top = Y(Math.max(part.o, part.c));
    g.fillRect(mx - cw / 2, top, cw, Math.max(2, Y(Math.min(part.o, part.c)) - top));
    last = part;
  }

  // The current price: a dashed line and a pill on the axis.
  if (last) {
    const y = Y(last.c);
    const up = last.c >= (s.cost > 0 ? s.entry : m.ref);
    g.setLineDash([4, 8]);
    g.strokeStyle = "rgba(245,244,239,0.3)";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(b.x, y);
    g.lineTo(b.x + b.w, y);
    g.stroke();
    g.setLineDash([]);
    g.font = F(600, 24, true);
    const txt = label(last.c);
    const tw = g.measureText(txt).width + 24;
    g.fillStyle = up ? BRAND.green : C.neg;
    rr(g, b.x + b.w + 8, y - 20, tw, 40, 8);
    g.fill();
    g.fillStyle = "#0b0c0b";
    g.textBaseline = "middle";
    g.fillText(txt, b.x + b.w + 20, y + 1);
    g.textBaseline = "alphabetic";
  }

  // Buys and sells.
  for (const e of m.events) {
    if ((e.kind !== "buy" && e.kind !== "sell") || e.t > now) continue;
    const x = X(e.t);
    const y = Y(priceAt(m.bars, e.t));
    g.fillStyle = e.color;
    g.strokeStyle = BRAND.card;
    g.lineWidth = 5;
    g.beginPath();
    g.arc(x, y, 22, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = "#0b0c0b";
    g.font = F(600, 24);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(e.kind === "buy" ? "B" : "S", x, y + 1);
    g.textAlign = "start";
    g.textBaseline = "alphabetic";
  }
  void a;
}

/** The slot's candle so far (candles up to `now`). */
function partial(cs: { t: number; h: number; l: number; c: number }[], x: { t: number; o: number; h: number; l: number; c: number }, now: number) {
  const inside = cs.filter((c) => c.t >= x.t && c.t <= now);
  if (!inside.length) return { ...x, h: x.o, l: x.o, c: x.o };
  return { t: x.t, o: x.o, h: Math.max(x.o, ...inside.map((c) => c.h)), l: Math.min(x.o, ...inside.map((c) => c.l)), c: inside[inside.length - 1].c };
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function clip(g: CanvasRenderingContext2D, text: string, w: number) {
  if (g.measureText(text).width <= w) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > w) t = t.slice(0, -1);
  return `${t}…`;
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, lh: number, max: number) {
  const words = text.split(" ");
  let line = "";
  let n = 0;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width > w && line) {
      g.fillText(n === max - 1 ? clip(g, `${line} ${word}`, w) : line, x, y + n * lh);
      n++;
      line = word;
      if (n >= max) return;
    } else line = next;
  }
  if (line && n < max) g.fillText(line, x, y + n * lh);
}

function money(v: number) {
  const a = Math.abs(v);
  return `${v >= 0 ? "+" : "-"}$${a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function arrow(pct: number) {
  // A fall can never pass 100%, and a coin that lost 99.99% still has a price.
  const a = pct < 0 ? Math.min(Math.abs(pct), 99.9) : pct;
  const n = a >= 1000 ? Math.round(a).toLocaleString("en-US") : a.toFixed(a >= 100 ? 0 : 1);
  return `${pct >= 0 ? "+" : "−"}${n}%`;
}

function usdShort(v: number) {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}
