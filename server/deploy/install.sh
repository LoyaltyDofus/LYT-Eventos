#!/usr/bin/env bash
# Instalador de la API de LYT Eventos para Ubuntu. Ejecútalo desde la carpeta server/ del repo,
# pasando la URL de tu GitHub Pages (solo el origen, sin /nombre-del-repo):
#   cd /home/hyrule/hyrule/webpages/LYT_Eventos/server && sudo bash deploy/install.sh https://TU-USUARIO.github.io
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="${SUDO_USER:-$(stat -c %U "$APP_DIR")}"
SERVICE=lyt-eventos
FRONTEND_ORIGIN="${1:-}"

if [[ $EUID -ne 0 ]]; then echo "Ejecuta con sudo: sudo bash deploy/install.sh"; exit 1; fi
echo "==> Carpeta: $APP_DIR   Usuario: $APP_USER"

echo "==> Paquetes del sistema (tesseract OCR, nginx, compiladores)"
apt-get update -y
apt-get install -y ca-certificates curl gnupg tesseract-ocr tesseract-ocr-spa tesseract-ocr-eng nginx build-essential python3 sqlite3 ufw git

NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]'); fi
if [[ "$NODE_MAJOR" -lt 20 ]]; then
  echo "==> Instalando Node.js 22 LTS (NodeSource)"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
echo "    Node $(node -v)"

echo "==> Dependencias de Node"
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && npm ci --omit=dev --no-audit --no-fund"

echo "==> Configuración (.env)"
if [[ ! -f "$APP_DIR/.env" ]]; then
  sudo -u "$APP_USER" cp "$APP_DIR/.env.example" "$APP_DIR/.env"
fi
if [[ -n "$FRONTEND_ORIGIN" ]]; then
  FRONTEND_ORIGIN="${FRONTEND_ORIGIN%/}"
  if [[ ! "$FRONTEND_ORIGIN" =~ ^https://[A-Za-z0-9.-]+$ ]]; then echo "El origen debe ser como https://usuario.github.io (sin ruta)"; exit 1; fi
  sed -i "s#^FRONTEND_ORIGINS=.*#FRONTEND_ORIGINS=$FRONTEND_ORIGIN#" "$APP_DIR/.env"
fi
grep -q "TU-USUARIO" "$APP_DIR/.env" && echo "⚠ Edita FRONTEND_ORIGINS en $APP_DIR/.env con tu https://usuario.github.io y luego: sudo systemctl restart $SERVICE" 
mkdir -p "$APP_DIR/data"
chown -R "$APP_USER:$APP_USER" "$APP_DIR/data" "$APP_DIR/.env"
chmod 700 "$APP_DIR/data"
chmod 600 "$APP_DIR/.env"
# El código queda de solo lectura para el servicio; solo data/ es escribible
chmod -R go-w "$APP_DIR"

echo "==> Servicio systemd ($SERVICE)"
sed -e "s#__USER__#$APP_USER#g" -e "s#__APP__#$APP_DIR#g" "$APP_DIR/deploy/lyt-eventos.service" > /etc/systemd/system/$SERVICE.service
systemctl daemon-reload
systemctl enable --now $SERVICE
sleep 2
systemctl --no-pager --lines=5 status $SERVICE || true

echo "==> nginx"
cp "$APP_DIR/deploy/lyt-proxy.conf" /etc/nginx/lyt-proxy.conf
cp "$APP_DIR/deploy/nginx-lyt-eventos.conf" /etc/nginx/sites-available/lyt-eventos
ln -sf /etc/nginx/sites-available/lyt-eventos /etc/nginx/sites-enabled/lyt-eventos
nginx -t
systemctl reload nginx

echo "==> Firewall"
# No se activa ni se cambia el firewall: solo se agrega la regla si ufw YA estaba activo.
if ufw status 2>/dev/null | grep -q "Status: active"; then ufw allow 'Nginx Full' >/dev/null && echo "    ufw activo: se permitió Nginx Full"; else echo "    ufw inactivo: no se toca"; fi

echo "==> Respaldo diario de la base de datos (03:30)"
CRON_LINE="30 3 * * * cd '$APP_DIR' && /usr/bin/node src/scripts/backup.js >> '$APP_DIR/data/backup.log' 2>&1"
( crontab -u "$APP_USER" -l 2>/dev/null | grep -v 'src/scripts/backup.js' ; echo "$CRON_LINE" ) | crontab -u "$APP_USER" -

echo
echo "✔ API instalada. Prueba en la red local:  curl http://$(hostname -I | awk '{print $1}')/api/health"
echo "  Siguiente: publicar la API por HTTPS, p. ej.:  sudo tailscale funnel --bg --https=8443 3080"
echo "  y crear tu superadmin:"
echo "    cd '$APP_DIR' && sudo -u $APP_USER npm run create-admin -- benja \"Benja\""
