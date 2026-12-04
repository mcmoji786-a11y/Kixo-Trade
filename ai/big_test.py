"""Kixo AI big test: the rug / crash detector judged on every coin we have, never on coins
it learned from. For the founder's results folder and the pitch deck.

    E:\\KixoAI\\venv\\Scripts\\python.exe ai\\big_test.py            (2-minute model)
    set KIXO_WINDOW=30 & ...\\python.exe ai\\big_test.py             (30-second early read)

Walk-forward in time: all coins (Kixo's own and the imported public data) are sorted by
launch time and cut into FOLDS equal parts. Part k is predicted by a model trained only
on parts 1..k-1, so every prediction is about coins launched after everything the model
saw, the way it works live. Parts 2..FOLDS together are the test: about 7/8 of all coins.

Reads the coin table train_rug.py saves (E:\\KixoAI\\cache), or builds it (about two hours,
best with Kixo paused). Writes E:\\Kixo AI Results\\<date>\\big-test-<window>s.json and
big-test.html (both windows side by side once both have run).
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
from features import FEATURES, LAUNCHPADS, WINDOW  # noqa: E402
import train_rug  # noqa: E402

OUT = Path(os.environ.get("KIXO_RESULTS", "E:/Kixo AI Results"))
FOLDS = int(os.environ.get("KIXO_FOLDS", "8"))
HIGH, MEDIUM = 0.40, 0.20  # the app's bands
PARAMS = dict(learning_rate=0.03, num_leaves=63, min_child_samples=100, colsample_bytree=0.7, reg_lambda=2.0, subsample=0.8, subsample_freq=1, verbose=-1)


def load_table() -> pd.DataFrame:
    path = train_rug.table_path()
    if os.path.exists(path):
        print(f"reading {path}", flush=True)
        return pd.read_parquet(path)
    print("no saved table: building every coin day by day (about two hours)...", flush=True)
    df, _ = train_rug.stream_rows()
    train_rug.save_table(df)
    return df


def fit(train: pd.DataFrame, target: str):
    train = train.sort_values("start")
    cut = int(len(train) * 0.9)
    a, v = train.iloc[:cut], train.iloc[cut:]
    m = lgb.LGBMClassifier(n_estimators=3000, **PARAMS)
    m.fit(a[FEATURES], a[target], eval_X=v[FEATURES], eval_y=v[target], eval_metric="auc", callbacks=[lgb.early_stopping(100, verbose=False)])
    trees = max(50, int((m.best_iteration_ or 1000) * 1.1))
    m = lgb.LGBMClassifier(n_estimators=trees, **PARAMS)
    m.fit(train[FEATURES], train[target])
    return m


def walk_forward(df: pd.DataFrame) -> pd.DataFrame:
    df = df.sort_values("start").reset_index(drop=True)
    edges = np.linspace(0, len(df), FOLDS + 1).astype(int)
    parts = []
    for k in range(1, FOLDS):
        tr, te = df.iloc[: edges[k]], df.iloc[edges[k] : edges[k + 1]].copy()
        for target in ("dump", "pump"):
            te[f"p_{target}"] = fit(tr, target).predict_proba(te[FEATURES])[:, 1]
        te["fold"] = k + 1
        day0 = dt.datetime.fromtimestamp(te.start.min(), dt.timezone.utc).strftime("%Y-%m-%d")
        day1 = dt.datetime.fromtimestamp(te.start.max(), dt.timezone.utc).strftime("%Y-%m-%d")
        print(f"  part {k + 1}/{FOLDS}: learned from {len(tr):,} coins, tested {len(te):,} ({day0} to {day1}): "
              f"crash AUC {roc_auc_score(te.dump, te.p_dump):.3f}", flush=True)
        parts.append(te)
    return pd.concat(parts, ignore_index=True)


def rate(mask, of):
    return float(of[mask].mean()) if mask.any() else None


def measure(t: pd.DataFrame) -> dict:
    y, p = t.dump.values.astype(int), t.p_dump.values
    order = np.argsort(-p)
    n = len(t)
    top = lambda q: float(y[order[: max(1, int(n * q))]].mean())  # noqa: E731
    bottom = lambda q: float(y[order[-max(1, int(n * q)) :]].mean())  # noqa: E731
    high, med, low = p >= HIGH, (p >= MEDIUM) & (p < HIGH), p < MEDIUM
    crashed = y == 1
    fell_half = (t.low_x.values <= 0.5) if "low_x" in t.columns else None
    # Skipping every High coin: the share of all crashes avoided against the share of
    # coins given up.
    skip = {"coins_skipped": float(high.mean()), "crashes_avoided": float(high[crashed].mean()) if crashed.any() else None}
    out = {
        "coins": n,
        "days": int((t.start.max() - t.start.min()) / 86400) + 1,
        "own_coins": int((t.src == "live").sum()),
        "base_crash": float(y.mean()),
        "crash_auc": float(roc_auc_score(y, p)),
        "double_auc": float(roc_auc_score(t.pump, t.p_pump)) if t.pump.nunique() > 1 else None,
        "base_double": float(t.pump.mean()),
        "riskiest_1pct": top(0.01),
        "riskiest_10pct": top(0.10),
        "safest_50pct": bottom(0.50),
        "bands": {
            "high": {"coins": int(high.sum()), "crashed": rate(high, crashed)},
            "medium": {"coins": int(med.sum()), "crashed": rate(med, crashed)},
            "low": {"coins": int(low.sum()), "crashed": rate(low, crashed)},
        },
        "high_fell_half": rate(high, fell_half) if fell_half is not None else None,
        "high_doubled": rate(high, t.pump.values == 1),
        "skip_high": skip,
        # Calibration: coins in each band of predicted chance, and how many really crashed.
        "calibration": [
            {"said": f"{lo * 100:.0f}-{hi * 100:.0f}%", "coins": int(m.sum()), "avg_said": float(p[m].mean()), "crashed": float(y[m].mean())}
            for lo, hi in ((0, .05), (.05, .1), (.1, .2), (.2, .4), (.4, .6), (.6, .8), (.8, 1.01))
            for m in [(p >= lo) & (p < hi)]
            if m.any()
        ],
        "by_part": [
            {"part": int(k), "coins": int(len(g)), "from": dt.datetime.fromtimestamp(g.start.min(), dt.timezone.utc).strftime("%Y-%m-%d"),
             "to": dt.datetime.fromtimestamp(g.start.max(), dt.timezone.utc).strftime("%Y-%m-%d"), "crash_auc": float(roc_auc_score(g.dump, g.p_dump)),
             "high_crashed": rate(g.p_dump.values >= HIGH, g.dump.values == 1)}
            for k, g in t.groupby("fold")
        ],
        "by_source": {
            name: {"coins": int(len(g)), "crash_auc": float(roc_auc_score(g.dump, g.p_dump)), "high_crashed": rate(g.p_dump.values >= HIGH, g.dump.values == 1),
                   "low_crashed": rate(g.p_dump.values < MEDIUM, g.dump.values == 1)}
            for name, g in t.groupby(t.src.map({"live": "Kixo's own data", "external": "Public PumpFun data"}))
            if g.dump.nunique() > 1
        },
        "by_launchpad": {
            LAUNCHPADS[int(lp)] if int(lp) < len(LAUNCHPADS) else "other": {"coins": int(len(g)), "crash_auc": float(roc_auc_score(g.dump, g.p_dump)), "high_crashed": rate(g.p_dump.values >= HIGH, g.dump.values == 1)}
            for lp, g in t.groupby("launchpad")
            if len(g) >= 2000 and g.dump.nunique() > 1
        },
    }
    return out


def main():
    df = load_table()
    df = df.dropna(subset=["dump", "pump"])
    print(f"{len(df):,} coins with a full first hour, window {WINDOW}s; walk-forward in {FOLDS} parts", flush=True)
    t = walk_forward(df)
    res = {"made": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), "window_s": WINDOW, "folds": FOLDS, "all_coins": len(df), "test": measure(t)}
    day = dt.datetime.now().strftime("%Y-%m-%d")
    folder = OUT / day
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"big-test-{WINDOW}s.json").write_text(json.dumps(res, indent=2), encoding="utf8")
    m = res["test"]
    print(f"TESTED {m['coins']:,} unseen coins: crash AUC {m['crash_auc']:.3f}, riskiest 10% crashed {m['riskiest_10pct']:.1%} (all coins {m['base_crash']:.1%}), "
          f"High crashed {m['bands']['high']['crashed']:.1%}, Low crashed {m['bands']['low']['crashed']:.1%}", flush=True)
    import big_report  # noqa: E402

    big_report.write(folder)
    print(f"report: {folder / 'big-test.html'}")


if __name__ == "__main__":
    main()
