"""Which buy signal, and which take profit / stop / hold, makes money after Kixo's real
costs, on days the next-minutes models never saw?

Signals (the candidate models from train_scalp.py, KIXO_AI): the scalp model's chance
(+20% before -10% within 2 minutes), "Up first" within 1 and 10 minutes, and both together.
Each design is walked on the real trades after the moment. Costs, each side:

  * Kixo's trade fee: 0.5% of the amount (platform trade_fee_bps 50),
  * price impact: the amount against the pool's SOL at that moment (v_sol of the last
    trade: the pump.fun curve's virtual SOL, or a graduated pool's SOL),
  * the fee preset's priority fee and tip, in SOL (P1 Auto 0.00021, P2 0.002).

Search half picks, check half only checks (the newest half of the unseen days). A coin is
entered at most once per hold. Market cap buckets show where a signal works.

Run:  set KIXO_AI=E:\\KixoAI\\candidate & E:\\KixoAI\\venv\\Scripts\\python.exe ai\\trade_lab.py
Out:  printed tables and <KIXO_AI>/trade_lab_latest.json
"""

import json
import os
import sys
from datetime import datetime, timezone

import lightgbm as lgb
import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))
from features import prepare  # noqa: E402
from scalp import FEATURES, features  # noqa: E402
from train_rug import OUT, day_folders, day_start, read_kind  # noqa: E402
from train_scalp import ALIVE, FIRST, LAST, MAX_PER_COIN, MIN_TRADES, SNIPE_S, STEP  # noqa: E402

FROM_DAY = os.environ.get("KIXO_LAB_FROM", "2026-11-26")
PATH_S = 600
SOL_USD = float(os.environ.get("KIXO_SOL_USD", "70"))
FEE = 0.005
PRESETS = {"P1": 0.00021, "P2": 0.002}
SIZES_USD = (50, 200)
DESIGNS = [(tp, sl, hold) for tp in (1.15, 1.20, 1.30, 1.50) for sl in (0.92, 0.90, 0.85) for hold in (60, 120, 300, 600)]
BASE_SIGNALS = ["scalp_top1", "scalp_top2", "scalp_top5", "up_first_1m", "up_first_10m", "both_scalp5_up1m"]
# Each signal also on coins worth about $10K or more only (the small ones lost on every signal).
MIN_MC_SOL = 140
SIGNALS = BASE_SIGNALS + [f"{s}_10k" for s in BASE_SIGNALS]
MC_BUCKETS = [(0, 140), (140, 1_400), (1_400, 1e12)]  # in SOL: under ~$10K, $10K-$100K, over ~$100K


def models():
    return {t: lgb.Booster(model_file=f"{OUT}/scalp_{t}_latest.txt") for t in ("scalp_win", "first_up_1m", "first_down_1m", "first_up_10m", "first_down_10m")}


def coin_moments(g, creator, end):
    """Like train_scalp.coin_rows, plus each moment's pool SOL and the price path after it."""
    ts = g.ts.values.astype("float64")
    price = g.price.values.astype("float64")
    vsol = (g.v_sol.values.astype("float64") / 1e9) if "v_sol" in g.columns else np.full(len(g), np.nan)
    sol = g.sol.values.astype("float64")
    buy = g.buy.values.astype(bool)
    wallet = np.array([w if isinstance(w, str) else "" for w in g.wallet.values], dtype=object)
    slot = g.slot.values if "slot" in g.columns else np.zeros(len(g))
    start = ts[0]
    dev = wallet == (creator or "\0")
    sniper_set = set(wallet[(ts <= start + SNIPE_S) & buy & ~dev].tolist()) - {""}
    bundle_set = set(wallet[(slot == slot[0]) & buy & ~dev].tolist()) - {""}
    sniper = np.array([w in sniper_set for w in wallet])
    bundler = np.array([w in bundle_set for w in wallet])
    peak = np.maximum.accumulate(price)
    rows = []
    t = start + FIRST
    stop = min(start + LAST, end - PATH_S)
    while t <= stop and len(rows) < MAX_PER_COIN:
        hi = np.searchsorted(ts, t, side="right")
        if hi >= 3 and ts[hi - 1] >= t - ALIVE:
            lo = np.searchsorted(ts, t - 120, side="left")
            p = price[hi - 1]
            f = features(ts[lo:hi], price[lo:hi], sol[lo:hi], buy[lo:hi], wallet[lo:hi], dev[lo:hi], sniper[lo:hi], bundler[lo:hi], t, t - start, p * 1e6, peak[hi - 1], price[0])
            if f is not None:
                j = np.searchsorted(ts, t + PATH_S, side="right")
                f["when"] = int(t)
                f["mc_sol"] = float(p * 1e6)
                f["pool_sol"] = float(vsol[hi - 1])
                f["_dt"] = (ts[hi:j] - t).astype(np.float32)
                f["_px"] = (price[hi:j] / p).astype(np.float32)
                rows.append(f)
        t += STEP
    return rows


def collect(m, lines):
    """Moments of the unseen days that any signal could buy, with their paths."""
    days = [d for d in day_folders() if d[2] == "live" and d[0] >= FROM_DAY]
    kept = []
    for i, (name, folder, _) in enumerate(days):
        d0 = day_start(name)
        d1 = d0 + 86_400
        coins = read_kind(folder, "coins")
        if coins.empty:
            continue
        t = read_kind(folder, "trades")
        if i + 1 < len(days) and day_start(days[i + 1][0]) == d1:
            t2 = read_kind(days[i + 1][1], "trades")
            if not t2.empty:
                t2 = t2[pd.to_numeric(t2.ts, errors="coerce") < d1 + LAST + PATH_S + 60]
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
            for r in coin_moments(g, creator if isinstance(creator, str) else None, end):
                r["mint"] = mint
                rows.append(r)
        if not rows:
            continue
        df = pd.DataFrame(rows)
        x = df[FEATURES].astype("float32")
        for k, b in m.items():
            df[f"p_{k}"] = b.predict(x)
        any_signal = (df.p_scalp_win >= lines["scalp_top5"]) | (df.p_first_up_1m >= lines["up_first_1m"]) | (df.p_first_up_10m >= lines["up_first_10m"])
        keep = df[any_signal].drop(columns=FEATURES)
        kept.append(keep)
        print(f"  {name}: {len(df):,} moments, {len(keep):,} with a signal", flush=True)
        del t, df
    return pd.concat(kept, ignore_index=True)


def walk(dt, px, tp, sl, hold):
    m = dt <= hold
    seg = px[m]
    for q in seg:
        if q >= tp:
            return tp
        if q <= sl:
            # Sold at the trade that crossed the stop, which on a falling coin is often
            # below the stop itself.
            return float(q)
    return float(seg[-1]) if len(seg) else 1.0


def net(gross, usd, preset_sol, pool_sol):
    """Return after Kixo's fee, price impact both ways and the preset's SOL fee."""
    a = usd / SOL_USD
    impact = a / pool_sol if pool_sol and pool_sol > 0 else 0.02
    each = FEE + min(impact, 0.2)
    fixed = 2 * preset_sol / a
    return gross * (1 - each) / (1 + each) - 1 - fixed


def once_per(rows, secs):
    rows = rows.sort_values("when")
    keep, last = [], {}
    for i, (mi, w) in enumerate(zip(rows.mint.values, rows["when"].values)):
        if w - last.get(mi, -1e18) >= secs:
            keep.append(i)
            last[mi] = w
    return rows.iloc[keep]


def signal_rows(df, name, lines):
    if name.endswith("_10k"):
        df = df[df.mc_sol >= MIN_MC_SOL]
        name = name[: -len("_10k")]
    if name.startswith("scalp_top"):
        return df[df.p_scalp_win >= lines[name]]
    if name == "up_first_1m":
        return df[(df.p_first_up_1m >= lines[name]) & (df.p_first_up_1m - df.p_first_down_1m >= 0.05)]
    if name == "up_first_10m":
        return df[(df.p_first_up_10m >= lines[name]) & (df.p_first_up_10m - df.p_first_down_10m >= 0.05)]
    return df[(df.p_scalp_win >= lines["scalp_top5"]) & (df.p_first_up_1m - df.p_first_down_1m >= 0.05)]


def score(rows, design, usd, preset):
    tp, sl, hold = design
    t = once_per(rows, hold)
    if len(t) == 0:
        return None
    r = np.array([net(walk(dt, px, tp, sl, hold), usd, PRESETS[preset], ps) for dt, px, ps in zip(t._dt.values, t._px.values, t.pool_sol.values)])
    return {"trades": int(len(r)), "won": round(float((r > 0).mean()), 4), "avg": round(float(r.mean()), 4)}


def main():
    m = models()
    rep = json.load(open(f"{OUT}/scalp_report_latest.json"))
    lines = {f"scalp_top{int(x['top'] * 100)}": x["line"] for x in rep["lines"] if x["top"] in (0.01, 0.02, 0.05)}
    lines.update({"up_first_1m": 0.35, "up_first_10m": 0.40})
    print("lines:", lines, flush=True)
    print(f"collecting unseen days from {FROM_DAY}...", flush=True)
    df = collect(m, lines)
    mid = df["when"].median()
    halves = {"search": df[df["when"] <= mid], "check": df[df["when"] > mid]}
    report = {"made": datetime.now(timezone.utc).isoformat(), "from_day": FROM_DAY, "sol_usd": SOL_USD, "fee_each_side": FEE, "presets": PRESETS, "results": []}
    print(f"\n{len(df):,} signal moments; costs: {FEE:.1%} Kixo fee each side + price impact + preset fee\n")
    for usd in SIZES_USD:
        for preset in PRESETS:
            print(f"=== ${usd} trades, preset {preset} ===")
            for sig in SIGNALS:
                best = None
                for design in DESIGNS:
                    s = score(signal_rows(halves["search"], sig, lines), design, usd, preset)
                    if s and s["trades"] >= 40 and (best is None or s["avg"] > best[1]["avg"]):
                        best = (design, s)
                if not best:
                    continue
                design, s = best
                c = score(signal_rows(halves["check"], sig, lines), design, usd, preset)
                by_mc = {}
                for lo, hi in MC_BUCKETS:
                    sub = signal_rows(halves["check"], sig, lines)
                    sub = sub[(sub.mc_sol >= lo) & (sub.mc_sol < hi)]
                    by_mc[f"{int(lo * SOL_USD):,}-{'max' if hi > 1e9 else f'{int(hi * SOL_USD):,}'} USD"] = score(sub, design, usd, preset)
                row = {"usd": usd, "preset": preset, "signal": sig, "take_profit": design[0], "stop": design[1], "hold_s": design[2], "search": s, "check": c, "check_by_mc": by_mc}
                report["results"].append(row)
                tp, sl, hold = design
                print(f"  {sig:<24} TP +{(tp - 1) * 100:.0f}% SL -{(1 - sl) * 100:.0f}% {hold:>3}s | search {s['trades']:>5} won {s['won']:.0%} avg {s['avg']:+.2%} | check {c['trades'] if c else 0:>5} won {c['won'] if c else 0:.0%} avg {c['avg'] if c else 0:+.2%}")
                for k, v in by_mc.items():
                    if v:
                        print(f"      MC {k:<22} {v['trades']:>5} trades, won {v['won']:.0%}, avg {v['avg']:+.2%}")
            print()
    with open(f"{OUT}/trade_lab_latest.json", "w") as fh:
        json.dump(report, fh, indent=2)
    print(f"saved to {OUT}/trade_lab_latest.json")


if __name__ == "__main__":
    main()
