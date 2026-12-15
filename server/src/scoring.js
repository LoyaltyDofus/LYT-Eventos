'use strict';
const { db, DEFAULT_SCORING } = require('./db');
const { jsonParse } = require('./util');

function scoringOf(event) { return { ...DEFAULT_SCORING, ...jsonParse(event.scoring, {}) }; }

/** Calcula puntos y desglose legible. */
function computePoints(fight, s, isFocus) {
  const mult = isFocus ? Number(s.multiplicador_focus) || 1 : 1;
  const parts = [];
  let pts = 0;
  if (fight.result === 'victoria') {
    switch (fight.type) {
      case 'defensa_prisma': pts = s.defensa_prisma; parts.push(`Defensa de prisma: ${s.defensa_prisma}`); break;
      case 'defensa_recaudador': pts = s.defensa_recaudador; parts.push(`Defensa de recaudador: ${s.defensa_recaudador}`); break;
      case 'ataque_prisma': pts = s.victoria_ataque_prisma * mult; parts.push(`Victoria vs prisma: ${s.victoria_ataque_prisma}${mult !== 1 ? ` × focus ${mult}` : ''}`); break;
      case 'ataque_recaudador': pts = s.victoria_ataque_recaudador * mult; parts.push(`Victoria vs recaudador: ${s.victoria_ataque_recaudador}${mult !== 1 ? ` × focus ${mult}` : ''}`); break;
      default: pts = s.victoria_agresion * mult; parts.push(`Victoria en agresión: ${s.victoria_agresion}${mult !== 1 ? ` × focus ${mult}` : ''}`);
    }
    if (s.eliminados_en_victoria > 0 && fight.enemiesKilled > 0) {
      const extra = s.eliminados_en_victoria * fight.enemiesKilled;
      pts += extra; parts.push(`+ ${fight.enemiesKilled} eliminados × ${s.eliminados_en_victoria}`);
    }
  } else if (fight.result === 'derrota') {
    const m = s.derrota_aplica_focus ? mult : 1;
    pts = s.por_eliminado_en_derrota * fight.enemiesKilled * m;
    parts.push(`Derrota: ${fight.enemiesKilled} enemigos eliminados × ${s.por_eliminado_en_derrota}${m !== 1 ? ` × focus ${m}` : ''}`);
  }
  return { points: Math.round(pts * 100) / 100, breakdown: parts };
}

function eventConfig(eventId) {
  const e = db.prepare('SELECT config, mode FROM events WHERE id = ?').get(eventId) || {};
  return { mode: e.mode || 'teams', cfg: jsonParse(e.config, {}) };
}

/** Todos los puntos de un evento, vengan del módulo que vengan. */
function pointRows(eventId) {
  const { cfg } = eventConfig(eventId);
  const rows = [];
  for (const s of db.prepare(`SELECT team_id, user_id, result, fight_type, enemies_killed, COALESCE(points_override, points) p FROM submissions WHERE event_id = ? AND status = 'approved'`).all(eventId)) {
    rows.push({ src: 'captures', team_id: s.team_id, user_id: s.user_id, p: s.p, s });
  }
  for (const c of db.prepare(`SELECT cc.team_id, cc.user_id, ch.points p FROM challenge_claims cc JOIN challenges ch ON ch.id = cc.challenge_id WHERE cc.event_id = ? AND cc.status = 'approved'`).all(eventId)) {
    rows.push({ src: 'challenges', team_id: c.team_id, user_id: c.user_id, p: c.p });
  }
  const att = Number(cfg.attendance_points) || 0;
  if (att) for (const a of db.prepare(`SELECT es.user_id, u.team_id FROM event_signups es JOIN users u ON u.id = es.user_id WHERE es.event_id = ? AND es.checked_in_at IS NOT NULL`).all(eventId)) {
    rows.push({ src: 'attendance', team_id: a.team_id, user_id: a.user_id, p: att });
  }
  for (const a of db.prepare('SELECT team_id, user_id, points p FROM adjustments WHERE event_id = ?').all(eventId)) rows.push({ src: 'adjust', team_id: a.team_id, user_id: a.user_id, p: a.p });
  return rows;
}

/** Clasificación de equipos */
function standings(eventId) {
  const teams = db.prepare(`
    SELECT t.id, t.name, t.color, t.motto FROM teams t
    WHERE t.id IN (SELECT team_id FROM event_teams WHERE event_id = ?)
       OR (NOT EXISTS (SELECT 1 FROM event_teams WHERE event_id = ?) AND t.active = 1 AND t.is_test = 0)`).all(eventId, eventId);
  const map = new Map(teams.map((t) => [t.id, { ...t, points: 0, fights: 0, wins: 0, losses: 0, kills: 0, prism_def: 0, collector_def: 0, attacks: 0, challenges: 0, attendance: 0, adjustments: 0 }]));
  for (const r of pointRows(eventId)) {
    const t = map.get(r.team_id); if (!t) continue;
    t.points += r.p;
    if (r.src === 'captures') {
      const s = r.s; t.fights++; t.kills += s.enemies_killed;
      if (s.result === 'victoria') t.wins++; else t.losses++;
      if (s.result === 'victoria' && s.fight_type === 'defensa_prisma') t.prism_def++;
      if (s.result === 'victoria' && s.fight_type === 'defensa_recaudador') t.collector_def++;
      if ((s.fight_type && s.fight_type.startsWith('ataque')) || s.fight_type === 'agresion') t.attacks++;
    } else if (r.src === 'challenges') t.challenges++;
    else if (r.src === 'attendance') t.attendance++;
    else if (r.src === 'adjust') t.adjustments += r.p;
  }
  return [...map.values()].map((t) => ({ ...t, points: Math.round(t.points * 100) / 100 }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
}

/** Ranking individual: puntos que cada jugador aportó (combates donde aparece como aliado, retos, asistencia, bonos) */
function playerRanking(eventId) {
  const users = new Map(db.prepare(`SELECT u.id, u.display_name, u.team_id, t.name team, t.color FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.status = 'active'`).all().map((u) => [u.id, u]));
  const chars = db.prepare(`SELECT c.norm, c.name, c.user_id FROM characters c WHERE c.status = 'approved'`).all();
  const byNorm = new Map(chars.map((c) => [c.norm, c]));
  const stats = new Map();
  const get = (uid) => {
    const u = users.get(uid); if (!u) return null;
    if (!stats.has(uid)) stats.set(uid, { user_id: uid, name: u.display_name, team_id: u.team_id, team: u.team, color: u.color, fights: 0, points: 0, uploads: 0, challenges: 0, attendance: 0, characters: new Set() });
    return stats.get(uid);
  };
  const subs = db.prepare(`SELECT fight, user_id, COALESCE(points_override, points) p FROM submissions WHERE event_id = ? AND status = 'approved'`).all(eventId);
  for (const r of subs) {
    const f = jsonParse(r.fight, {});
    const seen = new Set();
    for (const a of f.allies || []) {
      const c = byNorm.get(String(a.norm || '').toLowerCase()) || byNorm.get(require('./util').normName(a.name));
      if (c && !seen.has(c.user_id)) { seen.add(c.user_id); const st = get(c.user_id); if (st) { st.fights++; st.points += r.p; st.characters.add(c.name); } }
    }
    if (!seen.has(r.user_id)) { const st = get(r.user_id); if (st) st.points += r.p; }
    const up = get(r.user_id); if (up) up.uploads++;
  }
  for (const r of pointRows(eventId)) {
    if (r.src === 'captures' || !r.user_id) continue;
    const st = get(r.user_id); if (!st) continue;
    st.points += r.p;
    if (r.src === 'challenges') st.challenges++;
    if (r.src === 'attendance') st.attendance++;
  }
  return [...stats.values()].map((s) => ({ ...s, characters: [...s.characters], points: Math.round(s.points * 100) / 100 }))
    .filter((s) => s.points !== 0 || s.fights || s.challenges || s.attendance)
    .sort((a, b) => b.points - a.points || b.fights - a.fights).slice(0, 200);
}

module.exports = { scoringOf, computePoints, standings, playerRanking, pointRows };
