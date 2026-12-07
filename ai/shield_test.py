"""Kixo Shield test: can a rug cover priced by Kixo AI pay for itself?

The product (demo first): a trader buys a coin while Kixo AI's 2-minute read is fresh and
adds Shield. If the price falls to TRIGGER (30%) of the buy price or lower within the hour,
Shield pays PAYOUT (70%) of the covered amount back. The premium:

    chance   = the AI's crash chance, calibrated (what such chances really did before)
    adjusted = chance x adjust, where adjust = real crashes / expected crashes over the
               last 24 hours of outcomes (kept between ADJUST_MIN and ADJUST_MAX)
    premium  = adjusted x PAYOUT x (1 + LOAD), at least MIN_PREMIUM

No Shield when the adjusted chance is over CAP (Kixo AI: too dangerous), and none at all
while crashes run at PAUSE times what the AI expected (the market changed; wait until the
AI's numbers hold again). The live gateway does exactly this (shield.rs).

Learned on 2026-12-08: hard rules on top of the AI (dev sold, one wallet holds a lot,
bundles, serial rugger) refused most coins while those coins crashed less than the ones
covered, so the AI alone decides. The fixed price lost heavily for a week when the
market's crash rate jumped eightfold (2026-07-04); the 24-hour adjust and the pause
keep every part of the test profitable.

Honest test, walk-forward in time like big_test.py: every coin is priced by a model that
learned only from coins launched before it, calibrated on the part before it, and the
adjust uses only outcomes already known (an hour after each score). Part 2 only
calibrates; parts 3..FOLDS are the test.

    E:\\KixoAI\\venv\\Scripts\\python.exe ai\\shield_test.py     (SHIELD_REUSE=1: reuse saved predictions)

Writes E:\\Kixo AI Results\\<date>\\shield-test.json and shield-test.html, and the pricing
table the AI service serves (shield_price.json next to the models, E:\\KixoAI\\models).
"""
import datetime as dt
import html
import json
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import big_test  # noqa: E402
from features import FEATURES, WINDOW  # noqa: E402

OUT = Path(os.environ.get("KIXO_RESULTS", "E:/Kixo AI Results"))
MODELS = Path(os.environ.get("KIXO_MODELS", "E:/KixoAI/models"))
CACHE = Path(os.environ.get("KIXO_CACHE", "E:/KixoAI/cache")) / "shield_preds.parquet"
FOLDS = big_test.FOLDS

# The design the gateway ships.
DESIGN = {
    "trigger": 0.30, "payout": 0.70, "cap": 0.20, "load": 0.50, "min_premium": 0.002,
    "look_h": 24, "pause": 2.0, "adjust_min": 0.7, "adjust_max": 5.0,
}
# Coins whose chance is above this are left out of the adjust (they are never covered).
ADJUST_UPTO = 0.5

# Checked and dropped: rules that would refuse a coin whatever the AI says.
RULES = {
    "dev_sold": ("the dev sold half or more of their buy", lambda t: t.dev_sell_ratio.fillna(0) >= 0.5),
    "one_wallet": ("one wallet bought 30%+ of all buys", lambda t: t.top_wallet_share.fillna(0) >= 0.30),
    "bundled": ("70%+ of the first SOL in the first slot", lambda t: t.first_slot_sol_share.fillna(0) >= 0.70),
    "serial_rugger": ("the dev rugged 3+ coins before", lambda t: t.dev_rugged.fillna(0) >= 3),
}


def predict(df: pd.DataFrame) -> pd.DataFrame:
    df = df.sort_values("start").reset_index(drop=True)
    edges = np.linspace(0, len(df), FOLDS + 1).astype(int)
    parts = []
    for k in range(1, FOLDS):
        tr, te = df.iloc[: edges[k]], df.iloc[edges[k] : edges[k + 1]].copy()
        te["p_dump"] = big_test.fit(tr, "dump").predict_proba(te[FEATURES])[:, 1]
        te["fold"] = k + 1
        print(f"  part {k + 1}/{FOLDS}: learned from {len(tr):,} coins, priced {len(te):,}, crash AUC {roc_auc_score(te.dump, te.p_dump):.3f}", flush=True)
        parts.append(te)
    t = pd.concat(parts, ignore_index=True)
    # Calibration from the part before only (what was known at the time).
    t["chance"] = np.nan
    for k in range(3, FOLDS + 1):
        prev, cur = t.fold == k - 1, t.fold == k
        iso = IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(t.p_dump[prev], t.dump[prev])
        t.loc[cur, "chance"] = iso.predict(t.p_dump[cur])
    return t[t.fold >= 3].copy()


def adjust_series(t: pd.DataFrame, d: dict) -> pd.Series:
    """Each coin's adjust: real / expected crashes among coins scored 2 to 2+look hours
    before it (their hour is over), the way the gateway computes it live."""
    hr = (t.start // 3600).astype(int)
    m = t.chance <= ADJUST_UPTO
    h = pd.DataFrame({"hr": hr[m], "c": t.crash[m], "e": t.chance[m]}).groupby("hr").sum()
    h = h.reindex(np.arange(hr.min(), hr.max() + 1), fill_value=0)
    c = h.c.rolling(d["look_h"], min_periods=1).sum().shift(2)
    e = h.e.rolling(d["look_h"], min_periods=1).sum().shift(2)
    adj = (c / e).where(e > 5, 1.0).clip(d["adjust_min"], d["adjust_max"]).fillna(1.0)
    return hr.map(adj)


def book(t: pd.DataFrame, d: dict, adaptive=True) -> dict:
    """Every coin offered Shield is covered once with a position of 1."""
    a = t.adjust if adaptive else pd.Series(1.0, index=t.index)
    adj = (t.chance * a).clip(upper=1)
    paused = (a >= d["pause"]) if adaptive else pd.Series(False, index=t.index)
    ok = (adj <= d["cap"]) & ~paused
    prem = np.maximum(adj[ok] * d["payout"] * (1 + d["load"]), d["min_premium"])
    hit = t.crash[ok]
    pay = hit * d["payout"]
    g = pd.DataFrame({"fold": t.fold[ok], "day": (t.start[ok] // 86400).astype(int), "prem": prem, "pay": pay})
    by_day = g.groupby("day")[["prem", "pay"]].sum()
    res = by_day.prem - by_day.pay
    cum = res.cumsum()
    parts = []
    for k, p in g.groupby("fold"):
        src = t.src[t.fold == k]
        parts.append({
            "part": int(k), "from": dt.datetime.fromtimestamp(t.start[t.fold == k].min(), dt.timezone.utc).strftime("%Y-%m-%d"),
            "to": dt.datetime.fromtimestamp(t.start[t.fold == k].max(), dt.timezone.utc).strftime("%Y-%m-%d"),
            "own_data": float((src == "live").mean()), "covers": int(len(p)), "offered": float(len(p) / (t.fold == k).sum()),
            "premium": float(p.prem.mean()), "claims": float((p.pay > 0).mean()), "loss_ratio": float(p.pay.sum() / p.prem.sum()),
        })
    return {
        "adaptive": adaptive, "offered": float(ok.mean()), "paused": float(paused.mean()), "covers": int(ok.sum()),
        "avg_premium": float(prem.mean()), "claims": float(hit.mean()),
        "loss_ratio": float(pay.sum() / prem.sum()), "margin_per_cover": float((prem.sum() - pay.sum()) / ok.sum()),
        "days": int(len(by_day)), "losing_days": float((res < 0).mean()), "worst_day": float(res.min()),
        "max_drawdown": float((cum.cummax().clip(lower=0) - cum).max()), "parts": parts,
    }


def stress(t: pd.DataFrame, d: dict) -> dict:
    """Bad cases for the pool: only the riskier half of covered coins buy Shield (traders
    who sense danger), and 25% more crashes than really happened."""
    adj = (t.chance * t.adjust).clip(upper=1)
    ok = (adj <= d["cap"]) & (t.adjust < d["pause"])
    c = t[ok].assign(adj=adj[ok])
    out = {}
    for name, g, mult in (("riskier half only", c[c.adj >= c.adj.median()], 1.0), ("25% more crashes", c, 1.25)):
        prem = np.maximum(g.adj * d["payout"] * (1 + d["load"]), d["min_premium"]).sum()
        paid = g.crash.sum() * mult * d["payout"]
        out[name] = {"covers": int(len(g)), "loss_ratio": float(paid / prem), "margin_per_cover": float((prem - paid) / len(g))}
    return out


def refused_report(t: pd.DataFrame, d: dict) -> dict:
    """The coins Shield refuses and what happened to them (the proof side), and the hard
    rules that were tried and dropped."""
    adj = (t.chance * t.adjust).clip(upper=1)
    too_risky = adj > d["cap"]
    paused = (t.adjust >= d["pause"]) & ~too_risky
    covered = ~too_risky & ~paused
    out = {
        "all": {"label": "All coins", "coins": int(len(t)), "crashed": float(t.crash.mean())},
        "too_risky": {"label": f"Refused: Kixo AI crash chance over {d['cap']:.0%}", "coins": int(too_risky.sum()), "crashed": float(t.crash[too_risky].mean())},
        "paused": {"label": "Refused: Shield paused (crashes ran 2x what the AI expected)", "coins": int(paused.sum()), "crashed": float(t.crash[paused].mean()) if paused.any() else None},
        "covered": {"label": "Covered", "coins": int(covered.sum()), "crashed": float(t.crash[covered].mean())},
    }
    rules = {}
    for key, (label, f) in RULES.items():
        m = f(t) & covered
        rules[key] = {"label": f"Rule tried: {label}", "coins": int(m.sum()), "crashed": float(t.crash[m].mean()) if m.any() else None}
    return {"groups": out, "rules_dropped": rules}


def calibration(t: pd.DataFrame) -> list:
    rows = []
    for lo, hi in ((0, .02), (.02, .05), (.05, .1), (.1, .2), (.2, .3), (.3, .5), (.5, 1.01)):
        m = (t.chance >= lo) & (t.chance < hi)
        if m.any():
            rows.append({"band": f"{lo:.0%}-{min(hi, 1):.0%}", "coins": int(m.sum()), "said": float(t.chance[m].mean()), "crashed": float(t.crash[m].mean())})
    return rows


def price_table(t: pd.DataFrame) -> dict:
    """For the AI service: the live model's raw chance to the real crash rate, fitted on
    the newest two parts (the live model learned from everything, so its raw chances are
    read through this map), plus the design."""
    recent = t[t.fold >= FOLDS - 1]
    iso = IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(recent.p_dump, recent.crash)
    xs = np.unique(np.concatenate([np.linspace(0, 0.05, 26), np.linspace(0.05, 1, 96)]))
    return {"made": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), **DESIGN, "map": [[round(float(x), 4), round(float(y), 5)] for x, y in zip(xs, iso.predict(xs))]}


def pct(v, d=1):
    return "–" if v is None else f"{v * 100:.{d}f}%"


def write_html(path: Path, r: dict):
    s, f, d = r["shield"], r["fixed_price"], r["design"]
    ok = s["loss_ratio"] < 0.8 and max(p["loss_ratio"] for p in s["parts"]) < 1.0
    verdict = "Shield paid for itself in every part of the test" if ok else "Shield did not pay for itself in every part"
    parts = "".join(
        f"<tr><td>{p['part']}</td><td>{p['from']} to {p['to']}</td><td>{pct(p['own_data'], 0)}</td><td>{p['covers']:,}</td><td>{pct(p['offered'], 0)}</td>"
        f"<td>{pct(p['premium'], 2)}</td><td>{pct(p['claims'], 2)}</td><td>{p['loss_ratio']:.2f}</td></tr>"
        for p in s["parts"]
    )
    fixed = "".join(f"<td>{p['loss_ratio']:.2f}</td>" for p in f["parts"])
    groups = "".join(f"<tr><td>{html.escape(v['label'])}</td><td>{v['coins']:,}</td><td>{pct(v['crashed'])}</td></tr>" for v in r["refused"]["groups"].values())
    rules = "".join(f"<tr><td>{html.escape(v['label'])}</td><td>{v['coins']:,}</td><td>{pct(v['crashed'])}</td></tr>" for v in r["refused"]["rules_dropped"].values())
    cal = "".join(f"<tr><td>{c['band']}</td><td>{c['coins']:,}</td><td>{pct(c['said'])}</td><td>{pct(c['crashed'])}</td></tr>" for c in r["calibration"])
    st = "".join(f"<tr><td>{k}</td><td>{v['covers']:,}</td><td>{v['loss_ratio']:.2f}</td><td>{v['margin_per_cover'] * 100:+.2f}%</td></tr>" for k, v in r["stress"].items())
    path.write_text(f"""<!doctype html><meta charset="utf-8"><title>Kixo Shield test</title>
<style>body{{background:#0b0d0c;color:#e8e9e4;font:15px/1.5 system-ui,sans-serif;max-width:1000px;margin:40px auto;padding:0 24px}}
h1{{font-weight:500;font-size:28px;margin-bottom:4px}}h2{{font-weight:500;font-size:18px;margin-top:40px}}.m{{color:#9aa09a}}
table{{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}}td,th{{padding:6px 10px;border-bottom:1px solid #ffffff14;text-align:right}}
td:first-child,th:first-child{{text-align:left}}th{{font-weight:500;color:#9aa09a}}.v{{font-size:20px;color:{'#3ddc97' if ok else '#ef6b5b'}}}
.k{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:24px 0}}.k div{{background:#141715;border:1px solid #ffffff14;border-radius:12px;padding:16px}}
.k b{{display:block;font-size:24px;font-weight:500}}</style>
<h1>Kixo Shield test</h1><p class="m">{r['made']} · {r['coins']:,} coins, each priced by a model that never saw it · {r['days']} days · walk-forward</p>
<p class="v">{verdict}</p>
<p>Shield pays {d['payout']:.0%} of the covered amount if the price falls {1 - d['trigger']:.0%} or more within the hour after the buy.
It is offered when Kixo AI's crash chance is {d['cap']:.0%} or less. The premium is that chance × payout × {1 + d['load']:.1f}, adjusted every hour to the last {d['look_h']} hours of real outcomes,
and Shield pauses while crashes run at {d['pause']:.0f}× what the AI expected.</p>
<div class="k"><div><span class="m">Offered on</span><b>{pct(s['offered'], 0)}</b><span class="m">of coins</span></div>
<div><span class="m">Average premium</span><b>{pct(s['avg_premium'], 2)}</b><span class="m">of the position</span></div>
<div><span class="m">Paid out on</span><b>{pct(s['claims'], 2)}</b><span class="m">of covers</span></div>
<div><span class="m">Claims ÷ premiums</span><b>{s['loss_ratio']:.2f}</b><span class="m">pool keeps {s['margin_per_cover'] * 100:+.2f}% a cover</span></div></div>
<p class="m">Losing days {pct(s['losing_days'], 0)} · worst day {s['worst_day']:+.0f} positions · deepest fall of the pool {s['max_drawdown']:.0f} positions · paused {pct(s['paused'], 1)} of the time</p>
<h2>Each part of the test, oldest first</h2><table><tr><th>Part</th><th>Dates</th><th>Kixo's own data</th><th>Covers</th><th>Offered</th><th>Premium</th><th>Paid out</th><th>Claims ÷ premiums</th></tr>{parts}</table>
<p class="m">With a fixed price (no hourly adjust, no pause), claims ÷ premiums by part: <table><tr>{fixed}</tr></table></p>
<h2>Bad cases</h2><table><tr><th>Case</th><th>Covers</th><th>Claims ÷ premiums</th><th>Pool keeps</th></tr>{st}</table>
<h2>Coins Shield refuses, and what happened to them</h2><p class="m">Crashed = fell {1 - d['trigger']:.0%} or more within the hour after Kixo AI's 2-minute read.</p>
<table><tr><th>Group</th><th>Coins</th><th>Crashed</th></tr>{groups}</table>
<h2>Rules tried on top of the AI, and dropped</h2><p class="m">Covered coins these rules would also have refused: they crashed less than the rest, so the AI alone decides.</p>
<table><tr><th>Rule</th><th>Coins</th><th>Crashed</th></tr>{rules}</table>
<h2>Is the price honest? Calibrated chance against what happened</h2><table><tr><th>Chance</th><th>Coins</th><th>Said</th><th>Crashed</th></tr>{cal}</table>
""", encoding="utf8")


def main():
    df = big_test.load_table().dropna(subset=["dump", "pump", "low_x"])
    print(f"{len(df):,} coins with a full first hour; walk-forward in {FOLDS} parts", flush=True)
    if os.environ.get("SHIELD_REUSE") and CACHE.exists():
        t = df.merge(pd.read_parquet(CACHE)[["mint", "start", "p_dump", "chance", "fold"]], on=["mint", "start"])
    else:
        t = predict(df)
        t[["mint", "start", "src", "fold", "p_dump", "chance", "dump", "low_x"]].to_parquet(CACHE)
    t = t.sort_values("start").reset_index(drop=True)
    t["crash"] = (t.low_x <= DESIGN["trigger"]).astype(float)
    t["adjust"] = adjust_series(t, DESIGN)
    r = {
        "made": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), "window_s": WINDOW, "coins": int(len(t)),
        "days": int((t.start.max() - t.start.min()) / 86400) + 1, "design": DESIGN,
        "shield": book(t, DESIGN), "fixed_price": book(t, DESIGN, adaptive=False), "stress": stress(t, DESIGN),
        "refused": refused_report(t, DESIGN), "calibration": calibration(t),
    }
    folder = OUT / dt.datetime.now().strftime("%Y-%m-%d")
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "shield-test.json").write_text(json.dumps(r, indent=2), encoding="utf8")
    write_html(folder / "shield-test.html", r)
    MODELS.mkdir(parents=True, exist_ok=True)
    tmp = MODELS / "shield_price.json.tmp"
    tmp.write_text(json.dumps(price_table(t)), encoding="utf8")
    os.replace(tmp, MODELS / "shield_price.json")
    s = r["shield"]
    print(f"SHIELD: offered {s['offered']:.1%}, premium {s['avg_premium']:.2%}, paid out on {s['claims']:.2%}, claims/premiums {s['loss_ratio']:.2f}, "
          f"pool keeps {s['margin_per_cover']:+.3%} a cover, losing days {s['losing_days']:.0%}, worst part {max(p['loss_ratio'] for p in s['parts']):.2f} "
          f"(fixed price: {r['fixed_price']['loss_ratio']:.2f}, worst part {max(p['loss_ratio'] for p in r['fixed_price']['parts']):.2f})", flush=True)
    for k, v in r["refused"]["groups"].items():
        print(f"  {v['label']}: {v['coins']:,} coins, crashed {pct(v['crashed'])}", flush=True)


if __name__ == "__main__":
    main()
