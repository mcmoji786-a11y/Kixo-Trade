#!/usr/bin/env bash
# Kixo on the VPS (the one that serves the waitlist), set up once: swap for building, the
# build tools and Rust, the folders the services use, and the Python environment of the AI
# service. Safe to run again. The services themselves are installed by vps-deploy.sh.
#
#   /opt/kixo/src      the code, sent from the founder's PC (git archive)
#   /opt/kixo/bin      the built gateway
#   /opt/kixo/run      the gateway's working folder (data/ lives here)
#   /opt/kixo/models   the AI models (trained on the PC, sent here)
#   /opt/kixo/venv     the AI service's Python
#   /opt/kixo/collect  what the collector saves
#   /etc/kixo/*.env    secrets (never in the code)
set -euo pipefail

if ! swapon --show | grep -q .; then
  echo "== swap: 4 GB"
  sudo fallocate -l 4G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "== packages"
sudo DEBIAN_FRONTEND=noninteractive apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq build-essential pkg-config python3-venv rsync curl >/dev/null

if ! command -v cargo >/dev/null 2>&1 && [ ! -x "$HOME/.cargo/bin/cargo" ]; then
  echo "== rust"
  curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable
fi

echo "== folders"
sudo mkdir -p /opt/kixo/src /opt/kixo/bin /opt/kixo/run/data /opt/kixo/models /opt/kixo/collect /opt/kixo/logs /etc/kixo
sudo chown -R "$USER":"$USER" /opt/kixo/src /opt/kixo/bin
sudo chown -R kixo:kixo /opt/kixo/run /opt/kixo/models /opt/kixo/collect /opt/kixo/logs

if [ ! -x /opt/kixo/venv/bin/python ]; then
  echo "== python for the AI service"
  sudo python3 -m venv /opt/kixo/venv
fi
sudo /opt/kixo/venv/bin/pip install -q --upgrade pip
sudo /opt/kixo/venv/bin/pip install -q "lightgbm==4.7.0" numpy pandas pyarrow scikit-learn scipy

echo "== done"
free -h
swapon --show
