#!/usr/bin/env bash
# Kixo gateway watchdog on the VPS (systemd service kixo-gw-watchdog, run as root).
# Every 20 seconds it asks the gateway's /health. After 3 failed checks in a row (about a
# minute, so a deploy's restart is never caught) it saves what every gateway thread is
# doing (gdb, when installed) to /var/log/kixo/gw-freeze-<time>.txt and restarts the
# gateway, so the site comes back by itself and the freeze can be traced afterwards.
#
# Install:  sudo bash scripts/vps-gw-watchdog.sh --install
set -u

if [ "${1:-}" = "--install" ]; then
  install -m 755 "$0" /usr/local/bin/kixo-gw-watchdog
  cat > /etc/systemd/system/kixo-gw-watchdog.service <<'UNIT'
[Unit]
Description=Kixo gateway watchdog (restarts a frozen gateway, saves its threads)
After=kixo-gateway.service

[Service]
ExecStart=/usr/local/bin/kixo-gw-watchdog
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
UNIT
  mkdir -p /var/log/kixo
  systemctl daemon-reload
  systemctl enable --now kixo-gw-watchdog
  echo "kixo-gw-watchdog installed and running"
  exit 0
fi

mkdir -p /var/log/kixo
fails=0
while true; do
  sleep 20
  # Only while systemd says it is running: a stopped gateway (deploy, kixo-stop) is left alone.
  if ! systemctl is-active --quiet kixo-gateway; then
    fails=0
    continue
  fi
  if curl -s -o /dev/null -m 8 http://127.0.0.1:8080/health; then
    fails=0
    continue
  fi
  fails=$((fails + 1))
  [ "$fails" -lt 3 ] && continue
  pid=$(systemctl show -p MainPID --value kixo-gateway)
  out="/var/log/kixo/gw-freeze-$(date -u +%Y%m%d-%H%M%S).txt"
  {
    echo "gateway pid $pid frozen at $(date -u)"
    for t in /proc/"$pid"/task/*; do echo "$(basename "$t") $(cat "$t"/comm) syscall $(cut -d' ' -f1 "$t"/syscall)"; done
    if command -v gdb >/dev/null; then
      timeout 90 gdb -p "$pid" -batch -ex "set pagination off" -ex "thread apply all bt" 2>&1
    fi
  } > "$out" 2>&1
  systemctl restart kixo-gateway
  logger -t kixo-gw-watchdog "gateway frozen: threads saved to $out, restarted"
  # Keep the last 20 dumps.
  ls -1t /var/log/kixo/gw-freeze-*.txt 2>/dev/null | tail -n +21 | xargs -r rm -f
  fails=0
  sleep 40
done
