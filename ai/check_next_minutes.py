"""Does the analysis popup's "what happens next" come true, both ways?

The popup turns the next-minutes model (scalp.py) into words for the next minute and the next
10 minutes: Likely to rise, Leans up, No clear move, Leans down, Likely to fall (the same
rule as `lean` in apps/web/src/components/token/next-minutes.tsx). This checks each word
against what the coin really did, on moments the saved models never saw:

  * the test days: the newest 25% of moments, which train_scalp.py held out of training
    (the saved models are fitted on the older 75%), and
  * live: moments after the models were trained.

Run:  E:\\KixoAI\\venv\\Scripts\\python.exe ai\\check_next_minutes.py
Out:  printed tables and E:\\KixoAI\\models\\next_minutes_check_latest.json
"""

import json
import os
import sys
from datetime import datetime

import lightgbm as lgb
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from features import model_columns  # noqa: E402
from train_rug import OUT  # noqa: E402
from train_scalp import stream  # noqa: E402

# (label, up chance, down chance, up happened, down happened, strong line, soft line)
HORIZONS = [
    ("next 1 minute", "up10_1m", "down15_2m", "rose 10% within 1 min", "fell 15% within 2 min", 0.5, 0.35, 0.4),
    ("next 10 minutes", "up30_10m", "down50_10m", "rose 30% within 10 min", "fell to half within 10 min", 0.4, 0.25, 0.35),
]
WORDS = ["Likely to rise", "Leans up", "Calm", "Wild: big swings both ways", "Leans down", "Likely to fall"]


def words(up, down, strong, soft, wild):
    """The popup's word for each moment (vectorised `lean`)."""
    out = np.full(len(up), "Calm", dtype=object)
    out[(up >= soft) & (up > down)] = "Leans up"
    out[(down >= soft) & (down > up)] = "Leans down"
    out[(up >= strong) & (up > down)] = "Likely to rise"
    out[(down >= strong) & (down >= up)] = "Likely to fall"
    out[(up >= wild) & (down >= wild)] = "Wild: big swings both ways"
    return out


def table(name, df):
    print(f"\n{name}: {len(df):,} moments of {df.mint.nunique():,} coins")
    res = {"moments": int(len(df)), "coins": int(df.mint.nunique()), "horizons": {}}
    for label, up_t, down_t, up_says, down_says, strong, soft, wild in HORIZONS:
        w = words(df[f"p_{up_t}"].values, df[f"p_{down_t}"].values, strong, soft, wild)
        base_up, base_down = df[up_t].mean(), df[down_t].mean()
        print(f"  {label}  (every moment: {base_up:.1%} {up_says}, {base_down:.1%} {down_says})")
        print(f"    {'popup said':<16}{'moments':>9}{'share':>8}{'it rose':>10}{'it fell':>10}")
        rows = {}
        for word in WORDS:
            m = w == word
            n = int(m.sum())
            if n == 0:
                continue
            r, f = float(df[up_t].values[m].mean()), float(df[down_t].values[m].mean())
            rows[word] = {"moments": n, "rose": round(r, 4), "fell": round(f, 4)}
            print(f"    {word:<16}{n:>9,}{n / len(df):>8.1%}{r:>10.1%}{f:>10.1%}")
        res["horizons"][label] = {"up": up_says, "down": down_says, "base_up": round(float(base_up), 4), "base_down": round(float(base_down), 4), "words": rows}
    return res


def main():
    report = json.load(open(f"{OUT}/scalp_report_latest.json"))
    trained = datetime.fromisoformat(report["trained"]).timestamp()
    targets = sorted({t for h in HORIZONS for t in h[1:3]})
    models = {t: lgb.Booster(model_file=f"{OUT}/scalp_{t}_latest.txt") for t in targets}
    print("building moments day by day...", flush=True)
    df = stream()
    split = df["when"].quantile(0.75)
    for t, b in models.items():
        df[f"p_{t}"] = b.predict(df[model_columns(b)])
    out = {"checked": datetime.now().isoformat(), "models_trained": report["trained"]}
    out["test_days"] = table("TEST DAYS (held out of training)", df[df["when"] > split])
    live = df[df["when"] > trained]
    out["live"] = table("LIVE (after the models were trained)", live) if len(live) else {"moments": 0}
    if not len(live):
        print("\nLIVE: no moments with 10 minutes after them since training yet")
    with open(f"{OUT}/next_minutes_check_latest.json", "w") as fh:
        json.dump(out, fh, indent=2)
    print(f"\nsaved to {OUT}/next_minutes_check_latest.json")


if __name__ == "__main__":
    main()
