'use strict';
// Historial a prueba de manipulación: cada registro incluye el hash del anterior (cadena SHA-256),
// y la base de datos tiene triggers que impiden UPDATE/DELETE sobre audit_log.
const crypto = require('crypto');
const { db } = require('./db');

const lastStmt = db.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1');
const insStmt = db.prepare('INSERT INTO audit_log(at,user_id,username,ip,action,target,details,prev_hash,hash) VALUES (?,?,?,?,?,?,?,?,?)');

function entryHash(e) {
  return crypto.createHash('sha256')
    .update([e.prev_hash, e.at, e.user_id ?? '', e.username ?? '', e.ip ?? '', e.action, e.target ?? '', e.details ?? ''].join('␟'))
    .digest('hex');
}

const log = db.transaction((req, action, target, details) => {
  const prev = lastStmt.get();
  const actor = req ? (req.auditUser || req.user) : null;
  const e = {
    at: Date.now(),
    user_id: actor ? actor.id : null,
    username: actor ? actor.username : null,
    ip: req ? req.ip : null,
    action, target: target == null ? null : String(target),
    details: details == null ? null : JSON.stringify(details).slice(0, 20000),
    prev_hash: prev ? prev.hash : 'GENESIS',
  };
  e.hash = entryHash(e);
  insStmt.run(e.at, e.user_id, e.username, e.ip, e.action, e.target, e.details, e.prev_hash, e.hash);
});

function audit(req, action, target, details) {
  try { log(req, action, target, details); } catch (err) { console.error('audit error', err.message); }
}

function verifyChain() {
  let prev = 'GENESIS', n = 0;
  for (const e of db.prepare('SELECT * FROM audit_log ORDER BY id').iterate()) {
    if (e.prev_hash !== prev || entryHash(e) !== e.hash) return { ok: false, brokenAt: e.id, checked: n };
    prev = e.hash; n++;
  }
  return { ok: true, checked: n };
}

module.exports = { audit, verifyChain };
