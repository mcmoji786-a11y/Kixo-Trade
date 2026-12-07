"use client";
/* The AI call video (25 s, 1080 x 1350, 4:5): a Kixo card whose candlestick chart plays in
   market cap with times, a notification that drops in the moment Kixo AI calls the coin,
   then the move since the call counted up with the facts below it, and the Kixo logo and
   address at the bottom. Every number comes from the replay; nothing is made up. */
import { C, priceAt, type Model } from "@/lib/replay-model";

export const MOTION_W = 1080;
export const MOTION_H = 1350;
export const MOTION_SECS = 20;

const INTRO = 1.0;
const PLAY_END = 15.0;
const B = { bg: "#0b0c0b", card: "#111311", panel: "#161816", raise: "#1b1e1b", line: "rgba(245,244,239,0.08)", text: "#F5F4EF", muted: "#8A8F8A", green: "#1DBF73", mint: "#2EE59D" };

export type MotionCall = { t: number; word: string; tone: "bad" | "warn" | "good"; color: string; chance: string; kind: "early" | "score" };
/** `title`: the ticker; `name`: the full name; `mint`: the contract address; `logo`: the coin's picture (loaded same-origin). */
export type MotionInfo = { title: string; name: string; mint: string; logo: HTMLImageElement | null; date: string; launchZero: boolean };
type Fonts = { font: string; mono: string; wordmark: HTMLImageElement | null };

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
/** Mostly steady, softened only at both ends (a full ease left the start standing still). */
const easeInOut = (x: number) => {
  const v = clamp(x);
  const s = v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
  return v * 0.8 + s * 0.2;
};
const easeBack = (x: number) => {
  const v = clamp(x);
  const c1 = 1.4;
  return 1 + (c1 + 1) * Math.pow(v - 1, 3) + c1 * Math.pow(v - 1, 2);
};

/** Draws the frame at `t` seconds. */
export function motionFrame(g: CanvasRenderingContext2D, m: Model, call: MotionCall | null, info: MotionInfo, f: Fonts, t: number) {
  const F = (w: number, px: number, mono = false) => `${w} ${px}px ${mono ? f.mono : f.font}`;
  const W = MOTION_W;
  const H = MOTION_H;
  g.save();
  g.fillStyle = B.bg;
  g.fillRect(0, 0, W, H);

  // Chart time for this moment: eased in and out between the intro and the result.
  const q = easeInOut((t - INTRO) / (PLAY_END - INTRO));
  const now = m.t0 + (m.t1 - m.t0) * q;
  const called = !!call && now >= call.t;
  // Seconds since the call happened in the video (for its animations).
  const callAt = call ? INTRO + invEase((call.t - m.t0) / (m.t1 - m.t0)) * (PLAY_END - INTRO) : Infinity;
  const sinceCall = t - callAt;

  // The card slides up at the start.
  const enter = easeOut(t / INTRO);
  const card = { x: 48, y: 48 + (1 - enter) * 60, w: W - 96, h: 1104 };
  g.globalAlpha = enter;
  g.fillStyle = B.card;
  round(g, card.x, card.y, card.w, card.h, 44);
  g.fill();
  g.strokeStyle = B.line;
  g.lineWidth = 2;
  g.stroke();

  // Header: the coin's logo, name, ticker and contract (so anyone can look it up), the
  // date and the call as a pill.
  const hx = card.x + 52;
  const hy = card.y + 52;
  g.save();
  g.beginPath();
  g.arc(hx + 46, hy + 46, 46, 0, Math.PI * 2);
  g.fillStyle = "#1f231f";
  g.fill();
  if (info.logo) {
    g.clip();
    g.drawImage(info.logo, hx, hy, 92, 92);
  } else {
    g.fillStyle = B.text;
    g.font = F(600, 42);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(info.title.slice(0, 1).toUpperCase(), hx + 46, hy + 48);
  }
  g.restore();
  g.textAlign = "start";
  g.textBaseline = "alphabetic";
  const name = info.name || info.title;
  g.font = F(600, 44);
  g.fillStyle = B.text;
  g.fillText(clip(g, name, 470), hx + 118, hy + 40);
  g.font = F(500, 30);
  g.fillStyle = B.green;
  const tick = `$${info.title}`;
  g.fillText(clip(g, tick, 220), hx + 118, hy + 84);
  const tickW = Math.min(220, g.measureText(tick).width);
  g.font = F(400, 24, true);
  g.fillStyle = B.muted;
  g.fillText(`CA ${info.mint.slice(0, 4)}…${info.mint.slice(-4)}`, hx + 118 + tickW + 22, hy + 83);
  g.font = F(400, 30);
  g.fillStyle = B.muted;
  const dw = g.measureText(info.date).width;
  g.fillText(info.date, card.x + card.w - 52 - dw, hy + 36);
  const pill = !call ? "Kixo AI read" : called ? `${call.word} called` : "Kixo AI watching";
  const pillColor = called && call ? call.color : B.muted;
  g.font = F(500, 26);
  const pw = g.measureText(pill).width + 30;
  const px0 = card.x + card.w - 52 - pw;
  g.fillStyle = hexA(pillColor, 0.14);
  round(g, px0, hy + 58, pw, 40, 10);
  g.fill();
  g.fillStyle = pillColor;
  g.fillText(pill, px0 + 15, hy + 86);

  // The chart.
  const box = { x: card.x + 52, y: card.y + 230, w: card.w - 104 - 170, h: 420 };
  drawChart(g, m, call, box, now, sinceCall, F);

  // The result panel.
  const panel = { x: card.x + 36, y: card.y + 722, w: card.w - 72, h: 346 };
  g.fillStyle = B.panel;
  round(g, panel.x, panel.y, panel.w, panel.h, 32);
  g.fill();
  g.strokeStyle = B.line;
  g.stroke();
  const cxm = panel.x + panel.w / 2;
  // Row 1: what it is.
  g.font = F(500, 32);
  g.fillStyle = B.text;
  // The call is only named once it has happened (the notification is the reveal).
  const head = call && called ? `Kixo AI · ${call.word} · ${call.chance}` : `${info.title} · Kixo AI live read`;
  centerText(g, clip(g, head, panel.w - 80), cxm, panel.y + 66);
  // Row 2: the move since the call, live, then counted to the final number.
  if (call && called) {
    const p0 = priceAt(m.bars, call.t);
    const cur = priceAt(m.bars, Math.min(now, m.t1));
    const mv = p0 > 0 ? (cur / p0 - 1) * 100 : 0;
    const pop = t > PLAY_END ? 1 + 0.06 * Math.sin(clamp((t - PLAY_END) / 0.45) * Math.PI) : 1;
    g.save();
    g.translate(cxm, panel.y + 178);
    g.scale(pop, pop);
    g.font = F(600, 112, true);
    g.fillStyle = mv >= 0 ? B.green : C.neg;
    centerText(g, signed(mv), 0, 0);
    g.restore();
    g.font = F(400, 26);
    g.fillStyle = B.muted;
    centerText(g, "Price move since Kixo AI's call", cxm, panel.y + 222);
  } else {
    g.font = F(500, 44);
    g.fillStyle = B.muted;
    centerText(g, call ? "Kixo AI is reading the trades" : "Kixo AI read this coin live", cxm, panel.y + 170);
  }
  // Row 3: three facts, once the chart has played.
  g.strokeStyle = B.line;
  g.beginPath();
  g.moveTo(panel.x, panel.y + 250);
  g.lineTo(panel.x + panel.w, panel.y + 250);
  g.stroke();
  const facts = factsOf(m, call);
  facts.forEach((fa, i) => {
    const a = easeOut((t - PLAY_END - 0.3 - i * 0.25) / 0.5);
    if (a <= 0) return;
    const colX = panel.x + (panel.w / 3) * i + panel.w / 6;
    g.globalAlpha = enter * a;
    g.font = F(400, 26);
    g.fillStyle = B.muted;
    centerText(g, fa.k, colX, panel.y + 292 + (1 - a) * 12);
    g.font = F(600, 34, true);
    g.fillStyle = B.text;
    centerText(g, fa.v, colX, panel.y + 332 + (1 - a) * 12);
    if (i > 0) {
      g.strokeStyle = B.line;
      g.beginPath();
      g.moveTo(panel.x + (panel.w / 3) * i, panel.y + 266);
      g.lineTo(panel.x + (panel.w / 3) * i, panel.y + 334);
      g.stroke();
    }
  });
  g.globalAlpha = 1;

  // Footer: the Kixo wordmark (one logo) and where to try it.
  const fy = card.y + card.h + 96;
  if (f.wordmark) {
    const a = easeOut((t - 0.3) / 0.9);
    g.globalAlpha = a;
    g.drawImage(f.wordmark, 60, fy - 40 + (1 - a) * 10, 174, 68);
    g.globalAlpha = 1;
  }
  g.textAlign = "right";
  g.fillStyle = B.muted;
  g.font = F(400, 28);
  g.fillText("Free AI rug alerts", W - 60, fy - 18);
  g.fillStyle = B.text;
  g.font = F(600, 42);
  g.fillText("kixo.trade", W - 60, fy + 28);
  // The address gets a green underline at the end.
  const ul = easeOut((t - 20.5) / 0.8);
  if (ul > 0) {
    const tw = g.measureText("kixo.trade").width;
    g.fillStyle = B.green;
    g.fillRect(W - 60 - tw, fy + 40, tw * ul, 5);
  }
  g.textAlign = "start";
  g.fillStyle = B.muted;
  g.font = F(400, 20);
  g.fillText("Not financial advice", 60, H - 26);

  // The notification: drops in when Kixo AI calls, stays a few seconds, then leaves.
  if (call && sinceCall > -0.05 && sinceCall < 5.2) notify(g, call, sinceCall, F);
  g.restore();
}

/** The eased progress that reaches chart fraction `x` (inverse of easeInOut). */
function invEase(x: number) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (easeInOut(mid) < x) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function notify(g: CanvasRenderingContext2D, call: MotionCall, s: number, F: (w: number, px: number, mono?: boolean) => string) {
  const inA = easeBack(s / 0.6);
  const out = clamp((s - 4.6) / 0.5);
  const y = -190 + (36 + 190) * inA - out * 230;
  const x = 60;
  const w = MOTION_W - 120;
  const h = 150;
  g.save();
  g.globalAlpha = 1 - out;
  g.shadowColor = "rgba(0,0,0,0.55)";
  g.shadowBlur = 40;
  g.shadowOffsetY = 12;
  g.fillStyle = "#1a1d1a";
  round(g, x, y, w, h, 32);
  g.fill();
  g.shadowColor = "transparent";
  g.strokeStyle = hexA(call.color, 0.7);
  g.lineWidth = 2.5;
  g.stroke();
  // App icon.
  g.fillStyle = B.card;
  round(g, x + 28, y + 30, 90, 90, 22);
  g.fill();
  mark(g, x + 40, y + 52, 66, 1, 1);
  g.fillStyle = B.text;
  g.font = F(600, 32);
  g.fillText("Kixo AI", x + 144, y + 62);
  g.fillStyle = B.muted;
  g.font = F(400, 26);
  g.textAlign = "right";
  g.fillText(`${utcTime(call.t)} UTC · ${call.kind === "early" ? "30-second read" : "2-minute score"}`, x + w - 32, y + 60);
  g.textAlign = "start";
  g.fillStyle = call.color;
  g.font = F(600, 36);
  g.fillText(`${call.word} · ${call.chance}`, x + 144, y + 108);
  g.restore();
}

function drawChart(g: CanvasRenderingContext2D, m: Model, call: MotionCall | null, b: { x: number; y: number; w: number; h: number }, now: number, sinceCall: number, F: (w: number, px: number, mono?: boolean) => string) {
  // Candles in fixed time slots, so they share one width. A slot is never finer than the
  // chart's own data (5-second candles, or 1-minute ones from the pool's history), so each
  // candle holds real trades and the row does not break into gaps; an empty slot repeats
  // the last price (no trades, no change).
  const span = m.t1 - m.t0;
  const cs = m.candles;
  const gaps = cs.slice(1).map((c, i) => c.t - cs[i].t).filter((d) => d > 0).sort((a, b) => a - b);
  const dataSecs = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 5;
  const SLOTS = Math.max(24, Math.min(96, Math.floor(span / Math.max(dataSecs, span / 96))));
  const slot = span / SLOTS;
  let prev = cs[0]?.c ?? m.ref;
  let k0 = 0;
  const bars: { t: number; o: number; h: number; l: number; c: number; empty: boolean }[] = [];
  for (let i = 0; i < SLOTS; i++) {
    const s0 = m.t0 + i * slot;
    const s1 = s0 + slot;
    while (k0 < cs.length && cs[k0].t < s0) prev = cs[k0++].c;
    let h = prev;
    let l = prev;
    let c = prev;
    let empty = true;
    for (let j = k0; j < cs.length && cs[j].t < s1; j++) {
      h = Math.max(h, cs[j].h);
      l = Math.min(l, cs[j].l);
      c = cs[j].c;
      empty = false;
    }
    bars.push({ t: s0, o: prev, h, l, c, empty });
    prev = c;
  }
  // The candle as it stood at `tau` (the forming one only has the trades so far).
  const asOf = (x: (typeof bars)[number], tau: number) => {
    if (x.t + slot <= tau) return x;
    let h = x.o;
    let l = x.o;
    let c = x.o;
    for (const cd of cs) {
      if (cd.t < x.t || cd.t > tau) continue;
      h = Math.max(h, cd.h);
      l = Math.min(l, cd.l);
      c = cd.c;
    }
    return { ...x, h, l, c };
  };

  // The camera. In time: a window about 30% of the story wide that follows the newest candle
  // (kept at 72% across), pushes in briefly when Kixo AI calls, and pulls back to the whole
  // story at the end. In price: fitted to the candles in view, averaged over the last moments
  // so it glides instead of jumping.
  const callPunch = call ? 0.1 * Math.sin(Math.PI * clamp(sinceCall / 2.4)) : 0;
  const pbAt = (tau: number) => {
    const f = (tau - m.t0) / span;
    return f < 0.82 ? 0 : easeInOut((f - 0.82) / 0.18);
  };
  const camAt = (tau: number, pb = pbAt(tau)) => {
    const f = (tau - m.t0) / span;
    const w = span * 0.45 * (f < 0.82 ? 1 - callPunch : 1);
    let v1 = tau + w * 0.28;
    let v0 = v1 - w;
    if (v0 < m.t0) {
      v0 = m.t0;
      v1 = m.t0 + w;
    }
    if (v1 > m.t1) {
      v1 = m.t1;
      v0 = m.t1 - w;
    }
    // The pull-back: the view widens to the whole story, start included.
    return [v0 + (m.t0 - v0) * pb, v1 + (m.t1 - v1) * pb] as const;
  };
  const floor = 1e-12;
  // Every sample uses this moment's pull-back, so the final view holds the whole story.
  const pbNow = pbAt(now);
  const fitAt = (tau: number) => {
    const [v0, v1] = camAt(tau, pbNow);
    let lo = Infinity;
    let hi = -Infinity;
    for (const x of bars) {
      if (x.t > Math.min(tau, v1)) break;
      if (x.t + slot < v0) continue;
      const c = asOf(x, tau);
      lo = Math.min(lo, c.l);
      hi = Math.max(hi, c.h);
    }
    if (!Number.isFinite(lo)) lo = hi = bars[0]?.o ?? m.ref;
    return [Math.log(Math.max(lo, floor)), Math.log(Math.max(hi, floor))];
  };
  let aLo = 0;
  let aHi = 0;
  const SAMPLES = 12;
  for (let j = 0; j < SAMPLES; j++) {
    const [l, h] = fitAt(Math.max(m.t0, now - j * slot * 0.6));
    aLo += l / SAMPLES;
    aHi += h / SAMPLES;
  }
  // Never narrower than what is on screen now, so the newest candle always shows whole
  // (the averaged scale lags behind a fast fall).
  {
    const [l, h] = fitAt(now);
    aLo = Math.min(aLo, l);
    aHi = Math.max(aHi, h);
  }
  // At least a 12% window, centred, so a quiet stretch is not blown up into noise.
  const minSpan = Math.log(1.25);
  if (aHi - aLo < minSpan) {
    const mid = (aHi + aLo) / 2;
    aLo = mid - minSpan / 2;
    aHi = mid + minSpan / 2;
  }
  const pad = (aHi - aLo) * 0.07;
  const kLo = aLo - pad;
  const kR = aHi + pad - kLo;
  const k = (v: number) => Math.log(Math.max(v, floor));
  const [v0, v1] = camAt(now);
  const X = (tt: number) => b.x + ((tt - v0) / (v1 - v0)) * b.w;
  // A margin above and below, so the highest wick and the lowest candle show whole.
  const Y = (v: number) => b.y + 34 + (1 - (k(v) - kLo) / kR) * (b.h - 68);
  const label = (v: number) => (m.usdPer ? usd(v * m.usdPer) : `${v / m.ref >= 1 ? "+" : ""}${Math.round((v / m.ref - 1) * 100)}%`);

  // Grid and value labels.
  g.font = F(400, 24, true);
  for (let i = 0; i <= 3; i++) {
    const v = Math.exp(kLo + (kR * i) / 3);
    const y = Y(v);
    g.strokeStyle = "rgba(245,244,239,0.05)";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(b.x, y);
    g.lineTo(b.x + b.w, y);
    g.stroke();
    g.fillStyle = B.muted;
    g.textBaseline = "middle";
    g.fillText(label(v), b.x + b.w + 22, y);
  }
  // Times across the view.
  g.textBaseline = "alphabetic";
  for (let i = 0; i <= 2; i++) {
    const tt = v0 + (v1 - v0) * (0.14 + i * 0.36);
    const txt = i === 2 ? `${utcTime(tt)} UTC` : utcTime(tt);
    g.fillStyle = B.muted;
    g.fillText(txt, X(tt) - g.measureText(txt).width / 2, b.y + b.h + 52);
  }

  // Everything in the chart stays inside it (the camera moves, so candles leave the view).
  g.save();
  g.beginPath();
  g.rect(b.x - 4, b.y - 80, b.w + 8, b.h + 96);
  g.clip();
  const refV = call && now >= call.t ? priceAt(m.bars, call.t) : (bars[0]?.o ?? m.ref);
  const refY = Y(refV);

  // Candles up to the playhead; the current one grows as its trades come in.
  const cw = Math.min(44, Math.max(4, (b.w * slot) / (v1 - v0)) * 0.64);
  let last: { c: number } | null = null;
  let lastCol: string = B.green;
  for (const x of bars) {
    if (x.t > now) break;
    const cur = asOf(x, now);
    last = cur;
    if (x.t + slot < v0 || x.t > v1) continue;
    const mx = X(x.t + slot / 2);
    // No trades in this slot: the row carries on as a flat candle at the last price.
    if (x.empty && cur.h === cur.l) {
      g.fillStyle = hexA(lastCol, 0.55);
      round(g, mx - cw / 2, Y(cur.c) - 2, cw, 4, 2);
      g.fill();
      continue;
    }
    const up = cur.c >= cur.o;
    const col = up ? B.green : C.neg;
    lastCol = col;
    g.strokeStyle = col;
    g.lineWidth = Math.max(3, cw * 0.12);
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(mx, Y(cur.h));
    g.lineTo(mx, Y(cur.l));
    g.stroke();
    g.fillStyle = col;
    const top = Y(Math.max(cur.o, cur.c));
    round(g, mx - cw / 2, top, cw, Math.max(4, Y(Math.min(cur.o, cur.c)) - top), Math.min(6, cw / 5));
    g.fill();
  }

  // Kixo AI's call: a dashed line growing down and the call price as a dashed level.
  if (call && now >= call.t) {
    const x = X(call.t);
    const grow = easeOut(sinceCall / 0.5);
    g.setLineDash([12, 12]);
    g.strokeStyle = hexA(call.color, 0.85);
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(x, b.y - 6);
    g.lineTo(x, b.y - 6 + (b.h + 12) * grow);
    g.stroke();
    g.strokeStyle = "rgba(245,244,239,0.25)";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(b.x, refY);
    g.lineTo(b.x + b.w, refY);
    g.stroke();
    g.setLineDash([]);
    // The pulse where the call landed.
    for (let r = 0; r < 2; r++) {
      const ph = (sinceCall - r * 0.35) / 1.2;
      if (ph > 0 && ph < 1) {
        g.strokeStyle = hexA(call.color, 0.8 * (1 - ph));
        g.lineWidth = 4;
        g.beginPath();
        g.arc(x, refY, 12 + ph * 60, 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.fillStyle = call.color;
    g.beginPath();
    g.arc(x, refY, 11, 0, Math.PI * 2);
    g.fill();
    // Its market cap and time, the same figures as the facts below.
    if (m.usdPer) {
      const tag = `MC ${usd(refV * m.usdPer)} · ${utcTime(call.t)}`;
      g.font = F(600, 24, true);
      const tw = g.measureText(tag).width + 24;
      const tx = Math.min(Math.max(b.x, x + 18), b.x + b.w - tw);
      const ty = refY + (refY < b.y + 70 ? 22 : -58);
      g.globalAlpha = easeOut(sinceCall / 0.6);
      g.fillStyle = "#1a1d1a";
      round(g, tx, ty, tw, 38, 9);
      g.fill();
      g.strokeStyle = hexA(call.color, 0.7);
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = B.text;
      g.textBaseline = "middle";
      g.fillText(tag, tx + 12, ty + 20);
      g.textBaseline = "alphabetic";
      g.globalAlpha = 1;
    }
  }

  // The current market cap: a dashed level across the chart...
  if (!last) {
    g.restore();
    return;
  }
  const realV = priceAt(m.bars, Math.min(now, m.t1));
  const y = Y(last.c);
  const up = realV >= refV;
  g.setLineDash([4, 10]);
  g.strokeStyle = "rgba(245,244,239,0.22)";
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(b.x, y);
  g.lineTo(b.x + b.w, y);
  g.stroke();
  g.setLineDash([]);
  g.restore();
  // ...and its pill on the axis (outside the chart's clip).
  const py = Math.min(b.y + b.h - 10, Math.max(b.y + 10, y));
  g.font = F(600, 26, true);
  const txt = label(realV);
  const tw = g.measureText(txt).width + 26;
  g.fillStyle = up ? B.green : C.neg;
  round(g, b.x + b.w + 10, py - 22, tw, 44, 10);
  g.fill();
  g.fillStyle = "#0b0c0b";
  g.textBaseline = "middle";
  g.fillText(txt, b.x + b.w + 23, py + 1);
  g.textBaseline = "alphabetic";
}

/** Times in UTC (crypto's common clock, the same for every viewer): "19:02". */
function utcTime(sec: number) {
  return new Date(sec * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

/** The three facts under the result. */
function factsOf(m: Model, call: MotionCall | null): { k: string; v: string }[] {
  if (!call) return [];
  const p0 = priceAt(m.bars, call.t);
  let low = { v: p0, t: call.t };
  let high = { v: p0, t: call.t };
  for (const c of m.candles) {
    if (c.t < call.t) continue;
    if (c.l < low.v) low = { v: c.l, t: c.t };
    if (c.h > high.v) high = { v: c.h, t: c.t };
  }
  const mc = (v: number) => (m.usdPer ? usd(v * m.usdPer) : "");
  const when = `${utcTime(call.t)} UTC`;
  if (call.tone === "good") return [{ k: "Called", v: when }, { k: m.usdPer ? "MC at call" : "Rose", v: m.usdPer ? mc(p0) : signed((high.v / p0 - 1) * 100) }, { k: "Top in", v: span(high.t - call.t) }];
  return [
    { k: "Called", v: when },
    { k: m.usdPer ? "MC at call" : "Fell", v: m.usdPer ? mc(p0) : signed((low.v / p0 - 1) * 100) },
    { k: m.usdPer ? "Lowest MC" : "Bottom in", v: m.usdPer ? mc(low.v) : span(low.t - call.t) },
  ];
}

/** The Kixo mark (x and o) at x,y, `w` wide; `draw` 0..1 draws it on. */
function mark(g: CanvasRenderingContext2D, x: number, y: number, w: number, draw: number, alpha: number) {
  if (draw <= 0) return;
  const s = w / 48;
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x - 8 * s, y - 20 * s);
  g.scale(s, s);
  g.lineCap = "round";
  g.strokeStyle = B.text;
  g.lineWidth = 5.5;
  const a = clamp(draw * 2);
  const b = clamp(draw * 2 - 0.6);
  g.beginPath();
  g.moveTo(12.1, 26.5);
  g.lineTo(12.1 + 11 * a, 26.5 + 11 * a);
  g.stroke();
  if (b > 0) {
    g.beginPath();
    g.moveTo(23.1, 26.5);
    g.lineTo(23.1 - 11 * b, 26.5 + 11 * b);
    g.stroke();
  }
  const o = clamp(draw * 1.6 - 0.4);
  if (o > 0) {
    g.strokeStyle = B.green;
    g.lineWidth = 6;
    g.beginPath();
    g.arc(42.6, 32, 8.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * o);
    g.stroke();
  }
  g.restore();
}

function round(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function centerText(g: CanvasRenderingContext2D, s: string, x: number, y: number) {
  g.fillText(s, x - g.measureText(s).width / 2, y);
}

function clip(g: CanvasRenderingContext2D, text: string, w: number) {
  if (g.measureText(text).width <= w) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > w) t = t.slice(0, -1);
  return `${t}…`;
}

function hexA(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function signed(pct: number) {
  const v = pct < 0 ? Math.max(pct, -99.9) : pct;
  const a = Math.abs(v);
  const n = a >= 1000 ? Math.round(a).toLocaleString("en-US") : a.toFixed(a >= 100 ? 0 : 1);
  return `${v >= 0 ? "+" : "−"}${n}%`;
}

function usd(v: number) {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function span(sec: number) {
  const x = Math.max(0, Math.round(sec));
  if (x < 60) return `${x}s`;
  if (x < 3600) return `${Math.round(x / 60)} min`;
  return `${Math.floor(x / 3600)}h ${Math.round((x % 3600) / 60)}m`;
}
