#!/usr/bin/env bash
# Deploy the latest code: run on the EC2 instance after `git pull` in ~/campusplay.
#     cd ~/campusplay && git pull && bash deploy/update.sh
# The database (/opt/campusplay/data) and secrets (/etc/campusplay.env) are kept.
set -euo pipefail
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR=/opt/campusplay/app
sudo rsync -a --delete --exclude node_modules --exclude .git --exclude data --exclude .env "$SRC_DIR/" "$APP_DIR/"
sudo chown -R campusplay:campusplay /opt/campusplay
sudo -u campusplay bash -c "cd $APP_DIR && npm ci --omit=dev --no-audit --no-fund"
sudo systemctl restart campusplay
sleep 2
curl -fsS http://127.0.0.1/api/health && echo && echo "✅ Updated."
