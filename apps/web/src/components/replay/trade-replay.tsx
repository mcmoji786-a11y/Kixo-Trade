"use client";
/* Trade Replay: the coin's chart plays back with the trade's buys and sells, and the
   moments Kixo AI called the coin (the 30-second read and the 2-minute score) as dashed
   lines, so a replay shows what the AI said before the price moved. Drawn on a canvas so
   the same frames can be shared as a video later. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Link2, Loader2, Pause, Play, RotateCcw, Send, X } from "lucide-react";
import { TokenLogo } from "@/components/token/token-bits";
import { closeReplay, fetchReplay, replayUrl, shareReplay, useReplay, type ReplayData, type ReplaySpec } from "@/lib/replay";
import { build, C, priceAt, summary, type Model } from "@/lib/replay-model";
import { pushToast } from "@/lib/toast";
import { useFeatures } from "@/lib/features";

/** A replay lasts this long at 1x, however long the trade was. */
const BASE_MS = 20_000;
const SPEEDS = [1, 2, 4] as const;

export function ReplayHost() {
  const spec = useReplay();
  const on = useFeatures().replay;
  if (!spec || !on) return null;
  return <TradeReplay key={`${spec.mint}${spec.marks[0]?.ts ?? "coin"}`} spec={spec} />;
}


function TradeReplay({ spec }: { spec: ReplaySpec }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && closeReplay();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return (
    <div role="dialog" aria-modal="true" aria-label={`Replay of ${spec.symbol}`} className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 px-4 py-10" onClick={closeReplay}>
      <div className="w-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
        <ReplayPlayer spec={spec} onClose={closeReplay} />
      </div>
    </div>
  );
}

/** The replay card: in the dialog (with Close and Share) or on a share page. */
export function ReplayPlayer({ spec, onClose }: { spec: ReplaySpec; onClose?: () => void }) {
  const [data, setData] = useState<ReplayData | null>(spec.data ?? null);
  const [error, setError] = useState<string | null>(null);
  const [p, setP] = useState(0);
  // A saved replay (share page) starts at once; a live one once its data arrives.
  const [playing, setPlaying] = useState(!!spec.data);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);

  useEffect(() => {
    if (spec.data) return;
    let live = true;
    fetchReplay(spec.mint)
      .then((d) => live && (setData(d), setPlaying(true)))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [spec.mint, spec.data]);

  const model = useMemo(() => (data ? build(data, spec.marks, spec.end) : null), [data, spec.marks, spec.end]);

  // Playback: progress 0..1 over BASE_MS / speed.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = now - last;
      last = now;
      setP((x) => {
        const n = Math.min(1, x + (dt * speed) / BASE_MS);
        if (n >= 1) setPlaying(false);
        return n;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed]);

  const toggle = useCallback(() => {
    if (p >= 1) setP(0);
    setPlaying((v) => !v);
  }, [p]);

  const result = summary(spec.marks);
  const now = model ? model.t0 + (model.t1 - model.t0) * p : 0;

  return (
      <div className="w-full rounded-2xl border border-border bg-surface">
        <header className="flex items-center gap-3 border-b border-border px-5 py-3.5">
          <TokenLogo src={spec.image ?? null} symbol={spec.symbol} size={28} />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-medium text-text">{spec.symbol || spec.mint.slice(0, 6)} replay</h2>
            <p className="text-xs text-muted">{spec.who}</p>
          </div>
          {result && (
            <span className={`ml-auto font-mono text-sm tabular-nums ${result.pnl >= 0 ? "text-positive" : "text-negative"}`}>
              {result.label}
            </span>
          )}
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close" className={`${result ? "" : "ml-auto "}flex size-8 items-center justify-center rounded-lg text-text-2 transition-colors hover:bg-surface-3 hover:text-text`}>
              <X size={16} strokeWidth={1.5} />
            </button>
          )}
        </header>

        <div className="px-5 pt-4">
          {error ? (
            <p className="flex h-[300px] items-center justify-center text-sm text-text-2">{error}</p>
          ) : !model ? (
            <p className="flex h-[300px] items-center justify-center gap-2 text-sm text-text-2">
              <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
              Loading the chart
            </p>
          ) : model.bars.length < 2 ? (
            <p className="flex h-[300px] items-center justify-center text-sm text-text-2">This coin&apos;s chart for that time is no longer kept</p>
          ) : (
            <ReplayCanvas model={model} p={p} />
          )}
        </div>

        {model && model.bars.length >= 2 && (
          <>
            <div className="flex items-center gap-3 px-5 py-3">
              <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"} className="flex size-9 items-center justify-center rounded-lg bg-text text-bg transition-opacity hover:opacity-90">
                {playing ? <Pause size={16} strokeWidth={1.75} /> : p >= 1 ? <RotateCcw size={16} strokeWidth={1.75} /> : <Play size={16} strokeWidth={1.75} />}
              </button>
              <input
                type="range"
                min={0}
                max={1000}
                value={Math.round(p * 1000)}
                onChange={(e) => {
                  setPlaying(false);
                  setP(Number(e.target.value) / 1000);
                }}
                aria-label="Position in the replay"
                className="h-1 flex-1 cursor-pointer accent-emerald"
              />
              <span className="w-24 text-right font-mono text-xs tabular-nums text-text-2">{clock(now - model.firstBuy)}</span>
              <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Speed">
                {SPEEDS.map((s) => (
                  <button key={s} type="button" onClick={() => setSpeed(s)} aria-pressed={speed === s} className={`h-7 w-9 rounded-md font-mono text-xs transition-colors ${speed === s ? "bg-surface-3 text-text" : "text-text-2 hover:text-text"}`}>
                    {s}x
                  </button>
                ))}
              </div>
            </div>
            <Timeline model={model} now={now} />
            <ShareRow spec={spec} model={model} result={result?.label ?? null} />
          </>
        )}
      </div>
  );
}

/* ---------------- Sharing: a link and a video ---------------- */

function ShareRow({ spec, model, result }: { spec: ReplaySpec; model: Model; result: string | null }) {
  const f = useFeatures();
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [recording, setRecording] = useState<number | null>(null);
  // A saved replay (the share page) is its own link; a live one is saved on demand.
  const canLink = f.replay_share && !spec.data && (spec.marks.length === 0 || (spec.ids?.length ?? 0) > 0);
  const text = model.aiLead ?? `${spec.symbol} replay on Kixo`;

  async function make() {
    setBusy(true);
    try {
      setLink(replayUrl(await shareReplay(spec)));
    } catch (e) {
      pushToast({ tone: "bad", title: "Could not share", body: (e as Error).message.slice(0, 140) });
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    await navigator.clipboard.writeText(link).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function video() {
    try {
      await recordVideo(spec, model, result, setRecording);
    } catch (e) {
      pushToast({ tone: "bad", title: "Could not record", body: (e as Error).message.slice(0, 140) });
    } finally {
      setRecording(null);
    }
  }

  const btn = "flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs text-text-2 transition-colors hover:bg-surface-3 hover:text-text disabled:opacity-50";
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
      {canLink && !link && (
        <button type="button" onClick={make} disabled={busy} className={btn}>
          {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Link2 size={14} strokeWidth={1.5} />}
          Share link
        </button>
      )}
      {link && (
        <>
          <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Share link" className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-2.5 font-mono text-xs text-text" />
          <button type="button" onClick={copy} className={btn}>
            {copied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
            {copied ? "Copied" : "Copy"}
          </button>
          <a className={btn} target="_blank" rel="noopener noreferrer" href={`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`}>
            Post on X
          </a>
          <a className={btn} target="_blank" rel="noopener noreferrer" href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`}>
            <Send size={14} strokeWidth={1.5} />
            Telegram
          </a>
        </>
      )}
      <button type="button" onClick={video} disabled={recording != null} className={`${btn} ${link ? "" : "ml-auto"}`}>
        {recording != null ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Download size={14} strokeWidth={1.5} />}
        {recording != null ? `Recording ${recording}s` : "Download video"}
      </button>
    </div>
  );
}

/** Video frame: 1080 x 1350 (4:5, fits X, Instagram and TikTok). */
const VW = 1080;
const VH = 1350;
const PLAY_SECS = 10;
const HOLD_SECS = 2;

/** Plays the replay into a video (MP4 where the browser can, otherwise WebM) and downloads it. */
async function recordVideo(spec: ReplaySpec, m: Model, result: string | null, tick: (s: number | null) => void) {
  const types = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const type = types.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("This browser cannot record video");
  const cv = document.createElement("canvas");
  cv.width = VW;
  cv.height = VH;
  const g = cv.getContext("2d");
  if (!g) throw new Error("No canvas");
  const frame = (p: number) => paintVideoFrame(g, spec, m, result, p);
  frame(0);
  const stream = cv.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(250);
  const total = (PLAY_SECS + HOLD_SECS) * 1000;
  const start = performance.now();
  await new Promise<void>((done) => {
    const step = () => {
      const t = performance.now() - start;
      frame(Math.min(1, t / (PLAY_SECS * 1000)));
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
  const url = URL.createObjectURL(new Blob(chunks, { type: type.split(";")[0] }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `kixo-replay-${(spec.symbol || spec.mint.slice(0, 6)).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
  if (ext === "webm") pushToast({ tone: "info", title: "Saved as WebM", body: "X takes MP4: convert it, or post on Telegram as is" });
}

function paintVideoFrame(g: CanvasRenderingContext2D, spec: ReplaySpec, m: Model, result: string | null, p: number) {
  const pad = 72;
  g.fillStyle = "#111311";
  g.fillRect(0, 0, VW, VH);
  // Wordmark and coin.
  g.textBaseline = "alphabetic";
  g.fillStyle = "#F5F4EF";
  g.font = "600 52px ui-sans-serif, system-ui, sans-serif";
  g.fillText("kixo", pad, pad + 40);
  const wordW = g.measureText("kixo").width;
  g.fillStyle = "#1DBF73";
  g.font = "500 28px ui-sans-serif, system-ui, sans-serif";
  g.fillText("replay", pad + wordW + 16, pad + 38);
  g.fillStyle = "#F5F4EF";
  g.font = "500 44px ui-sans-serif, system-ui, sans-serif";
  g.fillText(spec.symbol || spec.mint.slice(0, 6), pad, pad + 140);
  g.fillStyle = "#8A8F8A";
  g.font = "400 28px ui-sans-serif, system-ui, sans-serif";
  g.fillText(spec.who, pad, pad + 184);
  if (result) {
    g.font = "500 44px ui-monospace, SFMono-Regular, Menlo, monospace";
    g.fillStyle = result.startsWith("-") ? C.neg : C.pos;
    g.fillText(result, VW - pad - g.measureText(result).width, pad + 140);
  }
  // The AI's call in words.
  if (m.aiLead) {
    g.fillStyle = "#F5F4EF";
    g.font = "500 36px ui-sans-serif, system-ui, sans-serif";
    wrap(g, m.aiLead, pad, pad + 270, VW - pad * 2, 48, 3);
  }
  // The chart.
  g.save();
  g.translate(pad - 8, 470);
  g.scale(2, 2);
  draw(g, (VW - pad * 2 + 16) / 2, 300, m, p, "#111311");
  g.restore();
  // The latest event the playhead passed.
  const now = m.t0 + (m.t1 - m.t0) * p;
  const shown = m.events.filter((e) => e.t <= now);
  const last = shown[shown.length - 1];
  if (last) {
    g.fillStyle = last.color;
    g.beginPath();
    g.arc(pad + 10, 1150, 10, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#F5F4EF";
    g.font = "500 34px ui-sans-serif, system-ui, sans-serif";
    wrap(g, last.sub ? `${last.text} · ${last.sub}` : last.text, pad + 36, 1162, VW - pad * 2 - 36, 44, 2);
  }
  g.fillStyle = "#8A8F8A";
  g.font = "400 26px ui-sans-serif, system-ui, sans-serif";
  g.fillText("kixo.trade · Not financial advice", pad, VH - pad + 10);
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, lh: number, max: number) {
  const words = text.split(" ");
  let line = "";
  let n = 0;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width > w && line) {
      g.fillText(line, x, y + n * lh);
      n++;
      line = word;
      if (n >= max) return;
    } else line = next;
  }
  if (line && n < max) g.fillText(line, x, y + n * lh);
}

function Timeline({ model, now }: { model: Model; now: number }) {
  return (
    <div className="border-t border-border px-5 py-3">
      {model.aiLead && <p className="mb-2 text-sm text-text">{model.aiLead}</p>}
      <ol className="max-h-56 space-y-1.5 overflow-y-auto">
        {model.events.map((e, i) => {
          const seen = now >= e.t;
          return (
            <li key={i} className={`flex items-baseline gap-3 text-sm transition-opacity duration-300 ${seen ? "opacity-100" : "opacity-35"}`}>
              <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-muted">{clock(e.t - model.firstBuy)}</span>
              <span className="size-2 shrink-0 translate-y-[-1px] rounded-full" style={{ background: e.color }} aria-hidden="true" />
              <span className="min-w-0 text-text">
                {e.text}
                {e.sub && <span className="text-text-2"> · {e.sub}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {!model.events.some((e) => e.kind === "early" || e.kind === "score") && (
        <p className="mt-2 text-xs text-muted">Kixo AI has no call on this coin here: it judges new launches in their first 2 minutes and keeps its calls for 2 days</p>
      )}
    </div>
  );
}

/* ---------------- Drawing ---------------- */

function ReplayCanvas({ model, p }: { model: Model; p: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = ref.current;
    if (!cv || !w) return;
    const h = 300;
    const dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr;
    cv.height = h * dpr;
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(g, w, h, model, p);
  }, [model, p, w]);

  return <canvas ref={ref} style={{ width: "100%", height: 300 }} aria-label="Replay chart" role="img" />;
}

function draw(g: CanvasRenderingContext2D, w: number, h: number, m: Model, p: number, bg?: string) {
  const padL = 4;
  const padR = 52;
  const padT = 28;
  const padB = 12;
  const now = m.t0 + (m.t1 - m.t0) * p;
  const pct = (v: number) => (v / m.ref - 1) * 100;
  // Memecoins move 10x and more: past 4x between low and high the scale is logarithmic,
  // so the part around the trade stays readable.
  const loP = Math.min(m.lo, m.ref);
  const hiP = Math.max(m.hi, m.ref);
  const log = loP > 0 && hiP / loP > 4;
  const k = (v: number) => (log ? Math.log(Math.max(v, loP)) : v);
  const kLo = k(loP);
  const kRange = k(hiP) - kLo || 1;
  const X = (t: number) => padL + ((t - m.t0) / (m.t1 - m.t0)) * (w - padL - padR);
  const Y = (v: number) => padT + (1 - (k(v) - kLo) / kRange) * (h - padT - padB);
  if (bg) {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
  } else g.clearRect(0, 0, w, h);

  // Grid and % labels.
  g.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
  g.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const kv = kLo + (kRange * i) / 4;
    const v = pct(log ? Math.exp(kv) : kv);
    const y = padT + (1 - i / 4) * (h - padT - padB);
    g.strokeStyle = C.grid;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(padL, y);
    g.lineTo(w - padR, y);
    g.stroke();
    g.fillStyle = C.muted;
    g.fillText(axis(v), w - padR + 8, y);
  }
  // The first buy's price.
  const y0 = Y(m.ref);
  g.setLineDash([2, 4]);
  g.strokeStyle = "rgba(255,255,255,0.22)";
  g.beginPath();
  g.moveTo(padL, y0);
  g.lineTo(w - padR, y0);
  g.stroke();
  g.setLineDash([]);

  // Kixo AI's calls: dashed lines with a label, once the playhead reaches them.
  for (const e of m.events) {
    if ((e.kind !== "early" && e.kind !== "score") || e.t > now) continue;
    const x = X(e.t);
    g.setLineDash([4, 4]);
    g.strokeStyle = e.color;
    g.globalAlpha = 0.7;
    g.beginPath();
    g.moveTo(x, padT - 6);
    g.lineTo(x, h - padB);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    const label = `AI ${e.kind === "early" ? "30s" : "2m"} · ${e.text.split(": ")[1]}`;
    g.font = "500 11px ui-sans-serif, system-ui, sans-serif";
    const tw = g.measureText(label).width + 12;
    const lx = Math.min(Math.max(padL, x - tw / 2), w - padR - tw);
    g.fillStyle = "#131315";
    g.strokeStyle = e.color;
    g.beginPath();
    g.roundRect(lx, 2, tw, 18, 5);
    g.fill();
    g.stroke();
    g.fillStyle = e.color;
    g.fillText(label, lx + 6, 11);
  }

  // The price so far.
  const shown = m.bars.filter((b) => b.t <= now);
  if (shown.length) {
    const last = shown[shown.length - 1];
    const up = last.c >= m.ref;
    const grad = g.createLinearGradient(0, padT, 0, h - padB);
    grad.addColorStop(0, up ? "rgba(46,229,157,0.14)" : "rgba(255,77,94,0.12)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.beginPath();
    shown.forEach((b, i) => (i ? g.lineTo(X(b.t), Y(b.c)) : g.moveTo(X(b.t), Y(b.c))));
    g.lineTo(X(last.t), h - padB);
    g.lineTo(X(shown[0].t), h - padB);
    g.closePath();
    g.fillStyle = grad;
    g.fill();
    g.beginPath();
    shown.forEach((b, i) => (i ? g.lineTo(X(b.t), Y(b.c)) : g.moveTo(X(b.t), Y(b.c))));
    g.strokeStyle = C.text;
    g.lineWidth = 1.5;
    g.lineJoin = "round";
    g.stroke();
    // Playhead.
    g.fillStyle = up ? C.pos : C.neg;
    g.beginPath();
    g.arc(X(last.t), Y(last.c), 3.5, 0, Math.PI * 2);
    g.fill();
    g.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    g.fillStyle = up ? C.pos : C.neg;
    const mv = pct(last.c);
    const txt = mv >= 1000 ? axis(mv) : `${mv >= 0 ? "+" : ""}${mv.toFixed(mv > -10 && mv < 10 ? 1 : 0)}%`;
    g.fillText(txt, Math.min(X(last.t) + 8, w - padR - g.measureText(txt).width - 2), Math.max(padT + 6, Y(last.c) - 12));
  }

  // The dev's trades (amber D) and the biggest trades (small dots).
  for (const e of m.events) {
    if ((e.kind !== "dev" && e.kind !== "big") || e.t > now) continue;
    const x = X(e.t);
    const y = Y(priceAt(m.bars, e.t));
    const r = e.kind === "dev" ? 6.5 : 4.5;
    g.fillStyle = e.color;
    g.strokeStyle = "#0a0a0b";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    if (e.kind === "dev") {
      g.fillStyle = "#0a0a0b";
      g.font = "600 9px ui-sans-serif, system-ui, sans-serif";
      g.textAlign = "center";
      g.fillText("D", x, y + 0.5);
      g.textAlign = "start";
    }
  }
  // Buys and sells.
  for (const e of m.events) {
    if ((e.kind !== "buy" && e.kind !== "sell") || e.t > now) continue;
    const x = X(e.t);
    const y = Y(priceAt(m.bars, e.t));
    g.fillStyle = e.color;
    g.strokeStyle = "#0a0a0b";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, 7, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = "#0a0a0b";
    g.font = "600 9px ui-sans-serif, system-ui, sans-serif";
    g.textAlign = "center";
    g.fillText(e.kind === "buy" ? "B" : "S", x, y + 0.5);
    g.textAlign = "start";
  }
}

/* ---------------- Words and numbers ---------------- */

/** A move from the first buy: "+45%", "-80%", and "12x" once it is past +1000%. */
function axis(v: number) {
  if (v >= 1000) return `${Math.round(1 + v / 100)}x`;
  return `${v >= 0 ? "+" : ""}${Math.round(v)}%`;
}

/** Time from the first buy: "-1:30" before it, "+4:05" after. */
function clock(s: number) {
  const sign = s < 0 ? "-" : "+";
  s = Math.round(Math.abs(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${sign}${h}:${String(m).padStart(2, "0")}:${sec}` : `${sign}${m}:${sec}`;
}
