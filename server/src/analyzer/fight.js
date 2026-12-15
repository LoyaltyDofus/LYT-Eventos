'use strict';
/**
 * Une 1..N capturas (partes con scroll) de un mismo combate y deduce:
 * resultado, tipo de combate, aliados, enemigos, enemigos eliminados, personaje propio y huella del combate.
 */
const crypto = require('crypto');
const { norm } = require('./screenshot');

function lev(a, b) {
  a = norm(a); b = norm(b);
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[m][n];
}
function sameName(a, b) {
  const na = norm(a), nb = norm(b);
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4 && (na.startsWith(nb) || nb.startsWith(na))) return true; // "Connan Do" vs "Connan Do'Rifor"
  const tol = Math.max(na.length, nb.length) >= 8 ? 2 : 1;
  return lev(na, nb) <= tol;
}

const TYPE_LABELS = {
  defensa_prisma: 'Defensa de prisma',
  defensa_recaudador: 'Defensa de recaudador',
  ataque_prisma: 'Ataque a prisma',
  ataque_recaudador: 'Ataque a recaudador',
  agresion: 'Agresión / PvP',
};

function mergeParts(parts) {
  const errors = [], flags = [];
  const results = [...new Set(parts.map((p) => p.result).filter(Boolean))];
  const durations = [...new Set(parts.map((p) => p.duration).filter(Boolean))];
  const turns = [...new Set(parts.map((p) => p.turns).filter((t) => t != null))];

  if (!results.length) errors.push('No se pudo leer "Victoria" o "Derrota" en ninguna captura');
  if (results.length > 1) errors.push('Las capturas muestran resultados distintos: no son del mismo combate');
  if (durations.length > 1) errors.push('Las capturas tienen duraciones distintas: no son del mismo combate');
  if (turns.length > 1) errors.push('Las capturas tienen número de turnos distinto: no son del mismo combate');
  if (!durations.length) flags.push('No se pudo leer la duración del combate');
  parts.forEach((p, i) => { if (!p.titleOk) flags.push(`Captura ${i + 1}: no se reconoce la ventana "Resultado del combate"`); });

  // Unión de filas
  const rows = [];
  for (const p of parts) for (const r of p.rows) {
    const ex = rows.find((x) => sameName(x.name, r.name) && x.kind === r.kind);
    if (ex) {
      if (!ex.section && r.section) ex.section = r.section;
      if (ex.section && r.section && ex.section !== r.section) errors.push(`"${r.name}" aparece en ambos bandos entre capturas`);
      ex.dead = ex.dead || r.dead;
      ex.self = ex.self || r.self;
      if (r.conf > ex.conf && r.name.length >= ex.name.length) { ex.name = r.name; ex.conf = r.conf; }
    } else rows.push({ ...r });
  }
  const unknown = rows.filter((r) => !r.section);
  if (unknown.length) flags.push('No se pudo determinar el bando de: ' + unknown.map((r) => r.name).join(', '));

  const result = results[0] || null;
  const ourSide = result === 'victoria' ? 'winners' : result === 'derrota' ? 'losers' : null;
  const enemySide = ourSide === 'winners' ? 'losers' : ourSide === 'losers' ? 'winners' : null;
  const selfRows = rows.filter((r) => r.self);
  if (selfRows.length > 1) errors.push('Se detectó más de un "personaje propio" (capturas de distintas personas)');
  const selfRow = selfRows[0] || null;
  if (selfRow && ourSide && selfRow.section && selfRow.section !== ourSide) {
    errors.push(`Inconsistencia: el resultado dice "${result}" pero tu personaje está en el bando contrario`);
  }

  const allies = rows.filter((r) => r.section === ourSide);
  const enemies = rows.filter((r) => r.section === enemySide);
  if (ourSide && !allies.length) errors.push('No se ve tu bando en las capturas. Sube también la parte que falta.');
  if (ourSide && !enemies.length) errors.push('No se ve el bando enemigo en las capturas. Sube también la parte que falta.');

  let type = 'agresion';
  if (allies.some((r) => r.kind === 'prism')) type = 'defensa_prisma';
  else if (allies.some((r) => r.kind === 'collector' || r.kind === 'npc')) type = 'defensa_recaudador';
  else if (enemies.some((r) => r.kind === 'prism')) type = 'ataque_prisma';
  else if (enemies.some((r) => r.kind === 'collector' || r.kind === 'npc')) type = 'ataque_recaudador';

  const enemyPlayers = enemies.filter((r) => r.kind === 'player');
  const enemiesKilled = enemyPlayers.filter((r) => r.dead).length;
  const players = rows.filter((r) => r.kind === 'player').map((r) => norm(r.name)).sort();
  const fingerprint = crypto.createHash('sha256')
    .update([durations[0] || '?', turns[0] ?? '?', result || '?', players.join(',')].join('|')).digest('hex');

  return {
    result, duration: durations[0] || null, turns: turns[0] ?? null,
    type, typeLabel: TYPE_LABELS[type],
    selfName: selfRow ? selfRow.name : null,
    allies: allies.map(pick), enemies: enemies.map(pick),
    enemyPlayers: enemyPlayers.length, enemiesKilled,
    fingerprint, players,
    errors: [...new Set(errors)], flags: [...new Set(flags)],
  };
}
function pick(r) { return { name: r.name, kind: r.kind, level: r.level, dead: !!r.dead, self: !!r.self }; }

module.exports = { mergeParts, sameName, TYPE_LABELS };
