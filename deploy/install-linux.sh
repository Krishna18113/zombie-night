#!/usr/bin/env bash
set -euo pipefail

if (( EUID != 0 )); then
  echo 'Run this setup step as root on a dedicated Ubuntu VM.' >&2
  exit 1
fi
# Install a checksum-verified official Node release separately before running.
/usr/local/bin/node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 18)) process.exit(1)'
apt-get update
apt-get install -y docker.io git sqlite3 ca-certificates
id graveyard >/dev/null 2>&1 || useradd --system --home-dir /var/lib/graveyard-shift --shell /usr/sbin/nologin graveyard
usermod -aG docker graveyard
install -d -m 0750 -o graveyard -g graveyard /var/lib/graveyard-shift
install -d -m 0750 /etc/graveyard-shift
install -m 0644 deploy/graveyard-shift.service /etc/systemd/system/graveyard-shift.service
if [[ ! -e /etc/graveyard-shift/shift.env ]]; then
  install -m 0600 deploy/shift.env.example /etc/graveyard-shift/shift.env
fi
systemctl daemon-reload
# Deliberately does not start or enable the shift.
