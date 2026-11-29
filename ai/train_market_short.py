"""Kixo AI for established coins: the next minute and the next 10 minutes.

Run:  E:/KixoAI/venv/Scripts/python.exe ai/train_market_short.py
Out:  E:/KixoAI/models/market_<target>_latest.txt for SHORT_TARGETS, and
      market_short_report_latest.json

Same data and features as train_market.py (the market board saved once a minute, with each
coin's own moves over the last 15 and 30 minutes), one sample per coin every 2 minutes, and
four questions from the price at the sample:
  up2_1m / down2_1m     reaches +2% / falls to -2% within the next minute (or so)
  up5_10m / down5_10m   reaches +5% / falls to -5% within the next 10 minutes
Established coins move less than launches, hence the smaller steps. The newest days are held
out of training; the report, AUC, calibration and the popup's words (Likely to rise ... Likely
to fall) are measured on them.
"""
import json
import os
import shutil
import sys
from datetime import datetime, timezone

import lightgbm as lgb
import numpy as np
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(__file__))
import train_market as tm  # noqa: E402

SHORT_TARGETS = ("up2_1m", "down2_1m", "up5_10m", "down5_10m")
# The popup's words for each horizon: (up target, down target, strong line, soft line).
LEANS = {"next 1 minute": ("up2_1m", "down2_1m"), "next 10 minutes": ("up5_10m", "down5_10m")}
STRONG, SOFT = 0.5, 0.35
WORDS = ["Likely to rise", "Leans up", "Calm", "Wild: big swings both ways", "Leans down", "Likely to fall"]
WILD = 0.4


def build(series, rows):
    arr = {m: (np.frombuffer(ts, dtype=np.int64), np.frombuffer(ps, dtype=np.float64)) for m, (ts, ps) in series.items()}
    X, Y, T, M = [], [], [], []
    for mint, t, feats in rows:
        ts, ps = arr[mint]
        i = np.searchsorted(ts, t)
        if i >= len(ts) or ts[i] != t:
            continue
        j1 = np.searchsorted(ts, t + 90, side="right")
        j10 = np.searchsorted(ts, t + 600, side="right")
        f1, f10 = ps[i + 1 : j1], ps[i + 1 : j10]
        # Needs the next minute's price and most of the next 10 minutes.
        if len(f1) < 1 or len(f10) < 7 or ts[j10 - 1] < t + 480:
            continue
        p0 = ps[i]
        feats = {**feats, **tm.series_features(ts, ps, i)}
        X.append([feats[k] for k in tm.FEATURES])
        Y.append([f1.max() / p0 >= 1.02, f1.min() / p0 <= 0.98, f10.max() / p0 >= 1.05, f10.min() / p0 <= 0.95])
        T.append(t)
        M.append(mint)
    return np.array(X, dtype=np.float64), np.array(Y, dtype=np.float64), np.array(T), M


def words(up, down):
    out = np.full(len(up), "Calm", dtype=object)
    out[(up >= SOFT) & (up > down)] = "Leans up"
    out[(down >= SOFT) & (down > up)] = "Leans down"
    out[(up >= STRONG) & (up > down)] = "Likely to rise"
    out[(down >= STRONG) & (down >= up)] = "Likely to fall"
    out[(up >= WILD) & (down >= WILD)] = "Wild: big swings both ways"
    return out


def main():
    tm.EVERY = 120  # more samples than the hour model: the questions are short
    print("reading the market board snapshots...", flush=True)
    series, rows = tm.load()
    X, Y, T, M = build(series, rows)
    print(f"  {len(X):,} samples of {len(set(M)):,} coins", flush=True)
    if len(X) < 5000:
        sys.exit("not enough samples yet")
    cut = T.max() - tm.TEST_DAYS * 86400
    tr, te = T <= cut - 600, T > cut  # a 10-minute gap so no outcome leaks into training
    report = {"trained": datetime.now(timezone.utc).isoformat(), "samples": int(len(X)), "test_samples": int(te.sum()), "test_days": tm.TEST_DAYS, "targets": {}, "words": {}}
    preds = {}
    stamp = datetime.now().strftime("%Y%m%d")
    for k, name in enumerate(SHORT_TARGETS):
        y = Y[:, k]
        m = lgb.LGBMClassifier(n_estimators=600, learning_rate=0.05, num_leaves=63, min_child_samples=100, subsample=0.8, subsample_freq=1, colsample_bytree=0.8, verbose=-1)
        m.fit(X[tr], y[tr])
        p = m.predict_proba(X[te])[:, 1]
        preds[name] = p
        auc = roc_auc_score(y[te], p) if len(set(y[te])) > 1 else float("nan")
        order = np.argsort(-p)
        top = order[: max(1, len(p) // 10)]
        report["targets"][name] = {"base_rate": round(float(y[te].mean()), 4), "auc": round(float(auc), 4), "top10pct_said": round(float(p[top].mean()), 4), "top10pct_was": round(float(y[te][top].mean()), 4)}
        print(f"  {name}: AUC {auc:.3f}, base {y[te].mean():.1%}, top tenth said {p[top].mean():.1%} was {y[te][top].mean():.1%}", flush=True)
        m.booster_.save_model(f"{tm.OUT}/market_{name}_{stamp}.txt")
        shutil.copy(f"{tm.OUT}/market_{name}_{stamp}.txt", f"{tm.OUT}/market_{name}_latest.txt")

    # The popup's words, checked both ways on the unseen days.
    for label, (up_t, down_t) in LEANS.items():
        ku, kd = SHORT_TARGETS.index(up_t), SHORT_TARGETS.index(down_t)
        w = words(preds[up_t], preds[down_t])
        yu, yd = Y[te][:, ku], Y[te][:, kd]
        print(f"\n  {label}: every sample {yu.mean():.1%} rose, {yd.mean():.1%} fell")
        print(f"    {'popup said':<16}{'samples':>9}{'it rose':>10}{'it fell':>10}")
        report["words"][label] = {"base_up": round(float(yu.mean()), 4), "base_down": round(float(yd.mean()), 4), "words": {}}
        for word in WORDS:
            sel = w == word
            if sel.sum() == 0:
                continue
            report["words"][label]["words"][word] = {"samples": int(sel.sum()), "rose": round(float(yu[sel].mean()), 4), "fell": round(float(yd[sel].mean()), 4)}
            print(f"    {word:<16}{int(sel.sum()):>9,}{yu[sel].mean():>10.1%}{yd[sel].mean():>10.1%}")
    for name in (f"market_short_report_{stamp}.json", "market_short_report_latest.json"):
        with open(f"{tm.OUT}/{name}", "w") as fh:
            json.dump(report, fh, indent=2)
    print(f"\nsaved to {tm.OUT}")


if __name__ == "__main__":
    main()
