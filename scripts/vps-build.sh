#!/usr/bin/env bash
# Runs on the VPS (called by vps-deploy.sh after the code arrives in /opt/kixo/src): builds
# the gateway and the website, installs the three services and restarts them.
#   kixo-gateway  the gateway (API, live feed, demo engine, alerts...) on 127.0.0.1:8080
#   kixo-ai       Kixo AI (ai/serve.py) on 127.0.0.1:8090
#   kixo-web      the website (demo.kixo.trade build) on 127.0.0.1:3103
# Secrets come from /etc/kixo/gateway.env and /etc/kixo/web.env (sent by vps-deploy.sh).
# Real money stays off: the switches live in /opt/kixo/run/data/features.json.
set -euo pipefail
SRC=/opt/kixo/src
export PATH="$HOME/.cargo/bin:$PATH"
cd "$SRC"

echo "== gateway"
CARGO_BUILD_JOBS=2 cargo build --release -p monexa-gateway 2>&1 | grep -E "^(error|warning: unused)|Finished" || true
test -x target/release/monexa-gateway
install -m 755 target/release/monexa-gateway /opt/kixo/bin/monexa-gateway.new

echo "== website"
cd "$SRC/apps/web"
pnpm install --frozen-lockfile --silent
# TradingView's Advanced Charts: licensed to Kixo, never in git, kept on the server
# (vps-deploy.sh --vendor) and served by the website from public/charting_library.
if [ -d /opt/kixo/vendor/charting_library ]; then
  rm -rf public/charting_library
  cp -r /opt/kixo/vendor/charting_library public/charting_library
fi
# Files the running site wrote (as kixo) under .next would stop the build from replacing them.
[ -d .next ] && sudo chown -R "$(id -un)" .next
# The env file is readable by root and kixo only.
set -a
source <(sudo cat /etc/kixo/web.env)
set +a
NODE_OPTIONS=--max-old-space-size=2048 pnpm build 2>&1 | grep -E "Compiled|rror" | head -5
test -f .next/BUILD_ID
# The site runs as kixo and writes its image cache and refreshed pages (route-cache) here;
# the next build (as this user) too.
mkdir -p .next/cache .next/server/route-cache
sudo chmod -R a+rwX .next/cache .next/server
cd "$SRC"

echo "== services"
sudo tee /etc/systemd/system/kixo-gateway.service >/dev/null <<'UNIT'
[Unit]
Description=Kixo gateway
After=network-online.target kixo-ai.service
Wants=network-online.target

[Service]
User=kixo
WorkingDirectory=/opt/kixo/run
EnvironmentFile=/etc/kixo/gateway.env
Environment=RUST_LOG=info
ExecStart=/opt/kixo/bin/monexa-gateway
Restart=always
RestartSec=3
LimitNOFILE=65536
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT

sudo tee /etc/systemd/system/kixo-ai.service >/dev/null <<'UNIT'
[Unit]
Description=Kixo AI
After=network.target

[Service]
User=kixo
WorkingDirectory=/opt/kixo/src
Environment=KIXO_AI=/opt/kixo/models KIXO_AI_PORT=8090 KIXO_DATA=/opt/kixo/collect/live
ExecStart=/opt/kixo/venv/bin/python -u ai/serve.py
Restart=always
RestartSec=5
# Lower CPU and disk priority: its half-hourly sniper-test reload must not slow the
# website and gateway on this 2-core server.
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT

sudo tee /etc/systemd/system/kixo-web.service >/dev/null <<'UNIT'
[Unit]
Description=Kixo website (demo.kixo.trade)
After=network.target kixo-gateway.service

[Service]
User=kixo
WorkingDirectory=/opt/kixo/src/apps/web
EnvironmentFile=/etc/kixo/web.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -p 3103 -H 127.0.0.1
Restart=always
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable -q kixo-ai kixo-gateway kixo-web
sudo systemctl stop kixo-gateway || true
mv /opt/kixo/bin/monexa-gateway.new /opt/kixo/bin/monexa-gateway
sudo systemctl restart kixo-ai
sudo systemctl start kixo-gateway
sudo systemctl restart kixo-web

echo "== health"
for i in $(seq 1 40); do curl -fsS -o /dev/null http://127.0.0.1:8080/health && break; sleep 3; done
echo "gateway: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/health)"
for i in $(seq 1 20); do curl -fsS -o /dev/null http://127.0.0.1:3103/ && break; sleep 3; done
echo "website: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3103/)"
echo "ai: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8090/health)"
