import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getShared } from "@/lib/replay-server";
import { build, summary, type Model } from "@/lib/replay-model";

/** The picture a shared replay shows on X, Telegram, Discord and WhatsApp: the AI's call in
 *  words, the chart with the call drawn on it, and the result. */
export const alt = "Kixo replay";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const W = 1056;
const H = 250;

export default async function ReplayImage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await getShared(id);
  const svg = async (f: string) => `data:image/svg+xml;base64,${(await readFile(join(process.cwd(), "public/brand", f))).toString("base64")}`;
  const wordmark = await svg("kixo-wordmark-on-dark.svg");
  const m = r ? build(r.data, r.marks, r.created) : null;
  const coin = r ? r.data.symbol || r.data.mint.slice(0, 6) : "";
  const result = r ? summary(r.marks)?.label : null;
  const headline = m?.aiLead ?? (r ? (result ? `${coin} trade: ${result}, replayed with Kixo AI's calls` : `${coin}: launch to now, replayed with Kixo AI's calls`) : "This replay is no longer available");
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#111311", color: "#F5F4EF", fontFamily: "sans-serif", padding: "48px 72px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- rendered to an image, not a page */}
            <img src={wordmark} width={123} height={48} alt="" />
            <div style={{ fontSize: 26, color: "#1DBF73" }}>replay</div>
          </div>
          <div style={{ fontSize: 28, color: "#8A8F8A" }}>{r ? `${coin} · ${r.who}` : ""}</div>
        </div>
        <div style={{ display: "flex", fontSize: 44, lineHeight: 1.18, fontWeight: 500, marginTop: 34, maxWidth: 1056 }}>{headline}</div>
        {m && m.bars.length >= 2 && <Chart m={m} />}
        <div style={{ display: "flex", marginTop: "auto", fontSize: 22, color: "#8A8F8A" }}>kixo.trade · Not financial advice</div>
      </div>
    ),
    size,
  );
}

/** The whole chart as an SVG line, with Kixo AI's calls as dashed lines. */
function Chart({ m }: { m: Model }) {
  const loP = Math.min(m.lo, m.ref);
  const hiP = Math.max(m.hi, m.ref);
  const log = loP > 0 && hiP / loP > 4;
  const k = (v: number) => (log ? Math.log(Math.max(v, loP)) : v);
  const kLo = k(loP);
  const kRange = k(hiP) - kLo || 1;
  const X = (t: number) => ((t - m.t0) / (m.t1 - m.t0)) * W;
  const Y = (v: number) => 10 + (1 - (k(v) - kLo) / kRange) * (H - 20);
  const line = m.bars.map((b) => `${X(b.t).toFixed(1)},${Y(b.c).toFixed(1)}`).join(" ");
  const last = m.bars[m.bars.length - 1];
  const up = last.c >= m.ref;
  const calls = m.events.filter((e) => e.kind === "early" || e.kind === "score");
  const trades = m.events.filter((e) => e.kind === "buy" || e.kind === "sell");
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ marginTop: 28 }}>
      <line x1={0} x2={W} y1={Y(m.ref)} y2={Y(m.ref)} stroke="rgba(255,255,255,0.18)" strokeDasharray="3 6" />
      {calls.map((e, i) => (
        <line key={i} x1={X(e.t)} x2={X(e.t)} y1={0} y2={H} stroke={e.color} strokeWidth={2} strokeDasharray="8 8" />
      ))}
      <polyline points={line} fill="none" stroke="#F5F4EF" strokeWidth={3} strokeLinejoin="round" />
      {trades.map((e, i) => {
        const p = m.bars.reduce((a, b) => (b.t <= e.t ? b : a), m.bars[0]);
        return <circle key={i} cx={X(e.t)} cy={Y(p.c)} r={9} fill={e.color} stroke="#111311" strokeWidth={3} />;
      })}
      <circle cx={X(last.t)} cy={Y(last.c)} r={6} fill={up ? "#1DBF73" : "#ff4d5e"} />
    </svg>
  );
}
