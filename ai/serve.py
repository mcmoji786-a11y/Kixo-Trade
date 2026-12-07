"""Kixo AI local service: scores a coin from its first 2 minutes with the trained models.

Run:  E:\\KixoAI\\venv\\Scripts\\python.exe ai\\serve.py
POST http://127.0.0.1:8090/predict
  {"trades": [{"ts", "slot", "sol_lamports", "v_sol", "v_tokens", "side", "wallet"}...],
   "creator": "...", "launchpad": "pump.fun", "card": {"meta": {...}, "dev_report": {...}}}
-> {"dump": 0.12, "pump": 0.31, "trades": 57}
POST http://127.0.0.1:8090/market
  {"market": {a Discover market row}, "series": [[unix_s, price], ...the last 30 minutes]}
-> {"up10": .., "up20": .., "down10": .., "down20": .., "green": ..}   (next hour, train_market.py)
POST http://127.0.0.1:8090/checkpoint
  {"ck": 900, "trades": [...the coin's trades so far...], "creator", "launchpad", "card"}
-> {"win": 0.31, "crash": 0.08, "line": 0.27, "proven": false}   (train_checkpoint.py)
POST http://127.0.0.1:8090/scalp
  {"trades": [{"ts", "sol", "mc_sol", "is_buy", "wallet", "dev", "sniper", "bundler"}...the last 2 minutes],
   "age_s": 340, "peak_mc": 81.2, "first_mc": 28.0}
-> {"scalp_win": .., "up10_1m": .., "up20_2m": .., "up50_5m": .., "down15_2m": .., "line": .., "proven": ..}
GET  /health -> the models in use and their test results.
Listens on 127.0.0.1 only, so nothing outside this PC can reach it.
"""

import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import lightgbm as lgb
import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))
from features import WINDOW, WalletBook, checkpoint_features, features, model_columns, prepare  # noqa: E402
import numpy as np  # noqa: E402
from train_market import FEATURES as MARKET_FEATURES, TARGETS as MARKET_TARGETS, market_features, series_features  # noqa: E402

MODELS = os.environ.get("KIXO_AI", "E:/KixoAI/models")
PORT = int(os.environ.get("KIXO_AI_PORT", "8090"))
MAX_BODY = 4 << 20

boosters = {}
report = {}
book = WalletBook()
loaded_at = 0.0
checked_at = 0.0
lock = threading.Lock()


def load_models():
    """Loads the latest models, and again whenever train_rug.py writes new ones, so a
    retrain needs no restart. A half-written file keeps the models already loaded."""
    global boosters, report, loaded_at, book
    try:
        stamp = max(os.path.getmtime(f"{MODELS}/{t}_latest.txt") for t in ("dump", "pump"))
        if stamp <= loaded_at or time.time() - stamp < 10:
            return
        fresh = {t: lgb.Booster(model_file=f"{MODELS}/{t}_latest.txt") for t in ("dump", "pump")}
        try:
            rep = json.load(open(f"{MODELS}/report_latest.json"))
        except (OSError, ValueError):
            rep = {}
        boosters, report, loaded_at = fresh, rep, stamp
        book = WalletBook.load(f"{MODELS}/wallet_book.json")
        print(f"models loaded (trained {rep.get('trained', '?')})", flush=True)
    except Exception as e:  # keep serving the old models
        print(f"model reload skipped: {e}", flush=True)


# The early read: the same crash / 2x models trained on a coin's first 30 seconds
# (train_rug.py with KIXO_WINDOW=30), each with its own wallet record. The 2-minute
# score replaces it once the coin is two minutes old.
EARLY = 30
early_boosters = {}
early_report = {}
early_book = WalletBook()
early_loaded_at = 0.0


def load_early_models():
    global early_boosters, early_report, early_book, early_loaded_at
    try:
        files = [f"{MODELS}/early{EARLY}_{t}_latest.txt" for t in ("dump", "pump")]
        if not all(os.path.exists(f) for f in files):
            return
        stamp = max(os.path.getmtime(f) for f in files)
        if stamp <= early_loaded_at or time.time() - stamp < 10:
            return
        fresh = {t: lgb.Booster(model_file=f) for t, f in zip(("dump", "pump"), files)}
        try:
            rep = json.load(open(f"{MODELS}/early{EARLY}_report_latest.json"))
        except (OSError, ValueError):
            rep = {}
        early_boosters, early_report, early_loaded_at = fresh, rep, stamp
        early_book = WalletBook.load(f"{MODELS}/early{EARLY}_wallet_book.json")
        print(f"early ({EARLY}s) models loaded (trained {rep.get('trained', '?')})", flush=True)
    except Exception as e:  # keep serving the old ones
        print(f"early model reload skipped: {e}", flush=True)


def predict_early(body):
    t = pd.DataFrame(body.get("trades") or [])
    if t.empty:
        return None
    t = prepare(t)
    if t.empty:
        return None
    early = t[t.ts <= t.ts.iloc[0] + EARLY]
    f = features(early, body.get("creator"), body.get("launchpad") or "", body.get("card"), early_book)
    if f is None:
        return None
    x = pd.DataFrame([f])
    out = {k: round(float(b.predict(x[model_columns(b)])[0]), 4) for k, b in early_boosters.items()}
    out["trades"] = int(len(early))
    out["window_s"] = EARLY
    return out


market_boosters = {}
market_report = {}
market_loaded_at = 0.0


def load_market_models():
    """The established-coin models (train_market.py), reloaded when retrained. Optional:
    without them /market answers 503 and the rest keeps working."""
    global market_boosters, market_report, market_loaded_at
    try:
        stamp = max(os.path.getmtime(f"{MODELS}/market_{t}_latest.txt") for t in MARKET_TARGETS)
        if stamp <= market_loaded_at or time.time() - stamp < 10:
            return
        fresh = {t: lgb.Booster(model_file=f"{MODELS}/market_{t}_latest.txt") for t in MARKET_TARGETS}
        try:
            rep_ = json.load(open(f"{MODELS}/market_report_latest.json"))
        except (OSError, ValueError):
            rep_ = {}
        market_boosters, market_report, market_loaded_at = fresh, rep_, stamp
        print(f"market models loaded (trained {rep_.get('trained', '?')})", flush=True)
    except Exception as e:
        print(f"market models not loaded: {e}", flush=True)


def predict_market(body):
    """Next-hour chances for an established coin from its market row and its last 30
    minutes of prices, built with the same code as training."""
    m = body.get("market") or {}
    pts = sorted((int(t), float(p)) for t, p in (body.get("series") or []) if p and p > 0)
    if not m or not m.get("price_usd"):
        return None
    now = pts[-1][0] if pts else 0
    pts.append((now + 1, float(m["price_usd"])))
    # Training used one price a minute: keep the newest point per minute.
    per_min = {}
    for t, p in pts:
        per_min[t // 60] = (t, p)
    ts = np.array([v[0] for v in sorted(per_min.values())], dtype=np.int64)
    ps = np.array([v[1] for v in sorted(per_min.values())], dtype=np.float64)
    f = {**market_features(m), **series_features(ts, ps, len(ts) - 1)}
    x = np.array([[f[k] for k in MARKET_FEATURES]])
    out = {k: round(float(b.predict(x)[0]), 4) for k, b in market_boosters.items()}
    # The next minute and 10 minutes (train_market_short.py), when trained.
    out.update({k: round(float(b.predict(x)[0]), 4) for k, b in market_short_boosters.items()})
    # Which comes first, a rise or a drop (train_market_first.py), for each horizon that
    # proved itself: first_up_1h, first_down_1h, ...
    if market_first_boosters:
        from train_market_first import flow_features

        xf = pd.DataFrame([{**f, **flow_features(ts, ps, len(ts) - 1)}])
        out.update({k: round(float(b.predict(xf[model_columns(b)])[0]), 4) for k, b in market_first_boosters.items()})
    if any(k == "market" for k, _ in range_models):
        from train_market_first import flow_features as _ff

        out.update(range_read("market", pd.DataFrame([{**f, **_ff(ts, ps, len(ts) - 1)}])))
    return out


market_first_boosters = {}
market_first_loaded_at = 0.0

# The range read (train_range.py): per kind ("launch", "market") and window, the chance it
# ends higher, the likely change and range, and how often such calls were right in the test.
range_models = {}
range_loaded_at = 0.0


def load_range_models():
    global range_models, range_loaded_at
    try:
        import glob as _glob

        files = sorted(_glob.glob(f"{MODELS}/range_*_latest.txt"))
        if not files:
            return
        stamp = max(os.path.getmtime(f) for f in files)
        if stamp <= range_loaded_at or time.time() - stamp < 10:
            return
        fresh = {}
        for f in files:
            kind, h, part = os.path.basename(f)[len("range_"):-len("_latest.txt")].split("_")
            fresh.setdefault((kind, h), {"models": {}, "record": None})["models"][part] = lgb.Booster(model_file=f)
        for (kind, h), v in fresh.items():
            try:
                v["record"] = json.load(open(f"{MODELS}/range_{kind}_{h}_record.json"))
            except (OSError, ValueError):
                pass
        range_models, range_loaded_at = fresh, stamp
        print(f"range models loaded ({', '.join(f'{k}/{h}' for k, h in fresh)})", flush=True)
    except Exception as e:
        print(f"range models not loaded: {e}", flush=True)


def range_read(kind, x):
    """{"range_10m": {"up": .62, "q20": .97, "q50": 1.04, "q80": 1.12, "right": .66}, ...}"""
    out = {}
    for (k, h), v in range_models.items():
        ms = v["models"]
        if k != kind or not all(p in ms for p in ("up", "q20", "q50", "q80")):
            continue
        r = {p: float(ms[p].predict(x[model_columns(ms[p])])[0]) for p in ("up", "q20", "q50", "q80")}
        for q in ("q20", "q50", "q80"):
            r[q] = round(float(np.exp(r[q])), 4)
        lo, mid, hi = sorted((r["q20"], r["q50"], r["q80"]))
        r.update({"q20": lo, "q50": mid, "q80": hi, "up": round(r["up"], 4)})
        conf = max(r["up"], 1 - r["up"])
        for b in (v["record"] or {}).get("by_confidence", []):
            a, z = (float(t) / 100 for t in b["said"].rstrip("%").split("-"))
            if a <= conf < (z if z < 1 else 1.01):
                r["right"] = round(b["right"], 4)
                r["calls"] = b["calls"]
        out[f"range_{h}"] = r
    return out


def load_market_first_models():
    """Rise-or-drop-first models for established coins, only the proven horizons."""
    global market_first_boosters, market_first_loaded_at
    try:
        import glob as _glob

        files = sorted(_glob.glob(f"{MODELS}/market_first_*_latest.txt"))
        if not files:
            return
        stamp = max(os.path.getmtime(f) for f in files)
        if stamp <= market_first_loaded_at or time.time() - stamp < 10:
            return
        # market_first_up_1h_latest.txt -> first_up_1h
        market_first_boosters = {os.path.basename(f)[len("market_"):-len("_latest.txt")]: lgb.Booster(model_file=f) for f in files}
        market_first_loaded_at = stamp
        print(f"market first-move models loaded ({', '.join(market_first_boosters)})", flush=True)
    except Exception as e:
        print(f"market first-move models not loaded: {e}", flush=True)


market_short_boosters = {}
market_short_loaded_at = 0.0


def load_market_short_models():
    """The established-coin next-minute and 10-minute models, when they exist."""
    global market_short_boosters, market_short_loaded_at
    try:
        from train_market_short import SHORT_TARGETS

        have = [t for t in SHORT_TARGETS if os.path.exists(f"{MODELS}/market_{t}_latest.txt")]
        if not have:
            return
        stamp = max(os.path.getmtime(f"{MODELS}/market_{t}_latest.txt") for t in have)
        if stamp <= market_short_loaded_at or time.time() - stamp < 10:
            return
        market_short_boosters = {t: lgb.Booster(model_file=f"{MODELS}/market_{t}_latest.txt") for t in have}
        market_short_loaded_at = stamp
        print(f"market short models loaded ({', '.join(have)})", flush=True)
    except Exception as e:
        print(f"market short models not loaded: {e}", flush=True)


ck_boosters = {}
ck_report = {}
ck_loaded_at = 0.0


def load_ck_models():
    """The checkpoint models (train_checkpoint.py), reloaded when retrained. Optional:
    without them /checkpoint answers 503 and the rest keeps working."""
    global ck_boosters, ck_report, ck_loaded_at
    try:
        stamp = max(os.path.getmtime(f"{MODELS}/ck_{t}_latest.txt") for t in ("win", "crash"))
        if stamp <= ck_loaded_at or time.time() - stamp < 10:
            return
        fresh = {t: lgb.Booster(model_file=f"{MODELS}/ck_{t}_latest.txt") for t in ("win", "crash")}
        try:
            rep_ = json.load(open(f"{MODELS}/ck_report_latest.json"))
        except (OSError, ValueError):
            rep_ = {}
        ck_boosters, ck_report, ck_loaded_at = fresh, rep_, stamp
        print(f"checkpoint models loaded (trained {rep_.get('trained', '?')})", flush=True)
    except Exception as e:
        print(f"checkpoint models not loaded: {e}", flush=True)


def ck_summary():
    """What the checkpoint model proved on days it never saw, for the AI page."""
    r = ck_report
    if not r:
        return None
    return {"trained": r.get("trained"), "rule": r.get("rule"), "win": r.get("win"), "crash": r.get("crash"), "pick": r.get("pick"), "every_alive_coin": r.get("every_alive_coin"), "proven": r.get("proven"), "test_coins": r.get("test_coins")}


def predict_checkpoint(body):
    """A coin's second look at `ck` seconds, built with the same code as training."""
    ck = int(body.get("ck") or 0)
    t = pd.DataFrame(body.get("trades") or [])
    if t.empty or ck <= WINDOW:
        return None
    t = prepare(t)
    if t.empty:
        return None
    t = t[t.ts <= t.ts.iloc[0] + ck]
    f = checkpoint_features(t, ck, body.get("creator"), body.get("launchpad") or "", body.get("card"), book)
    if f is None:
        return None
    x = pd.DataFrame([f])
    out = {k: round(float(b.predict(x[model_columns(b)])[0]), 4) for k, b in ck_boosters.items()}
    pick = ck_report.get("pick") or {}
    out.update({"line": pick.get("line"), "proven": bool(ck_report.get("proven")), "holders": f["holders"], "early_still": round(f["early_still"], 3), "top10_held": round(f["top10_held"], 3), "dev_sold_frac": round(f["dev_sold_frac"], 3)})
    return out


scalp_boosters = {}
scalp_report = {}
scalp_loaded_at = 0.0


def load_scalp_models():
    """The next-minutes models (train_scalp.py), reloaded when retrained. Optional."""
    global scalp_boosters, scalp_report, scalp_loaded_at
    try:
        from scalp import TARGETS as SCALP_TARGETS

        # Targets added later have no model until the next training: the others still load.
        have = [t for t in SCALP_TARGETS if os.path.exists(f"{MODELS}/scalp_{t}_latest.txt")]
        stamp = max(os.path.getmtime(f"{MODELS}/scalp_{t}_latest.txt") for t in have)
        if stamp <= scalp_loaded_at or time.time() - stamp < 10:
            return
        fresh = {t: lgb.Booster(model_file=f"{MODELS}/scalp_{t}_latest.txt") for t in have}
        try:
            rep_ = json.load(open(f"{MODELS}/scalp_report_latest.json"))
        except (OSError, ValueError):
            rep_ = {}
        scalp_boosters, scalp_report, scalp_loaded_at = fresh, rep_, stamp
        print(f"scalp models loaded (trained {rep_.get('trained', '?')})", flush=True)
    except Exception as e:
        print(f"scalp models not loaded: {e}", flush=True)


def scalp_summary():
    r = scalp_report
    if not r:
        return None
    return {"trained": r.get("trained"), "rule": r.get("rule"), "pick": r.get("pick"), "proven": r.get("proven"), "every_moment": r.get("every_moment"), "targets": {k: {"auc": v.get("auc"), "base_rate": v.get("base_rate"), "calibration": v.get("calibration")} for k, v in (r.get("targets") or {}).items()}}


def predict_scalp(body):
    """The next 1, 2 and 5 minutes from the live book's last 2 minutes (scalp.py)."""
    from scalp import features as scalp_features

    rows = [t for t in (body.get("trades") or []) if t.get("mc_sol")]
    if len(rows) < 3:
        return None
    rows.sort(key=lambda t: t["ts"])
    ts = np.array([float(t["ts"]) for t in rows])
    mc = np.array([float(t["mc_sol"]) for t in rows])
    sol = np.array([float(t.get("sol") or 0) for t in rows])
    buy = np.array([bool(t.get("is_buy")) for t in rows])
    wallet = np.array([str(t.get("wallet") or "") for t in rows], dtype=object)
    flag = lambda k: np.array([bool(t.get(k)) for t in rows])
    now = float(body.get("now") or ts[-1])
    peak = max(float(body.get("peak_mc") or 0), float(mc.max()))
    first = float(body.get("first_mc") or mc[0])
    f = scalp_features(ts, mc, sol, buy, wallet, flag("dev"), flag("sniper"), flag("bundler"), now, float(body.get("age_s") or 0), float(mc[-1]), peak, first)
    if f is None:
        return None
    x = pd.DataFrame([f])
    out = {k: round(float(b.predict(x[model_columns(b)])[0]), 4) for k, b in scalp_boosters.items()}
    pick = scalp_report.get("pick") or {}
    out.update({"line": pick.get("line"), "proven": bool(scalp_report.get("proven"))})
    out.update(range_read("launch", x))
    return out


def maybe_reload():
    global checked_at
    if time.time() - checked_at > 60:
        with lock:
            checked_at = time.time()
            load_models()
            load_early_models()
            load_market_models()
            load_market_short_models()
            load_market_first_models()
            load_range_models()
            load_ck_models()
            load_scalp_models()


load_models()
load_early_models()
load_market_models()
load_market_short_models()
load_market_first_models()
load_range_models()
load_ck_models()
load_scalp_models()
if not boosters:
    sys.exit(f"no models in {MODELS}: run ai\\train_rug.py first")


def strategy_summary():
    """The Strategy Lab's latest check of the Copy Kixo AI rule (strategy_lab.py), both
    halves of the coins the models never saw together; None before the lab has run."""
    try:
        s = json.load(open(f"{MODELS}/strategy_latest.json"))
        cur = s["current_auto_trade"]
        halves = [h for h in (cur.get("search"), cur.get("test")) if h]
        trades = sum(h["trades"] for h in halves)
        if not trades:
            return None
        return {
            "made": s.get("made"),
            "cost_each_side": s.get("cost_each_side"),
            "trades": trades,
            "win_rate": sum(h["win_rate"] * h["trades"] for h in halves) / trades,
            "avg_return": sum(h["avg"] * h["trades"] for h in halves) / trades,
            "coins": (s.get("coins") or {}).get("unseen"),
        }
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _predict_many(x):
    maybe_reload()
    return {k: b.predict(x[model_columns(b)]) for k, b in boosters.items()}


from backtest import Lab  # noqa: E402

lab = Lab(_predict_many)


def predict(body):
    maybe_reload()
    t = pd.DataFrame(body.get("trades") or [])
    if t.empty:
        return None
    t = prepare(t)
    if t.empty:
        return None
    early = t[t.ts <= t.ts.iloc[0] + WINDOW]
    f = features(early, body.get("creator"), body.get("launchpad") or "", body.get("card"), book)
    if f is None:
        return None
    x = pd.DataFrame([f])
    out = {k: round(float(b.predict(x[model_columns(b)])[0]), 4) for k, b in boosters.items()}
    out["trades"] = int(len(early))
    if "dump" in out:
        s = shield_quote(out["dump"], f)
        if s:
            out["shield"] = s
    return out


# Kixo Shield (shield_test.py): the crash chance read through the calibration the test made
# (shield_price.json, with the design's numbers). The gateway (shield.rs) prices the cover
# from it, adjusted to the last 24 hours of real outcomes. Reloaded when the table changes.
shield_price = None
shield_loaded_at = 0.0


def load_shield_price():
    global shield_price, shield_loaded_at
    path = f"{MODELS}/shield_price.json"
    try:
        stamp = os.path.getmtime(path)
        if stamp > shield_loaded_at:
            shield_price, shield_loaded_at = json.load(open(path)), stamp
    except (OSError, ValueError):
        pass


def shield_quote(dump, f):
    load_shield_price()
    p = shield_price
    if not p:
        return None
    xs, ys = zip(*p["map"])
    out = {k: p[k] for k in ("payout", "trigger", "cap", "load", "min_premium", "look_h", "pause", "adjust_min", "adjust_max")}
    out["chance"] = round(float(np.interp(dump, xs, ys)), 5)
    return out


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/backtest/status":
            return self._send(200, lab.status())
        if self.path == "/market/health":
            return self._send(200, {"ok": bool(market_boosters), "trained": market_report.get("trained"), "targets": market_report.get("targets"), "backtest": market_report.get("backtest")})
        if self.path == "/health":
            self._send(200, {"ok": True, "window_s": WINDOW, "early": {"window_s": EARLY, "trained": early_report.get("trained"), "targets": early_report.get("targets")} if early_boosters else None, "trained": report.get("trained"), "coins": report.get("coins"), "targets": report.get("targets"), "backtest": report.get("backtest"), "strategy": strategy_summary(), "checkpoint": ck_summary(), "scalp": scalp_summary()})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path not in ("/predict", "/predict_early", "/backtest", "/market", "/checkpoint", "/scalp"):
            return self._send(404, {"error": "not found"})
        n = int(self.headers.get("content-length") or 0)
        if n <= 0 or n > MAX_BODY:
            return self._send(400, {"error": "bad body"})
        if self.path == "/predict_early":
            maybe_reload()
            if not early_boosters:
                return self._send(503, {"error": "early models not trained yet"})
            try:
                out = predict_early(json.loads(self.rfile.read(n)))
            except Exception as e:
                return self._send(400, {"error": str(e)[:200]})
            return self._send(200, out) if out else self._send(422, {"error": "not enough trades"})
        if self.path == "/market":
            maybe_reload()
            if not market_boosters:
                return self._send(503, {"error": "market models not trained yet"})
            try:
                out = predict_market(json.loads(self.rfile.read(n)))
            except Exception as e:
                return self._send(400, {"error": str(e)[:200]})
            return self._send(200, out) if out else self._send(422, {"error": "no market data"})
        if self.path == "/scalp":
            maybe_reload()
            if not scalp_boosters:
                return self._send(503, {"error": "scalp models not trained yet"})
            try:
                out = predict_scalp(json.loads(self.rfile.read(n)))
            except Exception as e:
                return self._send(400, {"error": str(e)[:200]})
            return self._send(200, out) if out else self._send(422, {"error": "too few trades"})
        if self.path == "/checkpoint":
            maybe_reload()
            if not ck_boosters:
                return self._send(503, {"error": "checkpoint models not trained yet"})
            try:
                out = predict_checkpoint(json.loads(self.rfile.read(n)))
            except Exception as e:
                return self._send(400, {"error": str(e)[:200]})
            return self._send(200, out) if out else self._send(422, {"error": "quiet or too few trades"})
        if self.path == "/backtest":
            try:
                return self._send(200, lab.run(json.loads(self.rfile.read(n))))
            except Exception as e:
                return self._send(400, {"error": str(e)[:200]})
        try:
            body = json.loads(self.rfile.read(n))
            out = predict(body)
        except Exception as e:  # a bad request must never stop the service
            return self._send(400, {"error": str(e)[:200]})
        if out is None:
            return self._send(422, {"error": "not enough trades"})
        self._send(200, out)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    print(f"Kixo AI on http://127.0.0.1:{PORT} (models from {MODELS})", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
