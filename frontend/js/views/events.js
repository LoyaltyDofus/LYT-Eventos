import { state, el, api, windowBox, tabs, fmtDate, fmtDay, countdown, PHASE, KIND, chip, teamTag, itemIcon, asset, icon, bigClock } from '../core.js';
import { board as standingsTable, eventCard } from './home.js';

export async function eventsView() {
  const d = await api('GET', '/events');
  const list = (arr, empty) => (arr.length ? el('div', { class: 'grid g3' }, arr.map(eventCard)) : el('div', { class: 'empty' }, icon('calendar'), empty));
  return [el('div', { class: 'pagehead' }, el('h1', {}, 'Eventos'), el('p', {}, 'Guerras por puntos y torneos de la alianza.')), tabs([
    { key: 'current', label: `Actual (${d.current.length})`, render: () => list(d.current, 'No hay eventos en curso.') },
    { key: 'upcoming', label: `Próximos (${d.upcoming.length})`, render: () => list(d.upcoming, 'No hay eventos programados.') },
    { key: 'past', label: `Pasados (${d.past.length})`, render: () => list(d.past, 'Aún no hay eventos pasados.') },
  ], d.current.length ? 'current' : 'upcoming')];
}

export function scoringTable(s, focus) {
  const rows = [
    ['🏰 Defensa de prisma (ganada)', s.defensa_prisma, 'Máximo'],
    ['⚔️ Victoria en agresión a alianza enemiga', s.victoria_agresion, 'Aplica focus'],
    ['🔮 Victoria atacando prisma enemigo', s.victoria_ataque_prisma, 'Aplica focus'],
    ['💰 Victoria atacando recaudador enemigo', s.victoria_ataque_recaudador, 'Aplica focus'],
    ['☠️ Derrota: por cada enemigo eliminado', s.por_eliminado_en_derrota, s.derrota_aplica_focus ? 'Aplica focus' : ''],
    ['🪙 Defensa de recaudador (ganada)', s.defensa_recaudador, 'Mínimo'],
  ];
  if (s.eliminados_en_victoria > 0) rows.push(['➕ Victoria: extra por enemigo eliminado', s.eliminados_en_victoria, '']);
  return el('div', {},
    el('table', { class: 't' }, el('thead', {}, el('tr', {}, el('th', {}, 'Acción'), el('th', { class: 'num' }, 'Puntos'), el('th', {}, 'Nota'))),
      el('tbody', {}, rows.map((r) => el('tr', {}, el('td', {}, r[0]), el('td', { class: 'num' }, el('b', { class: 'gold' }, r[1])), el('td', { class: 'small muted' }, r[2]))))),
    el('p', { class: 'small' }, '🎯 Focus principal: ', focus ? el('b', { class: 'lime' }, focus.name, focus.tag ? ` [${focus.tag}]` : '') : 'ninguno',
      focus ? ` — los puntos que aplican se multiplican ×${s.multiplicador_focus}` : ''));
}

export function restrictionsBox(r) {
  const has = r.banned_classes.length || r.allowed_maps.length || r.team_size || r.max_same_class || r.notes;
  if (!has) return el('div', { class: 'empty' }, 'Este evento no tiene restricciones de razas ni mapas.');
  return el('div', { class: 'stack' },
    r.team_size ? el('div', {}, '👥 Tamaño de equipo: ', el('b', {}, `${r.team_size} vs ${r.team_size}`)) : null,
    r.max_same_class ? el('div', {}, '🔁 Máximo de la misma clase por equipo: ', el('b', {}, r.max_same_class)) : null,
    r.banned_classes.length ? el('div', {}, el('h3', {}, 'Razas prohibidas'), r.banned_classes.map((c) => el('span', { class: 'class-badge' }, c.img ? el('img', { src: asset(c.img), alt: '' }) : null, c.name))) : null,
    r.allowed_maps.length ? el('div', {}, el('h3', {}, 'Mapas de Koliseo permitidos'), el('div', {}, r.allowed_maps.map((m) => el('div', { class: 'map-badge' }, m.img ? el('img', { src: asset(m.img), alt: '' }) : null, el('span', {}, m.name))))) : null,
    r.notes ? el('div', { class: 'tile pre' }, r.notes) : null);
}

export function bracketView(matches) {
  const po = matches.filter((m) => m.stage === 'playoffs');
  if (!po.length) return el('div', { class: 'empty' }, 'Los playoffs aún no se generan.');
  const rounds = [...new Set(po.map((m) => m.round))].sort((a, b) => a - b);
  const total = rounds.length;
  const name = (r) => (r === total ? 'Final' : r === total - 1 ? 'Semifinal' : r === total - 2 ? 'Cuartos' : `Ronda ${r}`);
  return el('div', { class: 'bracket' }, rounds.map((r) => el('div', { class: 'round' }, el('h4', {}, name(r)),
    po.filter((m) => m.round === r).sort((a, b) => a.slot - b.slot).map(matchBox))));
}
export function matchBox(m) {
  const side = (id, nm, col, sc) => el('div', { class: 'side' + (m.winner && m.winner === id ? ' win' : '') }, id ? teamTag(nm, col) : el('span', { class: 'muted' }, 'Por definir'), el('b', {}, m.status === 'scheduled' ? '' : sc));
  return el('div', { class: 'match' },
    side(m.team_a, m.team_a_name, m.team_a_color, m.score_a), side(m.team_b, m.team_b_name, m.team_b_color, m.score_b),
    el('div', { class: 'meta row between' }, m.scheduled_at ? fmtDate(m.scheduled_at) : (m.status === 'done' ? 'Finalizado' : 'Sin fecha'),
      m.draft_id ? el('a', { href: `#/drafts/${m.draft_id}` }, 'Draft ▸') : null));
}

export async function eventDetailView(id) {
  const d = await api('GET', `/events/${id}`);
  const e = d.event;
  const live = e.phase === 'current';
  const header = el('section', { class: 'hero' },
    el('img', { class: 'hero-bg', src: 'img/bg-1920.jpg', srcset: 'img/bg-1920.jpg 1920w, img/bg-3840.jpg 3840w', sizes: '100vw', alt: '' }),
    el('img', { class: 'hero-art', src: asset(e.banner) || 'img/dofus-touch-2026.jpg', alt: '' }),
    el('div', { class: 'overlay' },
      el('div', { class: 'row' }, chip(PHASE[e.phase][0], PHASE[e.phase][1] + (live ? ' live' : '')), e.is_test ? chip('PRUEBA: solo superadmins', 'warn') : null, el('span', { class: 'meta' }, KIND[e.kind])),
      el('h1', {}, e.name),
      el('div', { class: 'meta' }, fmtDate(e.start_at), ' al ', fmtDate(e.end_at)),
      e.phase !== 'past' ? el('div', {}, el('div', { class: 'small muted', style: { marginBottom: '6px' } }, live ? 'Termina en' : 'Empieza en'), bigClock(live ? e.end_at : e.start_at)) : null,
      el('div', { class: 'row', style: { marginTop: '6px' } },
        e.kind === 'pvp_puntos' && live ? el('a', { class: 'btn lg', href: `#/eventos/${e.id}/subir` }, icon('camera'), 'Subir combate') : null,
        e.kind === 'torneo' ? el('a', { class: 'btn ghost', href: '#/drafts' }, icon('dice'), 'Drafts') : null)));

  const info = () => el('div', { class: 'grid g2' },
    el('section', { class: 'window' }, el('div', { class: 'wbody stack', style: { paddingTop: '20px' } }, el('h3', {}, 'De qué trata'), el('p', { class: 'pre' }, e.description || '—'),
      el('h3', {}, 'Reglas'), el('div', { class: 'tile pre' }, e.rules || 'Sin reglas publicadas.'),
      e.prizes ? [el('h3', {}, 'Premios'), el('div', { class: 'tile pre' }, e.prizes)] : null)),
    el('section', { class: 'window' }, el('div', { class: 'wbody stack', style: { paddingTop: '20px' } },
      e.kind === 'pvp_puntos' ? [el('h3', {}, 'Sistema de puntos'), scoringTable(d.scoring, d.focus),
        el('h3', {}, 'Cómo entregar capturas'), el('ul', { class: 'small list-reasons' },
          el('li', {}, 'Captura la ventana "Resultado del combate" completa: debe verse Victoria/Derrota, la duración y ambos bandos.'),
          el('li', {}, 'Si no cabe, sube 2 o más capturas con scroll del mismo combate (máx. 4).'),
          el('li', {}, 'Recortar está permitido. Editar, retocar o usar IA = rechazo automático y sanción.'),
          el('li', {}, 'Cada combate solo puede subirse una vez (aunque lo suba otra persona).'),
          el('li', {}, 'Debe aparecer tu personaje con la flecha verde (el que tomó la captura).'),
          el('li', {}, e.auto_approve ? 'Las capturas válidas se aprueban automáticamente; las dudosas van a revisión.' : 'Todas las capturas son revisadas por un admin.'))] : null,
      d.teams.length ? [el('h3', {}, 'Equipos participantes'), el('div', { class: 'row' }, d.teams.map((t) => el('a', { class: 'chip', href: `#/equipos/${t.id}` }, teamTag(t.name, t.color))))] : null)));

  const items = [{ key: 'info', label: 'Información', render: info }];
  if (e.kind === 'pvp_puntos') {
    items.push({ key: 'tabla', label: 'Clasificación', render: () => windowBox('Clasificación de equipos', standingsTable(d.standings), { ico: 'trophy' }) });
    items.push({ key: 'jug', label: 'Jugadores', render: () => windowBox('Mejores jugadores', d.ranking.length ? el('table', { class: 't' },
      el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Jugador'), el('th', {}, 'Personajes'), el('th', { class: 'num' }, 'Combates'), el('th', { class: 'num' }, 'Puntos aportados'), el('th', { class: 'num' }, 'Capturas subidas'))),
      el('tbody', {}, d.ranking.map((p, i) => el('tr', { class: p.user_id === state.me.id ? 'me' : '' }, el('td', {}, el('span', { class: `rank r${i + 1}` }, i + 1)), el('td', {}, p.name),
        el('td', { class: 'small muted' }, p.characters.join(', ')), el('td', { class: 'num' }, p.fights), el('td', { class: 'num' }, el('b', { class: 'gold' }, p.points)), el('td', { class: 'num' }, p.uploads))))) : el('div', { class: 'empty' }, 'Sin datos aún.'), { ico: 'star' }) });
    items.push({ key: 'comb', label: 'Combates', render: () => windowBox('Últimos combates aprobados', d.fights.length ? el('div', { class: 'tablewrap' }, el('table', { class: 't' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Fecha'), el('th', {}, 'Equipo'), el('th', {}, 'Resultado'), el('th', {}, 'Tipo'), el('th', {}, 'Alianza'), el('th', { class: 'num' }, 'Eliminados'), el('th', { class: 'num' }, 'Puntos'), el('th', {}, 'Subió'))),
      el('tbody', {}, d.fights.map((f) => el('tr', {}, el('td', { class: 'small' }, fmtDate(f.created_at)), el('td', {}, teamTag(f.team, f.team_color)),
        el('td', {}, f.result === 'victoria' ? chip('🏆 Victoria', 'ok') : chip('💀 Derrota', 'bad')), el('td', {}, f.type_label),
        el('td', {}, f.alliance || '—', f.is_focus ? ' 🎯' : ''), el('td', { class: 'num' }, f.enemies_killed), el('td', { class: 'num' }, el('b', { class: 'gold' }, f.points)), el('td', { class: 'small' }, f.uploader)))))) : el('div', { class: 'empty' }, 'Aún no hay combates aprobados.'), { ico: 'sword' }) });
    items.push({ key: 'ali', label: 'Alianzas enemigas', render: () => windowBox('Contra quién peleamos', d.allianceStats.length ? el('table', { class: 't' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Alianza'), el('th', { class: 'num' }, 'Combates'), el('th', { class: 'num' }, 'Victorias LYT'), el('th', { class: 'num' }, 'Eliminados'))),
      el('tbody', {}, d.allianceStats.map((a) => el('tr', {}, el('td', {}, a.name, d.focus && d.focus.name === a.name ? ' 🎯' : ''), el('td', { class: 'num' }, a.fights), el('td', { class: 'num' }, a.wins), el('td', { class: 'num' }, a.kills))))) : el('div', { class: 'empty' }, 'Sin datos aún.'), { ico: 'target' }) });
  }
  if (e.kind === 'torneo' || d.matches.length) {
    items.push({ key: 'grupos', label: 'Fase de grupos', render: () => (d.tournamentTable.length && d.matches.some((m) => m.stage === 'grupos') ? el('section', { class: 'window' }, el('div', { class: 'wbody', style: { paddingTop: '20px' } },
      el('table', { class: 't' }, el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Equipo'), el('th', { class: 'num' }, 'PJ'), el('th', { class: 'num' }, 'G'), el('th', { class: 'num' }, 'P'), el('th', { class: 'num' }, 'Rondas +/-'))),
        el('tbody', {}, d.tournamentTable.map((t, i) => el('tr', {}, el('td', {}, el('span', { class: `rank r${i + 1}` }, i + 1)), el('td', {}, teamTag(t.name, t.color)), el('td', { class: 'num' }, t.played), el('td', { class: 'num' }, t.wins), el('td', { class: 'num' }, t.losses), el('td', { class: 'num' }, `${t.rounds_for}-${t.rounds_against}`))))),
      el('h3', { style: { marginTop: '14px' } }, 'Partidas'), el('div', { class: 'grid g3' }, d.matches.filter((m) => m.stage === 'grupos').map(matchBox)))) : el('div', { class: 'empty' }, 'Sin fase de grupos.')) });
    items.push({ key: 'playoffs', label: 'Playoffs', render: () => windowBox('Playoffs', bracketView(d.matches), { ico: 'trophy' }) });
  }
  items.push({ key: 'restr', label: 'Restricciones', render: () => windowBox('Razas y mapas', restrictionsBox(d.restrictions), { ico: 'map' }) });

  return [header, tabs(items, e.kind === 'pvp_puntos' && e.phase !== 'upcoming' ? 'tabla' : 'info')];
}
