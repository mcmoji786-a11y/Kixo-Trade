"""Kixo AI range read: where a coin will most likely be in the next minute, 10 minutes and
hour, and how far it may go, instead of two chances that both read high.

For each moment of a coin (new coins: every 15 s of their first 30 minutes, from trades;
established coins: one sample every 5 minutes, from the market board) and each horizon:
    up        does it end the window higher (classifier: "62% chance it's higher")
    q20/q50/q80  its price at the end as a multiple of now (quantile models): the most
              likely change (q50) and a likely range (q20 to q80)

Test: walk-forward in time. The moments are cut into FOLDS periods by time; each period
is predicted by models trained only on the periods before it, so every number in the
report is about coins after everything the models saw. The production models (trained on
everything) are saved as range_<kind>_<h>_<part>_latest.txt only when the test says the
direction call beats the base rate.

    E:\\KixoAI\\venv\\Scripts\\python.exe ai\\train_range.py            (both kinds)
    KIXO_RANGE_KIND=launch|market                                      (one kind)
    KIXO_SCALP_EXTRA_DAYS=12   imported days of new coins, next to all of Kixo's own
"""
import datetime as dt
import html
import json
import os
import sys
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.environ.get("KIXO_AI", "E:/KixoAI/models")
RESULTS = Path(os.environ.get("KIXO_RESULTS", "E:/Kixo AI Results"))
FOLDS = int(os.environ.get("KIXO_RANGE_FOLDS", "5"))
MAX_TRAIN = 700_000  # rows per fit, the newest ones: keeps a 16 GB PC within memory
QUANTS = (0.2, 0.5, 0.8)
CLS = dict(n_estimators=400, learning_rate=0.05, num_leaves=63, min_child_samples=200, colsample_bytree=0.8, subsample=0.8, subsample_freq=1, reg_lambda=2.0, verbose=-1)
CONF_BINS = ((0.5, 0.55), (0.55, 0.6), (0.6, 0.65), (0.65, 0.7), (0.7, 1.01))


def launch_table():
    import train_scalp
    from scalp import FEATURES

    os.environ.setdefault("KIXO_SCALP_EXTERNAL", "1")
    os.environ.setdefault("KIXO_SCALP_EXTRA_DAYS", "12")
    df = train_scalp.stream()
    df = df.rename(columns={"end_1m": "y_1m", "end_10m": "y_10m"})
    return df, list(FEATURES), {"1m": "y_1m", "10m": "y_10m"}


def market_table():
    import train_market as tm
    from train_market_first import FLOW, flow_features

    tm.EVERY = 300
    series, rows = tm.load()
    arr = {m: (np.frombuffer(ts, dtype=np.int64), np.frombuffer(ps, dtype=np.float64)) for m, (ts, ps) in series.items()}
    out = []
    for mint, t, feats in rows:
        ts, ps = arr[mint]
        i = np.searchsorted(ts, t)
        if i >= len(ts) or ts[i] != t:
            continue
        r = {**feats, **tm.series_features(ts, ps, i), **flow_features(ts, ps, i), "mint": mint, "when": int(t)}
        ok = False
        for tag, secs in (("1m", 60), ("10m", 600), ("1h", 3600)):
            j = np.searchsorted(ts, t + secs, side="right") - 1
            # The price nearest the end of the window, within a few minutes of it.
            if j > i and ts[j] >= t + secs - max(60, secs // 10):
                r[f"y_{tag}"] = float(ps[j] / ps[i])
                ok = True
            else:
                r[f"y_{tag}"] = np.nan
        if ok:
            out.append(r)
    df = pd.DataFrame(out)
    return df, list(tm.FEATURES) + FLOW, {"1m": "y_1m", "10m": "y_10m", "1h": "y_1h"}


def fit_all(tr, cols, y):
    tr = tr.tail(MAX_TRAIN)
    x, ly = tr[cols], np.log(np.clip(tr[y].values, 1e-4, None))
    models = {"up": lgb.LGBMClassifier(**CLS).fit(x, (tr[y].values > 1.0).astype(int))}
    for q in QUANTS:
        models[f"q{int(q * 100)}"] = lgb.LGBMRegressor(objective="quantile", alpha=q, **CLS).fit(x, ly)
    return models


def predict(models, te, cols):
    x = te[cols]
    out = {"p_up": models["up"].predict_proba(x)[:, 1]}
    for q in QUANTS:
        out[f"q{int(q * 100)}"] = np.exp(models[f"q{int(q * 100)}"].predict(x))
    return out


def judge(te, y, pr) -> dict:
    real = te[y].values
    up = real > 1.0
    p = pr["p_up"]
    call_up = p >= 0.5
    conf = np.where(call_up, p, 1 - p)
    right = call_up == up
    moved = real != 1.0  # a window with no trade at all says nothing about direction
    bins = []
    for lo, hi in CONF_BINS:
        m = (conf >= lo) & (conf < hi) & moved
        if m.any():
            bins.append({"said": f"{lo * 100:.0f}-{min(hi, 1) * 100:.0f}%", "calls": int(m.sum()), "right": float(right[m].mean())})
    med = pr["q50"]
    inside = (real >= pr["q20"]) & (real <= pr["q80"])
    return {
        "moments": int(len(te)),
        "coins": int(te.mint.nunique()),
        "base_up": float(up[moved].mean()) if moved.any() else None,
        "auc_up": float(roc_auc_score(up[moved], p[moved])) if moved.any() and up[moved].any() and (~up[moved]).any() else None,
        "direction_right": float(right[moved].mean()) if moved.any() else None,
        # Always calling the more common side: what a call has to beat.
        "naive_right": float(max(up[moved].mean(), 1 - up[moved].mean())) if moved.any() else None,
        "by_confidence": bins,
        "range_holds": float(inside.mean()),  # aims for about 60% (20th to 80th percentile)
        "median_error": float(np.median(np.abs(np.log(real) - np.log(med)))),
        "naive_error": float(np.median(np.abs(np.log(real)))),  # "no change" as the guess
    }


def run(kind, table):
    print(f"== {kind}: building moments...", flush=True)
    df, cols, ys = table()
    df = df.sort_values("when").reset_index(drop=True)
    print(f"  {len(df):,} moments of {df.mint.nunique():,} coins", flush=True)
    edges = np.linspace(0, len(df), FOLDS + 1).astype(int)
    res = {"kind": kind, "moments": int(len(df)), "coins": int(df.mint.nunique()), "folds": FOLDS, "horizons": {}}
    for h, y in ys.items():
        preds = []
        for k in range(1, FOLDS):
            tr = df.iloc[: edges[k]].dropna(subset=[y])
            te = df.iloc[edges[k] : edges[k + 1]].dropna(subset=[y])
            if len(tr) < 5000 or te.empty:
                continue
            pr = predict(fit_all(tr, cols, y), te, cols)
            part = te[["mint", "when", y]].copy()
            for k2, v in pr.items():
                part[k2] = v
            preds.append(part)
            print(f"  {kind} {h} part {k + 1}/{FOLDS}: learned from {len(tr):,}, tested {len(te):,}", flush=True)
        if not preds:
            continue
        te = pd.concat(preds, ignore_index=True)
        j = judge(te, y, {c: te[c].values for c in ("p_up", "q20", "q50", "q80")})
        j["proven"] = bool(j["direction_right"] is not None and j["naive_right"] is not None and j["direction_right"] >= j["naive_right"] + 0.03 and j["range_holds"] >= 0.45)
        res["horizons"][h] = j
        print(f"  {kind} {h}: tested {j['moments']:,} moments of {j['coins']:,} coins; direction right {j['direction_right']:.1%} (always-same-side {j['naive_right']:.1%}), "
              f"range held {j['range_holds']:.1%}, {'PROVEN' if j['proven'] else 'not proven'}", flush=True)
        if j["proven"]:
            models = fit_all(df.dropna(subset=[y]), cols, y)
            for part, m in models.items():
                m.booster_.save_model(f"{OUT}/range_{kind}_{h}_{part}_latest.txt")
            # The calibrated "right" rate per confidence band, for the app's words.
            with open(f"{OUT}/range_{kind}_{h}_record.json", "w") as fh:
                json.dump({"by_confidence": j["by_confidence"], "direction_right": j["direction_right"], "coins": j["coins"]}, fh)
    return res


def pct(x):
    return "–" if x is None else f"{x * 100:.1f}%"


def page(results):
    css = (Path(__file__).parent / "big_report.py").read_text(encoding="utf8").split('CSS = f"""')[1].split('"""')[0].replace("{{", "{").replace("}}", "}")
    for k, v in {"{INK}": "#111311", "{PAPER}": "#F5F4EF", "{GREY}": "#8A8F8A", "{GREEN}": "#1DBF73"}.items():
        css = css.replace(k, v)
    blocks = []
    names = {"launch": "New coins (first 30 minutes, from every trade)", "market": "Established coins (market board)"}
    labels = {"1m": "Next minute", "10m": "Next 10 minutes", "1h": "Next hour"}
    total = sum(r["coins"] for r in results)
    for r in results:
        rows = []
        for h, j in r["horizons"].items():
            conf = " · ".join(f"{b['said']}: {pct(b['right'])} ({b['calls']:,})" for b in j["by_confidence"])
            rows.append(f"<tr><td>{labels[h]}</td><td class=n>{j['coins']:,}</td><td class=n>{j['moments']:,}</td><td class=n><b>{pct(j['direction_right'])}</b></td><td class=n>{pct(j['naive_right'])}</td><td class=n>{pct(j['range_holds'])}</td><td>{'live' if j['proven'] else 'not used'}</td></tr><tr><td></td><td colspan=6 class=muted>When it said (higher or lower): {html.escape(conf)}</td></tr>")
        blocks.append(f"<h2>{names[r['kind']]}</h2><table><tr><th>Window</th><th>Coins tested</th><th>Moments</th><th>Direction right</th><th>Always guessing the common side</th><th>Ended inside the range</th><th>App</th></tr>{''.join(rows)}</table>")
    return f"""<!doctype html><meta charset=utf-8><title>Kixo AI range read test</title><style>{css}</style>
<h1>Range read: higher or lower, and by how much</h1>
<p class=muted>Made {dt.datetime.now():%Y-%m-%d %H:%M} · {total:,} coins · walk-forward in time: every call is about coins after everything the model learned from</p>
<p>For each moment the AI says whether the coin will be higher or lower at the end of the window, how sure it is, the most likely change and a likely range. "Direction right" counts the calls that were right; the next column is what always guessing the more common side would score, the bar a call has to beat. The range is the 20th to 80th percentile, so about 60% of outcomes should land inside it.</p>
{''.join(blocks)}"""


def main():
    kinds = os.environ.get("KIXO_RANGE_KIND", "launch,market").split(",")
    tables = {"launch": launch_table, "market": market_table}
    results = [run(k, tables[k]) for k in kinds]
    folder = RESULTS / dt.datetime.now().strftime("%Y-%m-%d")
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "range-test.json").write_text(json.dumps(results, indent=2), encoding="utf8")
    (folder / "range-test.html").write_text(page(results), encoding="utf8")
    print(f"report: {folder / 'range-test.html'}")


if __name__ == "__main__":
    main()
