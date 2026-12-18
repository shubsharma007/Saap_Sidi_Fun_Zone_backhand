#!/usr/bin/env bash
# Gen Z Games server setup for an Ubuntu VM (Oracle Cloud or any VPS).
# Run:  curl -fsSL https://raw.githubusercontent.com/shubsharma007/Saap_Sidi_Fun_Zone_backhand/main/setup-oracle.sh | sudo bash
# Run it again any time to update the server to the latest code on GitHub.
set -euo pipefail

REPO="https://github.com/shubsharma007/Saap_Sidi_Fun_Zone_backhand.git"
DIR="/opt/genz-server"
PORT=3000

echo "==> 1/6 System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent

echo "==> 2/6 Node.js 20"
if ! command -v node >/dev/null || [ "$(node -v | cut -c2- | cut -d. -f1)" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "==> 3/6 Server code"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch -q origin && git -C "$DIR" reset -q --hard origin/main
else
  git clone -q "$REPO" "$DIR"
fi
cd "$DIR" && npm install --omit=dev --no-audit --no-fund

echo "==> 4/6 Auto start service"
cat > /etc/systemd/system/genz-server.service <<UNIT
[Unit]
Description=Gen Z Games online server
After=network.target

[Service]
WorkingDirectory=$DIR
Environment=PORT=$PORT
ExecStart=/usr/bin/node index.js
Restart=always
RestartSec=3
User=nobody

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable genz-server >/dev/null
systemctl restart genz-server

echo "==> 5/6 Open ports 80 and 443 (Oracle images block them by default)"
for p in 80 443; do
  iptables -C INPUT -p tcp --dport $p -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport $p -j ACCEPT
done
netfilter-persistent save >/dev/null 2>&1 || true

echo "==> 6/6 HTTPS with Caddy (free certificate)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi
IP=$(curl -fsS https://api.ipify.org)
HOST="$(echo "$IP" | tr . -).sslip.io"
cat > /etc/caddy/Caddyfile <<CADDY
$HOST {
  reverse_proxy localhost:$PORT
}
CADDY
systemctl restart caddy

sleep 8
echo
echo "============================================================"
echo " DONE. Server address:  https://$HOST"
echo " Check it:              https://$HOST/status"
echo " Send this address to Claude."
echo "============================================================"
