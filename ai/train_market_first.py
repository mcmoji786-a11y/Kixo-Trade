"""Kixo AI for established coins: which comes first, a rise or a drop.

The hour model (train_market.py) answers "does it reach +10% at some point?" and "does it
reach -10% at some point?". Memecoins usually do both within an hour, so the two chances
come out alike (84% up, 84% down) and say nothing about direction. The useful question is
which move comes FIRST. For each horizon:

    first_up_<h>    the rise is reached before the drop (or the drop never comes)
    first_down_<h>  the drop is reached before the rise
    horizons        1m: +-2%   10m: +-5%   1h: +-10%

Run:  E:/KixoAI/venv/Scripts/python.exe ai/train_market_first.py
Out:  E:/KixoAI/models/market_first_<dir>_<h>_latest.txt (only for a horizon that beats
      the base rate on the unseen days) and market_first_report_latest.json; the daily
      report folder gets market-first.json.
"""
import datetime as dt
import json
import os
import shutil
import sys
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import train_market as tm  # noqa: E402

OUT = tm.OUT
RESULTS = Path(os.environ.get("KIXO_RESULTS", "E:/Kixo AI Results"))
HORIZONS = {"1m": (90, 0.02), "10m": (600, 0.05), "1h": (3600, 0.10)}
PARAMS = dict(learning_rate=0.03, num_leaves=31, min_child_samples=200, colsample_bytree=0.7, reg_lambda=2.0, subsample=0.8, subsample_freq=1, verbose=-1)
# A horizon goes live only if, on the unseen days, the coins the model calls "up first"
# (up chance at least MARGIN above down) really went up first clearly more often than all
# coins did, and the same for "down first".
MARGIN = 0.15
MIN_LIFT = 0.05


# The minute-by-minute shape of the last half hour: direction often shows here first.
FLOW = ["mom1", "mom3", "mom5", "mom10", "pos30", "dd30", "rise30", "upmins10", "streak", "vol5_30"]
FEATURES = list(tm.FEATURES) + FLOW


def flow_features(ts, ps, i):
    """Short-term moves from one price a minute: the last 1 to 10 minutes, where the price
    sits in its 30-minute range, how many of the last 10 minutes went up, the current run
    of same-direction minutes, and whether it got jumpier. Shared with serve.py."""
    t, p = ts[i], ps[i]

    def back(sec):
        j = np.searchsorted(ts, t - sec)
        return ps[j] if j < i and abs(ts[j] - (t - sec)) <= max(60, sec // 3) else None

    mom = {}
    for k, sec in (("mom1", 60), ("mom3", 180), ("mom5", 300), ("mom10", 600)):
        b = back(sec)
        mom[k] = (p / b - 1) * 100 if b else 0.0
    j30 = np.searchsorted(ts, t - 1800)
    w = ps[j30 : i + 1]
    hi, lo = (float(w.max()), float(w.min())) if len(w) else (p, p)
    j10 = np.searchsorted(ts, t - 600)
    d10 = np.diff(ps[j10 : i + 1])
    d = np.diff(w)
    streak = 0
    if len(d):
        sign = np.sign(d[-1])
        for x in d[::-1]:
            if np.sign(x) != sign or sign == 0:
                break
            streak += 1
        streak *= int(sign)
    lr = np.diff(np.log(w)) if len(w) > 2 else np.array([0.0])
    v30 = float(np.std(lr)) if len(lr) > 3 else 0.0
    v5 = float(np.std(lr[-5:])) if len(lr) >= 5 else 0.0
    return {
        **mom,
        "pos30": (p - lo) / (hi - lo) if hi > lo else 0.5,
        "dd30": (p / hi - 1) * 100 if hi > 0 else 0.0,
        "rise30": (p / lo - 1) * 100 if lo > 0 else 0.0,
        "upmins10": float((d10 > 0).mean()) if len(d10) else 0.5,
        "streak": float(streak),
        "vol5_30": v5 / v30 if v30 > 0 else 1.0,
    }


def first_move(ts, ps, i, secs, move):
    """+1 rise first, -1 drop first, 0 neither within `secs`; None without enough prices."""
    j = np.searchsorted(ts, ts[i] + secs, side="right")
    fut = ps[i + 1 : j]
    if len(fut) < (1 if secs <= 90 else max(5, secs // 90)) or ts[j - 1] < ts[i] + secs * 0.8:
        return None
    r = fut / ps[i]
    up = np.flatnonzero(r >= 1 + move)
    dn = np.flatnonzero(r <= 1 - move)
    if not len(up) and not len(dn):
        return 0
    if not len(dn) or (len(up) and up[0] < dn[0]):
        return 1
    return -1


def build(series, rows):
    arr = {m: (np.frombuffer(ts, dtype=np.int64), np.frombuffer(ps, dtype=np.float64)) for m, (ts, ps) in series.items()}
    X, Y, T = [], {h: [] for h in HORIZONS}, []
    for mint, t, feats in rows:
        ts, ps = arr[mint]
        i = np.searchsorted(ts, t)
        if i >= len(ts) or ts[i] != t:
            continue
        ys = {h: first_move(ts, ps, i, secs, move) for h, (secs, move) in HORIZONS.items()}
        if ys["1h"] is None:
            continue
        feats = {**feats, **tm.series_features(ts, ps, i), **flow_features(ts, ps, i)}
        X.append([feats[k] for k in FEATURES])
        for h in HORIZONS:
            Y[h].append(np.nan if ys[h] is None else ys[h])
        T.append(t)
    return pd.DataFrame(X, columns=FEATURES, dtype=np.float64), {h: np.array(v, dtype=np.float64) for h, v in Y.items()}, np.array(T)


def fit(X, y):
    cut = int(len(X) * 0.9)
    m = lgb.LGBMClassifier(n_estimators=3000, **PARAMS)
    m.fit(X.iloc[:cut], y[:cut], eval_X=X.iloc[cut:], eval_y=y[cut:], eval_metric="auc", callbacks=[lgb.early_stopping(100, verbose=False)])
    m2 = lgb.LGBMClassifier(n_estimators=max(50, int((m.best_iteration_ or 500) * 1.1)), **PARAMS)
    m2.fit(X, y)
    return m2


def main():
    tm.EVERY = 300
    print("reading the market board snapshots...", flush=True)
    series, rows = tm.load()
    X, Y, T = build(series, rows)
    order = np.argsort(T)
    X, T = X.iloc[order].reset_index(drop=True), T[order]
    Y = {h: v[order] for h, v in Y.items()}
    print(f"  {len(X):,} samples", flush=True)
    if len(X) < 5000:
        sys.exit("not enough samples yet")
    cut = T.max() - tm.TEST_DAYS * 86400
    tr, te = T <= cut - 3600, T > cut
    report = {"trained": dt.datetime.now(dt.timezone.utc).isoformat(), "samples": int(len(X)), "test_samples": int(te.sum()), "test_days": tm.TEST_DAYS, "horizons": {}}
    stamp = dt.datetime.now().strftime("%Y%m%d")
    for h, (secs, move) in HORIZONS.items():
        y = Y[h]
        ok_tr, ok_te = tr & ~np.isnan(y), te & ~np.isnan(y)
        res = {"move": move, "secs": secs}
        if ok_tr.sum() < 5000 or ok_te.sum() < 1000:
            # Too few prices after the moment (sparse snapshots): skip this window tonight
            # instead of stopping the others; the models in use stay.
            res.update({"proven": False, "skipped": f"not enough data (learn {int(ok_tr.sum()):,}, test {int(ok_te.sum()):,})"})
            report["horizons"][h] = res
            print(f"{h}: {res['skipped']}, not used", flush=True)
            continue
        preds = {}
        for name, val in (("up", 1), ("down", -1)):
            yt = (y == val).astype(int)
            m = fit(X[ok_tr], yt[ok_tr])
            p = m.predict_proba(X[ok_te])[:, 1]
            gain = dict(zip(FEATURES, m.booster_.feature_importance("gain")))
            res[f"{name}_top_features"] = [k for k, _ in sorted(gain.items(), key=lambda kv: -kv[1])[:8]]
            preds[name] = p
            res[f"{name}_auc"] = float(roc_auc_score(yt[ok_te], p))
            res[f"{name}_base"] = float(yt[ok_te].mean())
            path = f"{OUT}/market_first_{name}_{h}_{stamp}.txt"
            m.booster_.save_model(path)
            res[f"{name}_file"] = path
        yte = y[ok_te]
        up_call = preds["up"] - preds["down"] >= MARGIN
        dn_call = preds["down"] - preds["up"] >= MARGIN
        res["up_calls"] = int(up_call.sum())
        res["down_calls"] = int(dn_call.sum())
        res["up_first_when_called_up"] = float((yte[up_call] == 1).mean()) if up_call.any() else None
        res["down_first_when_called_down"] = float((yte[dn_call] == -1).mean()) if dn_call.any() else None
        res["proven"] = bool(
            res["up_first_when_called_up"] is not None and res["down_first_when_called_down"] is not None
            and res["up_first_when_called_up"] >= res["up_base"] + MIN_LIFT
            and res["down_first_when_called_down"] >= res["down_base"] + MIN_LIFT
            and min(res["up_calls"], res["down_calls"]) >= 200
        )
        if res["proven"]:
            for name in ("up", "down"):
                shutil.copy(res[f"{name}_file"], f"{OUT}/market_first_{name}_{h}_latest.txt")
        report["horizons"][h] = res
        print(f"{h} (+-{move:.0%}): up-first AUC {res['up_auc']:.3f} (base {res['up_base']:.1%}), down-first AUC {res['down_auc']:.3f} (base {res['down_base']:.1%}); "
              f"called up -> up first {res['up_first_when_called_up'] or 0:.1%} ({res['up_calls']:,}), called down -> down first {res['down_first_when_called_down'] or 0:.1%} ({res['down_calls']:,}); "
              f"{'PROVEN, live' if res['proven'] else 'not proven, not used'}", flush=True)
    with open(f"{OUT}/market_first_report_latest.json", "w") as fh:
        json.dump(report, fh, indent=2)
    folder = RESULTS / dt.datetime.now().strftime("%Y-%m-%d")
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "market-first.json").write_text(json.dumps(report, indent=2), encoding="utf8")


if __name__ == "__main__":
    main()
