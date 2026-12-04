"""The big test as one page for investors and the pitch deck: big-test.html next to the
big-test-<window>s.json files ai/big_test.py writes. Plain numbers, simple charts, the
method and the limits; nothing here is rounded up.

    E:\\KixoAI\\venv\\Scripts\\python.exe ai\\big_report.py [folder]
"""
import html
import json
import sys
from pathlib import Path

INK, PAPER, GREEN, GREY, RED, AMBER = "#111311", "#F5F4EF", "#1DBF73", "#8A8F8A", "#F0483E", "#F5A524"


def pct(x, d=1):
    return "–" if x is None else f"{x * 100:.{d}f}%"


def bars(rows, max_v=None, width=560, label_w=170, color=None):
    """Horizontal bars: rows of (label, value 0-1, colour or None)."""
    max_v = max_v or max(v for _, v, _ in rows if v is not None) or 1
    h = 34
    out = [f'<svg viewBox="0 0 {width} {h * len(rows) + 6}" width="100%" role="img">']
    for i, (label, v, c) in enumerate(rows):
        y = i * h + 4
        w = 0 if v is None else (width - label_w - 70) * v / max_v
        out.append(f'<text x="0" y="{y + 19}" fill="{GREY}" font-size="13">{html.escape(label)}</text>')
        out.append(f'<rect x="{label_w}" y="{y + 5}" width="{w:.1f}" height="20" rx="3" fill="{c or color or GREY}"/>')
        out.append(f'<text x="{label_w + w + 8:.1f}" y="{y + 20}" fill="{PAPER}" font-size="13" font-family="JetBrains Mono,Consolas,monospace">{pct(v)}</text>')
    out.append("</svg>")
    return "".join(out)


def section(name, r):
    m = r["test"]
    b = m["bands"]
    hero = f"""
<div class=grid>
 <div class=box><div class=k>Coins tested, never seen by the model</div><div class=big>{m['coins']:,}</div><div class=muted>{m['days']} days of Solana launches</div></div>
 <div class=box><div class=k>"High risk" coins that crashed</div><div class=big style="color:{RED}">{pct(b['high']['crashed'])}</div><div class=muted>within the hour; every coin: {pct(m['base_crash'])}</div></div>
 <div class=box><div class=k>"Low risk" coins that crashed</div><div class=big style="color:{GREEN}">{pct(b['low']['crashed'], 2)}</div><div class=muted>{b['low']['coins']:,} coins</div></div>
 <div class=box><div class=k>Crash model AUC</div><div class=big>{m['crash_auc']:.3f}</div><div class=muted>1.0 perfect, 0.5 a coin flip</div></div>
</div>"""
    band_chart = bars([
        ("High risk (40%+)", b["high"]["crashed"], RED),
        ("Medium (20-40%)", b["medium"]["crashed"], AMBER),
        ("Low (under 20%)", b["low"]["crashed"], GREEN),
        ("Every coin", m["base_crash"], GREY),
    ], max_v=1)
    skip = m["skip_high"]
    calib = "".join(
        f"<tr><td>{c['said']}</td><td class=n>{c['coins']:,}</td><td class=n>{pct(c['avg_said'])}</td><td class=n>{pct(c['crashed'])}</td></tr>" for c in m["calibration"]
    )
    parts = "".join(
        f"<tr><td>{p['from']} to {p['to']}</td><td class=n>{p['coins']:,}</td><td class=n>{p['crash_auc']:.3f}</td><td class=n>{pct(p['high_crashed'])}</td></tr>" for p in m["by_part"]
    )
    srcs = "".join(
        f"<tr><td>{html.escape(k)}</td><td class=n>{v['coins']:,}</td><td class=n>{v['crash_auc']:.3f}</td><td class=n>{pct(v['high_crashed'])}</td><td class=n>{pct(v['low_crashed'], 2)}</td></tr>"
        for k, v in m["by_source"].items()
    )
    pads = "".join(
        f"<tr><td>{html.escape(k)}</td><td class=n>{v['coins']:,}</td><td class=n>{v['crash_auc']:.3f}</td><td class=n>{pct(v['high_crashed'])}</td></tr>"
        for k, v in sorted(m["by_launchpad"].items(), key=lambda kv: -kv[1]["coins"])
    )
    return f"""
<h2>{html.escape(name)}</h2>
{hero}
<h3>How often coins really crashed, by what the AI said</h3>
<p class=muted>"Crashed" = the price fell to 30% or less of its price at the moment of the call, within the next hour.</p>
{band_chart}
<div class=grid2>
 <div class=box><div class=k>Skipping every "High risk" coin</div><p>avoids <b>{pct(skip['crashes_avoided'])}</b> of all crashes while skipping only <b>{pct(skip['coins_skipped'])}</b> of coins.</p></div>
 <div class=box><div class=k>The riskiest 1% / 10% of coins</div><p>crashed <b>{pct(m['riskiest_1pct'])}</b> / <b>{pct(m['riskiest_10pct'])}</b> of the time; the safest half: <b>{pct(m['safest_50pct'], 2)}</b>.</p></div>
</div>
<p>Of the "High risk" calls, <b>{pct(m['high_fell_half'])}</b> fell by half or more within the hour. <b>{pct(m['high_doubled'])}</b> doubled instead: these coins swing hard both ways.</p>
<h3>Does it say what it means? (calibration)</h3>
<table><tr><th>AI said</th><th>Coins</th><th>Average said</th><th>Really crashed</th></tr>{calib}</table>
<h3>Stable over time: each test period, judged by a model that never saw it</h3>
<table><tr><th>Launches</th><th>Coins</th><th>Crash AUC</th><th>High risk crashed</th></tr>{parts}</table>
<h3>By data source</h3>
<table><tr><th>Source</th><th>Coins</th><th>Crash AUC</th><th>High crashed</th><th>Low crashed</th></tr>{srcs}</table>
<h3>By launchpad</h3>
<table><tr><th>Launchpad</th><th>Coins</th><th>Crash AUC</th><th>High crashed</th></tr>{pads}</table>
"""


CSS = f"""
body{{background:{INK};color:{PAPER};font:15px/1.55 Inter,Segoe UI,system-ui,sans-serif;margin:0 auto;padding:40px 32px;max-width:1040px}}
h1{{font:600 30px/1.2 'Space Grotesk',Inter,sans-serif;margin:0 0 6px}} h2{{font:500 22px 'Space Grotesk',Inter,sans-serif;margin:48px 0 12px;padding-top:24px;border-top:1px solid rgba(245,244,239,.1)}}
h3{{font-size:15px;font-weight:500;margin:28px 0 6px}} p,li{{color:#C9CBC6}} .muted,.k{{color:{GREY};font-size:13px}}
.grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}} .grid2{{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}}
.box{{border:1px solid rgba(245,244,239,.1);border-radius:12px;padding:16px 18px}} .box p{{margin:6px 0 0}}
.big{{font:500 30px 'JetBrains Mono',Consolas,monospace;margin:6px 0 2px;font-variant-numeric:tabular-nums}}
table{{border-collapse:collapse;width:100%;margin-top:6px}} th,td{{padding:7px 10px;border-bottom:1px solid rgba(245,244,239,.08);text-align:left}}
th{{color:{GREY};font-weight:400;font-size:13px}} td.n{{text-align:right;font-family:'JetBrains Mono',Consolas,monospace;font-variant-numeric:tabular-nums}}
.cmp td.n b{{color:{PAPER}}} a{{color:{GREEN}}}
@media print{{body{{background:#fff;color:{INK}}} p,li{{color:#333}} .box{{border-color:#ddd}}}}
"""

WORDMARK = (
    '<svg viewBox="0 0 105 41" height="30" width="77" role="img" aria-label="Kixo"><g fill="#F5F4EF"><rect x="0" y="0" width="7" height="40"/>'
    '<path d="M7 27L19 12H28.5L7 38.5Z"/><path d="M14 29L19 23.5L30 40H21Z"/><rect x="34" y="12" width="7" height="28"/><rect x="34" y="1" width="7" height="7"/></g>'
    '<path d="M45.46 12H53.87L72.54 40H64.13Z M64.13 12H72.54L53.87 40H45.46Z" fill="#8A8F8A"/><circle cx="90.5" cy="26" r="10.5" fill="none" stroke="#1DBF73" stroke-width="7"/></svg>'
)


def write(folder: Path):
    runs = {}
    for w in (120, 30, 10):
        f = folder / f"big-test-{w}s.json"
        if f.exists():
            runs[w] = json.loads(f.read_text(encoding="utf8"))
    if not runs:
        return
    main = runs.get(120) or next(iter(runs.values()))
    mt = main["test"]
    cmp = ""
    if len(runs) > 1:
        rows = "".join(
            f"<tr><td>First {w} seconds</td><td class=n>{r['test']['coins']:,}</td><td class=n><b>{r['test']['crash_auc']:.3f}</b></td><td class=n>{pct(r['test']['bands']['high']['crashed'])}</td><td class=n>{pct(r['test']['bands']['low']['crashed'], 2)}</td><td class=n>{pct(r['test']['skip_high']['crashes_avoided'])}</td></tr>"
            for w, r in sorted(runs.items())
        )
        cmp = f"""<h2>Speed against accuracy</h2>
<p>The same detector, judging a coin from its first 30 seconds or its first 2 minutes. The earlier read comes when a buyer is still deciding; the later one is surer.</p>
<table class=cmp><tr><th>The AI sees</th><th>Coins tested</th><th>Crash AUC</th><th>High risk crashed</th><th>Low risk crashed</th><th>Crashes caught by "High"</th></tr>{rows}</table>"""
    names = {120: "The 2-minute read", 30: "The 30-second early read", 10: "The 10-second read"}
    body = "".join(section(names.get(w, f"{w}s"), r) for w, r in sorted(runs.items(), reverse=True))
    page = f"""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Kixo Safety AI: test on {mt['coins']:,} coins</title><style>{CSS}</style>
{WORDMARK}
<h1>Kixo Safety AI: tested on {mt['coins']:,} Solana memecoins it had never seen</h1>
<p class=muted>Results of {main['made']} · walk-forward test in time, {main['folds']} periods · {main['all_coins']:,} coins with a full first hour</p>
<p>Kixo watches every new Solana memecoin from its first trade. Its Safety AI judges each coin early in its life and says how likely it is to crash (lose 70% or more) within the next hour. Below, the AI is judged only on coins launched <b>after</b> everything it learned from, the way it works live.</p>
{cmp}
{body}
<h2>How this was tested</h2>
<ul>
<li>Every coin with a full first hour of trades: Kixo's own on-chain records ({mt['own_coins']:,} of the tested coins) and the public PumpFun Launch-to-Graduation Corpus by jocry (CC BY 4.0).</li>
<li>Coins sorted by launch time and cut into {main['folds']} periods. Each period is judged by a model trained only on the periods before it, so the model never sees a coin's future or a later market.</li>
<li>The model is a gradient-boosted tree model (LightGBM) on {31} measurements of a coin's early trading: who buys and sells, how fast, the creator's record, the early buyers' record on earlier coins.</li>
<li>"Crashed" = price at or below 30% of the price at the moment of the call within the hour. Bands are the ones the app shows: High 40%+, Medium 20-40%, Low under 20%.</li>
</ul>
<h2>What it does not claim</h2>
<ul>
<li>It is a safety detector: it says which coins to avoid. It is not a buy signal, and Kixo does not claim profits from it.</li>
<li>"High risk" calls are wrong part of the time: some of those coins hold up, and some even double, because these coins swing hard. A "Low risk" coin can still fall.</li>
<li>Past launches; live results are published every day in Kixo's track record.</li>
</ul>
"""
    (folder / "big-test.html").write_text(page, encoding="utf8")


if __name__ == "__main__":
    import datetime as dt

    write(Path(sys.argv[1]) if len(sys.argv) > 1 else Path("E:/Kixo AI Results") / dt.datetime.now().strftime("%Y-%m-%d"))
