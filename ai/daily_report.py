"""Kixo AI daily report: what the rug / crash detector scored in testing and live, one
folder per day, readable without Claude or any tool.

    E:\\KixoAI\\venv\\Scripts\\python.exe ai\\daily_report.py

Runs by itself after the nightly training (scripts/kixo-ai-nightly.ps1). It
1. copies the server's live records to this PC (E:\\KixoData\\server-backup), so the PC keeps
   a full history even though the server is the one that runs 24/7;
2. reads the newest training reports (E:\\KixoAI\\models) and the live calls with their outcomes;
3. writes  E:\\Kixo AI Results\\<date>\\report.html  and  summary.json, and rebuilds
   E:\\Kixo AI Results\\index.html  (every day in one table, newest first).

Nothing here changes a model; it only reads and writes reports.
"""
import datetime as dt
import html
import json
import os
import subprocess
import sys
from pathlib import Path

MODELS = Path(os.environ.get("KIXO_MODELS", "E:/KixoAI/models"))
OUT = Path(os.environ.get("KIXO_RESULTS", "E:/Kixo AI Results"))
BACKUP = Path("E:/KixoData/server-backup")
SERVER = ["-P", "10059", "-o", "ConnectTimeout=20", "-o", "BatchMode=yes"]
HOST = "administrator@209.209.40.179"
REMOTE = "/opt/kixo/run/data"
PULL = ["ai_outcomes.jsonl", "ai_early_outcomes.jsonl", "ai_ck_outcomes.jsonl", "funders.jsonl", "coin_wallets.jsonl"]

# The app's own bands (apps/web: ai-board.tsx): dump chance 40%+ is "High risk".
HIGH, MEDIUM = 0.40, 0.20


def pull_from_server() -> list[str]:
    """Copies the live records from the server; returns what went wrong (empty when fine)."""
    BACKUP.mkdir(parents=True, exist_ok=True)
    problems = []
    for name in PULL:
        tmp = BACKUP / (name + ".part")
        try:
            r = subprocess.run(["scp", *SERVER, f"{HOST}:{REMOTE}/{name}", str(tmp)], capture_output=True, text=True, timeout=600)
        except Exception as e:  # noqa: BLE001 - any failure is only reported
            problems.append(f"{name}: {e}")
            continue
        if r.returncode == 0 and tmp.exists() and tmp.stat().st_size > 0:
            tmp.replace(BACKUP / name)
        else:
            tmp.unlink(missing_ok=True)
            problems.append(f"{name}: {(r.stderr or 'copy failed').strip()[:160]}")
    return problems


def read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf8"))
    except Exception:  # noqa: BLE001
        return None


def read_lines(path: Path) -> list[dict]:
    rows = []
    if not path.exists():
        return rows
    with path.open(encoding="utf8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    pass
    return rows


def pct(x, digits=1):
    return "–" if x is None else f"{x * 100:.{digits}f}%"


def bands(rows: list[dict]) -> dict:
    """How often each risk band really crashed (fell to 30% of its price within the hour)."""
    out = {}
    for name, lo, hi in (("high", HIGH, 9), ("medium", MEDIUM, HIGH), ("low", 0, MEDIUM)):
        b = [r for r in rows if lo <= r.get("dump", 0) < hi]
        out[name] = {"coins": len(b), "crashed": (sum(bool(r.get("dumped")) for r in b) / len(b)) if b else None}
    crashed = [r for r in rows if r.get("dumped")]
    out["all"] = {"coins": len(rows), "crashed": (len(crashed) / len(rows)) if rows else None}
    # Of the coins that crashed, how many the AI had flagged High beforehand.
    out["warned"] = (sum(r.get("dump", 0) >= HIGH for r in crashed) / len(crashed)) if crashed else None
    # Of the High warnings, how many were wrong (the coin did not crash).
    high = [r for r in rows if r.get("dump", 0) >= HIGH]
    out["false_alarm"] = (sum(not r.get("dumped") for r in high) / len(high)) if high else None
    # A softer view of the same warnings: fell by half or more within the hour (still a big
    # loss for a buyer), and the ones that doubled instead.
    out["high_fell_half"] = (sum(r.get("low_x", 1) <= 0.5 for r in high) / len(high)) if high else None
    out["high_doubled"] = (sum(bool(r.get("doubled")) for r in high) / len(high)) if high else None
    return out


def live_summary(rows: list[dict], now: float) -> dict:
    rows = [r for r in rows if r.get("high_x", 0) > 0]  # coins with a known outcome
    last_day = [r for r in rows if now - r["at"] <= 86400]
    first = min((r["at"] for r in rows), default=None)
    return {
        "since": dt.datetime.fromtimestamp(first, dt.timezone.utc).strftime("%Y-%m-%d") if first else None,
        "all": bands(rows),
        "last_24h": bands(last_day),
        "newest_at": max((r["at"] for r in rows), default=None),
    }


def scan_summary(rows: list[dict], now: float) -> dict:
    """The wallet scan (since 2026-12-04): how many launches had their dev and first buyers
    checked, and how much of it was known when the AI judged them."""
    day = [r for r in rows if now - r.get("at", 0) <= 86400]
    ws = [w for r in day for w in r.get("wallets", [])]
    known = [w for w in ws if w.get("known")]
    fresh = [w for w in known if w.get("first")]
    return {
        "coins_24h": len(day),
        "coins_all": len(rows),
        "wallets_known": (len(known) / len(ws)) if ws else None,
        "fresh_share": (len(fresh) / len(known)) if known else None,
    }


def training_summary(rep: dict | None) -> dict | None:
    if not rep:
        return None
    t = rep.get("targets", {})
    d, p = t.get("dump", {}), t.get("pump", {})
    return {
        "trained": rep.get("trained"),
        "coins": rep.get("coins"),
        "own_coins": rep.get("own_coins"),
        "test_coins": rep.get("test"),
        "features": rep.get("features"),
        "dump_auc": d.get("auc"),
        "dump_base": d.get("base_rate"),
        "dump_top10": d.get("top10pct_rate"),
        "dump_bottom10": d.get("bottom10pct_rate"),
        "pump_auc": p.get("auc"),
        "pump_base": p.get("base_rate"),
        "pump_top10": p.get("top10pct_rate"),
    }


def history() -> list[dict]:
    """Every dated training report kept in E:\\KixoAI\\models, oldest first."""
    rows = []
    for f in sorted(MODELS.glob("report_2*.json")):
        s = training_summary(read_json(f))
        if s:
            s["file_day"] = f.stem.split("_")[1]
            rows.append(s)
    return rows


def warnings(train: dict | None, prev: dict | None, live: dict, problems: list[str], now: float) -> list[str]:
    w = [f"Could not copy from the server: {p}" for p in problems]
    if not train:
        w.append("No training report found: the AI has not been trained on this PC yet.")
    else:
        age_h = (now - dt.datetime.fromisoformat(train["trained"]).timestamp()) / 3600 if train.get("trained") else 999
        if age_h > 48:
            w.append(f"The models are {age_h / 24:.0f} days old: nightly training has not run (is the PC on at night?). Log: E:\\KixoData\\logs\\ai-nightly.log")
        if prev and train.get("dump_auc") and prev.get("dump_auc") and train["dump_auc"] < prev["dump_auc"] - 0.01:
            w.append(f"Rug model got worse: AUC {prev['dump_auc']:.3f} -> {train['dump_auc']:.3f}. Training keeps the old model when the new one is worse, so check the log.")
    if live["newest_at"] is None or now - live["newest_at"] > 6 * 3600:
        w.append("No new live calls in the last 6 hours: is the server's AI running? (Admin > System)")
    hi = live["last_24h"]["high"]
    if hi["coins"] >= 30 and hi["crashed"] is not None and hi["crashed"] < 0.35:
        w.append(f"Live: only {pct(hi['crashed'])} of 'High risk' coins crashed in the last 24 hours (usually about 60%). Watch it for another day.")
    return w


CSS = """
body{background:#111311;color:#F5F4EF;font:15px/1.5 Inter,Segoe UI,system-ui,sans-serif;margin:0;padding:32px;max-width:1080px}
h1{font-size:24px;font-weight:500;margin:0 0 4px} h2{font-size:17px;font-weight:500;margin:32px 0 8px}
p,li{color:#B9BDB7} .muted{color:#8A8F8A;font-size:13px} .ok{color:#1DBF73} .bad{color:#F0483E} .warn{color:#F5A524}
table{border-collapse:collapse;width:100%;margin-top:8px} th,td{padding:8px 12px;border-bottom:1px solid rgba(245,244,239,.08);text-align:left}
th{color:#8A8F8A;font-weight:400;font-size:13px} td.n{text-align:right;font-family:'JetBrains Mono',Consolas,monospace;font-variant-numeric:tabular-nums}
.box{border:1px solid rgba(245,244,239,.1);border-radius:12px;padding:16px 20px;margin-top:12px}
.big{font-size:28px;font-family:'JetBrains Mono',Consolas,monospace} .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
a{color:#1DBF73}
"""


def band_table(b: dict) -> str:
    rows = "".join(
        f"<tr><td>{label}</td><td class=n>{b[k]['coins']:,}</td><td class=n>{pct(b[k]['crashed'])}</td></tr>"
        for k, label in (("high", "High risk (40%+)"), ("medium", "Medium (20-40%)"), ("low", "Low (under 20%)"), ("all", "Every coin"))
    )
    return f"<table><tr><th>AI said</th><th>Coins</th><th>Really crashed</th></tr>{rows}</table>"


def early_block(s: dict) -> str:
    e = s.get("early")
    if not e or not e["all"]["all"]["coins"]:
        return "<p class=muted>No early reads with a finished hour yet (they start once the 30-second model is trained and live).</p>"
    d = e["last_24h"] if e["last_24h"]["all"]["coins"] else e["all"]
    return f"""<p>The same questions from a coin's first 30 seconds, shown until its 2-minute score is in.</p>
{band_table(d)}
<p>Crashes it warned about beforehand: <b>{pct(d['warned'])}</b> · High risk warnings that were wrong: <b>{pct(d['false_alarm'])}</b> · fell by half or more: <b>{pct(d.get('high_fell_half'))}</b></p>"""


def extra_links(day: str) -> str:
    """Links to that day's other results, when they ran (range read, big test, labs)."""
    names = {"range-test.html": "range read test", "big-test.html": "big test (every coin)", "shield-test.html": "Kixo Shield test", "feature-lab.html": "feature lab", "feature-lab-30s.html": "feature lab 30 s"}
    return "".join(f' · <a href="{f}">{n}</a>' for f, n in names.items() if (OUT / day / f).exists())


def day_page(day: str, s: dict) -> str:
    t, live, w = s["training"], s["live"], s["warnings"]
    warn = "".join(f"<li class=warn>{html.escape(x)}</li>" for x in w) or "<li class=ok>Everything ran normally</li>"
    if t:
        train = f"""
<div class=grid>
 <div class=box><div class=muted>Rug model AUC</div><div class=big>{t['dump_auc']:.3f}</div><div class=muted>1.0 = perfect, 0.5 = guessing</div></div>
 <div class=box><div class=muted>Riskiest 10% crashed</div><div class=big>{pct(t['dump_top10'])}</div><div class=muted>every coin: {pct(t['dump_base'])}</div></div>
 <div class=box><div class=muted>Safest 10% crashed</div><div class=big>{pct(t['dump_bottom10'])}</div><div class=muted>lower is better</div></div>
 <div class=box><div class=muted>2x model AUC</div><div class=big>{t['pump_auc']:.3f}</div><div class=muted>top 10% doubled: {pct(t['pump_top10'])}</div></div>
</div>
<p class=muted>Trained {html.escape(str(t['trained'])[:16])} UTC on {t['coins']:,} coins ({t['own_coins']:,} collected by Kixo), tested on {t['test_coins']:,} coins from the newest days the model never saw. {t['features']} measurements per coin.</p>"""
    else:
        train = "<p class=warn>No training report.</p>"
    a, d = live["all"], live["last_24h"]
    return f"""<!doctype html><meta charset=utf-8><title>Kixo AI report {day}</title><style>{CSS}</style>
<h1>Kixo AI: rug and crash detector, {day}</h1>
<p class=muted>Made {html.escape(s['made'])} · <a href="../index.html">all days</a> · <a href="summary.json">raw numbers</a>{extra_links(day)}</p>
<h2>Needs attention</h2><ul>{warn}</ul>
<h2>Live on the server: last 24 hours</h2>
<p>Every coin the AI scored 2 minutes after launch, and what the coin really did in the next hour.</p>
{band_table(d)}
<p>Crashes it warned about beforehand: <b>{pct(d['warned'])}</b> · High risk warnings that were wrong: <b>{pct(d['false_alarm'])}</b></p>
<p>High risk coins that fell by half or more: <b>{pct(d.get('high_fell_half'))}</b> · that doubled instead: <b>{pct(d.get('high_doubled'))}</b></p>
<h2>Live on the server: everything since {html.escape(str(live['since']))}</h2>
{band_table(a)}
<p>Crashes it warned about beforehand: <b>{pct(a['warned'])}</b> · High risk warnings that were wrong: <b>{pct(a['false_alarm'])}</b></p>
<p>High risk coins that fell by half or more: <b>{pct(a.get('high_fell_half'))}</b> · that doubled instead: <b>{pct(a.get('high_doubled'))}</b></p>
<h2>Early read (first 30 seconds), live: last 24 hours</h2>
{early_block(s)}
<h2>Wallet scan (data for the next model)</h2>
<p>Launches whose dev and first 20 buyers were checked (who funded them, how new, how active): <b>{s.get('scan', {}).get('coins_24h', 0):,}</b> in the last 24 hours, {s.get('scan', {}).get('coins_all', 0):,} in all. Known when the AI judged them: <b>{pct(s.get('scan', {}).get('wallets_known'))}</b> of the wallets; fresh wallets among them: <b>{pct(s.get('scan', {}).get('fresh_share'))}</b>.</p>
<h2>Test on unseen days (tonight's training)</h2>
{train}
<p class=muted>"Crashed" = the price fell to 30% or less of its 2-minute price within the hour. This is a safety detector: it does not say what to buy.</p>
"""


def index_page(days: list[dict]) -> str:
    rows = []
    for s in days:
        t, d = s.get("training") or {}, s["live"]["last_24h"]
        flag = f"<span class=warn>{len(s['warnings'])} to check</span>" if s["warnings"] else "<span class=ok>ok</span>"
        rows.append(
            f"<tr><td><a href='{s['day']}/report.html'>{s['day']}</a></td>"
            f"<td class=n>{format(t['dump_auc'], '.3f') if t.get('dump_auc') else '–'}</td><td class=n>{pct(t.get('dump_top10'))}</td>"
            f"<td class=n>{d['all']['coins']:,}</td><td class=n>{pct(d['high']['crashed'])}</td><td class=n>{pct(d['low']['crashed'])}</td>"
            f"<td class=n>{pct(d['warned'])}</td><td>{flag}</td></tr>"
        )
    trend = "".join(
        f"<tr><td>{h['file_day']}</td><td class=n>{h['coins'] or 0:,}</td><td class=n>{h['dump_auc']:.3f}</td><td class=n>{pct(h['dump_top10'])}</td><td class=n>{h['pump_auc']:.3f}</td></tr>"
        for h in reversed(history()) if h.get("dump_auc") and h.get("pump_auc")
    )
    return f"""<!doctype html><meta charset=utf-8><title>Kixo AI results</title><style>{CSS}</style>
<h1>Kixo AI results</h1>
<p class=muted>One row per day, newest first. Made by itself every night after training; open a day for the detail. Guide: "README - kaise use karein.txt" in this folder.</p>
<h2>Every day</h2>
<table><tr><th>Day</th><th>Rug AUC (test)</th><th>Riskiest 10% crashed</th><th>Live coins (24h)</th><th>Live High risk crashed</th><th>Live Low risk crashed</th><th>Crashes warned</th><th></th></tr>{''.join(rows)}</table>
<h2>Every training so far</h2>
<table><tr><th>Trained</th><th>Coins</th><th>Rug AUC</th><th>Riskiest 10% crashed</th><th>2x AUC</th></tr>{trend}</table>
"""


README = """KIXO AI RESULTS: kaise use karein
==================================

Yeh folder khud banta hai. Har raat PC training karta hai (kixo-ai-nightly), phir
ai\\daily_report.py yahan us din ka folder banata hai. Claude ki zaroorat nahi.

KYA DEKHEIN
- index.html kholein: har din ki ek line, sab se naya upar.
- Kisi din par click karein: us din ki poori report.
- "to check" likha ho to us din ki report mein "Needs attention" parhein.

NUMBERS KA MATLAB
- Rug AUC: model coins ko risk ke hisaab se kitna sahi lagata hai. 1.0 perfect, 0.5 andaaza.
  0.95 se upar bohat acha. Achanak 0.01 se zyada gire to dekhna hai.
- Riskiest 10% crashed: jin coins ko AI ne sab se khatarnak kaha, un mein se kitni asal mein crash huin.
  Jitna zyada, utna acha (aam coin ~5% crash hoti hai).
- Live High risk crashed: server par asal mein "High risk" wali coins mein se kitni crash huin. ~60% acha hai.
- Live Low risk crashed: "Low risk" wali kitni crash huin. Jitna kam, utna acha (~1-2%).
- Crashes warned: jo coins crash huin, un mein se kitnon ki AI ne pehle "High risk" warning di thi.

AGAR KUCH GHALAT HO
- "models are X days old": raat ko PC band tha. PC on rakhein, ya khud training chalayein:
  E:\\Moxnexa Trade\\scripts\\kixo-ai-retrain.cmd par double click.
- "Could not copy from the server": internet ya server ka masla. Agli raat khud dobara koshish hogi.
- "No new live calls": server ka AI band ho sakta hai. Admin > System mein dekhein.
- Report khud abhi banani ho: E:\\Moxnexa Trade\\scripts\\kixo-ai-report.cmd par double click.

LOGS (tafseel)
- E:\\KixoData\\logs\\ai-nightly.log   raat ki training ka haal
- E:\\KixoData\\logs\\ai-train.log     training ki poori tafseel
- E:\\KixoData\\logs\\ai-report.log    yeh report

BACKUP
- Server ke live records har raat yahan copy hote hain: E:\\KixoData\\server-backup
"""


def main() -> int:
    now = dt.datetime.now(dt.timezone.utc)
    day = now.astimezone().strftime("%Y-%m-%d")
    problems = [] if "--no-pull" in sys.argv else pull_from_server()
    hist = history()
    train = training_summary(read_json(MODELS / "report_latest.json"))
    prev = hist[-2] if len(hist) >= 2 else None
    live = live_summary(read_lines(BACKUP / "ai_outcomes.jsonl"), now.timestamp())
    s = {
        "day": day,
        "made": now.astimezone().strftime("%Y-%m-%d %H:%M"),
        "training": train,
        "live": live,
        "early": live_summary(read_lines(BACKUP / "ai_early_outcomes.jsonl"), now.timestamp()),
        "scan": scan_summary(read_lines(BACKUP / "coin_wallets.jsonl"), now.timestamp()),
        "warnings": warnings(train, prev, live, problems, now.timestamp()),
    }
    folder = OUT / day
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "summary.json").write_text(json.dumps(s, indent=2), encoding="utf8")
    (folder / "report.html").write_text(day_page(day, s), encoding="utf8")
    days = []
    for f in sorted(OUT.glob("*/summary.json"), reverse=True):
        d = read_json(f)
        if d:
            days.append(d)
    (OUT / "index.html").write_text(index_page(days), encoding="utf8")
    (OUT / "README - kaise use karein.txt").write_text(README, encoding="utf8")
    print(f"report: {folder / 'report.html'}")
    for w in s["warnings"]:
        print(f"check: {w}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
