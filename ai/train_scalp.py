"""Kixo AI, model 4: the next 1, 2 and 5 minutes of a coin, from its last minute of trades
(scalp.py). Every coin is looked at every 15 seconds of its first 30 minutes while it
trades. Targets: +10% within a minute, +20% within two, +50% within five, -15% within two,
and the scalp trade (+20% take profit before -10% stop, at most 2 minutes, 1% cost each
side).

Honest testing like the other models: trained on older days, tested on Kixo's own newest
days it never saw. The unseen days are split in time: the first half picks the line (how
sure the model must be), the second half only checks it. A coin is entered at most once
every 2 minutes (no overlapping trades on one coin).

Run:  E:\\KixoAI\\venv\\Scripts\\python.exe ai\\train_scalp.py
Out:  E:\\KixoAI\\models\\scalp_<target>_latest.txt, scalp_report_latest.json
Env:  KIXO_SCALP_DAYS=N (newest N days only), KIXO_SCALP_EXTERNAL=1 (add imported days)
"""

import json
import os
import shutil
import sys
from datetime import datetime, timezone

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(__file__))
from features import prepare  # noqa: E402
from scalp import COST, FEATURES, HOLD, SL, TARGETS, TP, features, outcome  # noqa: E402
from train_rug import OUT, compact, day_folders, day_start, read_kind  # noqa: E402

STEP = 15
FIRST = 20
LAST = 1800
AFTER = 600
ALIVE = 30
MAX_PER_COIN = 80
SNIPE_S = 3
MIN_TRADES = 60


def coin_rows(g, creator, end):
    """Every moment of one coin, with its features and what followed."""
    ts = g.ts.values.astype("float64")
    price = g.price.values.astype("float64")
    sol = g.sol.values.astype("float64")
    buy = g.buy.values.astype(bool)
    wallet = np.array([w if isinstance(w, str) else "" for w in g.wallet.values], dtype=object)
    slot = g.slot.values if "slot" in g.columns else np.zeros(len(g))
    start = ts[0]
    dev = wallet == (creator or "\0")
    # Snipers: bought in the first seconds; bundles: bought in the launch slot. Not the dev.
    sniper_set = set(wallet[(ts <= start + SNIPE_S) & buy & ~dev].tolist()) - {""}
    bundle_set = set(wallet[(slot == slot[0]) & buy & ~dev].tolist()) - {""}
    sniper = np.array([w in sniper_set for w in wallet])
    bundler = np.array([w in bundle_set for w in wallet])
    peak = np.maximum.accumulate(price)
    rows = []
    t = start + FIRST
    stop = min(start + LAST, end - AFTER)
    while t <= stop and len(rows) < MAX_PER_COIN:
        hi = np.searchsorted(ts, t, side="right")
        if hi >= 3 and ts[hi - 1] >= t - ALIVE:
            lo = np.searchsorted(ts, t - 120, side="left")
            p = price[hi - 1]
            f = features(ts[lo:hi], price[lo:hi], sol[lo:hi], buy[lo:hi], wallet[lo:hi], dev[lo:hi], sniper[lo:hi], bundler[lo:hi], t, t - start, p * 1e6, peak[hi - 1], price[0])
            if f is not None:
                j = np.searchsorted(ts, t + AFTER, side="right")
                f.update(outcome(ts[hi:j], price[hi:j], t, p))
                f["when"] = int(t)
                rows.append(f)
        t += STEP
    return rows


def stream():
    days = day_folders()
    if os.environ.get("KIXO_SCALP_EXTERNAL") != "1":
        days = [d for d in days if d[2] == "live"]
    if int(os.environ.get("KIXO_SCALP_DAYS", "0")) > 0:
        days = days[-int(os.environ["KIXO_SCALP_DAYS"]):]
    # With imported data: only its newest N days (KIXO_SCALP_EXTRA_DAYS), next to all of ours.
    if int(os.environ.get("KIXO_SCALP_EXTRA_DAYS", "0")) > 0:
        ext = [d for d in days if d[2] == "external"][-int(os.environ["KIXO_SCALP_EXTRA_DAYS"]):]
        days = sorted(ext + [d for d in days if d[2] == "live"])
    frames, n = [], 0
    for i, (name, folder, src) in enumerate(days):
        d0 = day_start(name)
        d1 = d0 + 86_400
        coins = read_kind(folder, "coins")
        if coins.empty:
            continue
        t = read_kind(folder, "trades")
        if i + 1 < len(days) and days[i + 1][2] == src and day_start(days[i + 1][0]) == d1:
            t2 = read_kind(days[i + 1][1], "trades")
            if not t2.empty:
                t2 = t2[pd.to_numeric(t2.ts, errors="coerce") < d1 + LAST + AFTER + 60]
                t = pd.concat([t, t2], ignore_index=True).drop_duplicates("key")
        if t.empty:
            continue
        t = prepare(t.drop(columns=["key"]))
        coins = coins.drop_duplicates("mint").set_index("mint")
        created = pd.to_numeric(coins.ts, errors="coerce")
        today = set(created[(created >= d0) & (created < d1)].index)
        t = t[t.mint.isin(today)]
        end = t.ts.max() if len(t) else d0
        rows = []
        for mint, g in t.groupby("mint", sort=False):
            if len(g) < MIN_TRADES:
                continue
            creator = coins.creator.get(mint)
            for r in coin_rows(g, creator if isinstance(creator, str) else None, end):
                r["mint"] = mint
                r["src"] = src
                rows.append(r)
        if rows:
            frames.append(compact(pd.DataFrame(rows)))
            n += len(rows)
        print(f"  {name} ({src}): {len(rows):,} moments, {n:,} so far", flush=True)
        del t
    return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()


PARAMS = dict(learning_rate=0.05, num_leaves=63, min_child_samples=200, colsample_bytree=0.8, reg_lambda=2.0)


def fit(train, target):
    train = train.sort_values("when")
    cut = int(len(train) * 0.85)
    tr, va = train.iloc[:cut], train.iloc[cut:]
    m = lgb.LGBMClassifier(n_estimators=1500, subsample=0.8, subsample_freq=1, verbose=-1, **PARAMS)
    m.fit(tr[FEATURES], tr[target], eval_X=va[FEATURES], eval_y=va[target], eval_metric="auc", callbacks=[lgb.early_stopping(100, verbose=False)])
    trees = max(50, int((m.best_iteration_ or 400) * 1.1))
    final = lgb.LGBMClassifier(n_estimators=trees, subsample=0.8, subsample_freq=1, verbose=-1, **PARAMS)
    final.fit(train[FEATURES], train[target])
    print(f"    {target}: {trees} trees", flush=True)
    return final


def entries(rows, line):
    """Moments at or above the line, at most one entry per coin every HOLD seconds."""
    sel = rows[rows.p_win >= line].sort_values("when")
    keep, last = [], {}
    for i, (m, w) in enumerate(zip(sel.mint.values, sel["when"].values)):
        if w - last.get(m, -1e18) >= HOLD:
            keep.append(i)
            last[m] = w
    return sel.iloc[keep]


def summary(sel):
    if len(sel) == 0:
        return {"trades": 0}
    r = sel.scalp_ret
    return {"trades": int(len(sel)), "coins": int(sel.mint.nunique()), "win_rate": round(float(sel.scalp_win.mean()), 4), "avg_return": round(float(r.mean()), 4), "median_return": round(float(r.median()), 4)}


def once_per(rows, secs):
    """At most one entry per coin every `secs` seconds (no overlapping trades on a coin)."""
    rows = rows.sort_values("when")
    keep, last = [], {}
    for i, (m, w) in enumerate(zip(rows.mint.values, rows["when"].values)):
        if w - last.get(m, -1e18) >= secs:
            keep.append(i)
            last[m] = w
    return rows.iloc[keep]


def old_words(up, down, strong, soft, wild):
    """The popup's present words (apps/web next-minutes.tsx `lean`)."""
    out = np.full(len(up), "Calm", dtype=object)
    out[(up >= soft) & (up > down)] = "Leans up"
    out[(down >= soft) & (down > up)] = "Leans down"
    out[(up >= strong) & (up > down)] = "Likely to rise"
    out[(down >= strong) & (down >= up)] = "Likely to fall"
    out[(up >= wild) & (down >= wild)] = "Wild"
    return out


def first_words(pu, pd_, sure, margin, calm):
    """The proposed words from the which-comes-first model: Up first, Down first, Calm or
    Unclear (a big move is likely but the model cannot say which way)."""
    out = np.full(len(pu), "Unclear", dtype=object)
    out[(pu < calm) & (pd_ < calm)] = "Calm"
    out[(pu >= sure) & (pu - pd_ >= margin)] = "Up first"
    out[(pd_ >= sure) & (pd_ - pu >= margin)] = "Down first"
    return out


def first_move_check(te):
    """Does the which-comes-first model say something clear, is it right, and does buying
    on "Up first" make money after costs? Picked on the first half of the unseen days,
    checked on the second half. The present popup words are tested the same way."""
    mid = te["when"].median()
    halves = {"search": te[te["when"] <= mid], "check": te[te["when"] > mid]}
    out = {}
    for tag, secs, move in (("1m", 60, 0.10), ("10m", 600, 0.30)):
        res = {"move": move, "window_s": secs, "base_up_first": round(float(te[f"first_up_{tag}"].mean()), 4), "base_down_first": round(float(te[f"first_down_{tag}"].mean()), 4)}
        # Every moment bought (no model): what the trade makes by itself.
        res["buy_every_moment"] = {h: round(float(once_per(d, secs)[f"first_ret_{tag}"].mean()), 4) for h, d in halves.items()}
        tried = []
        for sure in (0.35, 0.40, 0.45, 0.50, 0.55, 0.60):
            for margin in (0.05, 0.10, 0.20):
                for calm in (0.15, 0.20, 0.25):
                    row = {"sure": sure, "margin": margin, "calm": calm}
                    for h, d in halves.items():
                        w = first_words(d[f"p_first_up_{tag}"].values, d[f"p_first_down_{tag}"].values, sure, margin, calm)
                        up = d[w == "Up first"]
                        trades = once_per(up, secs)
                        row[h] = {
                            "unclear_share": round(float((w == "Unclear").mean()), 4),
                            "words": {k: {"share": round(float((w == k).mean()), 4), "up_first": round(float(d[f"first_up_{tag}"].values[w == k].mean()), 4) if (w == k).any() else None, "down_first": round(float(d[f"first_down_{tag}"].values[w == k].mean()), 4) if (w == k).any() else None} for k in ("Up first", "Down first", "Calm", "Unclear")},
                            "up_trades": int(len(trades)),
                            "up_avg_return": round(float(trades[f"first_ret_{tag}"].mean()), 4) if len(trades) else None,
                            "up_win_rate": round(float(trades[f"first_up_{tag}"].mean()), 4) if len(trades) else None,
                        }
                    tried.append(row)
        # The pick: on the search half, the fewest "Unclear" among rules whose "Up first"
        # really comes up first more often than not and whose "Down first" really falls
        # first more often than not; ties go to the better Up-first trade.
        def fine(r):
            s = r["search"]["words"]
            return (s["Up first"]["share"] > 0.002 and (s["Up first"]["up_first"] or 0) > 0.5 and (s["Down first"]["down_first"] or 0) > 0.5)
        ok = [r for r in tried if fine(r)]
        pick = min(ok, key=lambda r: (round(r["search"]["unclear_share"], 2), -(r["search"]["up_avg_return"] or -1))) if ok else None
        res.update({"tried": tried, "pick": pick})
        # The present words on the same moments, and buying on "Likely to rise".
        strong, soft, wild, up_t, down_t = (0.5, 0.35, 0.4, "up10_1m", "down15_2m") if tag == "1m" else (0.4, 0.25, 0.35, "up30_10m", "down50_10m")
        present = {}
        for h, d in halves.items():
            w = old_words(d[f"p_{up_t}"].values, d[f"p_{down_t}"].values, strong, soft, wild)
            rise = once_per(d[w == "Likely to rise"], secs)
            present[h] = {
                "wild_share": round(float((w == "Wild").mean()), 4),
                "likely_to_rise_trades": int(len(rise)),
                "likely_to_rise_avg_return": round(float(rise[f"first_ret_{tag}"].mean()), 4) if len(rise) else None,
                "likely_to_rise_up_first": round(float(rise[f"first_up_{tag}"].mean()), 4) if len(rise) else None,
            }
        res["present_words"] = present
        out[tag] = res
        p = pick
        print(f"\nWHICH COMES FIRST, next {tag} (+/-{move:.0%}; every moment: up first {res['base_up_first']:.1%}, down first {res['base_down_first']:.1%}; buying every moment makes {res['buy_every_moment']['check']:+.2%})")
        print(f"  present words, check half: Wild {present['check']['wild_share']:.1%} of moments; buying on Likely to rise: {present['check']['likely_to_rise_trades']} trades, avg {present['check']['likely_to_rise_avg_return'] if present['check']['likely_to_rise_avg_return'] is not None else float('nan'):+.2%}")
        if p:
            c = p["check"]
            print(f"  proposed (sure {p['sure']}, margin {p['margin']}, calm {p['calm']}), check half: Unclear {c['unclear_share']:.1%}")
            for k, v in c["words"].items():
                if v["up_first"] is not None:
                    print(f"    {k:<11} {v['share']:>6.1%} of moments   up first {v['up_first']:.1%}   down first {v['down_first']:.1%}")
            print(f"  buying on Up first: {c['up_trades']} trades, won {c['up_win_rate'] if c['up_win_rate'] is not None else float('nan'):.1%}, avg {c['up_avg_return'] if c['up_avg_return'] is not None else float('nan'):+.2%} (search half {p['search']['up_avg_return']})")
        else:
            print("  no rule was right more often than not on the search half")
    return out


def main():
    print("building moments day by day...", flush=True)
    os.makedirs(OUT, exist_ok=True)
    df = stream()
    if len(df) < 20_000:
        sys.exit(f"not enough moments yet ({len(df)})")
    split = df["when"].quantile(0.75)
    tr, te = df[df["when"] <= split], df[df["when"] > split].copy()
    print(f"  {len(df):,} moments, {df.mint.nunique():,} coins; train {len(tr):,}, test {len(te):,}", flush=True)
    for t in TARGETS:
        print(f"  base rate {t}: {df[t].mean():.1%}", flush=True)

    models, report = {}, {"trained": datetime.now(timezone.utc).isoformat(), "moments": len(df), "coins": int(df.mint.nunique()), "test_moments": len(te), "rule": {"take_profit": TP, "stop_loss": SL, "hold_s": HOLD, "cost_each_side": COST}, "targets": {}}
    stamp = datetime.now().strftime("%Y%m%d")
    for t in TARGETS:
        m = fit(tr, t)
        p = m.predict_proba(te[FEATURES])[:, 1]
        te[f"p_{t}"] = p
        auc = roc_auc_score(te[t], p) if te[t].nunique() > 1 else float("nan")
        # Calibration: the model's chance against what really happened, by tenth.
        bins = pd.qcut(p, 10, labels=False, duplicates="drop")
        cal = [{"said": round(float(p[bins == b].mean()), 4), "was": round(float(te[t].values[bins == b].mean()), 4), "n": int((bins == b).sum())} for b in sorted(set(bins))]
        report["targets"][t] = {"base_rate": round(float(te[t].mean()), 4), "auc": round(float(auc), 4), "calibration": cal}
        print(f"  {t}: AUC {auc:.3f}, base {te[t].mean():.1%}, top tenth said {cal[-1]['said']:.1%} was {cal[-1]['was']:.1%}", flush=True)
        m.booster_.save_model(f"{OUT}/scalp_{t}_{stamp}.txt")
        shutil.copy(f"{OUT}/scalp_{t}_{stamp}.txt", f"{OUT}/scalp_{t}_latest.txt")
        models[t] = m

    te["p_win"] = te["p_scalp_win"]
    mid = te["when"].median()
    search, check = te[te["when"] <= mid], te[te["when"] > mid]
    print(f"\nSCALP (+{(TP - 1) * 100:.0f}% / -{(1 - SL) * 100:.0f}% / {HOLD}s, {COST:.0%} cost each side, one entry per coin per {HOLD}s):")
    print(f"  every moment        search {summary(entries(search, -1))}  check {summary(entries(check, -1))}")
    tried = []
    for top in (0.01, 0.02, 0.05, 0.10, 0.20):
        line = float(search.p_win.quantile(1 - top))
        sres, cres = summary(entries(search, line)), summary(entries(check, line))
        tried.append({"top": top, "line": round(line, 4), "search": sres, "check": cres})
        print(f"  top {top:>4.0%} (p >= {line:.3f})  search {sres.get('trades', 0):>6} win {sres.get('win_rate', 0):.1%} avg {sres.get('avg_return', 0):+.2%}   check {cres.get('trades', 0):>6} win {cres.get('win_rate', 0):.1%} avg {cres.get('avg_return', 0):+.2%}", flush=True)
    good = [x for x in tried if x["search"].get("trades", 0) >= 100]
    chosen = max(good, key=lambda x: x["search"]["avg_return"]) if good else None
    proven = bool(chosen and chosen["search"]["avg_return"] > 0 and chosen["check"].get("trades", 0) >= 50 and chosen["check"]["avg_return"] > 0)
    report.update({"every_moment": {"search": summary(entries(search, -1)), "check": summary(entries(check, -1))}, "lines": tried, "pick": chosen, "proven": proven})
    report["first_move"] = first_move_check(te)
    for name in (f"scalp_report_{stamp}.json", "scalp_report_latest.json"):
        with open(f"{OUT}/{name}", "w") as fh:
            json.dump(report, fh, indent=2)
    print(f"\npick: {chosen}\nproven after costs on both halves: {proven}\nsaved to {OUT}")


if __name__ == "__main__":
    main()
