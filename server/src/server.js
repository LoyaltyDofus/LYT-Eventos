'use strict';
// API de LYT Eventos. El frontend vive en GitHub Pages (otro dominio) y llama a esta API por HTTPS.
const express = require('express');
const helmet = require('helmet');
const cfg = require('./config');
require('./db');
const sec = require('./security');
const { HttpError } = require('./util');

if (!cfg.FRONTEND_ORIGINS.length) {
  console.warn('⚠ FRONTEND_ORIGINS está vacío en .env: ningún navegador podrá usar la API. Ej: FRONTEND_ORIGINS=https://usuario.github.io');
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', cfg.TRUST_PROXY ? 'loopback' : false);

app.use(helmet({
  // La API solo entrega JSON e imágenes: nada se ejecuta aquí
  contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] } },
  crossOriginResourcePolicy: { policy: 'cross-origin' }, // permite que GitHub Pages muestre /media/*
  crossOriginEmbedderPolicy: false,
  hsts: { maxAge: 31536000 },
  referrerPolicy: { policy: 'no-referrer' },
}));
app.use(sec.cors);

app.get('/', (req, res) => res.json({ ok: true, name: cfg.SITE_NAME, api: '/api' }));
app.get('/api/health', (req, res) => res.json({ ok: true, time: Date.now() }));

// Imágenes subidas por admins (clases, mapas, banners): públicas y re-codificadas
app.use('/media', express.static(cfg.MEDIA_DIR, { index: false, dotfiles: 'deny', maxAge: '7d' }));

app.use('/api', sec.rateLimit('api', 1500, 60e3));
app.use('/api', express.json({ limit: '100kb', strict: true }));
app.use('/api', sec.loadSession, sec.originGuard);
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use('/api/auth', require('./routes/auth'));
app.use('/api/admin/test', require('./routes/test'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api', require('./routes/modules').router);
app.use('/api', require('./routes/member'));
app.use((req, res) => res.status(404).json({ error: 'No encontrado' }));

// Errores: nunca se exponen detalles internos
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Imagen demasiado grande (máx. ${cfg.UPLOAD_MAX_MB} MB)` });
  if (err && err.code && String(err.code).startsWith('LIMIT_')) return res.status(400).json({ error: 'Demasiados archivos o datos' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Solicitud demasiado grande' });
  if (err && /UNIQUE constraint/.test(err.message)) return res.status(409).json({ error: 'Ya existe un registro con ese nombre' });
  console.error(new Date().toISOString(), req.method, req.originalUrl, err);
  res.status(500).json({ error: 'Error interno' });
});

const { db } = require('./db');
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()), 3600e3).unref();

if (require.main === module) {
  app.listen(cfg.PORT, cfg.HOST, () => console.log(`LYT Eventos API en http://${cfg.HOST}:${cfg.PORT}  · frontend permitido: ${cfg.FRONTEND_ORIGINS.join(', ') || '(ninguno)'}`));
}
module.exports = app;
