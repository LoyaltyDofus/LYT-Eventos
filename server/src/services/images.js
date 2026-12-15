'use strict';
// Guardado seguro de imágenes de retos y concursos (mismos filtros forenses que las capturas).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('../config');
const { inspect } = require('../analyzer/forensics');
const { HttpError } = require('../util');

async function checkAndStore(file, { dupCheck } = {}) {
  if (!file) throw new HttpError(400, 'Falta la imagen');
  const fo = await inspect(file.buffer);
  if (fo.hard.length) throw new HttpError(400, fo.hard.join('. '));
  if (dupCheck) { const d = dupCheck(fo); if (d) throw new HttpError(409, d); }
  const dir = path.join(cfg.UPLOAD_DIR, 'extra');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `${crypto.randomBytes(16).toString('hex')}.${fo.format === 'jpeg' ? 'jpg' : fo.format}`;
  fs.writeFileSync(path.join(dir, name), file.buffer, { mode: 0o600 });
  return { file: `extra/${name}`, mime: `image/${fo.format}`, sha256: fo.sha256, pixel_hash: fo.pixelHash, flags: fo.soft };
}
function sendFile(res, rel, mime) {
  const full = path.resolve(cfg.UPLOAD_DIR, rel);
  if (!full.startsWith(path.resolve(cfg.UPLOAD_DIR) + path.sep) || !fs.existsSync(full)) throw new HttpError(404, 'No encontrado');
  res.set({ 'Content-Type': mime, 'Cache-Control': 'private, max-age=3600' });
  fs.createReadStream(full).pipe(res);
}
function removeFile(rel) { try { fs.unlinkSync(path.resolve(cfg.UPLOAD_DIR, rel)); } catch (e) { /* */ } }
module.exports = { checkAndStore, sendFile, removeFile };
