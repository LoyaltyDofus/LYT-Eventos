// Administración de eventos modulares: asistente de creación y panel "Gestionar" por evento.
import { state, el, api, windowBox, tabs, toast, chip, mount, modal, icon, fmtDate, toLocalInput, fromLocalInput, teamTag, itemIcon, download, authImg } from '../core.js';
import { MODULE_INFO } from './event.js';

export const TEMPLATES = [
  { key: 'pvp', icon: 'sword', name: 'Guerra PvP', desc: 'Puntos por combates con capturas: ataques, defensas de prisma y recaudador.', modules: ['captures', 'ranking'], mode: 'teams' },
  { key: 'torneo', icon: 'trophy', name: 'Torneo PvP', desc: 'Inscripción, llaves de playoffs y drafts de mapas y clases.', modules: ['signup', 'bracket', 'drafts'], mode: 'teams' },
  { key: 'retos', icon: 'star', name: 'Retos de la alianza', desc: 'Misiones con prueba (mazmorras, logros, recolección…) que dan puntos.', modules: ['challenges', 'ranking'], mode: 'teams' },
  { key: 'concurso', icon: 'image', name: 'Concurso de capturas', desc: 'Moda, decoración, mejor captura… todos suben y votan.', modules: ['contest'], mode: 'solo' },
  { key: 'actividad', icon: 'calendar', name: 'Actividad o reunión', desc: 'Noche de mazmorras, reunión, salida en grupo. Con lista y sorteo.', modules: ['signup', 'raffle'], mode: 'solo' },
  { key: 'libre', icon: 'settings', name: 'Personalizado', desc: 'Empieza vacío y activa los módulos que quieras.', modules: [], mode: 'teams' },
];
const ICONS = ['trophy', 'sword', 'castle', 'star', 'calendar', 'dice', 'image', 'users', 'flag', 'target', 'skull', 'map'];
const SCORING_LABELS = {
  defensa_prisma: 'Defensa de prisma (máximo)', victoria_agresion: 'Victoria en agresión', victoria_ataque_prisma: 'Victoria atacando prisma',
  victoria_ataque_recaudador: 'Victoria atacando recaudador', por_eliminado_en_derrota: 'Derrota: por enemigo eliminado', defensa_recaudador: 'Defensa de recaudador (mínimo)',
  multiplicador_focus: 'Multiplicador focus', eliminados_en_victoria: 'Victoria: extra por eliminado (0 = no)',
};
const act = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, true); throw e; } };

/* ======================= Asistente ======================= */
export async function eventWizard(ev) {
  const [cat, alliances] = await Promise.all([api('GET', '/catalog'), api('GET', '/alliances')]);
  const f = ev ? {
    ...ev, start_at: ev.start_at, end_at: ev.end_at, teams: ev.teams || [], restrictions: ev.restrictions || {}, scoring: ev.scoring || {},
    config: { attendance_points: 0, contest: { votes_per_user: 3, max_entries: 1, prizes: [10, 6, 3] }, ...(ev.config || {}) }, notify: false,
  } : {
    name: '', description: '', rules: '', prizes: '', icon: 'trophy', modules: [], mode: 'teams', location: '', capacity: '',
    start_at: Date.now() + 864e5, end_at: Date.now() + 8 * 864e5, teams: [], focus_alliance_id: null, auto_approve: true, published: true, notify: true,
    scoring: {}, restrictions: {}, config: { attendance_points: 0, contest: { votes_per_user: 3, max_entries: 1, prizes: [10, 6, 3] } },
  };
  const STEPS = ev ? ['Datos', 'Módulos', 'Detalles'] : ['Tipo', 'Datos', 'Módulos', 'Detalles'];
  let step = 0;
  const box = el('div');
  const stepper = () => el('div', { class: 'steps' }, STEPS.flatMap((l, i) => [
    i ? el('div', { class: 'line' + (i <= step ? ' done' : '') }) : null,
    el('button', { type: 'button', class: 'st' + (i === step ? ' on' : '') + (i < step ? ' done' : ''), style: { background: 'none', border: 0, cursor: 'pointer', color: 'inherit', font: 'inherit' }, onclick: () => { if (ev || i < step) go(i); } }, el('i', {}, i < step ? '✓' : i + 1), el('span', {}, l)),
  ]));
  const go = (n, back = n < step) => { step = n; mount(box, stepper(), el('div', { class: 'stepbody' + (back ? ' back' : '') }, render(STEPS[n]))); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const nav = (validate) => el('div', { class: 'row between', style: { marginTop: '20px' } },
    step ? el('button', { class: 'btn ghost', onclick: () => go(step - 1, true) }, icon('left'), 'Atrás') : el('span'),
    step < STEPS.length - 1 ? el('button', { class: 'btn lg', onclick: () => { if (!validate || validate()) go(step + 1); } }, 'Siguiente', icon('right'))
      : el('button', { class: 'btn gold lg', onclick: save }, icon('check'), ev ? 'Guardar cambios' : 'Crear evento'));

  function render(name) {
    if (name === 'Tipo') {
      return el('div', {}, el('h2', {}, '¿Qué tipo de evento quieres hacer?'), el('p', { class: 'muted' }, 'Elige una plantilla. Después puedes activar o quitar módulos.'),
        el('div', { class: 'templates' }, TEMPLATES.map((t) => el('button', { class: 'tpl', onclick: () => { f.modules = [...t.modules]; f.mode = t.mode; f.icon = t.icon === 'settings' ? 'trophy' : t.icon; f.template = t.key; go(1); } },
          el('span', { class: 'ico' }, icon(t.icon)), el('b', {}, t.name), el('span', {}, t.desc),
          t.modules.length ? el('div', { class: 'row', style: { gap: '4px', marginTop: '8px' } }, t.modules.map((m) => chip(MODULE_INFO[m].label))) : null))));
    }
    if (name === 'Datos') {
      const iconPick = el('div', { class: 'iconpick' });
      const drawIcons = () => iconPick.replaceChildren(...ICONS.map((i) => el('button', { type: 'button', class: f.icon === i ? 'on' : '', 'aria-label': i, onclick: () => { f.icon = i; drawIcons(); } }, icon(i))));
      drawIcons();
      const inp = (k, attrs) => el('input', { value: f[k] ?? '', oninput: (e) => { f[k] = e.target.value; }, ...attrs });
      const modeSeg = el('div', { class: 'choices' });
      const drawMode = () => modeSeg.replaceChildren(...[['teams', 'Por equipos', 'users'], ['solo', 'Individual', 'user']].map(([v, l, i]) => el('button', { type: 'button', class: 'choice' + (f.mode === v ? ' on' : ''), onclick: () => { f.mode = v; drawMode(); } }, icon(i), l)));
      drawMode();
      return el('div', {},
        el('div', { class: 'field' }, el('label', {}, 'Nombre del evento'), inp('name', { maxlength: 80, placeholder: 'Ej. Guerra de Prismas de Diciembre', autofocus: true })),
        el('div', { class: 'field' }, el('label', {}, 'Ícono'), iconPick),
        el('div', { class: 'grid g2' },
          el('div', { class: 'field' }, el('label', {}, 'Empieza'), el('input', { type: 'datetime-local', value: toLocalInput(f.start_at), onchange: (e) => { f.start_at = fromLocalInput(e.target.value); } })),
          el('div', { class: 'field' }, el('label', {}, 'Termina'), el('input', { type: 'datetime-local', value: toLocalInput(f.end_at), onchange: (e) => { f.end_at = fromLocalInput(e.target.value); } }))),
        el('div', { class: 'grid g2' },
          el('div', { class: 'field' }, el('label', {}, '¿Cómo compiten?'), modeSeg),
          el('div', { class: 'field' }, el('label', {}, 'Lugar en el juego (opcional)'), inp('location', { maxlength: 80, placeholder: 'Ej. Zaap de Astrub [5,-18]' }))),
        el('div', { class: 'field' }, el('label', {}, 'Descripción'), el('textarea', { maxlength: 3000, placeholder: 'Explica en pocas palabras de qué trata', oninput: (e) => { f.description = e.target.value; } }, f.description || '')),
        nav(() => { if ((f.name || '').trim().length < 3) { toast('Ponle un nombre al evento', true); return false; } if (f.end_at <= f.start_at) { toast('La fecha de fin debe ser después del inicio', true); return false; } return true; }));
    }
    if (name === 'Módulos') {
      const list = el('div', { class: 'modules' });
      const drawMods = () => list.replaceChildren(...Object.entries(MODULE_INFO).map(([k, info]) => {
        const on = f.modules.includes(k);
        return el('div', { class: 'modcard' + (on ? ' on' : '') },
          el('button', { type: 'button', class: 'modhead', onclick: () => { f.modules = on ? f.modules.filter((x) => x !== k) : [...f.modules, k]; drawMods(); } },
            el('span', { class: 'ico' }, icon(info.icon)), el('div', {}, el('b', {}, info.label), el('span', { class: 'small muted' }, info.desc)), el('span', { class: 'switch' + (on ? ' on' : '') })),
          on ? moduleConfig(k) : null);
      }));
      drawMods();
      return el('div', {}, el('h2', {}, 'Módulos del evento'), el('p', { class: 'muted' }, 'Activa lo que necesita tu evento. Cada módulo agrega su propia sección en la página del evento.'), list,
        nav(() => { if (!f.modules.length) { toast('Activa al menos un módulo', true); return false; } return true; }));
    }
    // Detalles
    const teamsBox = el('div', { class: 'choices' });
    const drawTeams = () => teamsBox.replaceChildren(...cat.teams.map((t) => el('button', { type: 'button', class: 'choice' + (f.teams.includes(t.id) ? ' on' : ''), onclick: () => { f.teams = f.teams.includes(t.id) ? f.teams.filter((x) => x !== t.id) : [...f.teams, t.id]; drawTeams(); } }, el('span', { class: 'dot', style: { background: t.color } }), t.name)));
    drawTeams();
    return el('div', {},
      f.mode === 'teams' ? el('div', { class: 'field' }, el('label', {}, 'Equipos que participan'), teamsBox, el('span', { class: 'hint' }, 'Si no eliges ninguno, participan todos. El orden en que los eliges es la siembra del torneo.')) : null,
      el('div', { class: 'grid g2' },
        el('div', { class: 'field' }, el('label', {}, 'Reglas'), el('textarea', { maxlength: 10000, placeholder: 'Una regla por línea', oninput: (e) => { f.rules = e.target.value; } }, f.rules || '')),
        el('div', { class: 'field' }, el('label', {}, 'Premios'), el('textarea', { maxlength: 2000, placeholder: 'Ej. 1er lugar: 50M kamas', oninput: (e) => { f.prizes = e.target.value; } }, f.prizes || ''))),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !!f.published, onchange: (e) => { f.published = e.target.checked; } }), 'Publicado (visible para la alianza)'),
      !ev ? el('label', { class: 'check', style: { marginTop: '8px' } }, el('input', { type: 'checkbox', checked: !!f.notify, onchange: (e) => { f.notify = e.target.checked; } }), 'Avisar a todos los miembros') : null,
      el('div', { class: 'tile', style: { marginTop: '16px' } }, el('b', {}, 'Resumen: '), f.name, ' · ', f.mode === 'solo' ? 'individual' : 'por equipos', ' · ', f.modules.map((m) => MODULE_INFO[m].label).join(', ')),
      nav());
  }

  function moduleConfig(k) {
    const n = (label, get, set, attrs = {}) => el('div', {}, el('label', {}, label), el('input', { type: 'number', step: '0.5', min: 0, value: get() ?? '', oninput: (e) => set(e.target.value), ...attrs }));
    if (k === 'captures') {
      return el('div', { class: 'modcfg' },
        el('div', { class: 'grid g2' },
          el('div', {}, el('label', {}, 'Alianza focus (vale más)'), el('select', { onchange: (e) => { f.focus_alliance_id = e.target.value || null; } }, el('option', { value: '' }, 'Ninguna'),
            alliances.map((a) => el('option', { value: a.id, selected: String(f.focus_alliance_id) === String(a.id) }, a.name)))),
          el('label', { class: 'check', style: { alignSelf: 'end' } }, el('input', { type: 'checkbox', checked: !!f.auto_approve, onchange: (e) => { f.auto_approve = e.target.checked; } }), 'Aprobar solas las capturas sin alertas')),
        el('details', {}, el('summary', {}, 'Puntos por tipo de combate'),
          el('div', { class: 'grid g3', style: { marginTop: '10px' } }, Object.entries(SCORING_LABELS).map(([key, l]) => n(l, () => f.scoring[key], (v) => { f.scoring[key] = v; }, { placeholder: 'por defecto' })))));
    }
    if (k === 'signup') {
      return el('div', { class: 'modcfg grid g2' },
        n('Cupo máximo (vacío = sin límite)', () => f.capacity, (v) => { f.capacity = v; }, { step: 1 }),
        n('Puntos por asistir (0 = no da puntos)', () => f.config.attendance_points, (v) => { f.config.attendance_points = v; }));
    }
    if (k === 'contest') {
      const c = f.config.contest;
      return el('div', { class: 'modcfg' }, el('div', { class: 'grid g3' },
        n('Votos por persona', () => c.votes_per_user, (v) => { c.votes_per_user = v; }, { step: 1, min: 1 }),
        n('Participaciones por persona', () => c.max_entries, (v) => { c.max_entries = v; }, { step: 1, min: 1 }),
        el('div', {}, el('label', {}, 'Puntos para 1º, 2º y 3º'), el('div', { class: 'row', style: { flexWrap: 'nowrap' } }, [0, 1, 2].map((i) => el('input', { type: 'number', min: 0, value: c.prizes[i] ?? '', oninput: (e) => { c.prizes[i] = Number(e.target.value) || 0; } }))))));
    }
    if (k === 'drafts' || k === 'bracket') {
      if (k === 'bracket' && f.modules.includes('drafts')) return el('div', { class: 'modcfg small muted' }, 'Las llaves se generan desde Gestionar → Torneo después de guardar.');
      const r = f.restrictions;
      r.banned_classes = r.banned_classes || []; r.allowed_maps = r.allowed_maps || [];
      const chk = (arr, items, kind) => el('div', { class: 'choices' }, items.map((it) => {
        const b = el('button', { type: 'button', class: 'choice' + (arr.includes(it.id) ? ' on' : ''), onclick: () => { const i = arr.indexOf(it.id); if (i >= 0) arr.splice(i, 1); else arr.push(it.id); b.classList.toggle('on'); } },
          el('span', { class: 'mini-ic' }, itemIcon(it, kind)), it.name);
        return b;
      }));
      return el('div', { class: 'modcfg' },
        el('div', { class: 'grid g2' }, n('Tamaño de equipo (ej. 3 = 3vs3)', () => r.team_size, (v) => { r.team_size = v; }, { step: 1, min: 1 }), n('Máx. misma clase por equipo', () => r.max_same_class, (v) => { r.max_same_class = v; }, { step: 1, min: 1 })),
        el('label', { style: { marginTop: '12px' } }, 'Razas PROHIBIDAS'), chk(r.banned_classes, cat.classes, 'class'),
        el('label', { style: { marginTop: '12px' } }, 'Mapas permitidos (ninguno = todos)'), cat.maps.length ? chk(r.allowed_maps, cat.maps, 'map') : el('p', { class: 'small muted' }, 'Aún no hay mapas. Agrégalos en Admin → Clases y mapas.'),
        el('div', { style: { marginTop: '12px' } }, el('label', {}, 'Notas'), el('input', { value: r.notes || '', maxlength: 2000, oninput: (e) => { r.notes = e.target.value; } })));
    }
    if (k === 'challenges') return el('div', { class: 'modcfg small muted' }, 'Los retos se agregan en Gestionar → Retos después de guardar.');
    if (k === 'raffle') return el('div', { class: 'modcfg small muted' }, 'El sorteo se hace en Gestionar → Sorteo, entre los inscritos.' + (f.modules.includes('signup') ? '' : ' Activa también Inscripción.'));
    return el('div', { class: 'modcfg small muted' }, 'Se muestra solo; no necesita configuración.');
  }

  async function save() {
    const body = {
      name: f.name, kind: 'otro', description: f.description, rules: f.rules, prizes: f.prizes, start_at: f.start_at, end_at: f.end_at,
      focus_alliance_id: f.focus_alliance_id || null, auto_approve: !!f.auto_approve, published: !!f.published, teams: f.teams,
      scoring: Object.fromEntries(Object.entries(f.scoring || {}).filter(([, v]) => v !== '' && v != null)),
      restrictions: { banned_classes: f.restrictions.banned_classes || [], allowed_maps: f.restrictions.allowed_maps || [], team_size: f.restrictions.team_size || null, max_same_class: f.restrictions.max_same_class || null, notes: f.restrictions.notes || '' },
      modules: f.modules, mode: f.mode, icon: f.icon, location: f.location, capacity: f.capacity || null,
      config: { attendance_points: f.config.attendance_points || 0, contest: { ...f.config.contest, prizes: (f.config.contest.prizes || []).filter((x) => x !== undefined) } },
      notify: !!f.notify,
    };
    const r = await act(() => api('POST', ev ? `/admin/events/${ev.id}` : '/admin/events', body), ev ? 'Cambios guardados' : '¡Evento creado!');
    (r.warnings || []).forEach((w) => toast('⚠ ' + w, true));
    location.hash = `#/admin/gestionar/${r.id}`;
  }

  go(0);
  return box;
}

/* ======================= Gestionar un evento ======================= */
export async function manageEventView(id, tab) {
  const evs = await api('GET', '/admin/events');
  const ev = evs.find((x) => String(x.id) === String(id));
  if (!ev) throw new Error('Evento no encontrado');
  const m = ev.modules;
  const items = [{ key: 'editar', label: 'Editar', render: () => lazy(() => eventWizard(ev)) }];
  if (m.includes('challenges')) items.push({ key: 'retos', label: 'Retos', render: () => lazy(() => challengesAdmin(ev)) });
  if (m.includes('signup')) items.push({ key: 'asistencia', label: 'Inscritos y asistencia', render: () => lazy(() => signupsAdmin(ev)) });
  if (m.includes('contest')) items.push({ key: 'concurso', label: 'Concurso', render: () => lazy(() => contestAdmin(ev)) });
  if (m.includes('raffle')) items.push({ key: 'sorteo', label: 'Sorteo', render: () => lazy(() => raffleAdmin(ev)) });
  if (m.includes('bracket') || m.includes('drafts')) items.push({ key: 'torneo', label: 'Torneo y drafts', render: () => el('div', { class: 'tile' }, 'Las partidas, llaves y drafts oficiales se manejan en ', el('a', { href: '#/admin/torneo' }, 'Administración → Torneo / Partidas'), '.') });
  items.push({ key: 'puntos', label: 'Bonos y sanciones', render: () => lazy(() => adjustmentsAdmin(ev)) });
  items.push({ key: 'herramientas', label: 'Herramientas', render: () => toolsAdmin(ev) });
  return [
    el('div', { class: 'pagehead row between' },
      el('div', {}, el('a', { href: '#/admin/eventos', class: 'small' }, '← Eventos'), el('h1', {}, ev.name), el('p', {}, m.map((x) => MODULE_INFO[x].label).join(' · '))),
      el('a', { class: 'btn ghost', href: `#/eventos/${ev.id}` }, icon('eye'), 'Ver como miembro')),
    tabs(items, tab || (ev.created_at > Date.now() - 60000 && m.includes('challenges') ? 'retos' : 'editar')),
  ];
}
function lazy(fn) { const b = el('div', {}, el('div', { class: 'skeleton' })); fn().then((c) => mount(b, c)).catch((e) => mount(b, el('div', { class: 'empty danger' }, e.message))); return b; }

async function challengesAdmin(ev) {
  const list = await api('GET', `/admin/events/${ev.id}/challenges`);
  const form = (c) => {
    const f = el('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      const o = { title: f.title.value, description: f.description.value, points: f.points.value, proof: f.proof.value, max_per_user: f.max_per_user.value, icon: f.icon.value, sort: f.sort.value, active: f.active ? f.active.checked : true };
      await act(() => api('POST', c ? `/admin/challenges/${c.id}` : `/admin/events/${ev.id}/challenges`, o), c ? 'Reto guardado' : 'Reto agregado');
      location.hash = `#/admin/gestionar/${ev.id}/retos`; window.dispatchEvent(new HashChangeEvent('hashchange'));
    } },
    el('div', { class: 'grid g3' },
      el('div', {}, el('label', {}, 'Título'), el('input', { name: 'title', required: true, maxlength: 80, value: c ? c.title : '', placeholder: 'Ej. Derrotar al Conde Kontrario' })),
      el('div', {}, el('label', {}, 'Puntos'), el('input', { name: 'points', type: 'number', step: '0.5', required: true, value: c ? c.points : '5' })),
      el('div', {}, el('label', {}, 'Prueba'), el('select', { name: 'proof' }, el('option', { value: 'image', selected: !c || c.proof === 'image' }, 'Con captura'), el('option', { value: 'none', selected: c && c.proof === 'none' }, 'Sin captura')))),
    el('div', {}, el('label', {}, 'Descripción'), el('input', { name: 'description', maxlength: 600, value: c ? c.description : '', placeholder: 'Qué hay que hacer y qué debe verse en la captura' })),
    el('div', { class: 'grid g3' },
      el('div', {}, el('label', {}, 'Veces por persona'), el('input', { name: 'max_per_user', type: 'number', min: 1, value: c ? c.max_per_user : 1 })),
      el('div', {}, el('label', {}, 'Ícono'), el('select', { name: 'icon' }, ICONS.map((i) => el('option', { value: i, selected: (c ? c.icon : 'star') === i }, i)))),
      el('div', {}, el('label', {}, 'Orden'), el('input', { name: 'sort', type: 'number', min: 0, value: c ? c.sort : list.length }))),
    c ? el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'active', checked: !!c.active }), 'Activo') : null,
    el('button', { class: 'btn', type: 'submit' }, c ? 'Guardar' : 'Agregar reto'));
    return f;
  };
  return el('div', { class: 'grid side' },
    el('div', { class: 'stack' }, list.length ? list.map((c) => el('details', { class: 'tile' }, el('summary', { class: 'row between' }, el('b', {}, icon(c.icon), ' ', c.title), el('span', {}, chip(`+${c.points}`, 'gold'), c.active ? null : chip('inactivo', 'warn'))), el('div', { style: { marginTop: '12px' } }, form(c))))
      : el('div', { class: 'empty' }, icon('star'), 'Agrega el primer reto con el formulario.')),
    windowBox('Nuevo reto', form(null), { ico: 'plus' }));
}

async function signupsAdmin(ev) {
  const rows = await api('GET', `/admin/events/${ev.id}/signups`);
  const q = el('input', { placeholder: 'Buscar…', oninput: () => draw() });
  const list = el('div');
  const draw = () => {
    const s = q.value.toLowerCase();
    mount(list, el('div', { class: 'stack' }, rows.filter((r) => r.status !== 'no' && (!s || r.name.toLowerCase().includes(s))).map((r) => {
      const b = el('button', { class: 'btn sm ' + (r.checked_in_at ? 'green' : 'ghost'), onclick: async () => {
        const on = !r.checked_in_at;
        await act(() => api('POST', `/admin/events/${ev.id}/checkin/${r.user_id}`, { on }));
        r.checked_in_at = on ? Date.now() : null; draw();
      } }, icon(r.checked_in_at ? 'check' : 'plus'), r.checked_in_at ? 'Presente' : 'Marcar presente');
      return el('div', { class: 'tile row between' }, el('div', {}, el('b', {}, r.name), el('span', { class: 'small muted' }, ` · ${r.team || 'sin equipo'}`), r.status === 'maybe' ? chip('tal vez', 'warn') : null, r.note ? el('div', { class: 'small muted' }, r.note) : null), b);
    })));
  };
  draw();
  const going = rows.filter((r) => r.status === 'going').length, present = rows.filter((r) => r.checked_in_at).length;
  return el('div', { class: 'stack' }, el('div', { class: 'grid g3' }, stat(going, 'van'), stat(rows.filter((r) => r.status === 'maybe').length, 'tal vez'), stat(present, 'presentes')),
    el('p', { class: 'small muted' }, 'Pasa lista el día del evento: toca "Marcar presente".', ev.config.attendance_points ? ` Cada presente suma ${ev.config.attendance_points} pts.` : ''), q, list);
}
const stat = (n, t) => el('div', { class: 'tile stat' }, el('b', {}, n), t);

async function contestAdmin(ev) {
  const d = await api('GET', `/events/${ev.id}`);
  const c = d.contest;
  return el('div', { class: 'stack' },
    el('div', { class: 'row between' }, el('p', { class: 'muted', style: { margin: 0 } }, c.closed ? 'Concurso cerrado. Los premios ya se sumaron.' : `${c.entries.length} participaciones. Al cerrar se calculan lugares por votos y se suman los premios.`),
      c.closed ? null : el('button', { class: 'btn gold', onclick: async () => { if (!confirm('¿Cerrar el concurso y repartir premios? No se puede deshacer.')) return; await act(() => api('POST', `/admin/events/${ev.id}/contest/close`), 'Concurso cerrado'); window.dispatchEvent(new HashChangeEvent('hashchange')); } }, icon('trophy'), 'Cerrar y premiar')),
    el('div', { class: 'gallery' }, c.entries.map((x) => el('figure', { class: 'entry' }, authImg(`/api/contest/${x.id}/image`, { alt: x.title }),
      el('figcaption', {}, el('div', {}, el('b', {}, x.place ? `${x.place}º · ` : '', x.title), el('div', { class: 'small muted' }, `${x.author} · ${x.votes} votos`)),
        el('button', { class: 'btn red sm', onclick: async () => { if (!confirm('¿Ocultar esta participación?')) return; await act(() => api('POST', `/admin/contest/${x.id}/hide`, { hidden: true }), 'Ocultada'); window.dispatchEvent(new HashChangeEvent('hashchange')); } }, 'Ocultar'))))));
}

async function raffleAdmin(ev) {
  const d = await api('GET', `/events/${ev.id}`);
  const res = el('div');
  const f = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const r = await act(() => api('POST', `/admin/events/${ev.id}/raffle`, { pool: f.pool.value, winners: f.winners.value, prize: f.prize.value }));
    // Animación de tómbola: nombres girando y luego los ganadores
    const names = (d.signup ? d.signup.list.map((x) => x.name) : []).concat(r.winners.map((w) => w.name));
    const slot = el('div', { class: 'tombola' }, '…');
    mount(res, slot);
    let k = 0; const iv = setInterval(() => { slot.textContent = names[k++ % names.length] || '…'; }, 70);
    setTimeout(() => { clearInterval(iv); mount(res, el('div', { class: 'winners' }, r.winners.map((w, i) => el('div', { class: 'winner', style: { animationDelay: `${i * 150}ms` } }, el('span', { class: 'rank r1' }, i + 1), el('b', {}, w.name)))), el('p', { class: 'small muted' }, `Entre ${r.candidates} participantes · semilla ${r.seed.slice(0, 16)}…`)); import('../core.js').then((c) => c.confetti()); }, 2200);
  } },
  el('div', { class: 'grid g3' },
    el('div', {}, el('label', {}, 'Participan'), el('select', { name: 'pool' }, el('option', { value: 'going' }, 'Los que dijeron "Voy"'), el('option', { value: 'checked_in' }, 'Solo los presentes'), el('option', { value: 'all' }, 'Voy + Tal vez'))),
    el('div', {}, el('label', {}, 'Ganadores'), el('input', { name: 'winners', type: 'number', min: 1, max: 50, value: 1 })),
    el('div', {}, el('label', {}, 'Premio'), el('input', { name: 'prize', maxlength: 120, placeholder: 'Ej. 10M kamas' }))),
  el('button', { class: 'btn gold lg', type: 'submit' }, icon('dice'), 'Hacer el sorteo'));
  return el('div', { class: 'grid side' }, windowBox('Nuevo sorteo', el('div', { class: 'stack' }, f, res), { ico: 'dice' }),
    windowBox('Sorteos hechos', d.raffle.length ? el('div', { class: 'stack' }, d.raffle.map((r) => el('div', { class: 'tile' }, el('b', {}, r.prize || 'Sorteo'), el('div', { class: 'small' }, r.winners.join(', ')), el('div', { class: 'small muted' }, fmtDate(r.created_at))))) : el('div', { class: 'empty' }, 'Ninguno aún.'), { ico: 'list' }));
}

async function adjustmentsAdmin(ev) {
  const [rows, cat, users] = await Promise.all([api('GET', `/admin/events/${ev.id}/adjustments`), api('GET', '/catalog'), api('GET', '/admin/users?status=active')]);
  const f = el('form', { class: 'grid g4', onsubmit: async (e) => {
    e.preventDefault();
    const [kind, idv] = f.who.value.split(':');
    await act(() => api('POST', `/admin/events/${ev.id}/adjustments`, { [kind === 't' ? 'team_id' : 'user_id']: idv, points: f.points.value, reason: f.reason.value }), 'Aplicado');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } },
  el('div', {}, el('label', {}, 'A quién'), el('select', { name: 'who', required: true },
    ev.mode === 'teams' ? el('optgroup', { label: 'Equipos' }, cat.teams.map((t) => el('option', { value: `t:${t.id}` }, t.name))) : null,
    el('optgroup', { label: 'Jugadores' }, users.map((u) => el('option', { value: `u:${u.id}` }, u.display_name))))),
  el('div', {}, el('label', {}, 'Puntos (+/-)'), el('input', { name: 'points', type: 'number', step: '0.5', required: true })),
  el('div', {}, el('label', {}, 'Motivo'), el('input', { name: 'reason', required: true, minlength: 3, maxlength: 200, placeholder: 'Bonus, sanción…' })),
  el('button', { class: 'btn', type: 'submit', style: { alignSelf: 'end' } }, 'Aplicar'));
  return el('div', { class: 'stack' }, f, rows.length ? el('table', { class: 't' }, el('tbody', {}, rows.map((a) => el('tr', {}, el('td', {}, a.team), el('td', { class: 'num' }, el('b', { class: a.points < 0 ? 'danger' : 'ok' }, a.points > 0 ? '+' : '', a.points)), el('td', {}, a.reason), el('td', { class: 'small muted' }, a.by_name, ' · ', fmtDate(a.created_at)))))) : el('div', { class: 'empty' }, 'Sin bonos ni sanciones.'));
}

function toolsAdmin(ev) {
  return el('div', { class: 'actions-grid' },
    el('button', { class: 'action', style: { cursor: 'pointer', font: 'inherit', textAlign: 'left' }, onclick: () => act(() => api('POST', `/admin/events/${ev.id}/recalculate`), 'Puntos recalculados') }, el('div', { class: 'ico' }, icon('target')), el('div', {}, el('b', {}, 'Recalcular puntos'), el('span', {}, 'Aplica las reglas actuales a todos los combates.'))),
    el('button', { class: 'action', style: { cursor: 'pointer', font: 'inherit', textAlign: 'left' }, onclick: () => download(`/api/admin/events/${ev.id}/export.csv`, `evento-${ev.id}.csv`) }, el('div', { class: 'ico' }, icon('list')), el('div', {}, el('b', {}, 'Exportar combates'), el('span', {}, 'Descarga un CSV para Excel.'))),
    el('a', { class: 'action', href: `#/eventos/${ev.id}` }, el('div', { class: 'ico' }, icon('eye')), el('div', {}, el('b', {}, 'Ver la página'), el('span', {}, 'Como la ve un miembro.'))));
}
