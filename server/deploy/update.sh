#!/usr/bin/env bash
# Actualiza la API: respalda la base, trae la última versión (git pull), instala dependencias y reinicia.
#   cd /home/hyrule/hyrule/webpages/LYT_Eventos/server && sudo bash deploy/update.sh
set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="${SUDO_USER:-$(stat -c %U "$APP_DIR")}"
cd "$APP_DIR"

echo "==> Revisando datos y configuración"
if [[ ! -f .env ]]; then echo "✘ Falta server/.env. Cópialo de .env.example y pon FRONTEND_ORIGINS. Abortando."; exit 1; fi
if [[ -f data/lyt.db ]]; then
  echo "==> Respaldo de la base de datos (copia directa, no necesita dependencias)"
  mkdir -p data/backups
  STAMP="$(date +%Y-%m-%dT%H-%M-%S)"
  systemctl stop lyt-eventos 2>/dev/null || true
  for f in data/lyt.db data/lyt.db-wal data/lyt.db-shm; do [[ -f "$f" ]] && cp -p "$f" "data/backups/pre-update-$STAMP-$(basename "$f")"; done
  chown -R "$APP_USER:$APP_USER" data/backups && chmod 600 data/backups/pre-update-* 2>/dev/null || true
  echo "    Guardado en data/backups/pre-update-$STAMP-*"
else
  echo "⚠ No existe data/lyt.db (instalación nueva o se borró la carpeta data/). Se creará una base vacía."
fi

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "==> git pull"
  sudo -u "$APP_USER" git pull --ff-only
fi

echo "==> Instalando dependencias"
sudo -u "$APP_USER" npm ci --omit=dev --no-audit --no-fund

chmod -R go-w "$APP_DIR"
mkdir -p data && chown -R "$APP_USER:$APP_USER" data && chmod 700 data
echo "==> Reiniciando"
systemctl restart lyt-eventos
sleep 3
systemctl --no-pager --lines=8 status lyt-eventos || true
curl -s http://127.0.0.1:3080/api/health && echo " ← API respondiendo"
