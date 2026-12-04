"""Feature lab: do new measurements make the rug / crash detector better? A fair, side by
side test before anything goes live.

    E:\\KixoAI\\venv\\Scripts\\python.exe ai\\feature_lab.py

Builds every coin of Kixo's own data (features.py, in time order), trains the crash and 2x
models twice with the same settings, once on today's measurements (FEATURES) and once
with the new ones added (NEW_FEATURES), on the older 75% of the days, and judges both on
the newest 25% that neither has seen. Nothing live changes: the result goes to
E:\\Kixo AI Results\\<date>\\feature-lab.html and .json, and the nightly training only uses
the new measurements once they are added to FEATURES by hand after a win here.
"""
import datetime as dt
import html
import json
import os
import sys
from pathlib import Path

import lightgbm as lgb
import numpy as np
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from features import FEATURES, NEW_FEATURES  # noqa: E402
from train_rug import PARAMS, stream_rows  # noqa: E402

OUT = Path(os.environ.get("KIXO_RESULTS", "E:/Kixo AI Results"))
HIGH = 0.40  # the app's "High risk"
SETTINGS = ["balanced", "wide"]


def judge(y, p):
    order = np.argsort(-p)
    n10 = max(1, len(y) // 10)
    high = p >= HIGH
    crashed = y == 1
    return {
        "auc": float(roc_auc_score(y, p)),
        "top10": float(y[order[:n10]].mean()),
        "bottom10": float(y[order[-n10:]].mean()),
        "high_coins": int(high.sum()),
        # Of the High warnings, how many were wrong; of the crashes, how many were warned.
        "false_alarm": float((~crashed[high]).mean()) if high.any() else None,
        "warned": float(high[crashed].mean()) if crashed.any() else None,
    }


def train(tr, te, cols, target):
    best = None
    cut = int(len(tr) * 0.85)
    a, v = tr.iloc[:cut], tr.iloc[cut:]
    for name in SETTINGS:
        m = lgb.LGBMClassifier(n_estimators=2000, subsample=0.8, subsample_freq=1, verbose=-1, **PARAMS[name])
        m.fit(a[cols], a[target], eval_X=v[cols], eval_y=v[target], eval_metric="auc", callbacks=[lgb.early_stopping(100, verbose=False)])
        auc = roc_auc_score(v[target], m.predict_proba(v[cols], num_iteration=m.best_iteration_)[:, 1])
        if best is None or auc > best[0]:
            best = (auc, name, max(50, int((m.best_iteration_ or 2000) * 1.1)))
    m = lgb.LGBMClassifier(n_estimators=best[2], subsample=0.8, subsample_freq=1, verbose=-1, **PARAMS[best[1]])
    m.fit(tr[cols], tr[target])
    gain = dict(zip(cols, m.booster_.feature_importance("gain")))
    return judge(te[target].values, m.predict_proba(te[cols])[:, 1]), best[1], gain


def main():
    print("building Kixo's own coins day by day...", flush=True)
    df, _ = stream_rows(sources=("live",))
    df = df.sort_values("start")
    split = df.start.quantile(0.75)
    tr, te = df[df.start <= split], df[df.start > split]
    print(f"  {len(tr):,} coins to learn from, {len(te):,} newer coins to test on", flush=True)
    res = {"made": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), "train": len(tr), "test": len(te), "targets": {}}
    for target in ("dump", "pump"):
        old, s_old, _ = train(tr, te, FEATURES, target)
        new, s_new, gain = train(tr, te, FEATURES + NEW_FEATURES, target)
        total = sum(gain.values()) or 1
        res["targets"][target] = {
            "old": old, "new": new, "settings": [s_old, s_new],
            "new_feature_gain": {f: round(gain[f] / total, 4) for f in sorted(NEW_FEATURES, key=lambda f: -gain[f])},
        }
        print(f"{target}: AUC {old['auc']:.4f} -> {new['auc']:.4f} | riskiest 10% {old['top10']:.1%} -> {new['top10']:.1%} | "
              f"wrong High warnings {old['false_alarm'] or 0:.1%} -> {new['false_alarm'] or 0:.1%} | crashes warned {old['warned'] or 0:.1%} -> {new['warned'] or 0:.1%}", flush=True)
    d = res["targets"]["dump"]
    res["verdict"] = "better" if d["new"]["auc"] >= d["old"]["auc"] + 0.002 else "no real gain"
    day = dt.datetime.now().strftime("%Y-%m-%d")
    folder = OUT / day
    folder.mkdir(parents=True, exist_ok=True)
    from features import WINDOW
    res["window_s"] = WINDOW
    name = "feature-lab" if WINDOW == 120 else f"feature-lab-{WINDOW}s"
    (folder / f"{name}.json").write_text(json.dumps(res, indent=2), encoding="utf8")
    (folder / f"{name}.html").write_text(page(res), encoding="utf8")
    print(f"verdict: {res['verdict']}  ({folder / (name + '.html')})")


def pct(x):
    return "–" if x is None else f"{x * 100:.1f}%"


def page(r):
    css = (Path(__file__).parent / "daily_report.py").read_text(encoding="utf8").split('CSS = """')[1].split('"""')[0]
    rows = []
    for t, label in (("dump", "Crash (rug) model"), ("pump", "2x model")):
        o, n = r["targets"][t]["old"], r["targets"][t]["new"]
        for k, name, better_low in (("auc", "AUC", False), ("top10", "Riskiest 10%: really happened", False), ("false_alarm", "High warnings that were wrong", True), ("warned", "Crashes warned beforehand", False)):
            if t == "pump" and k in ("false_alarm", "warned"):
                continue
            a, b = o[k], n[k]
            fmt = (lambda x: f"{x:.4f}") if k == "auc" else pct
            good = b is not None and a is not None and ((b < a) if better_low else (b > a))
            rows.append(f"<tr><td>{label}</td><td>{name}</td><td class=n>{fmt(a)}</td><td class=n><span class={'ok' if good else 'muted'}>{fmt(b)}</span></td></tr>")
    gain = "".join(f"<tr><td>{html.escape(f)}</td><td class=n>{g * 100:.1f}%</td></tr>" for f, g in r["targets"]["dump"]["new_feature_gain"].items())
    return f"""<!doctype html><meta charset=utf-8><title>Feature lab {r['made']}</title><style>{css}</style>
<h1>Feature lab: new measurements vs today's, first {r.get('window_s', 120)} seconds</h1>
<p class=muted>Made {r['made']} · trained on {r['train']:,} of Kixo's own coins, tested on the newest {r['test']:,} that neither model saw · <a href="report.html">day report</a></p>
<h2>Verdict: {html.escape(r['verdict'])}</h2>
<table><tr><th>Model</th><th>Measure</th><th>Today's measurements</th><th>With the new ones</th></tr>{''.join(rows)}</table>
<h2>How much the crash model leans on each new measurement</h2>
<table><tr><th>Measurement</th><th>Share of the model's decisions</th></tr>{gain}</table>
"""


if __name__ == "__main__":
    main()
