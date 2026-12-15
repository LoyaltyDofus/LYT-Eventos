'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { db } = require('../db');
const cfg = require('../config');
const sec = require('../security');
const { int, str, wrap, HttpError, jsonParse, bool } = require('../util');
const { standings, playerRanking, scoringOf } = require('../scoring');
const { processSubmission } = require('../services/submissions');
const drafts = require('../services/drafts');
const { TYPE_LABELS } = require('../analyzer/fight');

const r = express.Router();
r.use(sec.requireAuth);
// Los datos de prueba solo los ve el superadmin
const T = (req) => (req.user.role === 'superadmin' ? '' : ' AND is_test = 0');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: cfg.UPLOAD_MAX_MB * 1024 * 1024, files: cfg.MAX_IMAGES_PER_FIGHT, fields: 10, fieldSize: 2000, parts: 20 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp)$/.test(file.mimetype)),
});

function eventPhase(e) {
  const t = Date.now();
  return t < e.start_at ? 'upcoming' : t > e.end_at ? 'past' : 'current';
}
const siteBanner = () => db.prepare("SELECT value FROM settings WHERE key = 'banner'").get().value;
function eventSummary(e) {
  return {
    id: e.id, name: e.name, kind: e.kind, description: e.description, start_at: e.start_at, end_at: e.end_at,
    modules: jsonParse(e.modules, []), mode: e.mode, icon: e.icon, location: e.location,
    phase: eventPhase(e), banner: e.banner || siteBanner(), is_test: !!e.is_test,
  };
}

/** "Para ti": lo que esta persona puede hacer ahora mismo */
function todoFor(user, events) {
  const out = [];
  for (const e of events) {
    const m = jsonParse(e.modules, []);
    const live = eventPhase(e) === 'current';
    if (m.includes('signup')) {
      const s = db.prepare('SELECT status FROM event_signups WHERE event_id = ? AND user_id = ?').get(e.id, user.id);
      if (!s) out.push({ icon: 'calendar', title: `Confirma si vas a "${e.name}"`, sub: 'Toca para inscribirte', link: `#/eventos/${e.id}/inscripcion` });
    }
    if (live && m.includes('captures')) out.push({ icon: 'camera', title: 'Sube tus combates', sub: `Suman puntos en "${e.name}"`, link: `#/eventos/${e.id}/subir` });
    if (live && m.includes('challenges')) {
      const n = db.prepare(`SELECT COUNT(*) c FROM challenges c WHERE c.event_id = ? AND c.active = 1 AND (SELECT COUNT(*) FROM challenge_claims cc WHERE cc.challenge_id = c.id AND cc.user_id = ? AND cc.status != 'rejected') < c.max_per_user`).get(e.id, user.id).c;
      if (n) out.push({ icon: 'star', title: `${n} reto${n > 1 ? 's' : ''} por completar`, sub: e.name, link: `#/eventos/${e.id}/retos` });
    }
    if (live && m.includes('contest')) {
      const c = jsonParse(e.config, {}).contest || {};
      if (!c.closed) {
        const used = db.prepare('SELECT COUNT(*) c FROM contest_votes WHERE event_id = ? AND user_id = ?').get(e.id, user.id).c;
        if (used < (c.votes_per_user || 3)) out.push({ icon: 'image', title: 'Vota en el concurso', sub: `Te quedan ${(c.votes_per_user || 3) - used} votos · ${e.name}`, link: `#/eventos/${e.id}/concurso` });
      }
    }
  }
  if (user.team_id) {
    for (const d of db.prepare("SELECT code, status FROM drafts WHERE status IN ('waiting','running') AND (team_a = ? OR team_b = ?) LIMIT 3").all(user.team_id, user.team_id)) {
      out.push({ icon: 'dice', title: d.status === 'running' ? '¡Tu equipo está en un draft!' : 'Tu equipo tiene un draft pendiente', sub: 'Entra y marca "Estamos listos"', link: `#/drafts/${d.code}` });
    }
  }
  const rej = db.prepare("SELECT COUNT(*) c FROM submissions WHERE user_id = ? AND status = 'rejected' AND created_at > ?").get(user.id, Date.now() - 2 * 864e5).c;
  if (rej) out.push({ icon: 'alert', title: `${rej} captura${rej > 1 ? 's' : ''} rechazada${rej > 1 ? 's' : ''}`, sub: 'Mira por qué y vuelve a intentarlo', link: '#/mis-envios' });
  return out.slice(0, 6);
}

r.get('/home', (req, res) => {
  const events = db.prepare(`SELECT * FROM events WHERE published = 1${T(req)} ORDER BY start_at DESC`).all();
  const current = events.filter((e) => eventPhase(e) === 'current');
  const upcoming = events.filter((e) => eventPhase(e) === 'upcoming').reverse().slice(0, 3);
  const highlight = current[0] || upcoming[0] || null;
  res.json({
    banner: db.prepare("SELECT value FROM settings WHERE key = 'banner'").get().value,
    season_year: db.prepare("SELECT value FROM settings WHERE key = 'season_year'").get().value,
    current: current.map(eventSummary), upcoming: upcoming.map(eventSummary),
    highlight: highlight ? { ...eventSummary(highlight), standings: highlight.mode !== 'solo' && /captures|challenges|ranking/.test(highlight.modules) ? standings(highlight.id) : [] } : null,
    todo: todoFor(req.user, [...current, ...upcoming]),
    announcements: db.prepare('SELECT a.id, a.title, a.body, a.pinned, a.created_at, u.display_name author FROM announcements a LEFT JOIN users u ON u.id = a.created_by ORDER BY a.pinned DESC, a.created_at DESC LIMIT 6').all(),
    live_drafts: db.prepare(`SELECT d.id, d.code, ta.name a, tb.name b, d.status FROM drafts d JOIN teams ta ON ta.id=d.team_a JOIN teams tb ON tb.id=d.team_b WHERE d.status IN ('waiting','running')${req.user.role === 'superadmin' ? '' : ' AND d.is_test = 0'} ORDER BY d.created_at DESC LIMIT 5`).all(),
  });
});

r.get('/events', (req, res) => {
  const all = db.prepare(`SELECT * FROM events WHERE published = 1${T(req)} ORDER BY start_at DESC`).all().map(eventSummary);
  res.json({ current: all.filter((e) => e.phase === 'current'), upcoming: all.filter((e) => e.phase === 'upcoming').reverse(), past: all.filter((e) => e.phase === 'past') });
});

function restrictionsView(e) {
  const rr = jsonParse(e.restrictions, {});
  const byIds = (table, ids) => (ids && ids.length ? db.prepare(`SELECT id, name, ${table === 'classes' ? 'icon' : 'image'} img FROM ${table} WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name`).all(...ids) : []);
  return {
    banned_classes: byIds('classes', rr.banned_classes),
    allowed_maps: byIds('maps', rr.allowed_maps),
    team_size: rr.team_size || null,
    max_same_class: rr.max_same_class || null,
    notes: rr.notes || '',
  };
}

r.get('/events/:id', wrap(async (req, res) => {
  const e = db.prepare(`SELECT * FROM events WHERE id = ? AND published = 1${T(req)}`).get(int(req.params.id, 'id'));
  if (!e) throw new HttpError(404, 'Evento no encontrado');
  const focus = e.focus_alliance_id ? db.prepare('SELECT id, name, tag FROM alliances WHERE id = ?').get(e.focus_alliance_id) : null;
  const teams = db.prepare(`SELECT t.id, t.name, t.color FROM teams t WHERE t.id IN (SELECT team_id FROM event_teams WHERE event_id = ?) ORDER BY t.name`).all(e.id);
  const matches = db.prepare(`SELECT m.*, ta.name team_a_name, ta.color team_a_color, tb.name team_b_name, tb.color team_b_color,
      (SELECT d.id FROM drafts d WHERE d.match_id = m.id ORDER BY d.id DESC LIMIT 1) draft_id
    FROM matches m LEFT JOIN teams ta ON ta.id = m.team_a LEFT JOIN teams tb ON tb.id = m.team_b WHERE m.event_id = ? ORDER BY m.stage, m.round, m.slot`).all(e.id);
  const hasCaptures = jsonParse(e.modules, []).includes('captures');
  const fights = hasCaptures ? db.prepare(`SELECT s.id, s.result, s.fight_type, s.enemies_killed, s.is_focus, COALESCE(s.points_override, s.points) points, s.duration, s.created_at,
      t.name team, t.color team_color, a.name alliance, u.display_name uploader
    FROM submissions s LEFT JOIN teams t ON t.id = s.team_id LEFT JOIN alliances a ON a.id = s.alliance_id JOIN users u ON u.id = s.user_id
    WHERE s.event_id = ? AND s.status = 'approved' ORDER BY s.created_at DESC LIMIT 30`).all(e.id).map((f) => ({ ...f, type_label: TYPE_LABELS[f.fight_type] || f.fight_type })) : [];
  const allianceStats = hasCaptures ? db.prepare(`SELECT a.name, COUNT(*) fights, SUM(s.result='victoria') wins, SUM(s.enemies_killed) kills
    FROM submissions s JOIN alliances a ON a.id = s.alliance_id WHERE s.event_id = ? AND s.status = 'approved' GROUP BY a.id ORDER BY fights DESC`).all(e.id) : [];
  res.json({
    event: { ...eventSummary(e), rules: e.rules, prizes: e.prizes, auto_approve: !!e.auto_approve, capacity: e.capacity },
    ...require('./modules').moduleData({ ...e, mods: jsonParse(e.modules, []), cfg: jsonParse(e.config, {}) }, req.user),
    scoring: scoringOf(e), focus, teams, restrictions: restrictionsView(e),
    ranking: playerRanking(e.id),
    matches, fights, allianceStats,
    tournamentTable: matches.some((m) => m.stage === 'grupos') ? tournamentTable(matches, teams) : [],
  });
}));

function tournamentTable(matches, teams) {
  const m = new Map(teams.map((t) => [t.id, { ...t, played: 0, wins: 0, losses: 0, rounds_for: 0, rounds_against: 0 }]));
  for (const x of matches.filter((y) => y.status === 'done' && y.stage === 'grupos')) {
    const a = m.get(x.team_a), b = m.get(x.team_b);
    if (!a || !b) continue;
    a.played++; b.played++; a.rounds_for += x.score_a; a.rounds_against += x.score_b; b.rounds_for += x.score_b; b.rounds_against += x.score_a;
    if (x.winner === a.id) { a.wins++; b.losses++; } else if (x.winner === b.id) { b.wins++; a.losses++; }
  }
  return [...m.values()].sort((a, b) => b.wins - a.wins || (b.rounds_for - b.rounds_against) - (a.rounds_for - a.rounds_against));
}

r.get('/alliances', (req, res) => res.json(db.prepare('SELECT id, name, tag FROM alliances WHERE active = 1 ORDER BY name').all()));
r.get('/catalog', (req, res) => res.json({
  classes: db.prepare('SELECT id, name, icon FROM classes WHERE active = 1 ORDER BY name').all(),
  maps: db.prepare('SELECT id, name, image FROM maps WHERE active = 1 ORDER BY name').all(),
  teams: db.prepare(`SELECT id, name, color, is_test FROM teams WHERE active = 1${T(req)} ORDER BY name`).all(),
}));

r.get('/teams', (req, res) => {
  const teams = db.prepare(`SELECT t.id, t.name, t.color, t.motto, c.display_name captain,
      (SELECT COUNT(*) FROM users u WHERE u.team_id = t.id AND u.status = 'active') members
    FROM teams t LEFT JOIN users c ON c.id = t.captain_id WHERE t.active = 1${T(req).replace('is_test', 't.is_test')} ORDER BY t.name`).all();
  res.json(teams);
});
r.get('/teams/:id', wrap(async (req, res) => {
  const t = db.prepare(`SELECT id, name, color, motto, captain_id FROM teams WHERE id = ? AND active = 1${T(req)}`).get(int(req.params.id, 'id'));
  if (!t) throw new HttpError(404, 'Equipo no encontrado');
  const members = db.prepare(`SELECT u.id, u.display_name, u.guild_rank, u.role, g.name guild,
      (SELECT GROUP_CONCAT(c.name, ', ') FROM characters c WHERE c.user_id = u.id AND c.status = 'approved') characters
    FROM users u LEFT JOIN guilds g ON g.id = u.guild_id WHERE u.team_id = ? AND u.status = 'active' ORDER BY u.display_name`).all(t.id);
  res.json({ ...t, members });
}));

// ---------- Capturas ----------
r.post('/events/:id/submissions', sec.rateLimit('submit', 20, 3600e3, (req) => `u${req.user.id}`), upload.array('images', cfg.MAX_IMAGES_PER_FIGHT), wrap(async (req, res) => {
  const eventId = int(req.params.id, 'evento');
  const allianceId = req.body.alliance_id ? int(req.body.alliance_id, 'alianza', { min: 1 }) : null;
  const comment = str(req.body.comment, 'Comentario', { min: 0, max: 300, optional: true });
  const out = await processSubmission(req, eventId, req.files || [], allianceId, comment);
  res.json(out);
}));

r.get('/me/submissions', (req, res) => {
  const rows = db.prepare(`SELECT s.id, s.event_id, e.name event, s.status, s.result, s.fight_type, s.enemies_killed, s.is_focus,
      COALESCE(s.points_override, s.points) points, s.flags, s.errors, s.review_note, s.created_at, a.name alliance
    FROM submissions s JOIN events e ON e.id = s.event_id LEFT JOIN alliances a ON a.id = s.alliance_id
    WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 100`).all(req.user.id);
  res.json(rows.map((x) => ({ ...x, type_label: TYPE_LABELS[x.fight_type] || x.fight_type, flags: jsonParse(x.flags, []), errors: jsonParse(x.errors, []) })));
});

function canSeeSubmission(user, s) {
  return s.user_id === user.id || (user.team_id && s.team_id === user.team_id) || sec.ROLE_LEVEL[user.role] >= sec.ROLE_LEVEL.admin;
}
r.get('/submissions/:id', wrap(async (req, res) => {
  const s = db.prepare(`SELECT s.*, e.name event, t.name team, a.name alliance, u.display_name uploader FROM submissions s JOIN events e ON e.id = s.event_id
    LEFT JOIN teams t ON t.id = s.team_id LEFT JOIN alliances a ON a.id = s.alliance_id JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get(int(req.params.id, 'id'));
  if (!s || !canSeeSubmission(req.user, s)) throw new HttpError(404, 'No encontrado');
  const images = db.prepare('SELECT id, width, height FROM submission_images WHERE submission_id = ?').all(s.id);
  res.json({
    id: s.id, event: s.event, team: s.team, alliance: s.alliance, uploader: s.uploader, status: s.status, result: s.result,
    type_label: TYPE_LABELS[s.fight_type] || s.fight_type, enemies_killed: s.enemies_killed, is_focus: !!s.is_focus,
    points: s.points_override ?? s.points, fight: jsonParse(s.fight, {}), flags: jsonParse(s.flags, []), errors: jsonParse(s.errors, []),
    review_note: s.review_note, created_at: s.created_at, images,
  });
}));
r.get('/submissions/:id/images/:img', wrap(async (req, res) => {
  const s = db.prepare('SELECT id, user_id, team_id FROM submissions WHERE id = ?').get(int(req.params.id, 'id'));
  if (!s || !canSeeSubmission(req.user, s)) throw new HttpError(404, 'No encontrado');
  const im = db.prepare('SELECT file, mime FROM submission_images WHERE id = ? AND submission_id = ?').get(int(req.params.img, 'img'), s.id);
  if (!im) throw new HttpError(404, 'No encontrado');
  const full = path.resolve(cfg.UPLOAD_DIR, im.file);
  if (!full.startsWith(path.resolve(cfg.UPLOAD_DIR) + path.sep) || !fs.existsSync(full)) throw new HttpError(404, 'No encontrado');
  res.set({ 'Content-Type': im.mime, 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': 'inline' });
  fs.createReadStream(full).pipe(res);
}));

// ---------- Drafts ----------
r.get('/drafts', (req, res) => {
  res.json(db.prepare(`SELECT d.id, d.code, d.status, d.practice, d.created_at, d.finished_at, ta.name a, ta.color a_color, tb.name b, tb.color b_color, e.name event
    FROM drafts d JOIN teams ta ON ta.id = d.team_a JOIN teams tb ON tb.id = d.team_b LEFT JOIN events e ON e.id = d.event_id
    ${req.user.role === 'superadmin' ? '' : 'WHERE d.is_test = 0'}
    ORDER BY CASE d.status WHEN 'running' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, d.created_at DESC LIMIT 60`).all());
});
function loadVisibleDraft(req) {
  const d = drafts.load(req.params.id);
  if (d.is_test && req.user.role !== 'superadmin') throw new HttpError(404, 'Draft no encontrado');
  return d;
}
r.get('/drafts/:id', wrap(async (req, res) => res.json(drafts.publicView(loadVisibleDraft(req), req.user))));
r.get('/drafts/:id/stream', sec.rateLimit('sse', 60, 60e3), wrap(async (req, res) => { loadVisibleDraft(req); drafts.subscribe(req, res, req.params.id); }));
r.post('/drafts', sec.rateLimit('draftnew', 10, 3600e3, (req) => `u${req.user.id}`), wrap(async (req, res) => {
  const b = req.body || {};
  const teamA = int(b.team_a, 'Equipo A', { min: 1 }), teamB = int(b.team_b, 'Equipo B', { min: 1 });
  const isAdmin = sec.ROLE_LEVEL[req.user.role] >= sec.ROLE_LEVEL.admin;
  if (!isAdmin && req.user.team_id !== teamA && req.user.team_id !== teamB) throw new HttpError(403, 'Uno de los equipos debe ser el tuyo');
  const eventId = b.event_id ? int(b.event_id, 'evento', { min: 1 }) : null;
  const preset = b.preset ? String(b.preset).slice(0, 1200) : db.prepare("SELECT value FROM settings WHERE key = 'default_draft_preset'").get().value;
  const id = drafts.createDraft(req, {
    eventId, matchId: null, teamA, teamB, practice: true, preset,
    seconds: int(b.seconds || 30, 'Segundos', { min: 10, max: 300 }), exclusive: bool(b.exclusive_picks), randomSides: bool(b.random_sides),
  });
  res.json({ id });
}));
r.post('/drafts/:id/ready', sec.rateLimit('draftact', 120, 60e3, (req) => `u${req.user.id}`), wrap(async (req, res) => { drafts.setReady(req, req.params.id); res.json({ ok: true }); }));
r.post('/drafts/:id/pick', sec.rateLimit('draftact', 120, 60e3, (req) => `u${req.user.id}`), wrap(async (req, res) => {
  drafts.act(req, req.params.id, int(req.body.item_id, 'opción', { min: 1 }));
  res.json({ ok: true });
}));

module.exports = r;
