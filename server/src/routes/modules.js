'use strict';
// Módulos de evento para miembros: inscripción/asistencia, retos, concurso con votos, sorteos, mapas propuestos, avisos.
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const sharp = require('sharp');
const { db } = require('../db');
const cfg = require('../config');
const sec = require('../security');
const { audit } = require('../audit');
const { int, str, wrap, HttpError, jsonParse } = require('../util');
const { standings, playerRanking } = require('../scoring');
const { checkAndStore, sendFile } = require('../services/images');
const { notify } = require('../services/notify');

const r = express.Router();
r.use(sec.requireAuth);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: cfg.UPLOAD_MAX_MB * 1024 * 1024, files: 1, fields: 10 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp)$/.test(file.mimetype)),
});

const isAdmin = (u) => sec.ROLE_LEVEL[u.role] >= sec.ROLE_LEVEL.admin;
function getEvent(req, id) {
  const e = db.prepare('SELECT * FROM events WHERE id = ? AND published = 1').get(int(id, 'evento'));
  if (!e || (e.is_test && req.user.role !== 'superadmin')) throw new HttpError(404, 'Evento no encontrado');
  e.mods = jsonParse(e.modules, []);
  e.cfg = jsonParse(e.config, {});
  return e;
}
const need = (e, m) => { if (!e.mods.includes(m)) throw new HttpError(400, 'Este evento no tiene ese módulo'); };
const isOpen = (e) => Date.now() <= e.end_at + 12 * 3600e3;
const notifyAdmins = (title, body, link) => { for (const a of db.prepare("SELECT id FROM users WHERE role IN ('admin','superadmin') AND status = 'active'").all()) notify(a.id, 'admin', title, body, link); };

/** Datos de cada módulo para la página del evento */
function moduleData(e, user) {
  const out = { modules: e.mods, mode: e.mode, config: e.cfg };
  const uid = user.id;
  if (e.mods.includes('signup')) {
    const list = db.prepare(`SELECT es.user_id, es.status, es.note, es.checked_in_at, u.display_name name, t.name team, t.color FROM event_signups es
      JOIN users u ON u.id = es.user_id LEFT JOIN teams t ON t.id = u.team_id WHERE es.event_id = ? ORDER BY es.status, u.display_name LIMIT 500`).all(e.id);
    out.signup = {
      capacity: e.capacity, mine: list.find((x) => x.user_id === uid) || null,
      counts: { going: list.filter((x) => x.status === 'going').length, maybe: list.filter((x) => x.status === 'maybe').length, no: list.filter((x) => x.status === 'no').length, checked: list.filter((x) => x.checked_in_at).length },
      list: list.filter((x) => x.status !== 'no').map((x) => ({ name: x.name, team: x.team, color: x.color, status: x.status, checked_in: !!x.checked_in_at, me: x.user_id === uid })),
    };
  }
  if (e.mods.includes('challenges')) {
    const ch = db.prepare('SELECT * FROM challenges WHERE event_id = ? AND active = 1 ORDER BY sort, id').all(e.id);
    out.challenges = ch.map((c) => {
      const mine = db.prepare('SELECT id, status, review_note, created_at FROM challenge_claims WHERE challenge_id = ? AND user_id = ? ORDER BY id DESC').all(c.id, uid);
      const done = db.prepare("SELECT COUNT(DISTINCT user_id) c FROM challenge_claims WHERE challenge_id = ? AND status = 'approved'").get(c.id).c;
      return { id: c.id, title: c.title, description: c.description, points: c.points, proof: c.proof, icon: c.icon, max_per_user: c.max_per_user, mine, done_by: done,
        can_claim: isOpen(e) && Date.now() >= e.start_at && mine.filter((m) => m.status !== 'rejected').length < c.max_per_user };
    });
  }
  if (e.mods.includes('contest')) {
    const c = e.cfg.contest || {};
    const entries = db.prepare(`SELECT ce.id, ce.title, ce.user_id, ce.place, ce.created_at, u.display_name author, t.name team, t.color,
        (SELECT COUNT(*) FROM contest_votes v WHERE v.entry_id = ce.id) votes,
        EXISTS(SELECT 1 FROM contest_votes v WHERE v.entry_id = ce.id AND v.user_id = ?) my_vote
      FROM contest_entries ce JOIN users u ON u.id = ce.user_id LEFT JOIN teams t ON t.id = ce.team_id WHERE ce.event_id = ? AND ce.hidden = 0
      ORDER BY ${c.closed ? 'ce.place IS NULL, ce.place,' : ''} ce.created_at DESC`).all(uid, e.id);
    const myVotes = db.prepare('SELECT COUNT(*) c FROM contest_votes WHERE event_id = ? AND user_id = ?').get(e.id, uid).c;
    out.contest = {
      closed: !!c.closed, votes_per_user: c.votes_per_user || 3, max_entries: c.max_entries || 1, prizes: c.prizes || [],
      my_votes_left: Math.max(0, (c.votes_per_user || 3) - myVotes), my_entries: entries.filter((x) => x.user_id === uid).length,
      // Los votos se ocultan hasta que se cierra el concurso (así nadie vota "por el que va ganando")
      entries: entries.map((x) => ({ id: x.id, title: x.title, author: x.author, team: x.team, color: x.color, mine: x.user_id === uid, my_vote: !!x.my_vote, place: x.place, votes: c.closed || isAdmin(user) ? x.votes : null })),
    };
  }
  if (e.mods.includes('raffle')) {
    out.raffle = db.prepare('SELECT id, pool, prize, candidates, winners, seed, created_at FROM raffle_draws WHERE event_id = ? ORDER BY id DESC').all(e.id).map((d) => {
      const w = jsonParse(d.winners, []);
      return { id: d.id, pool: d.pool, prize: d.prize, candidates: jsonParse(d.candidates, []).length, winners: w.map((x) => x.name), i_won: w.some((x) => x.user_id === uid), seed: d.seed, created_at: d.created_at };
    });
  }
  if (e.mods.includes('ranking') || e.mods.includes('captures') || e.mods.includes('challenges')) {
    out.standings = e.mode === 'solo' ? [] : standings(e.id);
    out.players = playerRanking(e.id);
  }
  return out;
}

// ---------- Inscripción y asistencia ----------
r.post('/events/:id/signup', sec.rateLimit('signup', 60, 3600e3, (q) => `u${q.user.id}`), wrap(async (req, res) => {
  const e = getEvent(req, req.params.id); need(e, 'signup');
  if (Date.now() > e.end_at) throw new HttpError(400, 'El evento ya terminó');
  const status = ['going', 'maybe', 'no'].includes(req.body.status) ? req.body.status : null;
  if (!status) throw new HttpError(400, 'Elige: voy, tal vez o no voy');
  const note = str(req.body.note, 'Nota', { min: 0, max: 120, optional: true });
  if (status === 'going' && e.capacity) {
    const n = db.prepare("SELECT COUNT(*) c FROM event_signups WHERE event_id = ? AND status = 'going' AND user_id != ?").get(e.id, req.user.id).c;
    if (n >= e.capacity) throw new HttpError(409, `Cupo lleno (${e.capacity}). Puedes anotarte como "Tal vez".`);
  }
  const t = Date.now();
  db.prepare(`INSERT INTO event_signups(event_id, user_id, status, note, created_at, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(event_id, user_id) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at`).run(e.id, req.user.id, status, note, t, t);
  audit(req, 'event.signup', `event:${e.id}`, { status });
  res.json({ ok: true, ...moduleData(e, req.user) });
}));

// ---------- Retos ----------
r.post('/events/:id/challenges/:cid/claim', sec.rateLimit('claim', 40, 3600e3, (q) => `u${q.user.id}`), upload.single('image'), wrap(async (req, res) => {
  const e = getEvent(req, req.params.id); need(e, 'challenges');
  if (Date.now() < e.start_at || !isOpen(e)) throw new HttpError(400, 'El evento no está activo');
  const c = db.prepare('SELECT * FROM challenges WHERE id = ? AND event_id = ? AND active = 1').get(int(req.params.cid, 'reto'), e.id);
  if (!c) throw new HttpError(404, 'Reto no encontrado');
  if (e.mode !== 'solo' && !req.user.team_id) throw new HttpError(400, 'Necesitas un equipo para sumar retos');
  const used = db.prepare("SELECT COUNT(*) n FROM challenge_claims WHERE challenge_id = ? AND user_id = ? AND status != 'rejected'").get(c.id, req.user.id).n;
  if (used >= c.max_per_user) throw new HttpError(409, c.max_per_user === 1 ? 'Ya enviaste este reto' : `Máximo ${c.max_per_user} veces`);
  let img = null;
  if (c.proof === 'image') {
    img = await checkAndStore(req.file, { dupCheck: (fo) => {
      const d = db.prepare("SELECT id FROM challenge_claims WHERE (sha256 = ? OR pixel_hash = ?) AND status != 'rejected'").get(fo.sha256, fo.pixelHash);
      return d ? `Esta imagen ya se usó como prueba (#${d.id})` : null;
    } });
  }
  const note = str(req.body.note, 'Nota', { min: 0, max: 300, optional: true });
  const row = db.prepare(`INSERT INTO challenge_claims(challenge_id, event_id, user_id, team_id, status, file, mime, sha256, pixel_hash, note, flags, created_at)
    VALUES (?,?,?,?, 'pending', ?,?,?,?,?,?,?)`).run(c.id, e.id, req.user.id, req.user.team_id, img && img.file, img && img.mime, img && img.sha256, img && img.pixel_hash, note, JSON.stringify(img ? img.flags : []), Date.now());
  audit(req, 'challenge.claim', `claim:${row.lastInsertRowid}`, { challenge: c.id, event: e.id });
  notifyAdmins('Nuevo reto por revisar', `${req.user.display_name}: ${c.title}`, '#/admin/retos');
  res.json({ ok: true, id: row.lastInsertRowid, ...moduleData(e, req.user) });
}));
r.get('/claims/:id/image', wrap(async (req, res) => {
  const c = db.prepare('SELECT * FROM challenge_claims WHERE id = ?').get(int(req.params.id, 'id'));
  if (!c || !c.file || !(c.user_id === req.user.id || isAdmin(req.user) || (req.user.team_id && c.team_id === req.user.team_id))) throw new HttpError(404, 'No encontrado');
  sendFile(res, c.file, c.mime);
}));

// ---------- Concurso ----------
r.post('/events/:id/contest', sec.rateLimit('contest', 20, 3600e3, (q) => `u${q.user.id}`), upload.single('image'), wrap(async (req, res) => {
  const e = getEvent(req, req.params.id); need(e, 'contest');
  const c = e.cfg.contest || {};
  if (c.closed || Date.now() < e.start_at || Date.now() > e.end_at) throw new HttpError(400, 'El concurso no está recibiendo participaciones');
  const mine = db.prepare('SELECT COUNT(*) n FROM contest_entries WHERE event_id = ? AND user_id = ? AND hidden = 0').get(e.id, req.user.id).n;
  if (mine >= (c.max_entries || 1)) throw new HttpError(409, `Máximo ${c.max_entries || 1} participación(es) por persona`);
  const title = str(req.body.title, 'Título', { min: 2, max: 60 });
  const img = await checkAndStore(req.file, { dupCheck: (fo) => (db.prepare('SELECT 1 FROM contest_entries WHERE sha256 = ? OR pixel_hash = ?').get(fo.sha256, fo.pixelHash) ? 'Esa imagen ya participa' : null) });
  const row = db.prepare('INSERT INTO contest_entries(event_id, user_id, team_id, title, file, mime, sha256, pixel_hash, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(e.id, req.user.id, req.user.team_id, title, img.file, img.mime, img.sha256, img.pixel_hash, Date.now());
  audit(req, 'contest.entry', `entry:${row.lastInsertRowid}`, { event: e.id, title, flags: img.flags });
  res.json({ ok: true, ...moduleData(e, req.user) });
}));
r.get('/contest/:id/image', wrap(async (req, res) => {
  const c = db.prepare('SELECT ce.*, e.is_test FROM contest_entries ce JOIN events e ON e.id = ce.event_id WHERE ce.id = ?').get(int(req.params.id, 'id'));
  if (!c || (c.hidden && !isAdmin(req.user)) || (c.is_test && req.user.role !== 'superadmin')) throw new HttpError(404, 'No encontrado');
  sendFile(res, c.file, c.mime);
}));
r.post('/contest/:id/vote', sec.rateLimit('vote', 120, 3600e3, (q) => `u${q.user.id}`), wrap(async (req, res) => {
  const entry = db.prepare('SELECT * FROM contest_entries WHERE id = ? AND hidden = 0').get(int(req.params.id, 'id'));
  if (!entry) throw new HttpError(404, 'No encontrado');
  const e = getEvent(req, entry.event_id); need(e, 'contest');
  const c = e.cfg.contest || {};
  if (c.closed || Date.now() > e.end_at) throw new HttpError(400, 'La votación ya cerró');
  if (entry.user_id === req.user.id) throw new HttpError(400, 'No puedes votar por tu propia participación');
  const had = db.prepare('SELECT 1 FROM contest_votes WHERE entry_id = ? AND user_id = ?').get(entry.id, req.user.id);
  if (had) db.prepare('DELETE FROM contest_votes WHERE entry_id = ? AND user_id = ?').run(entry.id, req.user.id);
  else {
    const used = db.prepare('SELECT COUNT(*) n FROM contest_votes WHERE event_id = ? AND user_id = ?').get(e.id, req.user.id).n;
    if (used >= (c.votes_per_user || 3)) throw new HttpError(409, `Ya usaste tus ${c.votes_per_user || 3} votos. Quita uno para votar por otra.`);
    db.prepare('INSERT INTO contest_votes(entry_id, event_id, user_id, created_at) VALUES (?,?,?,?)').run(entry.id, e.id, req.user.id, Date.now());
  }
  audit(req, had ? 'contest.unvote' : 'contest.vote', `entry:${entry.id}`, null);
  res.json({ ok: true, ...moduleData(e, req.user) });
}));

// ---------- Mapas propuestos por la alianza ----------
const mapUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 1, fields: 5 }, fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp)$/.test(file.mimetype)) });
r.post('/maps/propose', sec.rateLimit('mapprop', 10, 3600e3, (q) => `u${q.user.id}`), mapUpload.single('image'), wrap(async (req, res) => {
  const name = str(req.body.name, 'Nombre del mapa', { min: 2, max: 40 });
  if (!req.file) throw new HttpError(400, 'Sube una captura del mapa');
  if (db.prepare('SELECT 1 FROM maps WHERE name = ?').get(name)) throw new HttpError(409, 'Ya existe un mapa con ese nombre');
  const file = crypto.randomBytes(12).toString('hex') + '.webp';
  await sharp(req.file.buffer, { limitInputPixels: 30e6 }).rotate().resize({ width: 1200, withoutEnlargement: true }).webp({ quality: 86 }).toFile(path.join(cfg.MEDIA_DIR, file));
  const row = db.prepare("INSERT INTO maps(name, image, status, proposed_by, notes, active) VALUES (?, ?, 'pending', ?, ?, 0)").run(name, '/media/' + file, req.user.id, str(req.body.notes, 'Notas', { min: 0, max: 200, optional: true }));
  audit(req, 'map.propose', `map:${row.lastInsertRowid}`, { name });
  notifyAdmins('Mapa de Koliseo propuesto', `${req.user.display_name} propuso "${name}"`, '#/admin/clases');
  res.json({ ok: true, message: '¡Gracias! Un admin revisará el mapa.' });
}));

// ---------- Avisos ----------
r.get('/notifications', (req, res) => {
  res.json({
    unread: db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND read_at IS NULL').get(req.user.id).c,
    items: db.prepare('SELECT id, kind, title, body, link, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40').all(req.user.id),
  });
});
r.post('/notifications/read', (req, res) => {
  db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(Date.now(), req.user.id);
  res.json({ ok: true });
});

module.exports = { router: r, moduleData, getEvent };
