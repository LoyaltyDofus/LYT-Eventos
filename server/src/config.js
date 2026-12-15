'use strict';
const path = require('path');
const fs = require('fs');

// Carga .env sencillo (sin dependencias)
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const bool = (v, d) => (v === undefined ? d : /^(1|true|yes|si|sí)$/i.test(v));
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));

module.exports = {
  ROOT,
  DATA_DIR,
  DB_PATH: path.join(DATA_DIR, 'lyt.db'),
  UPLOAD_DIR: path.join(DATA_DIR, 'uploads'),
  MEDIA_DIR: path.join(DATA_DIR, 'media'), // imágenes subidas por admins (clases, mapas, banners)
  BACKUP_DIR: path.resolve(process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups')),
  HOST: process.env.HOST || '127.0.0.1',
  PORT: parseInt(process.env.PORT || '3080', 10),
  TRUST_PROXY: bool(process.env.TRUST_PROXY, true),
  SESSION_HOURS: parseInt(process.env.SESSION_HOURS || '72', 10),
  REQUIRE_ADMIN_2FA: bool(process.env.REQUIRE_ADMIN_2FA, true),
  UPLOAD_MAX_MB: parseInt(process.env.UPLOAD_MAX_MB || '8', 10),
  MAX_IMAGES_PER_FIGHT: parseInt(process.env.MAX_IMAGES_PER_FIGHT || '4', 10),
  DISCORD_WEBHOOK_URL: process.env.DISCORD_WEBHOOK_URL || '',
  // Orígenes (sin ruta) desde donde se sirve el frontend, p. ej. https://benja.github.io
  FRONTEND_ORIGINS: (process.env.FRONTEND_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean),
  SITE_NAME: process.env.SITE_NAME || 'LYT Eventos',
};
