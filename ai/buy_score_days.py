"""Does the Kixo Buy Score tell good buys from bad ones, on every day Kixo collected?

The Buy Score shown on a coin is the average trade of the 150 past coins whose AI scores
(the launch model's dump and 2x chances, 2 minutes after launch) were closest to this
coin's (gateway ai_risk.rs similar_stats). ai/buy_score_test.py checked it on the two days
of live scores saved so far; this checks it on all collected days, honestly:

  * walk-forward: each day's coins are scored by models trained only on coins whose hour
    had ended before that day began (the first WARMUP days only train);
  * the 150 neighbours of a coin are past coins whose hour had ended before it was scored;
  * the trade is walked on the real trades after the 2-minute mark: +50% take profit,
    -40% stop, at most an hour, 1% cost on each side (train_rug.trade_result).

The live score averages a rough result of the neighbours (crashed -40%, rose 50% +50%,
else 0, minus 2%); here the neighbours' real trades are averaged, which says the same with
fewer guesses. Both are reported.

Run:  E:\\KixoAI\\venv\\Scripts\\python.exe ai\\buy_score_days.py
Out:  printed tables and E:\\KixoAI\\models\\buy_score_days_latest.json
"""

import json
import os
import sys
from datetime import datetime, timezone

import lightgbm as lgb
import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))
import train_rug  # noqa: E402
from features import FEATURES, WINDOW  # noqa: E402

# The Buy Score's trade: take profit at +50%, stop at -40% (train_rug.trade_result reads these).
train_rug.TP, train_rug.SL = 1.5, 0.6
HORIZON = train_rug.HORIZON
WARMUP = 7
SIMILAR_N = 150
DAY = 86_400
PARAMS = dict(n_estimators=400, learning_rate=0.05, num_leaves=63, min_child_samples=100, colsample_bytree=0.7, subsample=0.8, subsample_freq=1, reg_lambda=2.0, verbose=-1)


def scores_walk_forward(df):
    """Out-of-sample dump and 2x chances for every coin after the warm-up days."""
    df = df.sort_values("start").reset_index(drop=True)
    day = (df.start // DAY).astype(int)
    days = sorted(day.unique())
    df["p_dump"], df["p_pump"] = np.nan, np.nan
    for d in days[WARMUP:]:
        train = df[df.start + WINDOW + HORIZON < d * DAY]
        test = df.index[day == d]
        if len(train) < 2_000 or len(test) == 0:
            continue
        for t in ("dump", "pump"):
            m = lgb.LGBMClassifier(**PARAMS).fit(train[FEATURES], train[t])
            df.loc[test, f"p_{t}"] = m.predict_proba(df.loc[test, FEATURES])[:, 1]
        print(f"  {datetime.fromtimestamp(d * DAY, timezone.utc):%Y-%m-%d}: trained on {len(train):,} coins, scored {len(test):,}", flush=True)
    return df[df.p_dump.notna()].reset_index(drop=True)


def buy_scores(df):
    """Each coin's expected trade from its 150 nearest past coins (by the square roots of
    the two chances), real and rough, using only coins whose hour had ended."""
    df = df.sort_values("start").reset_index(drop=True)
    sd, sp = np.sqrt(df.p_dump.values), np.sqrt(df.p_pump.values)
    ended = df.start.values + WINDOW + HORIZON
    scored_at = df.start.values + WINDOW
    order = np.argsort(ended)
    ended_sorted = ended[order]
    real = df.ret.values
    rough = np.where(df.dump.values == 1, -0.40, np.where(df.high_x.values >= 1.5, 0.50, 0.0)) - 0.02
    exp_real, exp_rough = np.full(len(df), np.nan), np.full(len(df), np.nan)
    for i in range(len(df)):
        k = np.searchsorted(ended_sorted, scored_at[i], side="right")
        if k < SIMILAR_N:
            continue
        pool = order[:k]
        dist = (sd[pool] - sd[i]) ** 2 + (sp[pool] - sp[i]) ** 2
        near = pool[np.argpartition(dist, SIMILAR_N - 1)[:SIMILAR_N]]
        exp_real[i] = real[near].mean()
        exp_rough[i] = rough[near].mean()
    df["exp_real"], df["exp_rough"] = exp_real, exp_rough
    return df[df.exp_real.notna()].reset_index(drop=True)


def table(df, key):
    rows = []
    edges = [-1, -0.10, -0.05, -0.02, 0, 0.02, 0.05, 1]
    print(f"\n  by {key}:")
    print(f"  {'expected':<16}{'coins':>8}{'real avg trade':>16}{'won (+50%)':>12}{'crashed':>9}")
    for lo, hi in zip(edges, edges[1:]):
        b = df[(df[key] >= lo) & (df[key] < hi)]
        if not len(b):
            continue
        r = {"from": lo, "to": hi, "coins": int(len(b)), "avg_trade": round(float(b.ret.mean()), 4), "won": round(float((b.ret > 0.3).mean()), 4), "crashed": round(float(b.dump.mean()), 4)}
        rows.append(r)
        print(f"  {f'{lo*100:+.0f} to {hi*100:+.0f}%':<16}{r['coins']:>8,}{r['avg_trade']*100:>+15.1f}%{r['won']*100:>11.1f}%{r['crashed']*100:>8.1f}%")
    lines = []
    for line in (-0.02, 0.0, 0.02, 0.05):
        b = df[df[key] >= line]
        if len(b):
            lines.append({"buy_when_at_least": line, "coins": int(len(b)), "avg_trade": round(float(b.ret.mean()), 4), "won": round(float((b.ret > 0.3).mean()), 4), "crashed": round(float(b.dump.mean()), 4)})
            print(f"  buy when expected >= {line*100:+.0f}%: {len(b):,} coins, real avg trade {b.ret.mean()*100:+.2f}%, won {(b.ret > 0.3).mean()*100:.1f}%, crashed {b.dump.mean()*100:.1f}%")
    return {"buckets": rows, "lines": lines}


def rug_check(df):
    """Rug risk levels (the popup's: High at a 40%+ crash chance, Medium at 20%+) and the
    2x chance, against what each coin really did in its hour, on walk-forward scores."""
    lvl = np.where(df.p_dump >= 0.4, "High", np.where(df.p_dump >= 0.2, "Medium", "Low"))
    first = datetime.fromtimestamp(df.start.min(), timezone.utc)
    last = datetime.fromtimestamp(df.start.max(), timezone.utc)
    print()
    print(f"RUG RISK, walk-forward: {len(df):,} coins from {first:%Y-%m-%d} to {last:%Y-%m-%d}")
    print(f"  {'level':<8}{'coins':>8}{'crashed 70%+':>14}{'doubled':>9}")
    out = {"coins": int(len(df)), "levels": {}}
    for L in ("High", "Medium", "Low"):
        b = df[lvl == L]
        if len(b):
            out["levels"][L] = {"coins": int(len(b)), "crashed": round(float(b.dump.mean()), 4), "doubled": round(float(b.pump.mean()), 4)}
            print(f"  {L:<8}{len(b):>8,}{b.dump.mean()*100:>13.1f}%{b.pump.mean()*100:>8.1f}%")
    crashes = df[df.dump == 1]
    warned = float((crashes.p_dump >= 0.2).mean()) if len(crashes) else float("nan")
    out["crashes_warned_high_or_medium"] = round(warned, 4)
    print(f"  of {len(crashes):,} real crashes, warned High or Medium: {warned*100:.1f}%")
    for key, label in (("p_dump", "crash chance"), ("p_pump", "2x chance")):
        target = "dump" if key == "p_dump" else "pump"
        edges = [0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8, 1.01]
        cal = []
        print(f"  {label}: AI said -> came true")
        for lo, hi in zip(edges, edges[1:]):
            b = df[(df[key] >= lo) & (df[key] < hi)]
            if len(b) >= 30:
                cal.append({"from": lo, "to": hi, "coins": int(len(b)), "said": round(float(b[key].mean()), 4), "true": round(float(b[target].mean()), 4)})
                print(f"    {lo*100:>3.0f}-{min(hi, 1)*100:>3.0f}%  {len(b):>7,} coins  said {b[key].mean()*100:5.1f}%  true {b[target].mean()*100:5.1f}%")
        out[f"{target}_calibration"] = cal
    return out


def main():
    print("building coins day by day (all collected days)...", flush=True)
    df, _ = train_rug.stream_rows(sources=("live",))
    print(f"  {len(df):,} coins with a full first hour", flush=True)
    print("scoring each day with models trained only on earlier days...", flush=True)
    df = scores_walk_forward(df)
    out_dir = os.environ.get("KIXO_AI", "E:/KixoAI/models")
    df[["mint", "start", "p_dump", "p_pump", "dump", "pump", "high_x", "ret"]].to_csv(f"{out_dir}/coins_oos_latest.csv.gz", index=False)
    rug = rug_check(df)
    print("buy scores from each coin's 150 nearest past coins...", flush=True)
    df = buy_scores(df)
    first = datetime.fromtimestamp(df.start.min(), timezone.utc)
    last = datetime.fromtimestamp(df.start.max(), timezone.utc)
    print(f"\nTESTED: {len(df):,} coins from {first:%Y-%m-%d} to {last:%Y-%m-%d}; every coin: real avg trade {df.ret.mean()*100:+.2f}%, won {(df.ret > 0.3).mean()*100:.1f}%, crashed {df.dump.mean()*100:.1f}%")
    report = {"made": datetime.now(timezone.utc).isoformat(), "coins": int(len(df)), "from": first.isoformat(), "to": last.isoformat(), "rule": {"take_profit": 1.5, "stop": 0.6, "hold_s": HORIZON, "cost_each_side": train_rug.COST}, "every_coin": {"avg_trade": round(float(df.ret.mean()), 4), "won": round(float((df.ret > 0.3).mean()), 4), "crashed": round(float(df.dump.mean()), 4)}}
    report["rug_and_2x"] = rug
    report["real_neighbours"] = table(df, "exp_real")
    report["rough_neighbours_live_rule"] = table(df, "exp_rough")
    # Day by day: does the edge hold every day, or only on a few?
    df["day"] = (df.start // DAY).astype(int)
    per_day = []
    print("\n  day by day, buying when the real-neighbour score >= 0%:")
    for d, g in df.groupby("day"):
        b = g[g.exp_real >= 0]
        per_day.append({"day": datetime.fromtimestamp(d * DAY, timezone.utc).strftime("%Y-%m-%d"), "coins": int(len(g)), "buys": int(len(b)), "avg_trade": round(float(b.ret.mean()), 4) if len(b) else None, "every_coin": round(float(g.ret.mean()), 4)})
        print(f"  {per_day[-1]['day']}: {len(b):>5} buys, avg {b.ret.mean()*100 if len(b) else float('nan'):+6.2f}%   (every coin {g.ret.mean()*100:+.2f}%)")
    report["per_day"] = per_day
    out = os.environ.get("KIXO_AI", "E:/KixoAI/models")
    with open(f"{out}/buy_score_days_latest.json", "w") as fh:
        json.dump(report, fh, indent=2)
    print(f"\nsaved to {out}/buy_score_days_latest.json")


if __name__ == "__main__":
    main()
