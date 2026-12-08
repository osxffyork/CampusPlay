#!/usr/bin/env bash
# One-time setup of CampusPlay on a fresh Ubuntu 24.04 EC2 instance (t3.micro is enough).
# Run it ON the instance, after cloning the repository into ~/campusplay:
#     bash ~/campusplay/deploy/ec2-setup.sh
# What it does: installs Node 22 + nginx, creates a locked-down service user,
# copies the app to /opt/campusplay, creates /etc/campusplay.env (secrets, chmod 600),
# seeds the database, and starts the app with systemd behind nginx on port 80.
set -euo pipefail

SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR=/opt/campusplay/app
DATA_DIR=/opt/campusplay/data
ENV_FILE=/etc/campusplay.env

echo "==> Adding 1 GB swap (t3.micro has 1 GB RAM; npm install can need more)"
if ! sudo swapon --show | grep -q /swapfile; then
  sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> Installing system packages"
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl git nginx build-essential python3 rsync
if ! command -v node >/dev/null || ! node -v | grep -q '^v2[2-9]'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v

echo "==> Creating service user and folders"
id campusplay >/dev/null 2>&1 || sudo useradd --system --home /opt/campusplay --shell /usr/sbin/nologin campusplay
sudo mkdir -p "$APP_DIR" "$DATA_DIR"
sudo rsync -a --delete --exclude node_modules --exclude .git --exclude data --exclude .env "$SRC_DIR/" "$APP_DIR/"
sudo chown -R campusplay:campusplay /opt/campusplay

echo "==> Installing Node dependencies (production only)"
sudo -u campusplay bash -c "cd $APP_DIR && npm ci --omit=dev --no-audit --no-fund"

if [ ! -f "$ENV_FILE" ]; then
  echo "==> Creating $ENV_FILE (edit it to add your API key!)"
  sudo cp "$APP_DIR/.env.example" "$ENV_FILE"
  sudo sed -i "s|^NODE_ENV=.*|NODE_ENV=production|; s|^DB_FILE=.*|DB_FILE=$DATA_DIR/campusplay.db|; s|^TRUST_PROXY=.*|TRUST_PROXY=true|" "$ENV_FILE"
  # A random demo password unless you set one yourself.
  sudo sed -i "s|^SEED_PASSWORD=.*|SEED_PASSWORD=$(openssl rand -base64 9 | tr -dc 'A-Za-z0-9' | head -c 10)|" "$ENV_FILE"
fi
sudo chown root:campusplay "$ENV_FILE"
sudo chmod 640 "$ENV_FILE"

if [ ! -f "$DATA_DIR/campusplay.db" ]; then
  echo "==> Seeding the database"
  sudo -u campusplay bash -c "set -a; source $ENV_FILE; set +a; cd $APP_DIR && node scripts/seed.js"
fi

echo "==> Installing systemd service and nginx site"
sudo cp "$APP_DIR/deploy/campusplay.service" /etc/systemd/system/campusplay.service
sudo cp "$APP_DIR/deploy/nginx-campusplay.conf" /etc/nginx/sites-available/campusplay
sudo ln -sf /etc/nginx/sites-available/campusplay /etc/nginx/sites-enabled/campusplay
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl daemon-reload
sudo systemctl enable --now campusplay
sudo systemctl restart campusplay nginx

sleep 2
curl -fsS http://127.0.0.1/api/health && echo
PUBLIC_IP=$(curl -fsS -H "X-aws-ec2-metadata-token: $(curl -fsS -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')" http://169.254.169.254/latest/meta-data/public-ipv4 || echo "<your-public-ip>")
echo
echo "✅ CampusPlay is running:  http://$PUBLIC_IP/"
echo "   Demo password: $(sudo grep '^SEED_PASSWORD=' $ENV_FILE | cut -d= -f2)"
echo "   Next: sudo nano $ENV_FILE   (add LLM_API_KEY), then: sudo systemctl restart campusplay"
