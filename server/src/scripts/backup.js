'use strict';
// Respaldo en caliente de la base de datos (seguro con WAL). Conserva los últimos 30.
const fs = require('fs');
const path = require('path');
const cfg = require('../config');
const { db } = require('../db');

(async () => {
  const name = `lyt-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const dest = path.join(cfg.BACKUP_DIR, name);
  await db.backup(dest);
  fs.chmodSync(dest, 0o600);
  const files = fs.readdirSync(cfg.BACKUP_DIR).filter((f) => /^lyt-.*\.db$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 30))) fs.unlinkSync(path.join(cfg.BACKUP_DIR, f));
  console.log('✔ Respaldo:', dest);
  process.exit(0);
})();
