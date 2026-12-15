import { state, el, api, windowBox, tabs, fmtDate, fmtDay, countdown, PHASE, KIND, chip, teamTag, itemIcon, asset, icon, bigClock, mount } from '../core.js';
import { eventCard } from './home.js';

export async function eventsView() {
  const d = await api('GET', '/events');
  const all = [...d.current, ...d.upcoming, ...d.past];
  const list = (arr, empty) => (arr.length ? el('div', { class: 'grid g3' }, arr.map(eventCard)) : el('div', { class: 'empty' }, icon('calendar'), empty));
  let mode = (() => { try { return localStorage.getItem('lyt_events_view') || 'list'; } catch (e) { return 'list'; } })();
  const body = el('div');
  const toggle = el('div', { class: 'seg mini' });
  const draw = () => {
    toggle.replaceChildren(
      el('button', { class: mode === 'list' ? 'on' : '', onclick: () => { mode = 'list'; save(); draw(); } }, icon('list'), 'Lista'),
      el('button', { class: mode === 'cal' ? 'on' : '', onclick: () => { mode = 'cal'; save(); draw(); } }, icon('calendar'), 'Calendario'));
    mount(body, mode === 'cal' ? calendar(all) : tabs([
      { key: 'current', label: `Ahora (${d.current.length})`, render: () => list(d.current, 'No hay eventos en curso.') },
      { key: 'upcoming', label: `Próximos (${d.upcoming.length})`, render: () => list(d.upcoming, 'No hay eventos programados.') },
      { key: 'past', label: `Pasados (${d.past.length})`, render: () => list(d.past, 'Aún no hay eventos pasados.') },
    ], d.current.length ? 'current' : 'upcoming'));
  };
  const save = () => { try { localStorage.setItem('lyt_events_view', mode); } catch (e) { /* */ } };
  draw();
  return [el('div', { class: 'pagehead row between' }, el('div', {}, el('h1', {}, 'Eventos'), el('p', {}, 'Guerras, torneos, retos, concursos y actividades de la alianza.')), toggle), body];
}

/** Calendario mensual con los eventos como barras */
function calendar(events) {
  let ref = new Date(); ref.setDate(1); ref.setHours(0, 0, 0, 0);
  const box = el('section', { class: 'window cal' });
  const DOW = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const COLORS = ['#e8b52a', '#a6d64b', '#4ea3ff', '#e8673f', '#c78bff', '#4fd1c5'];
  const draw = () => {
    const y = ref.getFullYear(), m = ref.getMonth();
    const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
    const offset = (first.getDay() + 6) % 7;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const cells = [];
    for (let i = 0; i < offset; i++) cells.push(el('div', { class: 'cday out' }));
    for (let dd = 1; dd <= days; dd++) {
      const d0 = new Date(y, m, dd).getTime(), d1 = d0 + 864e5;
      const evs = events.filter((e) => e.start_at < d1 && e.end_at >= d0);
      cells.push(el('div', { class: 'cday' + (d0 === today.getTime() ? ' today' : '') }, el('span', { class: 'n' }, dd),
        evs.slice(0, 3).map((e) => el('a', { class: 'cev', href: `#/eventos/${e.id}`, title: e.name, style: { background: COLORS[e.id % COLORS.length] } }, e.name)),
        evs.length > 3 ? el('span', { class: 'small muted' }, `+${evs.length - 3}`) : null));
    }
    mount(box, el('div', { class: 'wtitle' },
      el('button', { class: 'btn ghost icon sm', 'aria-label': 'Mes anterior', onclick: () => { ref.setMonth(ref.getMonth() - 1); draw(); } }, icon('left')),
      el('span', { style: { flex: 1, textAlign: 'center' } }, ((t) => t.charAt(0).toUpperCase() + t.slice(1))(first.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }))),
      el('button', { class: 'btn ghost icon sm', 'aria-label': 'Mes siguiente', onclick: () => { ref.setMonth(ref.getMonth() + 1); draw(); } }, icon('right'))),
    el('div', { class: 'wbody' }, el('div', { class: 'cgrid' }, DOW.map((x) => el('div', { class: 'cdow' }, x)), cells)));
  };
  draw();
  return box;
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

export { eventDetailView } from './event.js';
