import { state, el, api, windowBox, fmtDate, countdown, PHASE, KIND, chip, teamTag, fmtDay, asset } from '../core.js';

export function standingsTable(rows, { compact = false } = {}) {
  if (!rows.length) return el('div', { class: 'empty' }, 'Aún no hay puntos registrados.');
  const myTeam = state.me && state.me.team && state.me.team.id;
  return el('div', { class: 'tablewrap' }, el('table', { class: 't' },
    el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Equipo'), el('th', { class: 'num' }, 'Puntos'),
      compact ? null : [el('th', { class: 'num' }, 'Combates'), el('th', { class: 'num' }, 'Victorias'), el('th', { class: 'num' }, 'Derrotas'),
        el('th', { class: 'num' }, 'Eliminados'), el('th', { class: 'num' }, 'Def. prisma'), el('th', { class: 'num' }, 'Def. recaud.'), el('th', { class: 'num' }, 'Ajustes')])),
    el('tbody', {}, rows.map((t, i) => el('tr', { class: t.id === myTeam ? 'me' : '' },
      el('td', {}, el('span', { class: `rank r${i + 1}` }, i + 1)),
      el('td', {}, el('a', { href: `#/equipos/${t.id}` }, teamTag(t.name, t.color))),
      el('td', { class: 'num' }, el('b', { class: 'gold' }, t.points)),
      compact ? null : [el('td', { class: 'num' }, t.fights), el('td', { class: 'num' }, t.wins), el('td', { class: 'num' }, t.losses), el('td', { class: 'num' }, t.kills),
        el('td', { class: 'num' }, t.prism_def), el('td', { class: 'num' }, t.collector_def), el('td', { class: 'num' }, t.adjustments)])))));
}

export function eventCard(e) {
  return el('a', { href: `#/eventos/${e.id}`, class: 'tile', style: { display: 'block', color: 'inherit', textDecoration: 'none' } },
    el('div', { class: 'row between' }, el('h3', { style: { margin: 0 } }, e.name), chip(...PHASE[e.phase])),
    el('div', { class: 'small muted' }, KIND[e.kind], ' · ', fmtDay(e.start_at), ' → ', fmtDay(e.end_at)),
    e.description ? el('p', { class: 'small pre' }, e.description.slice(0, 180)) : null,
    e.phase === 'current' ? el('div', { class: 'small' }, 'Termina en ', countdown(e.end_at)) : e.phase === 'upcoming' ? el('div', { class: 'small' }, 'Empieza en ', countdown(e.start_at)) : null);
}

export async function homeView() {
  const d = await api('GET', '/home');
  const me = state.me;
  const h = d.highlight;
  const hero = el('div', { class: 'hero' },
    el('img', { class: 'banner', src: asset(d.banner), alt: 'Dofus Touch ' + d.season_year }),
    el('div', { class: 'overlay' },
      el('img', { src: 'img/lyt-shield.png', alt: 'LYT' }),
      el('div', {},
        el('h1', {}, h ? h.name : `Temporada ${d.season_year}`),
        h ? el('div', {}, chip(...PHASE[h.phase]), ' ', KIND[h.kind], ' · ',
          h.phase === 'current' ? ['Termina en ', countdown(h.end_at)] : ['Empieza en ', countdown(h.start_at)]) : el('div', { class: 'muted' }, 'Sin eventos activos por ahora'),
        h ? el('div', { class: 'row', style: { marginTop: '10px' } },
          el('a', { class: 'btn gold', href: `#/eventos/${h.id}` }, 'Ver evento'),
          h.kind === 'pvp_puntos' && h.phase === 'current' ? el('a', { class: 'btn', href: `#/eventos/${h.id}/subir` }, '📸 Subir combate') : null) : null)));

  const left = [
    h && h.kind === 'pvp_puntos' ? windowBox('Clasificación en vivo', standingsTable(h.standings, { compact: true })) : null,
    windowBox('Anuncios', d.announcements.length ? el('div', { class: 'stack' }, d.announcements.map((a) => el('div', { class: 'tile' },
      el('div', { class: 'row between' }, el('h3', { style: { margin: 0 } }, a.pinned ? '📌 ' : '', a.title), el('span', { class: 'small muted' }, fmtDate(a.created_at))),
      el('p', { class: 'pre', style: { marginBottom: 0 } }, a.body), el('div', { class: 'small muted' }, '— ', a.author || 'Admin')))) : el('div', { class: 'empty' }, 'Sin anuncios.')),
  ];
  const right = [
    windowBox('Mi ficha', el('dl', { class: 'kv' },
      el('dt', {}, 'Equipo'), el('dd', {}, me.team ? el('a', { href: `#/equipos/${me.team.id}` }, teamTag(me.team.name, me.team.color)) : el('span', { class: 'warn' }, 'Sin equipo asignado')),
      el('dt', {}, 'Gremio'), el('dd', {}, me.guild ? me.guild.name : '—', ' · ', me.guild_rank),
      el('dt', {}, 'Personajes'), el('dd', {}, me.characters.filter((c) => c.status === 'approved').map((c) => c.name).join(', ') || '—'))),
    windowBox('Drafts en vivo', d.live_drafts.length ? el('div', { class: 'stack' }, d.live_drafts.map((x) => el('a', { class: 'tile', href: `#/drafts/${x.code}`, style: { display: 'block' } },
      x.a, ' vs ', x.b, ' ', chip(x.status === 'running' ? 'En curso' : 'Esperando', x.status === 'running' ? 'lime' : 'warn')))) : el('div', { class: 'empty' }, 'No hay drafts activos.')),
    d.upcoming.length ? windowBox('Próximos eventos', el('div', { class: 'stack' }, d.upcoming.map(eventCard))) : null,
  ];
  return [hero, el('div', { class: 'grid side' }, el('div', {}, left), el('div', {}, right))];
}
