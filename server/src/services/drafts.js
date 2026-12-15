'use strict';
/**
 * Motor de drafts (estilo KTArena): secuencia de bans/picks alternados entre equipo A y B,
 * para mapas de Koliseo y clases. Tiempo por acción; si se agota, se elige al azar.
 * El servidor es la única autoridad: el cliente solo envía "elijo X".
 */
const crypto = require('crypto');
const { db } = require('../db');
const { jsonParse, HttpError } = require('../util');
const { audit } = require('../audit');

const clients = new Map(); // draftId -> Set(res)

function parsePreset(str) {
  const seq = String(str || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const [team, action, pool] = s.split(':');
    if (!['A', 'B'].includes(team) || !['ban', 'pick'].includes(action) || !['class', 'map'].includes(pool)) {
      throw new HttpError(400, `Paso de draft inválido: "${s}" (formato: A:ban:class)`);
    }
    return { team, action, pool };
  });
  if (!seq.length || seq.length > 60) throw new HttpError(400, 'La secuencia del draft debe tener entre 1 y 60 pasos');
  return seq;
}

function pools(draft) {
  const ev = draft.event_id ? db.prepare('SELECT restrictions FROM events WHERE id = ?').get(draft.event_id) : null;
  const r = ev ? jsonParse(ev.restrictions, {}) : {};
  const bannedClasses = new Set(r.banned_classes || []);
  const allowedMaps = r.allowed_maps && r.allowed_maps.length ? new Set(r.allowed_maps) : null;
  return {
    class: db.prepare('SELECT id, name, icon FROM classes WHERE active = 1 ORDER BY name').all().filter((c) => !bannedClasses.has(c.id)),
    map: db.prepare('SELECT id, name, image FROM maps WHERE active = 1 ORDER BY name').all().filter((m) => !allowedMaps || allowedMaps.has(m.id)),
  };
}

function available(draft, state, step) {
  const p = pools(draft)[step.pool];
  return p.filter((it) => {
    for (const a of state.actions) {
      if (a.pool !== step.pool || a.itemId !== it.id) continue;
      if (a.action === 'ban') return false;
      if (step.pool === 'map') return false;
      if (a.team === step.team) return false;      // tu propio pick no se repite
      if (draft.exclusive_picks) return false;     // picks exclusivos entre equipos
      if (step.action === 'ban') return false;     // no puedes banear lo que el rival ya eligió
    }
    return true;
  });
}

function load(id) {
  const d = db.prepare(`SELECT d.*, ta.name team_a_name, ta.color team_a_color, tb.name team_b_name, tb.color team_b_color, e.name event_name
    FROM drafts d JOIN teams ta ON ta.id = d.team_a JOIN teams tb ON tb.id = d.team_b LEFT JOIN events e ON e.id = d.event_id
    WHERE d.id = ? OR d.code = ?`).get(Number(id) || -1, String(id));
  if (!d) throw new HttpError(404, 'Draft no encontrado');
  d.stateObj = jsonParse(d.state, {});
  d.seq = parsePreset(d.preset);
  return d;
}

function publicView(d, user) {
  const s = d.stateObj;
  const step = d.status === 'running' ? d.seq[s.step] : null;
  const p = pools(d);
  const myTeam = user && d.is_test && user.role === 'superadmin' ? (step ? step.team : 'A')
    : user && user.team_id === d.team_a ? 'A' : user && user.team_id === d.team_b ? 'B' : null;
  return {
    id: d.id, code: d.code, status: d.status, practice: !!d.practice, is_test: !!d.is_test, seconds: d.seconds, exclusive_picks: !!d.exclusive_picks,
    event: d.event_name, match_id: d.match_id,
    teams: { A: { id: d.team_a, name: d.team_a_name, color: d.team_a_color }, B: { id: d.team_b, name: d.team_b_name, color: d.team_b_color } },
    seq: d.seq, step: s.step || 0, deadline: s.deadline || null, now: Date.now(), ready: s.ready || { A: false, B: false },
    actions: s.actions || [], pools: p,
    available: step ? available(d, s, step).map((x) => x.id) : [],
    myTeam,
  };
}

function save(d) {
  db.prepare('UPDATE drafts SET state = ?, status = ?, finished_at = ? WHERE id = ?')
    .run(JSON.stringify(d.stateObj), d.status, d.status === 'done' ? Date.now() : null, d.id);
}

function broadcast(d) {
  const set = clients.get(d.id);
  if (!set) return;
  for (const res of set) {
    try { res.write(`data: ${JSON.stringify(publicView(d, res.lytUser))}\n\n`); } catch (e) { /* ignore */ }
  }
}

function createDraft(req, { eventId, matchId, teamA, teamB, practice, preset, seconds, exclusive, randomSides, isTest }) {
  if (teamA === teamB) throw new HttpError(400, 'Elige dos equipos distintos');
  for (const t of [teamA, teamB]) if (!db.prepare('SELECT 1 FROM teams WHERE id = ? AND active = 1').get(t)) throw new HttpError(400, 'Equipo inválido');
  parsePreset(preset);
  if (randomSides && crypto.randomInt(2) === 1) [teamA, teamB] = [teamB, teamA];
  const code = crypto.randomBytes(6).toString('base64url');
  const state = { ready: { A: false, B: false }, step: 0, deadline: null, actions: [] };
  const r = db.prepare(`INSERT INTO drafts(code,event_id,match_id,team_a,team_b,practice,preset,seconds,exclusive_picks,state,status,created_by,created_at,is_test)
    VALUES (?,?,?,?,?,?,?,?,?,?, 'waiting', ?, ?, ?)`).run(code, eventId || null, matchId || null, teamA, teamB, practice ? 1 : 0, preset,
    seconds, exclusive ? 1 : 0, JSON.stringify(state), req.user.id, Date.now(), isTest ? 1 : 0);
  audit(req, 'draft.create', `draft:${r.lastInsertRowid}`, { teamA, teamB, eventId, matchId, practice });
  return r.lastInsertRowid;
}

function sideOf(d, user) {
  if (d.is_test && user.role === 'superadmin') return d.status === 'running' ? d.seq[d.stateObj.step].team : 'A';
  if (user.team_id === d.team_a) return 'A';
  if (user.team_id === d.team_b) return 'B';
  return null;
}

function setReady(req, id) {
  const d = load(id);
  if (d.status !== 'waiting') throw new HttpError(400, 'El draft ya comenzó');
  const side = sideOf(d, req.user);
  if (!side) throw new HttpError(403, 'No perteneces a ninguno de los equipos de este draft');
  d.stateObj.ready[side] = true;
  if (d.is_test && req.user.role === 'superadmin') d.stateObj.ready = { A: true, B: true };
  if (d.stateObj.ready.A && d.stateObj.ready.B) startRunning(d);
  save(d); broadcast(d);
  audit(req, 'draft.ready', `draft:${d.id}`, { side });
}

function startRunning(d) {
  d.status = 'running';
  d.stateObj.step = 0;
  d.stateObj.deadline = Date.now() + d.seconds * 1000;
}

function applyChoice(d, itemId, random, byUser) {
  const s = d.stateObj;
  const step = d.seq[s.step];
  const avail = available(d, s, step);
  const item = avail.find((x) => x.id === itemId);
  if (!item) throw new HttpError(400, 'Esa opción no está disponible');
  s.actions.push({ step: s.step, team: step.team, action: step.action, pool: step.pool, itemId: item.id, name: item.name, random: !!random, by: byUser || null, at: Date.now() });
  s.step++;
  if (s.step >= d.seq.length) { d.status = 'done'; s.deadline = null; }
  else s.deadline = Date.now() + d.seconds * 1000;
}

function act(req, id, itemId) {
  const d = load(id);
  if (d.status !== 'running') throw new HttpError(400, 'El draft no está en curso');
  const step = d.seq[d.stateObj.step];
  const side = sideOf(d, req.user);
  if (side !== step.team) throw new HttpError(403, 'No es el turno de tu equipo');
  applyChoice(d, itemId, false, req.user.display_name);
  save(d); broadcast(d);
  audit(req, 'draft.action', `draft:${d.id}`, { step: d.stateObj.step - 1, itemId });
}

function adminControl(req, id, op) {
  const d = load(id);
  if (op === 'start' && d.status === 'waiting') { d.stateObj.ready = { A: true, B: true }; startRunning(d); }
  else if (op === 'cancel' && d.status !== 'done') { d.status = 'cancelled'; d.stateObj.deadline = null; }
  else if (op === 'reset') { d.status = 'waiting'; d.stateObj = { ready: { A: false, B: false }, step: 0, deadline: null, actions: [] }; }
  else throw new HttpError(400, 'Operación no válida para el estado actual');
  save(d); broadcast(d);
  audit(req, `draft.${op}`, `draft:${d.id}`, null);
}

// Temporizador: elige al azar cuando se agota el tiempo
setInterval(() => {
  const rows = db.prepare("SELECT id FROM drafts WHERE status = 'running'").all();
  for (const r of rows) {
    try {
      const d = load(r.id);
      if (d.stateObj.deadline && Date.now() > d.stateObj.deadline + 500) {
        const step = d.seq[d.stateObj.step];
        const avail = available(d, d.stateObj, step);
        if (!avail.length) { d.status = 'done'; d.stateObj.deadline = null; }
        else applyChoice(d, avail[crypto.randomInt(avail.length)].id, true, null);
        save(d); broadcast(d);
      }
    } catch (e) { console.error('draft timer', e.message); }
  }
}, 1000).unref();

function subscribe(req, res, id) {
  const d = load(id);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.lytUser = req.user;
  if (!clients.has(d.id)) clients.set(d.id, new Set());
  const set = clients.get(d.id);
  if (set.size > 300) { res.end(); return; }
  set.add(res);
  res.write(`data: ${JSON.stringify(publicView(d, req.user))}\n\n`);
  const ping = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => { clearInterval(ping); set.delete(res); });
}

module.exports = { createDraft, setReady, act, adminControl, subscribe, load, publicView, parsePreset };
