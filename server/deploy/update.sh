#!/usr/bin/env bash
# Trae la última versión del repo (git pull), respalda la base, actualiza dependencias y reinicia la API.
#   cd /home/hyrule/hyrule/webpages/LYT_Eventos/server && sudo bash deploy/update.sh
set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="${SUDO_USER:-$(stat -c %U "$APP_DIR")}"
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && node src/scripts/backup.js"
if git -C "$APP_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then sudo -u "$APP_USER" git -C "$APP_DIR" pull --ff-only; fi
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && npm ci --omit=dev --no-audit --no-fund"
chmod -R go-w "$APP_DIR"
systemctl restart lyt-eventos
sleep 2 && systemctl --no-pager --lines=5 status lyt-eventos
