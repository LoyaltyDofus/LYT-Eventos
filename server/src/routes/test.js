'use strict';
// Panel de pruebas: SOLO superadmin (con 2FA). Todo queda en el historial.
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { db } = require('../db');
const cfg = require('../config');
const sec = require('../security');
const { audit } = require('../audit');
const { int, str, bool, wrap, HttpError } = require('../util');
const lab = require('../services/lab');
const { processSubmission } = require('../services/submissions');
const drafts = require('../services/drafts');
const { standings, scoringOf, computePoints } = require('../scoring');
const { TYPE_LABELS } = require('../analyzer/fight');

const r = express.Router();
r.use(sec.requireRole('superadmin'));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: cfg.UPLOAD_MAX_MB * 1024 * 1024, files: cfg.MAX_IMAGES_PER_FIGHT, fields: 10 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp)$/.test(file.mimetype)),
});
const testEvent = (kind) => db.prepare('SELECT * FROM events WHERE is_test = 1 AND kind = ? ORDER BY id LIMIT 1').get(kind);

r.get('/health', wrap(async (req, res) => {
  const checks = await lab.healthChecks();
  audit(req, 'test.health', null, { fails: checks.filter((c) => c.status === 'fail').map((c) => c.name) });
  res.json(checks);
}));

r.post('/analyze', sec.rateLimit('lab', 60, 3600e3, (q) => `u${q.user.id}`), upload.array('images', cfg.MAX_IMAGES_PER_FIGHT), wrap(async (req, res) => {
  if (!req.files || !req.files.length) throw new HttpError(400, 'Sube al menos una captura');
  const out = await lab.labAnalyze(req.files, {
    eventId: req.body.event_id ? int(req.body.event_id, 'evento', { min: 1 }) : null,
    allianceId: req.body.alliance_id ? int(req.body.alliance_id, 'alianza', { min: 1 }) : null,
    scope: req.body.scope === 'test' ? 'test' : 'real',
  });
  audit(req, 'test.analyze', null, { files: req.files.length, verdict: out.verdict, errors: out.errors });
  res.json(out);
}));

function sandboxFull() {
  const st = lab.sandboxStatus();
  const ev = testEvent('pvp_puntos');
  const tor = testEvent('torneo');
  return {
    ...st, event: ev ? { id: ev.id, name: ev.name, focus_alliance_id: ev.focus_alliance_id } : null, tournament: tor ? { id: tor.id, name: tor.name } : null,
    standings: ev ? standings(ev.id) : [],
    recent: ev ? db.prepare(`SELECT s.id, s.status, s.result, s.fight_type, COALESCE(s.points_override, s.points) points, s.created_at, t.name team
      FROM submissions s LEFT JOIN teams t ON t.id = s.team_id WHERE s.event_id = ? ORDER BY s.id DESC LIMIT 10`).all(ev.id).map((x) => ({ ...x, type_label: TYPE_LABELS[x.fight_type] || x.fight_type })) : [],
  };
}
r.get('/sandbox', (req, res) => res.json(sandboxFull()));
r.post('/sandbox', wrap(async (req, res) => { lab.createSandbox(req.user.id); audit(req, 'test.sandbox_create', null, null); res.json(sandboxFull()); }));
r.delete('/sandbox', wrap(async (req, res) => { const out = lab.purgeSandbox(); audit(req, 'test.sandbox_purge', null, out); res.json({ purged: out, ...sandboxFull() }); }));

r.post('/submit', sec.rateLimit('labsubmit', 60, 3600e3, (q) => `u${q.user.id}`), upload.array('images', cfg.MAX_IMAGES_PER_FIGHT), wrap(async (req, res) => {
  const ev = testEvent('pvp_puntos');
  if (!ev) throw new HttpError(400, 'Primero crea el entorno de prueba');
  const teamId = int(req.body.team_id, 'equipo', { min: 1 });
  if (!db.prepare('SELECT 1 FROM event_teams WHERE event_id = ? AND team_id = ?').get(ev.id, teamId)) throw new HttpError(400, 'Elige un equipo de prueba');
  const out = await processSubmission(req, ev.id, req.files || [], req.body.alliance_id ? int(req.body.alliance_id, 'alianza', { min: 1 }) : null,
    str(req.body.comment, 'Comentario', { min: 0, max: 300, optional: true }), { teamId, assumeOwner: bool(req.body.assume_owner) });
  res.json(out);
}));

r.post('/draft', wrap(async (req, res) => {
  const tor = testEvent('torneo');
  const teams = db.prepare('SELECT id FROM teams WHERE is_test = 1 ORDER BY id').all().map((x) => x.id);
  if (teams.length < 2) throw new HttpError(400, 'Primero crea el entorno de prueba');
  const preset = req.body.preset ? String(req.body.preset).slice(0, 1200) : db.prepare("SELECT value FROM settings WHERE key = 'default_draft_preset'").get().value;
  const id = drafts.createDraft(req, {
    eventId: tor ? tor.id : null, matchId: null, teamA: teams[0], teamB: teams[1], practice: false, preset,
    seconds: int(req.body.seconds || 20, 'segundos', { min: 5, max: 300 }), exclusive: bool(req.body.exclusive_picks), randomSides: false, isTest: true,
  });
  res.json({ id });
}));

r.post('/score', wrap(async (req, res) => {
  const b = req.body || {};
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(int(b.event_id, 'evento', { min: 1 }));
  if (!ev) throw new HttpError(404, 'Evento no encontrado');
  const fight = { result: b.result === 'derrota' ? 'derrota' : 'victoria', type: TYPE_LABELS[b.type] ? b.type : 'agresion', enemiesKilled: int(b.killed || 0, 'eliminados', { min: 0, max: 20 }) };
  res.json(computePoints(fight, scoringOf(ev), bool(b.focus)));
}));

r.post('/discord', wrap(async (req, res) => {
  if (!cfg.DISCORD_WEBHOOK_URL) throw new HttpError(400, 'No hay DISCORD_WEBHOOK_URL en server/.env');
  const rr = await fetch(cfg.DISCORD_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '🧪 Prueba de LYT Eventos: el aviso a Discord funciona.', allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(6000) });
  audit(req, 'test.discord', null, { status: rr.status });
  if (!rr.ok) throw new HttpError(502, `Discord respondió ${rr.status}`);
  res.json({ ok: true });
}));

r.post('/backup', wrap(async (req, res) => {
  const name = `lyt-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const dest = path.join(cfg.BACKUP_DIR, name);
  await db.backup(dest);
  fs.chmodSync(dest, 0o600);
  const check = new (require('better-sqlite3'))(dest, { readonly: true });
  const ok = check.prepare('PRAGMA quick_check').get();
  const users = check.prepare('SELECT COUNT(*) c FROM users').get().c;
  check.close();
  audit(req, 'test.backup', name, null);
  res.json({ ok: Object.values(ok)[0] === 'ok', file: name, size: fs.statSync(dest).size, users });
}));

module.exports = r;
