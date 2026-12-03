#!/usr/bin/env bash
# Sends Kixo to the VPS and runs it there (demo.kixo.trade). Run from the repo on the PC
# (Git Bash):
#
#   bash scripts/vps-deploy.sh            # code: build and restart (every change, after commit)
#   bash scripts/vps-deploy.sh --env      # also rewrite /etc/kixo/*.env from the PC's .env files
#   bash scripts/vps-deploy.sh --data     # also send data/ (first time only: the server keeps its own)
#   bash scripts/vps-deploy.sh --models   # also send the AI models (after training on the PC)
#   bash scripts/vps-deploy.sh --models --no-code   # only the models (the nightly training)
#   bash scripts/vps-deploy.sh --vendor   # also send TradingView's Advanced Charts (licensed,
#                                         # never in git): once, and after a new library version
#
# Only committed code is sent (git archive HEAD). Secrets travel over SSH into root-owned
# files readable by the kixo user only; nothing is printed. Real money stays off on the
# server: its switches come from data/features.json, and --data forces them off.
set -euo pipefail
SERVER=administrator@209.209.40.179
PORT=10059
SSH="ssh -o BatchMode=yes -p $PORT $SERVER"
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
MODELS_DIR=${KIXO_MODELS:-/e/KixoAI/models}
VENDOR_TV=${KIXO_TV_LIBRARY:-/e/KixoData/vendor/charting_library/charting_library}
PY=${PYTHON:-python}

ENV=0 DATA=0 MODELS=0 VENDOR=0 CODE=1
for a in "$@"; do
  case "$a" in
    --env) ENV=1 ;;
    --data) DATA=1 ;;
    --models) MODELS=1 ;;
    --vendor) VENDOR=1 ;;
    --no-code) CODE=0 ;;
    *) echo "unknown option $a" && exit 1 ;;
  esac
done

git diff --quiet HEAD -- . || echo "note: uncommitted changes are not sent (only $(git rev-parse --short HEAD))"

if [ "$ENV" = 1 ]; then
  echo "== secrets"
  TMP=$(mktemp -d)
  "$PY" -I - "$ROOT" "$TMP" <<'PY'
import os, secrets, sys
root, out = sys.argv[1], sys.argv[2]
def read(p):
    d = {}
    for l in open(p, encoding="utf8").read().splitlines():
        if "=" in l and not l.lstrip().startswith("#"):
            k, v = l.split("=", 1)
            d[k.strip()] = v.strip()
    return d
g = read(os.path.join(root, ".env"))
# The server's own paths and role; the rest (keys, Supabase, RPC) as on the PC.
g.update({"COLLECT_DIR": "/opt/kixo/collect", "AI_URL": "http://127.0.0.1:8090", "KIXO_BRAIN": "off", "KIXO_ROLE": "primary"})
for k in ("LAN_TESTING", "KIXO_MOCK_STREAMS", "VOICE_URL"):
    g.pop(k, None)
w = read(os.path.join(root, "apps", "web", ".env.local"))
w = {k: v for k, v in w.items() if k.startswith("NEXT_PUBLIC_SUPABASE")}
w.update({
    "NEXT_PUBLIC_GATEWAY_URL": "https://demo.kixo.trade/gw",
    "NEXT_PUBLIC_SITE_URL": "https://demo.kixo.trade",
    "NEXT_PUBLIC_NOINDEX": "1",
    # The demo site has no admin page: a random address nobody knows.
    "ADMIN_PATH": "x" + secrets.token_hex(16),
})
for name, d in (("gateway.env", g), ("web.env", w)):
    with open(os.path.join(out, name), "w", encoding="utf8", newline="\n") as f:
        f.write("".join(f"{k}={v}\n" for k, v in d.items()))
PY
  scp -q -P "$PORT" "$TMP/gateway.env" "$TMP/web.env" "$SERVER:/tmp/"
  rm -rf "$TMP"
  $SSH 'sudo install -o root -g kixo -m 640 /tmp/gateway.env /etc/kixo/gateway.env && sudo install -o root -g kixo -m 640 /tmp/web.env /etc/kixo/web.env && shred -u /tmp/gateway.env /tmp/web.env'
fi

if [ "$DATA" = 1 ]; then
  echo "== data (first copy)"
  tar -C "$ROOT" -czf - data | $SSH 'sudo tar -xzf - -C /opt/kixo/run && sudo chown -R kixo:kixo /opt/kixo/run/data && sudo chmod 600 /opt/kixo/run/data/secrets.json 2>/dev/null || true'
  # Real money off on the server, whatever the PC had.
  $SSH 'sudo /opt/kixo/venv/bin/python - <<"PY"
import json
p = "/opt/kixo/run/data/features.json"
f = json.load(open(p))
for k in ("real_trading", "wallet_deposits", "card_deposits", "kixo_wallet", "auto_wallet", "kixo_sender"):
    f[k] = False
json.dump(f, open(p, "w"))
PY
sudo chown kixo:kixo /opt/kixo/run/data/features.json'
fi

if [ "$MODELS" = 1 ]; then
  echo "== AI models"
  tar -C "$MODELS_DIR" -czf - --exclude='*_2026*' --exclude='backup*' . | $SSH 'sudo tar -xzf - -C /opt/kixo/models && sudo chown -R kixo:kixo /opt/kixo/models'
fi

if [ "$VENDOR" = 1 ]; then
  echo "== TradingView library"
  [ -f "$VENDOR_TV/charting_library.standalone.js" ] || { echo "no library at $VENDOR_TV"; exit 1; }
  tar -C "$VENDOR_TV" -czf - . | $SSH 'sudo rm -rf /opt/kixo/vendor/charting_library.new && sudo mkdir -p /opt/kixo/vendor/charting_library.new && sudo tar -xzf - -C /opt/kixo/vendor/charting_library.new && sudo rm -rf /opt/kixo/vendor/charting_library && sudo mv /opt/kixo/vendor/charting_library.new /opt/kixo/vendor/charting_library && sudo chmod -R a+rX /opt/kixo/vendor'
fi

[ "$CODE" = 1 ] || exit 0
echo "== code $(git rev-parse --short HEAD)"
git archive --format=tar HEAD | $SSH 'rm -rf ~/kixo-src.new && mkdir -p ~/kixo-src.new && tar -xf - -C ~/kixo-src.new && rsync -a --delete --exclude target --exclude node_modules --exclude .next ~/kixo-src.new/ /opt/kixo/src/ && rm -rf ~/kixo-src.new'
# The build runs on its own on the VPS (a dropped SSH connection must not stop it halfway);
# this waits for it and shows its log.
$SSH 'nohup bash /opt/kixo/src/scripts/vps-build.sh > ~/kixo-build.log 2>&1 < /dev/null & echo $! > ~/kixo-build.pid'
echo "building on the VPS (log: ~/kixo-build.log)"
until $SSH -o ConnectTimeout=20 'kill -0 $(cat ~/kixo-build.pid) 2>/dev/null' 2>/dev/null; [ $? -eq 1 ]; do sleep 20; done
$SSH 'cat ~/kixo-build.log'
$SSH 'grep -q "^gateway: 200" ~/kixo-build.log'
