'use strict';
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const sharp = require('sharp');
const { db, DEFAULT_SCORING } = require('../db');
const cfg = require('../config');
const sec = require('../security');
const { audit, verifyChain } = require('../audit');
const { str, int, num, bool, date, wrap, HttpError, jsonParse, COLOR_RE, NAME_RE, normName } = require('../util');
const { scoringOf, computePoints, standings } = require('../scoring');
const { TYPE_LABELS } = require('../analyzer/fight');
const drafts = require('../services/drafts');
const { notifyDiscord } = require('../services/discord');

const r = express.Router();
r.use(sec.requireRole('admin'));
const isSuper = (req) => req.user.role === 'superadmin';

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 1, fields: 20 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp)$/.test(file.mimetype)),
});
// Re-codifica la imagen (elimina metadatos y cualquier contenido oculto)
async function saveMedia(file, maxW = 1600) {
  if (!file) return null;
  const name = crypto.randomBytes(12).toString('hex') + '.webp';
  await sharp(file.buffer, { limitInputPixels: 30e6 }).rotate().resize({ width: maxW, withoutEnlargement: true }).webp({ quality: 88 }).toFile(path.join(cfg.MEDIA_DIR, name));
  return '/media/' + name;
}

// ---------- Resumen ----------
r.get('/overview', (req, res) => {
  res.json({
    pending_users: db.prepare("SELECT COUNT(*) c FROM users WHERE status = 'pending'").get().c,
    pending_characters: db.prepare("SELECT COUNT(*) c FROM characters c JOIN users u ON u.id = c.user_id WHERE c.status = 'pending' AND u.status = 'active'").get().c,
    pending_reviews: db.prepare("SELECT COUNT(*) c FROM submissions WHERE status = 'pending_review' AND event_id IN (SELECT id FROM events WHERE is_test = 0)").get().c,
    users: db.prepare("SELECT COUNT(*) c FROM users WHERE status = 'active'").get().c,
    submissions_today: db.prepare('SELECT COUNT(*) c FROM submissions WHERE created_at > ?').get(Date.now() - 864e5).c,
    rejected_today: db.prepare("SELECT COUNT(*) c FROM submissions WHERE status = 'rejected' AND created_at > ?").get(Date.now() - 864e5).c,
    me: { role: req.user.role },
  });
});

// ---------- Usuarios ----------
r.get('/users', (req, res) => {
  const status = ['pending', 'active', 'rejected', 'banned'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(`SELECT u.id, u.username, u.display_name, u.phone, u.guild_rank, u.role, u.status, u.totp_enabled, u.created_at, u.last_login,
      u.team_id, t.name team, u.requested_team_id, rt.name requested_team, u.guild_id, g.name guild
    FROM users u LEFT JOIN teams t ON t.id = u.team_id LEFT JOIN teams rt ON rt.id = u.requested_team_id LEFT JOIN guilds g ON g.id = u.guild_id
    ${status ? 'WHERE u.status = ?' : ''} ORDER BY u.created_at DESC LIMIT 500`).all(...(status ? [status] : []));
  const chars = db.prepare('SELECT id, user_id, name, status FROM characters').all();
  res.json(rows.map((u) => ({ ...u, characters: chars.filter((c) => c.user_id === u.id) })));
});

r.post('/users/:id', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw new HttpError(404, 'Usuario no encontrado');
  const b = req.body || {};
  if (u.id === req.user.id && (b.role || b.status)) throw new HttpError(400, 'No puedes cambiar tu propio rol o estado');
  if ((u.role === 'admin' || u.role === 'superadmin') && !isSuper(req)) throw new HttpError(403, 'Solo un superadmin puede modificar a otro admin');
  const changes = {};
  if (b.status !== undefined) {
    if (!['active', 'rejected', 'banned', 'pending'].includes(b.status)) throw new HttpError(400, 'Estado inválido');
    changes.status = b.status;
  }
  if (b.role !== undefined) {
    if (!['member', 'captain', 'admin', 'superadmin'].includes(b.role)) throw new HttpError(400, 'Rol inválido');
    if ((b.role === 'admin' || b.role === 'superadmin') && !isSuper(req)) throw new HttpError(403, 'Solo un superadmin puede nombrar admins');
    changes.role = b.role;
  }
  if (b.team_id !== undefined) {
    const t = b.team_id === null || b.team_id === '' ? null : int(b.team_id, 'equipo', { min: 1 });
    if (t && !db.prepare('SELECT 1 FROM teams WHERE id = ?').get(t)) throw new HttpError(400, 'Equipo inválido');
    changes.team_id = t;
  }
  if (b.guild_id !== undefined) changes.guild_id = int(b.guild_id, 'gremio', { min: 1 });
  if (b.guild_rank !== undefined) changes.guild_rank = str(b.guild_rank, 'Rango', { min: 2, max: 30 });
  if (b.display_name !== undefined) changes.display_name = str(b.display_name, 'Nombre', { min: 2, max: 40 });
  // Al aprobar, se asigna el equipo solicitado y se aprueban sus personajes
  const approving = changes.status === 'active' && u.status === 'pending';
  if (approving && changes.team_id === undefined) changes.team_id = u.requested_team_id;
  const keys = Object.keys(changes);
  if (!keys.length) throw new HttpError(400, 'Nada que cambiar');
  db.transaction(() => {
    db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => changes[k]), id);
    if (approving) db.prepare("UPDATE characters SET status = 'approved' WHERE user_id = ? AND status = 'pending'").run(id);
  })();
  if (changes.status && changes.status !== 'active') sec.invalidateUserSessions(id);
  if (changes.role) sec.invalidateUserSessions(id);
  audit(req, 'admin.user_update', `user:${id}`, { before: Object.fromEntries(keys.map((k) => [k, u[k]])), after: changes });
  res.json({ ok: true });
}));

r.post('/users/:id/reset-password', wrap(async (req, res) => {
  if (!isSuper(req)) throw new HttpError(403, 'Solo superadmin');
  const id = int(req.params.id, 'id');
  const u = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id);
  if (!u) throw new HttpError(404, 'No encontrado');
  const temp = crypto.randomBytes(9).toString('base64url') + '7a';
  db.prepare('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = 0 WHERE id = ?').run(sec.hashPassword(temp), id);
  sec.invalidateUserSessions(id);
  audit(req, 'admin.password_reset', `user:${id}`, null);
  res.json({ temp_password: temp });
}));
r.post('/users/:id/reset-2fa', wrap(async (req, res) => {
  if (!isSuper(req)) throw new HttpError(403, 'Solo superadmin');
  const id = int(req.params.id, 'id');
  db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL WHERE id = ?').run(id);
  sec.invalidateUserSessions(id);
  audit(req, 'admin.2fa_reset', `user:${id}`, null);
  res.json({ ok: true });
}));

r.post('/characters/:id', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  const c = db.prepare('SELECT * FROM characters WHERE id = ?').get(id);
  if (!c) throw new HttpError(404, 'No encontrado');
  const status = req.body.status;
  if (status === 'delete') db.prepare('DELETE FROM characters WHERE id = ?').run(id);
  else if (['approved', 'rejected', 'pending'].includes(status)) db.prepare('UPDATE characters SET status = ? WHERE id = ?').run(status, id);
  else throw new HttpError(400, 'Estado inválido');
  audit(req, 'admin.character', `character:${id}`, { name: c.name, from: c.status, to: status });
  res.json({ ok: true });
}));
r.post('/users/:id/characters', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  const name = str(req.body.name, 'Personaje', { min: 2, max: 30, re: NAME_RE });
  if (db.prepare('SELECT 1 FROM characters WHERE norm = ?').get(normName(name))) throw new HttpError(409, 'Ya registrado');
  db.prepare("INSERT INTO characters(user_id,name,norm,status,created_at) VALUES (?,?,?, 'approved', ?)").run(id, name, normName(name), Date.now());
  audit(req, 'admin.character_add', `user:${id}`, { name });
  res.json({ ok: true });
}));

// ---------- Catálogos simples: equipos, gremios, alianzas ----------
function simpleCrud(table, fields) {
  r.get(`/${table}`, (req, res) => res.json(db.prepare(`SELECT * FROM ${table} ${table === 'teams' && !isSuper(req) ? 'WHERE is_test = 0' : ''} ORDER BY name`).all()));
  r.post(`/${table}`, wrap(async (req, res) => {
    const vals = fields.map((f) => f.parse(req.body[f.name]));
    const row = db.prepare(`INSERT INTO ${table}(${fields.map((f) => f.name).join(',')}${table !== 'classes' && table !== 'maps' ? ',created_at' : ''}) VALUES (${fields.map(() => '?').join(',')}${table !== 'classes' && table !== 'maps' ? ',?' : ''})`)
      .run(...vals, ...(table !== 'classes' && table !== 'maps' ? [Date.now()] : []));
    audit(req, `admin.${table}_create`, `${table}:${row.lastInsertRowid}`, Object.fromEntries(fields.map((f, i) => [f.name, vals[i]])));
    res.json({ id: row.lastInsertRowid });
  }));
  r.post(`/${table}/:id`, wrap(async (req, res) => {
    const id = int(req.params.id, 'id');
    const before = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!before) throw new HttpError(404, 'No encontrado');
    const set = [];
    const vals = [];
    for (const f of [...fields, { name: 'active', parse: (v) => (bool(v) ? 1 : 0) }]) {
      if (req.body[f.name] !== undefined) { set.push(`${f.name} = ?`); vals.push(f.parse(req.body[f.name])); }
    }
    if (!set.length) throw new HttpError(400, 'Nada que cambiar');
    db.prepare(`UPDATE ${table} SET ${set.join(', ')} WHERE id = ?`).run(...vals, id);
    audit(req, `admin.${table}_update`, `${table}:${id}`, { before, changes: req.body });
    res.json({ ok: true });
  }));
}
const nameField = (max = 40) => ({ name: 'name', parse: (v) => str(v, 'Nombre', { min: 2, max }) });
simpleCrud('teams', [nameField(30), { name: 'color', parse: (v) => str(v || '#d4a017', 'Color', { re: COLOR_RE }) },
  { name: 'motto', parse: (v) => str(v, 'Lema', { min: 0, max: 80, optional: true }) },
  { name: 'captain_id', parse: (v) => (v ? int(v, 'Capitán', { min: 1 }) : null) }]);
simpleCrud('guilds', [nameField(40)]);
simpleCrud('alliances', [nameField(40), { name: 'tag', parse: (v) => str(v, 'Tag', { min: 0, max: 8, optional: true }) },
  { name: 'notes', parse: (v) => str(v, 'Notas', { min: 0, max: 200, optional: true }) }]);

// Clases y mapas con imagen
for (const table of ['classes', 'maps']) {
  const col = table === 'classes' ? 'icon' : 'image';
  r.get(`/${table}`, (req, res) => res.json(db.prepare(`SELECT * FROM ${table} ORDER BY name`).all()));
  r.post(`/${table}`, mediaUpload.single('image'), wrap(async (req, res) => {
    const name = str(req.body.name, 'Nombre', { min: 2, max: 40 });
    const img = await saveMedia(req.file, table === 'classes' ? 256 : 1200);
    const row = db.prepare(`INSERT INTO ${table}(name, ${col}) VALUES (?, ?)`).run(name, img);
    audit(req, `admin.${table}_create`, `${table}:${row.lastInsertRowid}`, { name });
    res.json({ id: row.lastInsertRowid });
  }));
  r.post(`/${table}/:id`, mediaUpload.single('image'), wrap(async (req, res) => {
    const id = int(req.params.id, 'id');
    const before = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!before) throw new HttpError(404, 'No encontrado');
    const name = req.body.name !== undefined ? str(req.body.name, 'Nombre', { min: 2, max: 40 }) : before.name;
    const active = req.body.active !== undefined ? (bool(req.body.active) ? 1 : 0) : before.active;
    const img = req.file ? await saveMedia(req.file, table === 'classes' ? 256 : 1200) : before[col];
    db.prepare(`UPDATE ${table} SET name = ?, active = ?, ${col} = ? WHERE id = ?`).run(name, active, img, id);
    audit(req, `admin.${table}_update`, `${table}:${id}`, { name, active, image: !!req.file });
    res.json({ ok: true });
  }));
}

// ---------- Eventos ----------
function parseScoring(b) {
  const s = { ...DEFAULT_SCORING };
  for (const k of Object.keys(DEFAULT_SCORING)) {
    if (b[k] === undefined) continue;
    s[k] = typeof DEFAULT_SCORING[k] === 'boolean' ? bool(b[k]) : num(b[k], k, { min: 0, max: 100000 });
  }
  const others = [s.victoria_agresion, s.victoria_ataque_prisma, s.victoria_ataque_recaudador];
  const warnings = [];
  if (others.some((x) => x * Math.max(1, s.multiplicador_focus) > s.defensa_prisma)) warnings.push('Con el multiplicador focus, algún ataque supera a la defensa de prisma (que debería ser el máximo).');
  if (s.defensa_recaudador > Math.min(...others, s.por_eliminado_en_derrota || Infinity)) warnings.push('La defensa de recaudador no es el puntaje más bajo.');
  return { s, warnings };
}
function parseRestrictions(b) {
  const ids = (v) => (Array.isArray(v) ? v : []).map((x) => int(x, 'id', { min: 1 })).slice(0, 100);
  return {
    banned_classes: ids(b.banned_classes), allowed_maps: ids(b.allowed_maps),
    team_size: b.team_size ? int(b.team_size, 'Tamaño de equipo', { min: 1, max: 8 }) : null,
    max_same_class: b.max_same_class ? int(b.max_same_class, 'Máx. misma clase', { min: 1, max: 8 }) : null,
    notes: str(b.notes, 'Notas', { min: 0, max: 2000, optional: true }) || '',
  };
}

r.get('/events', (req, res) => {
  const evs = db.prepare(`SELECT * FROM events ${isSuper(req) ? '' : 'WHERE is_test = 0'} ORDER BY start_at DESC`).all();
  const et = db.prepare('SELECT event_id, team_id, seed FROM event_teams').all();
  res.json(evs.map((e) => ({ ...e, scoring: scoringOf(e), restrictions: jsonParse(e.restrictions, {}), teams: et.filter((x) => x.event_id === e.id).map((x) => x.team_id) })));
});

function saveEvent(req, id) {
  const b = req.body || {};
  const name = str(b.name, 'Nombre', { min: 3, max: 80 });
  const kind = ['pvp_puntos', 'torneo', 'otro'].includes(b.kind) ? b.kind : (() => { throw new HttpError(400, 'Tipo inválido'); })();
  const start = date(b.start_at, 'Inicio'), end = date(b.end_at, 'Fin');
  if (end <= start) throw new HttpError(400, 'La fecha de fin debe ser posterior al inicio');
  const { s, warnings } = parseScoring(b.scoring || {});
  const restr = parseRestrictions(b.restrictions || {});
  const focus = b.focus_alliance_id ? int(b.focus_alliance_id, 'Focus', { min: 1 }) : null;
  const teams = (Array.isArray(b.teams) ? b.teams : []).map((x) => int(x, 'equipo', { min: 1 }));
  const vals = [name, kind, str(b.description, 'Descripción', { min: 0, max: 3000, optional: true }) || '',
    str(b.rules, 'Reglas', { min: 0, max: 10000, optional: true }) || '', str(b.prizes, 'Premios', { min: 0, max: 2000, optional: true }) || '',
    start, end, JSON.stringify(s), JSON.stringify(restr), focus, bool(b.auto_approve) ? 1 : 0, bool(b.published) ? 1 : 0, Date.now()];
  const evId = db.transaction(() => {
    let eid = id;
    if (id) {
      db.prepare(`UPDATE events SET name=?, kind=?, description=?, rules=?, prizes=?, start_at=?, end_at=?, scoring=?, restrictions=?, focus_alliance_id=?, auto_approve=?, published=?, updated_at=? WHERE id = ?`).run(...vals, id);
    } else {
      eid = db.prepare(`INSERT INTO events(name,kind,description,rules,prizes,start_at,end_at,scoring,restrictions,focus_alliance_id,auto_approve,published,updated_at,created_by,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...vals, req.user.id, Date.now()).lastInsertRowid;
    }
    db.prepare('DELETE FROM event_teams WHERE event_id = ?').run(eid);
    teams.forEach((t, i) => db.prepare('INSERT INTO event_teams(event_id, team_id, seed) VALUES (?,?,?)').run(eid, t, i + 1));
    return eid;
  })();
  audit(req, id ? 'admin.event_update' : 'admin.event_create', `event:${evId}`, { name, kind, start, end, scoring: s, restrictions: restr, focus, teams });
  return { id: evId, warnings };
}
r.post('/events', wrap(async (req, res) => res.json(saveEvent(req, null))));
r.post('/events/:id', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  if (!db.prepare('SELECT 1 FROM events WHERE id = ?').get(id)) throw new HttpError(404, 'No encontrado');
  res.json(saveEvent(req, id));
}));
r.post('/events/:id/recalculate', wrap(async (req, res) => {
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(int(req.params.id, 'id'));
  if (!ev) throw new HttpError(404, 'No encontrado');
  const sc = scoringOf(ev);
  let n = 0;
  for (const s of db.prepare("SELECT * FROM submissions WHERE event_id = ? AND status != 'rejected'").all(ev.id)) {
    const f = jsonParse(s.fight, {});
    const isFocus = !!(s.alliance_id && s.alliance_id === ev.focus_alliance_id);
    const p = computePoints(f, sc, isFocus);
    db.prepare('UPDATE submissions SET points = ?, is_focus = ?, fight = ? WHERE id = ?').run(p.points, isFocus ? 1 : 0, JSON.stringify({ ...f, breakdown: p.breakdown }), s.id);
    n++;
  }
  audit(req, 'admin.event_recalculate', `event:${ev.id}`, { submissions: n });
  res.json({ ok: true, recalculated: n });
}));
r.get('/events/:id/export.csv', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  const rows = db.prepare(`SELECT s.id, s.created_at, s.status, t.name team, u.display_name uploader, a.name alliance, s.result, s.fight_type, s.enemies_killed, s.is_focus,
    COALESCE(s.points_override, s.points) points, s.duration, s.turns FROM submissions s LEFT JOIN teams t ON t.id = s.team_id JOIN users u ON u.id = s.user_id
    LEFT JOIN alliances a ON a.id = s.alliance_id WHERE s.event_id = ? ORDER BY s.id`).all(id);
  const esc = (v) => { let x = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return `"${x.replace(/"/g, '""')}"`; };
  const head = ['id', 'fecha', 'estado', 'equipo', 'subio', 'alianza', 'resultado', 'tipo', 'eliminados', 'focus', 'puntos', 'duracion', 'turnos'];
  const csv = [head.join(','), ...rows.map((x) => [x.id, new Date(x.created_at).toISOString(), x.status, x.team, x.uploader, x.alliance, x.result, TYPE_LABELS[x.fight_type] || x.fight_type, x.enemies_killed, x.is_focus, x.points, x.duration, x.turns].map(esc).join(','))].join('\n');
  audit(req, 'admin.export', `event:${id}`, null);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="evento-${id}.csv"` }).send('﻿' + csv);
}));

// ---------- Revisión de capturas ----------
r.get('/submissions', (req, res) => {
  const status = ['pending_review', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending_review';
  const eventId = req.query.event ? Number(req.query.event) : null;
  const rows = db.prepare(`SELECT s.*, e.name event, e.is_test, t.name team, a.name alliance, u.display_name uploader, u.username
    FROM submissions s JOIN events e ON e.id = s.event_id LEFT JOIN teams t ON t.id = s.team_id LEFT JOIN alliances a ON a.id = s.alliance_id JOIN users u ON u.id = s.user_id
    WHERE s.status = ? ${isSuper(req) ? '' : 'AND e.is_test = 0'} ${eventId ? 'AND s.event_id = ?' : ''} ORDER BY s.created_at ${status === 'pending_review' ? 'ASC' : 'DESC'} LIMIT 100`).all(...(eventId ? [status, eventId] : [status]));
  const imgs = db.prepare('SELECT id, submission_id, width, height, forensic FROM submission_images').all();
  res.json(rows.map((s) => ({
    id: s.id, event: s.event, event_id: s.event_id, team: s.team, alliance: s.alliance, alliance_id: s.alliance_id, uploader: s.uploader, username: s.username,
    status: s.status, result: s.result, type_label: TYPE_LABELS[s.fight_type] || s.fight_type, enemies_killed: s.enemies_killed, is_focus: !!s.is_focus,
    points: s.points, points_override: s.points_override, fight: jsonParse(s.fight, {}), flags: jsonParse(s.flags, []), errors: jsonParse(s.errors, []),
    comment: s.comment, review_note: s.review_note, created_at: s.created_at, ip: s.ip, is_test: !!s.is_test,
    images: imgs.filter((i) => i.submission_id === s.id).map((i) => ({ id: i.id, width: i.width, height: i.height, forensic: jsonParse(i.forensic, {}) })),
  })));
});

r.post('/submissions/:id', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  const s = db.prepare('SELECT * FROM submissions WHERE id = ?').get(id);
  if (!s) throw new HttpError(404, 'No encontrado');
  const b = req.body || {};
  const status = b.status;
  if (!['approved', 'rejected', 'pending_review'].includes(status)) throw new HttpError(400, 'Estado inválido');
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(s.event_id);
  let fight = jsonParse(s.fight, {});
  // Correcciones manuales del admin (si el lector se equivocó)
  if (b.result && ['victoria', 'derrota'].includes(b.result)) fight.result = b.result;
  if (b.fight_type && TYPE_LABELS[b.fight_type]) { fight.type = b.fight_type; fight.typeLabel = TYPE_LABELS[b.fight_type]; }
  if (b.enemies_killed !== undefined && b.enemies_killed !== '') fight.enemiesKilled = int(b.enemies_killed, 'eliminados', { min: 0, max: 20 });
  const allianceId = b.alliance_id !== undefined ? (b.alliance_id ? int(b.alliance_id, 'alianza', { min: 1 }) : null) : s.alliance_id;
  const isFocus = !!(allianceId && allianceId === ev.focus_alliance_id);
  const p = computePoints(fight, scoringOf(ev), isFocus);
  const override = b.points_override === undefined || b.points_override === '' || b.points_override === null ? null : num(b.points_override, 'puntos', { min: -10000, max: 10000 });
  const note = str(b.review_note, 'Nota', { min: 0, max: 500, optional: true });
  db.prepare(`UPDATE submissions SET status=?, result=?, fight_type=?, enemies_killed=?, alliance_id=?, is_focus=?, points=?, points_override=?, fight=?, review_note=?, reviewed_by=?, reviewed_at=? WHERE id=?`)
    .run(status, fight.result, fight.type, fight.enemiesKilled || 0, allianceId, isFocus ? 1 : 0, p.points, override, JSON.stringify({ ...fight, breakdown: p.breakdown }), note, req.user.id, Date.now(), id);
  audit(req, 'admin.submission_review', `submission:${id}`, { from: s.status, to: status, points: p.points, override, note, result: fight.result, type: fight.type, killed: fight.enemiesKilled });
  if (status === 'approved' && s.status !== 'approved') notifyDiscord(id);
  res.json({ ok: true, points: override ?? p.points });
}));

// ---------- Ajustes de puntos ----------
r.get('/events/:id/adjustments', (req, res) => res.json(db.prepare(`SELECT a.*, t.name team, u.display_name by_name FROM adjustments a JOIN teams t ON t.id = a.team_id JOIN users u ON u.id = a.created_by WHERE a.event_id = ? ORDER BY a.created_at DESC`).all(Number(req.params.id))));
r.post('/events/:id/adjustments', wrap(async (req, res) => {
  const eventId = int(req.params.id, 'evento');
  const teamId = int(req.body.team_id, 'equipo', { min: 1 });
  const points = num(req.body.points, 'puntos', { min: -100000, max: 100000 });
  const reason = str(req.body.reason, 'Motivo', { min: 3, max: 200 });
  const row = db.prepare('INSERT INTO adjustments(event_id,team_id,points,reason,created_by,created_at) VALUES (?,?,?,?,?,?)').run(eventId, teamId, points, reason, req.user.id, Date.now());
  audit(req, 'admin.adjustment', `event:${eventId}`, { teamId, points, reason, id: row.lastInsertRowid });
  res.json({ ok: true, standings: standings(eventId) });
}));

// ---------- Torneo: partidas y bracket ----------
r.post('/events/:id/matches', wrap(async (req, res) => {
  const eventId = int(req.params.id, 'evento');
  const b = req.body || {};
  const row = db.prepare('INSERT INTO matches(event_id,stage,round,slot,team_a,team_b,scheduled_at,created_at) VALUES (?,?,?,?,?,?,?,?)').run(eventId,
    ['grupos', 'playoffs'].includes(b.stage) ? b.stage : 'playoffs', int(b.round || 1, 'ronda', { min: 1, max: 20 }), int(b.slot || 1, 'posición', { min: 1, max: 128 }),
    b.team_a ? int(b.team_a, 'A', { min: 1 }) : null, b.team_b ? int(b.team_b, 'B', { min: 1 }) : null, b.scheduled_at ? date(b.scheduled_at, 'Fecha') : null, Date.now());
  audit(req, 'admin.match_create', `match:${row.lastInsertRowid}`, b);
  res.json({ id: row.lastInsertRowid });
}));
r.post('/matches/:id', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
  if (!m) throw new HttpError(404, 'No encontrado');
  const b = req.body || {};
  const v = {
    team_a: b.team_a !== undefined ? (b.team_a ? int(b.team_a, 'A') : null) : m.team_a,
    team_b: b.team_b !== undefined ? (b.team_b ? int(b.team_b, 'B') : null) : m.team_b,
    score_a: b.score_a !== undefined ? int(b.score_a, 'marcador A', { min: 0, max: 99 }) : m.score_a,
    score_b: b.score_b !== undefined ? int(b.score_b, 'marcador B', { min: 0, max: 99 }) : m.score_b,
    status: ['scheduled', 'live', 'done'].includes(b.status) ? b.status : m.status,
    scheduled_at: b.scheduled_at !== undefined ? (b.scheduled_at ? date(b.scheduled_at, 'Fecha') : null) : m.scheduled_at,
  };
  v.winner = v.status === 'done' ? (v.score_a > v.score_b ? v.team_a : v.score_b > v.score_a ? v.team_b : null) : null;
  db.prepare('UPDATE matches SET team_a=?, team_b=?, score_a=?, score_b=?, status=?, scheduled_at=?, winner=? WHERE id=?').run(v.team_a, v.team_b, v.score_a, v.score_b, v.status, v.scheduled_at, v.winner, id);
  // Avanza al ganador en el bracket de playoffs
  if (v.winner && m.stage === 'playoffs') {
    const next = db.prepare("SELECT * FROM matches WHERE event_id = ? AND stage = 'playoffs' AND round = ? AND slot = ?").get(m.event_id, m.round + 1, Math.ceil(m.slot / 2));
    if (next) db.prepare(`UPDATE matches SET ${m.slot % 2 === 1 ? 'team_a' : 'team_b'} = ? WHERE id = ?`).run(v.winner, next.id);
  }
  audit(req, 'admin.match_update', `match:${id}`, { before: m, after: v });
  res.json({ ok: true });
}));
r.delete('/matches/:id', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  db.prepare('UPDATE drafts SET match_id = NULL WHERE match_id = ?').run(id);
  db.prepare('DELETE FROM matches WHERE id = ?').run(id);
  audit(req, 'admin.match_delete', `match:${id}`, null);
  res.json({ ok: true });
}));
r.post('/events/:id/bracket', wrap(async (req, res) => {
  const eventId = int(req.params.id, 'evento');
  const teams = db.prepare('SELECT team_id FROM event_teams WHERE event_id = ? ORDER BY seed').all(eventId).map((x) => x.team_id);
  if (teams.length < 2) throw new HttpError(400, 'Agrega al menos 2 equipos al evento');
  if (bool(req.body.shuffle)) for (let i = teams.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [teams[i], teams[j]] = [teams[j], teams[i]]; }
  let size = 1; while (size < teams.length) size *= 2;
  // Siembra estándar: 1 vs último, etc. Los huecos son "bye" (pasa directo)
  const order = [1]; while (order.length < size) { const n = order.length * 2 + 1; const nx = []; for (const s of order) nx.push(s, n - s); order.splice(0, order.length, ...nx); }
  const seeded = order.map((s) => teams[s - 1] || null);
  const rounds = Math.log2(size);
  db.transaction(() => {
    db.prepare("DELETE FROM matches WHERE event_id = ? AND stage = 'playoffs'").run(eventId);
    for (let rd = 1; rd <= rounds; rd++) {
      const n = size / 2 ** rd;
      for (let sl = 1; sl <= n; sl++) {
        const a = rd === 1 ? seeded[(sl - 1) * 2] : null, bb = rd === 1 ? seeded[(sl - 1) * 2 + 1] : null;
        db.prepare("INSERT INTO matches(event_id,stage,round,slot,team_a,team_b,created_at) VALUES (?, 'playoffs', ?, ?, ?, ?, ?)").run(eventId, rd, sl, a, bb, Date.now());
      }
    }
    // byes: avanzar automáticamente
    for (const m of db.prepare("SELECT * FROM matches WHERE event_id = ? AND stage='playoffs' AND round = 1").all(eventId)) {
      if ((m.team_a && !m.team_b) || (!m.team_a && m.team_b)) {
        const w = m.team_a || m.team_b;
        db.prepare("UPDATE matches SET winner = ?, status = 'done' WHERE id = ?").run(w, m.id);
        const next = db.prepare("SELECT id FROM matches WHERE event_id = ? AND stage='playoffs' AND round = 2 AND slot = ?").get(eventId, Math.ceil(m.slot / 2));
        if (next) db.prepare(`UPDATE matches SET ${m.slot % 2 === 1 ? 'team_a' : 'team_b'} = ? WHERE id = ?`).run(w, next.id);
      }
    }
  })();
  audit(req, 'admin.bracket_generate', `event:${eventId}`, { teams: teams.length, size });
  res.json({ ok: true });
}));
r.post('/events/:id/round-robin', wrap(async (req, res) => {
  const eventId = int(req.params.id, 'evento');
  const teams = db.prepare('SELECT team_id FROM event_teams WHERE event_id = ? ORDER BY seed').all(eventId).map((x) => x.team_id);
  if (teams.length < 2) throw new HttpError(400, 'Agrega al menos 2 equipos al evento');
  db.transaction(() => {
    db.prepare("DELETE FROM matches WHERE event_id = ? AND stage = 'grupos'").run(eventId);
    let slot = 1;
    for (let i = 0; i < teams.length; i++) for (let j = i + 1; j < teams.length; j++) {
      db.prepare("INSERT INTO matches(event_id,stage,round,slot,team_a,team_b,created_at) VALUES (?, 'grupos', 1, ?, ?, ?, ?)").run(eventId, slot++, teams[i], teams[j], Date.now());
    }
  })();
  audit(req, 'admin.round_robin', `event:${eventId}`, { teams: teams.length });
  res.json({ ok: true });
}));

// ---------- Drafts oficiales ----------
r.post('/drafts', wrap(async (req, res) => {
  const b = req.body || {};
  let teamA, teamB, eventId = b.event_id ? int(b.event_id, 'evento') : null, matchId = null;
  if (b.match_id) {
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(int(b.match_id, 'partida'));
    if (!m || !m.team_a || !m.team_b) throw new HttpError(400, 'La partida no tiene ambos equipos definidos');
    teamA = m.team_a; teamB = m.team_b; eventId = m.event_id; matchId = m.id;
  } else { teamA = int(b.team_a, 'Equipo A'); teamB = int(b.team_b, 'Equipo B'); }
  const preset = b.preset ? String(b.preset).slice(0, 1200) : db.prepare("SELECT value FROM settings WHERE key = 'default_draft_preset'").get().value;
  const id = drafts.createDraft(req, { eventId, matchId, teamA, teamB, practice: false, preset, seconds: int(b.seconds || 30, 'segundos', { min: 10, max: 300 }), exclusive: bool(b.exclusive_picks), randomSides: bool(b.random_sides) });
  res.json({ id });
}));
r.post('/drafts/:id/control', wrap(async (req, res) => { drafts.adminControl(req, req.params.id, String(req.body.op)); res.json({ ok: true }); }));

// ---------- Anuncios ----------
r.post('/announcements', wrap(async (req, res) => {
  const row = db.prepare('INSERT INTO announcements(title, body, pinned, created_by, created_at) VALUES (?,?,?,?,?)')
    .run(str(req.body.title, 'Título', { min: 3, max: 100 }), str(req.body.body, 'Texto', { min: 1, max: 3000 }), bool(req.body.pinned) ? 1 : 0, req.user.id, Date.now());
  audit(req, 'admin.announcement_create', `announcement:${row.lastInsertRowid}`, { title: req.body.title });
  res.json({ id: row.lastInsertRowid });
}));
r.delete('/announcements/:id', wrap(async (req, res) => {
  const id = int(req.params.id, 'id');
  db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
  audit(req, 'admin.announcement_delete', `announcement:${id}`, null);
  res.json({ ok: true });
}));

// ---------- Ajustes del sitio ----------
r.get('/settings', (req, res) => res.json(Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((x) => [x.key, x.value]))));
r.post('/settings', mediaUpload.single('banner_file'), wrap(async (req, res) => {
  const b = req.body || {};
  const set = (k, v) => db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  const changes = {};
  if (req.file) { changes.banner = await saveMedia(req.file, 1600); }
  else if (b.banner !== undefined) {
    const v = String(b.banner);
    if (!/^(img\/|\/media\/)[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/.test(v)) throw new HttpError(400, 'Banner inválido');
    changes.banner = v;
  }
  if (b.season_year !== undefined) changes.season_year = String(int(b.season_year, 'Año', { min: 2020, max: 2100 }));
  if (b.registration_open !== undefined) changes.registration_open = bool(b.registration_open) ? '1' : '0';
  if (b.default_draft_preset !== undefined) { drafts.parsePreset(b.default_draft_preset); changes.default_draft_preset = String(b.default_draft_preset); }
  for (const [k, v] of Object.entries(changes)) set(k, v);
  audit(req, 'admin.settings', 'settings', changes);
  res.json({ ok: true, changes });
}));

// ---------- Historial (auditoría) ----------
r.get('/audit', (req, res) => {
  const page = Math.max(0, parseInt(req.query.page || '0', 10) || 0);
  const q = String(req.query.q || '').slice(0, 60);
  const where = q ? 'WHERE action LIKE ? OR username LIKE ? OR target LIKE ? OR details LIKE ?' : '';
  const args = q ? Array(4).fill(`%${q}%`) : [];
  res.json(db.prepare(`SELECT id, at, username, ip, action, target, details, hash FROM audit_log ${where} ORDER BY id DESC LIMIT 100 OFFSET ?`).all(...args, page * 100));
});
r.get('/audit/verify', (req, res) => res.json(verifyChain()));

module.exports = r;
