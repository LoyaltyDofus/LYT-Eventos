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

/** Clasificación de equipos de un evento de puntos. */
function standings(eventId) {
  const teams = db.prepare(`
    SELECT t.id, t.name, t.color, t.motto FROM teams t
    WHERE t.id IN (SELECT team_id FROM event_teams WHERE event_id = ?)
       OR (NOT EXISTS (SELECT 1 FROM event_teams WHERE event_id = ?) AND t.active = 1 AND t.is_test = 0)`).all(eventId, eventId);
  const subs = db.prepare(`SELECT team_id, result, fight_type, enemies_killed, COALESCE(points_override, points) p
    FROM submissions WHERE event_id = ? AND status = 'approved'`).all(eventId);
  const adj = db.prepare('SELECT team_id, SUM(points) p FROM adjustments WHERE event_id = ? GROUP BY team_id').all(eventId);
  const map = new Map(teams.map((t) => [t.id, { ...t, points: 0, fights: 0, wins: 0, losses: 0, kills: 0, prism_def: 0, collector_def: 0, attacks: 0, adjustments: 0 }]));
  for (const s of subs) {
    const t = map.get(s.team_id); if (!t) continue;
    t.points += s.p; t.fights++; t.kills += s.enemies_killed;
    if (s.result === 'victoria') t.wins++; else t.losses++;
    if (s.result === 'victoria' && s.fight_type === 'defensa_prisma') t.prism_def++;
    if (s.result === 'victoria' && s.fight_type === 'defensa_recaudador') t.collector_def++;
    if (s.fight_type && s.fight_type.startsWith('ataque') || s.fight_type === 'agresion') t.attacks++;
  }
  for (const a of adj) { const t = map.get(a.team_id); if (t) { t.points += a.p; t.adjustments += a.p; } }
  return [...map.values()].map((t) => ({ ...t, points: Math.round(t.points * 100) / 100 }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
}

/** Ranking individual: participaciones por personaje registrado aparecido como aliado en combates aprobados. */
function playerRanking(eventId) {
  const rows = db.prepare(`SELECT s.fight, s.user_id, COALESCE(s.points_override, s.points) p FROM submissions s WHERE s.event_id = ? AND s.status = 'approved'`).all(eventId);
  const chars = db.prepare(`SELECT c.norm, c.name, u.id uid, u.display_name, u.team_id FROM characters c JOIN users u ON u.id = c.user_id WHERE c.status = 'approved' AND u.status = 'active'`).all();
  const byNorm = new Map(chars.map((c) => [c.norm, c]));
  const stats = new Map();
  const get = (c) => { if (!stats.has(c.uid)) stats.set(c.uid, { user_id: c.uid, name: c.display_name, team_id: c.team_id, fights: 0, points: 0, uploads: 0, characters: new Set() }); return stats.get(c.uid); };
  for (const r of rows) {
    const f = jsonParse(r.fight, {});
    const seen = new Set();
    for (const a of f.allies || []) {
      const c = byNorm.get(String(a.norm || '').toLowerCase()) || byNorm.get(require('./util').normName(a.name));
      if (c && !seen.has(c.uid)) { seen.add(c.uid); const st = get(c); st.fights++; st.points += r.p; st.characters.add(c.name); }
    }
    const up = [...stats.values()].find((s) => s.user_id === r.user_id);
    if (up) up.uploads++;
  }
  return [...stats.values()].map((s) => ({ ...s, characters: [...s.characters], points: Math.round(s.points * 100) / 100 }))
    .sort((a, b) => b.points - a.points || b.fights - a.fights).slice(0, 100);
}

module.exports = { scoringOf, computePoints, standings, playerRanking };
