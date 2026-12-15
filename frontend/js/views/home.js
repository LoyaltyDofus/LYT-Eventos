import { state, el, api, windowBox, fmtDate, fmtDay, countdown, PHASE, KIND, chip, teamTag, asset, icon, countUp, bigClock } from '../core.js';

/** Clasificación con barras animadas */
export function board(rows, { limit } = {}) {
  if (!rows.length) return el('div', { class: 'empty' }, icon('trophy'), 'Aún no hay puntos. ¡Sube el primer combate!');
  const myTeam = state.me && state.me.team && state.me.team.id;
  const max = Math.max(1, ...rows.map((r) => r.points));
  const list = limit ? rows.slice(0, limit) : rows;
  const bars = [];
  const node = el('div', { class: 'board' }, list.map((t, i) => {
    const bar = el('i', { style: { background: t.color } });
    bars.push([bar, Math.max(2, (t.points / max) * 100)]);
    const pts = el('span', {}, '0');
    countUp(pts, t.points, 1000);
    return el('div', { class: 'board-row' + (t.id === myTeam ? ' me' : '') },
      el('span', { class: `rank r${i + 1}` }, i + 1),
      el('div', {}, el('a', { class: 'name', href: `#/equipos/${t.id}`, style: { color: 'inherit' } }, teamTag(t.name, t.color), t.id === myTeam ? chip('Tu equipo', 'gold') : null),
        el('div', { class: 'bar' }, bar)),
      el('div', { class: 'pts' }, pts, el('small', {}, 'pts')));
  }));
  requestAnimationFrame(() => requestAnimationFrame(() => bars.forEach(([b, w]) => { b.style.width = `${w}%`; })));
  return node;
}
// compatibilidad con otras vistas
export function standingsTable(rows) { return board(rows); }

export function eventCard(e) {
  return el('a', { href: `#/eventos/${e.id}`, class: 'tile eventcard' },
    el('div', { class: 'ec-top', style: { backgroundImage: `url("${asset(e.banner) || 'img/dofus-touch-2026.jpg'}")` } }),
    el('div', { class: 'ec-body' },
      el('div', { class: 'row' }, chip(...PHASE[e.phase]), e.is_test ? chip('PRUEBA', 'warn') : null, el('span', { class: 'small muted' }, KIND[e.kind])),
      el('h3', {}, e.name),
      el('div', { class: 'small muted' }, fmtDay(e.start_at), ' al ', fmtDay(e.end_at)),
      e.phase === 'current' ? el('div', { class: 'small', style: { marginTop: '6px' } }, 'Termina en ', countdown(e.end_at))
        : e.phase === 'upcoming' ? el('div', { class: 'small', style: { marginTop: '6px' } }, 'Empieza en ', countdown(e.start_at)) : null));
}

export async function homeView() {
  const d = await api('GET', '/home');
  const me = state.me;
  const h = d.highlight;
  const first = (me.display_name || '').split(' ')[0];
  const myTeam = me.team && h && h.standings ? h.standings.findIndex((t) => t.id === me.team.id) : -1;
  const live = h && h.phase === 'current';

  const hero = el('section', { class: 'hero' },
    el('img', { class: 'hero-bg', src: 'img/bg-1920.jpg', srcset: 'img/bg-1920.jpg 1920w, img/bg-3840.jpg 3840w', sizes: '100vw', alt: '' }),
    el('img', { class: 'hero-art', src: asset(d.banner), alt: '' }),
    el('div', { class: 'overlay' },
      el('div', { class: 'meta' }, `Hola, ${first}`),
      el('h1', {}, h ? h.name : 'Sin eventos por ahora'),
      h ? el('div', { class: 'row' }, chip(PHASE[h.phase][0], PHASE[h.phase][1] + (live ? ' live' : '')), el('span', { class: 'meta' }, KIND[h.kind])) : el('p', { class: 'meta' }, 'Cuando los admins creen un evento lo verás aquí.'),
      h ? el('div', {}, el('div', { class: 'small muted', style: { marginBottom: '6px' } }, live ? 'Termina en' : 'Empieza en'), bigClock(live ? h.end_at : h.start_at)) : null,
      myTeam >= 0 ? el('p', { style: { margin: '4px 0 0', fontWeight: 700 } }, 'Tu equipo va ', el('span', { class: 'gold' }, `${myTeam + 1}º lugar`), ` con ${h.standings[myTeam].points} puntos.`) : null,
      h ? el('div', { class: 'row', style: { marginTop: '6px' } },
        live && (h.modules || []).includes('captures') ? el('a', { class: 'btn lg', href: `#/eventos/${h.id}/subir` }, icon('camera'), 'Subir combate') : null,
        el('a', { class: 'btn ghost', href: `#/eventos/${h.id}` }, 'Ver evento')) : null));

  const todo = d.todo && d.todo.length ? el('section', { class: 'todo' }, el('h2', {}, 'Para ti'),
    el('div', { class: 'todolist' }, d.todo.map((t, i) => el('a', { class: 'todoitem', href: t.link, style: { animationDelay: `${i * 70}ms` } },
      el('span', { class: 'ico' }, icon(t.icon)), el('div', {}, el('b', {}, t.title), el('span', {}, t.sub)), icon('right'))))) : null;
  const actions = el('div', { class: 'actions-grid' },
    el('a', { class: 'action main', href: h && live ? `#/eventos/${h.id}/subir` : '#/subir' }, el('div', { class: 'ico' }, icon('camera')),
      el('div', {}, el('b', {}, 'Subir combate'), el('span', {}, 'Manda la captura de tu pelea y gana puntos para tu equipo.'))),
    el('a', { class: 'action', href: '#/drafts' }, el('div', { class: 'ico' }, icon('dice')),
      el('div', {}, el('b', {}, 'Drafts'), el('span', {}, 'Elige mapas y clases por turnos contra otro equipo.'))),
    el('a', { class: 'action', href: '#/mis-envios' }, el('div', { class: 'ico' }, icon('list')),
      el('div', {}, el('b', {}, 'Mis envíos'), el('span', {}, 'Revisa si tus capturas fueron aprobadas.'))));

  const left = [
    h && h.standings && h.standings.length ? windowBox('Clasificación', board(h.standings, { limit: 8 }), { ico: 'trophy', actions: el('a', { class: 'btn ghost sm', href: `#/eventos/${h.id}` }, 'Ver todo') }) : null,
    windowBox('Anuncios', d.announcements.length ? el('div', { class: 'stack' }, d.announcements.map((a) => el('article', { class: 'tile' },
      el('div', { class: 'row between' }, el('h3', { style: { margin: 0 } }, a.pinned ? '📌 ' : '', a.title), el('span', { class: 'small muted' }, fmtDate(a.created_at))),
      el('p', { class: 'pre', style: { margin: '8px 0 4px' } }, a.body), el('div', { class: 'small muted' }, a.author || 'Admin')))) : el('div', { class: 'empty' }, icon('info'), 'No hay anuncios.'), { ico: 'flag' }),
  ];
  const right = [
    windowBox('Drafts en vivo', d.live_drafts.length ? el('div', { class: 'stack' }, d.live_drafts.map((x) => el('a', { class: 'tile row between', href: `#/drafts/${x.code}` },
      el('span', { style: { fontWeight: 700 } }, x.a, el('span', { class: 'muted' }, ' vs '), x.b), x.status === 'running' ? chip('En vivo', 'lime live') : chip('Esperando', 'warn')))) : el('div', { class: 'empty' }, icon('dice'), 'No hay drafts ahora.'), { ico: 'dice' }),
    d.upcoming.length ? windowBox('Próximos eventos', el('div', { class: 'stack' }, d.upcoming.map(eventCard)), { ico: 'calendar' }) : null,
    !me.team ? windowBox('Sin equipo', el('p', { class: 'muted' }, 'Todavía no tienes equipo. Pide a un administrador que te asigne uno para que tus combates sumen puntos.'), { ico: 'alert' }) : null,
  ];
  return [hero, todo, actions, el('div', { class: 'grid side' }, el('div', {}, left), el('div', {}, right))];
}
