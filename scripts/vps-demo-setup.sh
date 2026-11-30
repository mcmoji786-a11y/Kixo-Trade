#!/usr/bin/env bash
# Kixo public demo on the VPS: nginx on 127.0.0.1:3190 serves demo.kixo.trade from the
# services on this VPS (vps-build.sh: the website on :3103, the gateway on :8080), and sends
# kixo.trade/demo there. (Until 2026-11-30 an SSH tunnel brought them from the PC.) The Cloudflare Tunnel routes demo.kixo.trade and kixo.trade/demo to
# nginx; everything else stays as it was (the waitlist on :3100).
set -euo pipefail

sudo tee /etc/nginx/sites-available/kixo-demo >/dev/null <<'NGX'
map $http_upgrade $connection_upgrade { default upgrade; '' close; }

server {
    listen 127.0.0.1:3190;
    server_name demo.kixo.trade;
    client_max_body_size 5m;

    # The gateway (API and live sockets), without the /gw prefix.
    location /gw/ {
        proxy_pass http://127.0.0.1:8080/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header X-Forwarded-Proto https;
        # The visitor's real address, from Cloudflare (nginx only listens locally, behind
        # the tunnel, so the header cannot be faked); the gateway reads it with TRUST_PROXY=1.
        proxy_set_header X-Forwarded-For $http_cf_connecting_ip;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }
    location / {
        proxy_pass http://127.0.0.1:3103;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 120s;
        # While the website restarts (a deploy, a few seconds), a short page that reloads
        # by itself instead of Cloudflare's "Bad gateway".
        proxy_intercept_errors on;
        error_page 502 503 504 = @updating;
    }
    location @updating {
        default_type text/html;
        add_header Cache-Control "no-store" always;
        add_header Retry-After "3" always;
        return 503 '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="3"><title>Kixo is updating</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0a0a;color:#e6e6e6;font:15px/1.5 system-ui,sans-serif}main{text-align:center;padding:24px}p{margin:6px 0;color:#9a9a9a}b{color:#10b981;font-weight:500}</style></head><body><main><b>Kixo</b><h1 style="font-size:18px;font-weight:500;margin:12px 0 4px">Updating, back in a few seconds</h1><p>This page reloads by itself</p></main></body></html>';
    }
}

# kixo.trade/demo: the demo lives on its own address.
server {
    listen 127.0.0.1:3190;
    server_name kixo.trade www.kixo.trade;
    location / {
        return 302 https://demo.kixo.trade/discover;
    }
}
NGX
sudo ln -sf /etc/nginx/sites-available/kixo-demo /etc/nginx/sites-enabled/kixo-demo
sudo nginx -t
sudo systemctl enable nginx >/dev/null 2>&1; sudo systemctl restart nginx

# Cloudflare Tunnel: the demo before the waitlist's catch-all rules.
CFG=/etc/cloudflared/config.yml
sudo cp "$CFG" "$CFG.bak-$(date +%Y%m%d%H%M%S)"
TUNNEL=$(sudo awk '/^tunnel:/{print $2}' "$CFG")
CREDS=$(sudo awk '/^credentials-file:/{print $2}' "$CFG")
sudo tee "$CFG" >/dev/null <<YML
tunnel: $TUNNEL
credentials-file: $CREDS
ingress:
  - hostname: demo.kixo.trade
    service: http://127.0.0.1:3190
  - hostname: kixo.trade
    path: ^/demo(/.*)?$
    service: http://127.0.0.1:3190
  - hostname: kixo.trade
    service: http://127.0.0.1:3100
  - hostname: www.kixo.trade
    service: http://127.0.0.1:3100
  - service: http_status:404
YML
sudo cloudflared tunnel ingress validate --config "$CFG"
cloudflared tunnel route dns kixo-waitlist demo.kixo.trade || true
sudo systemctl restart cloudflared
sleep 6
systemctl is-active cloudflared
