import { state, el, api, windowBox, tabs, toast, chip, statusChip, fmtDate, mount, modal, formToObject, toLocalInput, fromLocalInput, teamTag, ROLE, KIND, itemIcon, authImg, download, asset, icon } from '../core.js';
import { fightSummary } from './submit.js';
import { matchBox } from './events.js';
import { pruebasTab } from './testlab.js';
import { eventWizard } from './manage.js';
import { MODULE_INFO } from './event.js';

const TYPES = { agresion: 'Agresión / PvP', defensa_prisma: 'Defensa de prisma', defensa_recaudador: 'Defensa de recaudador', ataque_prisma: 'Ataque a prisma', ataque_recaudador: 'Ataque a recaudador' };
const SCORING_LABELS = {
  defensa_prisma: 'Defensa de prisma (máximo)', victoria_agresion: 'Victoria en agresión', victoria_ataque_prisma: 'Victoria atacando prisma',
  victoria_ataque_recaudador: 'Victoria atacando recaudador', por_eliminado_en_derrota: 'Derrota: por enemigo eliminado', defensa_recaudador: 'Defensa de recaudador (mínimo)',
  multiplicador_focus: 'Multiplicador focus', eliminados_en_victoria: 'Victoria: extra por eliminado (0 = no)', derrota_aplica_focus: 'El focus también multiplica eliminados en derrota',
};
const sel = (name, items, value, empty) => el('select', { name }, empty !== undefined ? el('option', { value: '' }, empty) : null,
  items.map((i) => el('option', { value: i.id ?? i[0], selected: String(value ?? '') === String(i.id ?? i[0]) }, i.name ?? i[1])));
const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
async function act(fn, ok) { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, true); throw e; } }

export async function adminView(tab) {
  const [ov, cat, alliances, guilds] = await Promise.all([api('GET', '/admin/overview'), api('GET', '/catalog'), api('GET', '/admin/alliances'), api('GET', '/admin/guilds')]);
  const ctx = { ov, cat, alliances, guilds };
  const go = (k) => () => { history.replaceState(null, '', `#/admin/${k}`); };
  const T = (key, label, fn) => ({ key, label, render: () => { go(key)(); const box = el('div', { style: { padding: '14px' } }, el('div', { class: 'empty' }, 'Cargando…')); fn(ctx).then((c) => mount(box, c)).catch((e) => mount(box, el('div', { class: 'empty danger' }, e.message))); return box; } });
  return windowBox('Administración', tabs([
    T('resumen', 'Resumen', resumenTab),
    T('solicitudes', `Solicitudes${ov.pending_users ? ` (${ov.pending_users})` : ''}`, solicitudesTab),
    T('capturas', `Capturas${ov.pending_reviews ? ` (${ov.pending_reviews})` : ''}`, capturasTab),
    T('retos', `Retos${ov.pending_claims ? ` (${ov.pending_claims})` : ''}`, retosTab),
    T('usuarios', `Usuarios${ov.pending_characters ? ` · ${ov.pending_characters} pj` : ''}`, usuariosTab),
    T('eventos', 'Eventos', eventosTab),
    T('torneo', 'Torneo / Partidas', torneoTab),
    T('catalogos', 'Equipos · Gremios · Alianzas', catalogosTab),
    T('clases', `Clases y mapas${ov.pending_maps ? ` (${ov.pending_maps})` : ''}`, clasesTab),
    T('anuncios', 'Anuncios', anunciosTab),
    T('sitio', 'Sitio', sitioTab),
    T('historial', 'Historial', historialTab),
    ...(state.me.role === 'superadmin' ? [T('pruebas', '🧪 Pruebas', pruebasTab)] : []),
  ], tab || 'resumen'));
}

async function resumenTab({ ov }) {
  const s = (n, t, href) => el('a', { class: 'tile stat', href, style: { color: 'inherit', textDecoration: 'none' } }, el('b', {}, n), t);
  return el('div', { class: 'stack' },
    el('div', { class: 'grid g3' }, s(ov.pending_users, 'Registros por aprobar', '#/admin/solicitudes'), s(ov.pending_reviews, 'Capturas por revisar', '#/admin/capturas'),
      s(ov.pending_claims, 'Retos por revisar', '#/admin/retos'), s(ov.pending_maps, 'Mapas propuestos', '#/admin/clases'),
      s(ov.pending_characters, 'Personajes por aprobar', '#/admin/usuarios'), s(ov.users, 'Miembros activos', '#/admin/usuarios'),
      s(ov.submissions_today, 'Capturas en 24 h', '#/admin/capturas'), s(ov.rejected_today, 'Rechazadas en 24 h', '#/admin/capturas')),
    el('p', { class: 'small muted' }, 'Tu rol: ', ROLE[ov.me.role], '. Todo lo que hagas aquí queda en el Historial, firmado con una cadena de hashes que no se puede alterar.'));
}

async function solicitudesTab({ cat }) {
  const users = await api('GET', '/admin/users?status=pending');
  if (!users.length) return el('div', { class: 'empty' }, 'No hay solicitudes pendientes. 🎉');
  return el('div', { class: 'stack' }, users.map((u) => {
    const teamSel = sel('team_id', cat.teams, u.requested_team_id);
    return el('div', { class: 'tile' }, el('div', { class: 'row between' },
      el('div', {}, el('h3', { style: { margin: 0 } }, u.display_name, ' ', el('span', { class: 'small muted' }, '@', u.username)),
        el('div', { class: 'small' }, '📱 ', u.phone, ' · Gremio: ', el('b', {}, u.guild || '—'), ' (', u.guild_rank, ') · Pidió: ', el('b', {}, u.requested_team || '—')),
        el('div', { class: 'small' }, 'Personajes: ', u.characters.map((c) => c.name).join(', ')),
        el('div', { class: 'small muted' }, 'Solicitado: ', fmtDate(u.created_at))),
      el('div', { class: 'row' }, el('div', {}, el('label', {}, 'Asignar equipo'), teamSel),
        el('button', { class: 'btn', onclick: () => act(() => api('POST', `/admin/users/${u.id}`, { status: 'active', team_id: teamSel.value || null }), 'Aprobado').then(refresh) }, 'Aprobar'),
        el('button', { class: 'btn red', onclick: () => confirm('¿Rechazar solicitud?') && act(() => api('POST', `/admin/users/${u.id}`, { status: 'rejected' }), 'Rechazado').then(refresh) }, 'Rechazar'))));
  }));
}

async function usuariosTab({ cat, guilds }) {
  const users = await api('GET', '/admin/users');
  const isSuper = state.me.role === 'superadmin';
  const q = el('input', { placeholder: 'Buscar por nombre, usuario, personaje…', oninput: () => draw() });
  const list = el('div');
  const draw = () => {
    const s = q.value.toLowerCase();
    const rows = users.filter((u) => !s || [u.display_name, u.username, u.guild, u.team, ...u.characters.map((c) => c.name)].join(' ').toLowerCase().includes(s));
    mount(list, el('div', { class: 'tablewrap' }, el('table', { class: 't' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Usuario'), el('th', {}, 'Estado'), el('th', {}, 'Rol'), el('th', {}, 'Equipo'), el('th', {}, 'Gremio / rango'), el('th', {}, 'Personajes'), el('th', {}, ''))),
      el('tbody', {}, rows.map((u) => el('tr', {},
        el('td', {}, el('b', {}, u.display_name), el('div', { class: 'small muted' }, '@', u.username, ' · ', u.phone), u.totp_enabled ? chip('2FA', 'ok') : null),
        el('td', {}, statusChip(u.status)), el('td', {}, ROLE[u.role]), el('td', {}, u.team || '—'), el('td', { class: 'small' }, u.guild || '—', el('br'), u.guild_rank),
        el('td', { class: 'small' }, u.characters.map((c) => el('div', { class: 'row' }, c.name, ' ',
          c.status === 'approved' ? chip('✔', 'ok') : c.status === 'pending' ? [chip('pendiente', 'warn'),
            el('button', { class: 'btn sm', onclick: () => act(() => api('POST', `/admin/characters/${c.id}`, { status: 'approved' }), 'Personaje aprobado').then(refresh) }, '✔'),
            el('button', { class: 'btn red sm', onclick: () => act(() => api('POST', `/admin/characters/${c.id}`, { status: 'rejected' })).then(refresh) }, '✕')] : chip('rechazado', 'bad')))),
        el('td', {}, el('button', { class: 'btn dark sm', onclick: () => editUser(u) }, 'Editar'))))))));
  };
  const editUser = (u) => {
    const f = el('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      const o = formToObject(f);
      if (o.role === u.role) delete o.role;
      if (o.status === u.status) delete o.status;
      await act(() => api('POST', `/admin/users/${u.id}`, o), 'Usuario actualizado'); m.close(); refresh();
    } },
    el('div', { class: 'grid g2' },
      el('div', {}, el('label', {}, 'Nombre'), el('input', { name: 'display_name', value: u.display_name })),
      el('div', {}, el('label', {}, 'Estado'), sel('status', [['active', 'Activo'], ['pending', 'Pendiente'], ['banned', 'Suspendido'], ['rejected', 'Rechazado']], u.status)),
      el('div', {}, el('label', {}, 'Rol'), sel('role', Object.entries(ROLE).filter(([k]) => isSuper || !['admin', 'superadmin'].includes(k)), u.role)),
      el('div', {}, el('label', {}, 'Equipo'), sel('team_id', cat.teams, u.team_id, '— Sin equipo —')),
      el('div', {}, el('label', {}, 'Gremio'), sel('guild_id', guilds, u.guild_id)),
      el('div', {}, el('label', {}, 'Rango'), el('input', { name: 'guild_rank', value: u.guild_rank }))),
    el('button', { class: 'btn', type: 'submit' }, 'Guardar'));
    const addChar = el('form', { class: 'row', onsubmit: async (e) => { e.preventDefault(); await act(() => api('POST', `/admin/users/${u.id}/characters`, formToObject(addChar)), 'Personaje agregado'); m.close(); refresh(); } },
      el('input', { name: 'name', placeholder: 'Agregar personaje (aprobado)', required: true }), el('button', { class: 'btn sm', type: 'submit' }, 'Agregar'));
    const superBox = isSuper ? el('div', { class: 'row' },
      el('button', { class: 'btn dark sm', type: 'button', onclick: async () => { if (!confirm('¿Generar contraseña temporal?')) return; const r = await act(() => api('POST', `/admin/users/${u.id}/reset-password`)); modal('Contraseña temporal', el('p', {}, 'Entrégasela en privado; deberá cambiarla: ', el('code', {}, r.temp_password))); } }, 'Restablecer contraseña'),
      el('button', { class: 'btn dark sm', type: 'button', onclick: () => confirm('¿Quitar su 2FA?') && act(() => api('POST', `/admin/users/${u.id}/reset-2fa`), '2FA reiniciado') }, 'Reiniciar 2FA')) : null;
    const m = modal(`Editar · ${u.display_name}`, el('div', { class: 'stack' }, f, addChar, superBox));
  };
  draw();
  return el('div', { class: 'stack' }, q, list);
}

async function capturasTab({ alliances }) {
  const box = el('div');
  const status = sel('status', [['pending_review', 'En revisión'], ['approved', 'Aprobadas'], ['rejected', 'Rechazadas']], 'pending_review');
  const load = async () => {
    const rows = await api('GET', `/admin/submissions?status=${status.value}`);
    mount(box, rows.length ? el('div', { class: 'stack' }, rows.map(card)) : el('div', { class: 'empty' }, 'Nada por aquí.'));
  };
  status.onchange = load;
  const card = (s) => {
    const f = el('form', { class: 'stack', onsubmit: (e) => e.preventDefault() },
      el('div', { class: 'grid g3' },
        el('div', {}, el('label', {}, 'Resultado'), sel('result', [['victoria', 'Victoria'], ['derrota', 'Derrota']], s.fight.result)),
        el('div', {}, el('label', {}, 'Tipo'), sel('fight_type', Object.entries(TYPES), s.fight.type)),
        el('div', {}, el('label', {}, 'Enemigos eliminados'), el('input', { name: 'enemies_killed', type: 'number', min: 0, max: 20, value: String(s.fight.enemiesKilled ?? 0) })),
        el('div', {}, el('label', {}, 'Alianza enemiga'), sel('alliance_id', alliances, s.alliance_id, '— ninguna —')),
        el('div', {}, el('label', {}, 'Puntos manuales (vacío = automático)'), el('input', { name: 'points_override', type: 'number', step: '0.5', value: s.points_override ?? '' })),
        el('div', {}, el('label', {}, 'Nota para el jugador'), el('input', { name: 'review_note', maxlength: 500, value: s.review_note || '' }))),
      el('div', { class: 'row' },
        el('button', { class: 'btn', type: 'button', onclick: () => review('approved') }, '✔ Aprobar'),
        el('button', { class: 'btn red', type: 'button', onclick: () => review('rejected') }, '✕ Rechazar'),
        s.status !== 'pending_review' ? el('button', { class: 'btn dark', type: 'button', onclick: () => review('pending_review') }, 'Devolver a revisión') : null));
    const review = async (st) => { await act(() => api('POST', `/admin/submissions/${s.id}`, { ...formToObject(f), status: st }), 'Guardado'); load(); };
    return el('div', { class: 'tile stack' },
      el('div', { class: 'row between' }, el('b', {}, `#${s.id} · ${s.event} `, s.is_test ? chip('PRUEBA', 'warn') : null), el('span', { class: 'small muted' }, s.uploader, ' (@', s.username, ') · ', s.team || 'sin equipo', ' · ', fmtDate(s.created_at), ' · IP ', s.ip || '—')),
      s.comment ? el('div', { class: 'small' }, '💬 ', s.comment) : null,
      el('div', { class: 'grid g2' },
        el('div', { class: 'stack' }, s.images.map((im) => el('div', {},
          authImg(`/api/submissions/${s.id}/images/${im.id}`, { class: 'imgprev', style: { cursor: 'zoom-in' }, onclick: () => modal('Captura', authImg(`/api/submissions/${s.id}/images/${im.id}`, { class: 'imgprev' })) }),
          el('div', { class: 'small muted' }, `${im.width}×${im.height}`, im.forensic.info && im.forensic.info.software ? ` · Software: ${im.forensic.info.software}` : '',
            im.forensic.info && im.forensic.info.device ? ` · ${im.forensic.info.device}` : '', im.forensic.info && im.forensic.info.ela ? ` · ELA ${im.forensic.info.ela.outlierRatio}` : '')))),
        el('div', { class: 'stack' }, fightSummary({ ...s, points: s.points_override ?? s.points }), f)));
  };
  await load();
  return el('div', { class: 'stack' }, el('div', { class: 'row' }, el('label', {}, 'Mostrar'), status), box);
}

function eventForm(ev, ctx, onSaved) {
  const { cat, alliances } = ctx;
  const s = ev ? ev.scoring : null;
  const r = ev ? ev.restrictions : {};
  const scoringInputs = Object.keys(SCORING_LABELS).map((k) => k === 'derrota_aplica_focus'
    ? el('label', { class: 'check' }, el('input', { type: 'checkbox', name: `sc_${k}`, checked: s ? !!s[k] : true }), SCORING_LABELS[k])
    : el('div', {}, el('label', {}, SCORING_LABELS[k]), el('input', { type: 'number', step: '0.5', min: 0, name: `sc_${k}`, value: s ? String(s[k]) : '', placeholder: 'por defecto' })));
  const checks = (name, items, chosen, kind) => el('div', { class: 'row' }, items.map((i) => el('label', { class: 'check tile', style: { padding: '4px 8px' } },
    el('input', { type: 'checkbox', name, value: i.id, checked: (chosen || []).includes(i.id) }), kind ? el('span', { class: 'slot', style: { width: '26px' } }, el('span', { class: 'ic', style: { width: '24px', height: '24px', fontSize: '.6rem' } }, itemIcon(i, kind))) : null, i.name)));
  const f = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    const scoring = {};
    for (const k of Object.keys(SCORING_LABELS)) {
      if (k === 'derrota_aplica_focus') scoring[k] = f[`sc_${k}`].checked;
      else if (fd.get(`sc_${k}`) !== '') scoring[k] = fd.get(`sc_${k}`);
    }
    const body = {
      name: fd.get('name'), kind: fd.get('kind'), description: fd.get('description'), rules: fd.get('rules'), prizes: fd.get('prizes'),
      start_at: fromLocalInput(fd.get('start_at')), end_at: fromLocalInput(fd.get('end_at')), focus_alliance_id: fd.get('focus_alliance_id') || null,
      auto_approve: f.auto_approve.checked, published: f.published.checked, teams: fd.getAll('teams'), scoring,
      restrictions: { banned_classes: fd.getAll('banned_classes'), allowed_maps: fd.getAll('allowed_maps'), team_size: fd.get('team_size') || null, max_same_class: fd.get('max_same_class') || null, notes: fd.get('rnotes') },
    };
    const res = await act(() => api('POST', ev ? `/admin/events/${ev.id}` : '/admin/events', body), 'Evento guardado');
    (res.warnings || []).forEach((w) => toast('⚠ ' + w, true));
    onSaved();
  } },
  el('div', { class: 'grid g3' },
    el('div', {}, el('label', {}, 'Nombre'), el('input', { name: 'name', required: true, maxlength: 80, value: ev ? ev.name : '' })),
    el('div', {}, el('label', {}, 'Tipo'), sel('kind', Object.entries(KIND), ev ? ev.kind : 'pvp_puntos')),
    el('div', {}, el('label', {}, '🎯 Focus principal (alianza)'), sel('focus_alliance_id', alliances.filter((a) => a.active), ev && ev.focus_alliance_id, '— ninguno —')),
    el('div', {}, el('label', {}, 'Inicio'), el('input', { type: 'datetime-local', name: 'start_at', required: true, value: toLocalInput(ev ? ev.start_at : Date.now()) })),
    el('div', {}, el('label', {}, 'Fin'), el('input', { type: 'datetime-local', name: 'end_at', required: true, value: toLocalInput(ev ? ev.end_at : Date.now() + 7 * 864e5) })),
    el('div', { class: 'stack' }, el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'published', checked: ev ? !!ev.published : true }), 'Publicado (visible)'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'auto_approve', checked: ev ? !!ev.auto_approve : true }), 'Aprobar automáticamente capturas sin alertas'))),
  el('div', {}, el('label', {}, 'Descripción'), el('textarea', { name: 'description', maxlength: 3000 }, ev ? ev.description : '')),
  el('div', { class: 'grid g2' }, el('div', {}, el('label', {}, 'Reglas'), el('textarea', { name: 'rules', maxlength: 10000 }, ev ? ev.rules : '')),
    el('div', {}, el('label', {}, 'Premios'), el('textarea', { name: 'prizes', maxlength: 2000 }, ev ? ev.prizes : ''))),
  el('div', {}, el('label', {}, 'Equipos participantes (ninguno = todos)'), checks('teams', cat.teams, ev && ev.teams)),
  el('h3', {}, 'Puntaje (vacío = valor por defecto)'), el('div', { class: 'grid g3' }, scoringInputs),
  el('h3', {}, 'Restricciones (torneos)'),
  el('div', { class: 'grid g3' },
    el('div', {}, el('label', {}, 'Tamaño de equipo (ej. 3 = 3vs3)'), el('input', { type: 'number', name: 'team_size', min: 1, max: 8, value: r.team_size || '' })),
    el('div', {}, el('label', {}, 'Máx. misma clase por equipo'), el('input', { type: 'number', name: 'max_same_class', min: 1, max: 8, value: r.max_same_class || '' })),
    el('div', {}, el('label', {}, 'Notas de restricciones'), el('input', { name: 'rnotes', maxlength: 2000, value: r.notes || '' }))),
  el('div', {}, el('label', {}, 'Razas PROHIBIDAS'), checks('banned_classes', cat.classes, r.banned_classes, 'class')),
  el('div', {}, el('label', {}, 'Mapas de Koliseo PERMITIDOS (ninguno = todos)'), checks('allowed_maps', cat.maps, r.allowed_maps, 'map')),
  el('button', { class: 'btn gold', type: 'submit' }, ev ? 'Guardar cambios' : 'Crear evento'));
  return f;
}

async function eventosTab() {
  const evs = await api('GET', '/admin/events');
  const box = el('div');
  const list = () => el('div', { class: 'stack' },
    el('div', { class: 'row between' }, el('h3', { style: { margin: 0 } }, 'Eventos'), el('button', { class: 'btn gold', onclick: async () => mount(box, await eventWizard(null)) }, icon('plus'), 'Nuevo evento')),
    evs.length ? evs.map((e) => el('div', { class: 'tile row between' },
      el('div', { class: 'row' }, el('span', { class: 'evicon' }, icon(e.icon || 'trophy')),
        el('div', {}, el('b', {}, e.name, ' '), e.is_test ? chip('PRUEBA', 'warn') : null, e.published ? null : chip('Oculto', 'warn'),
          el('div', { class: 'small muted' }, fmtDate(e.start_at), ' → ', fmtDate(e.end_at), ' · ', (e.modules || []).map((m) => MODULE_INFO[m] ? MODULE_INFO[m].label : m).join(', ')))),
      el('div', { class: 'row' }, el('a', { class: 'btn ghost sm', href: `#/eventos/${e.id}` }, icon('eye'), 'Ver'), el('a', { class: 'btn sm', href: `#/admin/gestionar/${e.id}` }, icon('settings'), 'Gestionar'))))
      : el('div', { class: 'empty' }, icon('calendar'), 'Aún no hay eventos. Crea el primero.'));
  mount(box, list());
  return box;
}

async function retosTab() {
  const box = el('div');
  const status = sel('status', [['pending', 'Por revisar'], ['approved', 'Aprobados'], ['rejected', 'Rechazados']], 'pending');
  const load = async () => {
    const rows = await api('GET', `/admin/claims?status=${status.value}`);
    mount(box, rows.length ? el('div', { class: 'stack' }, rows.map((c) => {
      const note = el('input', { maxlength: 300, placeholder: 'Nota para el jugador (opcional)', value: c.review_note || '' });
      const review = async (st) => { await act(() => api('POST', `/admin/claims/${c.id}`, { status: st, review_note: note.value }), 'Guardado'); load(); };
      return el('div', { class: 'tile' }, el('div', { class: 'grid g2' },
        c.has_image ? authImg(`/api/admin/claims/${c.id}/image`, { class: 'imgprev', style: { cursor: 'zoom-in' }, onclick: (e) => modal(c.title, el('img', { class: 'imgprev', src: e.target.src, alt: '' })) }) : el('div', { class: 'empty' }, 'Sin captura (reto sin prueba)'),
        el('div', { class: 'stack' },
          el('div', {}, el('b', { style: { fontSize: '1.1rem' } }, c.title, ' '), chip(`+${c.points}`, 'gold'), c.is_test ? chip('PRUEBA', 'warn') : null),
          el('div', { class: 'small muted' }, c.user, ' · ', c.team || 'sin equipo', ' · ', c.event, ' · ', fmtDate(c.created_at)),
          c.note ? el('div', {}, '💬 ', c.note) : null,
          c.flags.length ? el('div', { class: 'small warn' }, '⚠ ', c.flags.join('; ')) : null,
          note,
          el('div', { class: 'row' }, el('button', { class: 'btn green', onclick: () => review('approved') }, icon('check'), 'Aprobar'), el('button', { class: 'btn red', onclick: () => review('rejected') }, icon('x'), 'Rechazar')))));
    })) : el('div', { class: 'empty' }, icon('star'), 'Nada por revisar.'));
  };
  status.onchange = load;
  await load();
  return el('div', { class: 'stack' }, el('div', { class: 'row' }, el('label', {}, 'Mostrar'), status), box);
}

function adjustments(ev, { cat }) {
  const box = el('div');
  const load = async () => {
    const rows = await api('GET', `/admin/events/${ev.id}/adjustments`);
    mount(box, rows.length ? el('table', { class: 't' }, el('tbody', {}, rows.map((a) => el('tr', {}, el('td', {}, a.team), el('td', { class: 'num' }, el('b', { class: a.points < 0 ? 'danger' : 'ok' }, a.points > 0 ? '+' : '', a.points)), el('td', {}, a.reason), el('td', { class: 'small muted' }, a.by_name, ' · ', fmtDate(a.created_at)))))) : el('div', { class: 'small muted' }, 'Sin ajustes.'));
  };
  const f = el('form', { class: 'row', onsubmit: async (e) => { e.preventDefault(); await act(() => api('POST', `/admin/events/${ev.id}/adjustments`, formToObject(f)), 'Ajuste aplicado'); f.reset(); load(); } },
    sel('team_id', cat.teams), el('input', { name: 'points', type: 'number', step: '0.5', placeholder: '+/- puntos', required: true, style: { width: '120px' } }),
    el('input', { name: 'reason', placeholder: 'Motivo (bonus, sanción…)', required: true, minlength: 3, style: { flex: 1 } }), el('button', { class: 'btn sm', type: 'submit' }, 'Aplicar'));
  load();
  return el('div', { class: 'stack' }, el('h3', {}, 'Bonos y sanciones manuales'), f, box);
}

async function torneoTab({ cat }) {
  const evs = (await api('GET', '/admin/events')).filter((e) => e.kind === 'torneo');
  if (!evs.length) return el('div', { class: 'empty' }, 'Crea primero un evento de tipo "Torneo PvP".');
  const evSel = sel('event', evs, evs[0].id);
  const box = el('div');
  const load = async () => {
    const d = await api('GET', `/events/${evSel.value}`);
    const row = (m) => {
      const f = el('form', { class: 'row', onsubmit: async (e) => { e.preventDefault(); const o = formToObject(f); if (o.scheduled_at) o.scheduled_at = fromLocalInput(o.scheduled_at); await act(() => api('POST', `/admin/matches/${m.id}`, o), 'Partida actualizada'); load(); } },
        sel('team_a', cat.teams, m.team_a, '¿?'), el('input', { name: 'score_a', type: 'number', min: 0, max: 99, value: String(m.score_a), style: { width: '64px' } }), 'vs',
        el('input', { name: 'score_b', type: 'number', min: 0, max: 99, value: String(m.score_b), style: { width: '64px' } }), sel('team_b', cat.teams, m.team_b, '¿?'),
        sel('status', [['scheduled', 'Programada'], ['live', 'En juego'], ['done', 'Terminada']], m.status),
        el('input', { name: 'scheduled_at', type: 'datetime-local', value: m.scheduled_at ? toLocalInput(m.scheduled_at) : '', style: { width: '200px' } }),
        el('button', { class: 'btn sm', type: 'submit' }, 'Guardar'),
        el('button', { class: 'btn gold sm', type: 'button', onclick: async () => { const r = await act(() => api('POST', '/admin/drafts', { match_id: m.id, seconds: 30 }), 'Draft creado'); location.hash = `#/drafts/${r.id}`; } }, '🎲 Draft'),
        m.draft_id ? el('a', { class: 'btn dark sm', href: `#/drafts/${m.draft_id}` }, 'Ver draft') : null,
        el('button', { class: 'btn red sm', type: 'button', onclick: () => confirm('¿Eliminar partida?') && act(() => api('DELETE', `/admin/matches/${m.id}`)).then(load) }, '✕'));
      return el('div', { class: 'tile' }, el('div', { class: 'small muted' }, m.stage === 'grupos' ? 'Grupos' : `Playoffs · ronda ${m.round} · llave ${m.slot}`), f);
    };
    mount(box, el('div', { class: 'stack' },
      el('div', { class: 'row' },
        el('button', { class: 'btn', onclick: () => confirm('Esto reemplaza los playoffs actuales. ¿Continuar?') && act(() => api('POST', `/admin/events/${evSel.value}/bracket`, { shuffle: false }), 'Bracket generado por siembra').then(load) }, 'Generar playoffs (por siembra)'),
        el('button', { class: 'btn dark', onclick: () => confirm('¿Generar playoffs con sorteo aleatorio?') && act(() => api('POST', `/admin/events/${evSel.value}/bracket`, { shuffle: true }), 'Bracket sorteado').then(load) }, 'Playoffs con sorteo'),
        el('button', { class: 'btn dark', onclick: () => confirm('¿Generar fase de grupos todos contra todos?') && act(() => api('POST', `/admin/events/${evSel.value}/round-robin`), 'Grupos generados').then(load) }, 'Fase de grupos (todos vs todos)'),
        el('button', { class: 'btn dark', onclick: () => act(() => api('POST', `/admin/events/${evSel.value}/matches`, { stage: 'grupos' }), 'Partida agregada').then(load) }, '+ Partida suelta')),
      el('p', { class: 'small muted' }, 'La siembra sigue el orden de los equipos marcados en el evento. Al terminar una partida de playoffs, el ganador avanza solo a la siguiente ronda.'),
      d.matches.map((m) => row(m)),
      el('h3', {}, 'Vista previa del bracket'), el('div', { class: 'bracket' }, d.matches.filter((m) => m.stage === 'playoffs').map(matchBox))));
  };
  evSel.onchange = load;
  await load();
  return el('div', { class: 'stack' }, el('div', { class: 'row' }, el('label', {}, 'Torneo'), evSel), box);
}

async function catalogosTab() {
  const [teams, guilds, alliances, users] = await Promise.all([api('GET', '/admin/teams'), api('GET', '/admin/guilds'), api('GET', '/admin/alliances'), api('GET', '/admin/users?status=active')]);
  const crud = (title, table, rows, fields) => {
    const f = el('form', { class: 'row', onsubmit: async (e) => { e.preventDefault(); await act(() => api('POST', `/admin/${table}`, formToObject(f)), 'Creado'); refresh(); } },
      fields.map((x) => x.input(null)), el('button', { class: 'btn sm', type: 'submit' }, 'Agregar'));
    return windowBox(title, el('div', { class: 'stack' }, f, rows.map((r) => {
      const rf = el('form', { class: 'row', onsubmit: async (e) => { e.preventDefault(); const o = formToObject(rf); o.active = rf.active.checked; await act(() => api('POST', `/admin/${table}/${r.id}`, o), 'Guardado'); } },
        fields.map((x) => x.input(r)), el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'active', checked: !!r.active }), 'Activo'), el('button', { class: 'btn dark sm', type: 'submit' }, 'Guardar'));
      return el('div', { class: 'tile' }, rf);
    })), { left: true });
  };
  const txt = (name, ph, w = '180px') => ({ input: (r) => el('input', { name, placeholder: ph, value: r ? r[name] || '' : '', style: { width: w }, required: name === 'name' }) });
  return el('div', { class: 'stack' },
    crud('Equipos', 'teams', teams, [txt('name', 'Nombre'), { input: (r) => el('input', { type: 'color', name: 'color', value: r ? r.color : '#d4a017', style: { width: '56px', padding: '2px' } }) }, txt('motto', 'Lema', '200px'),
      { input: (r) => sel('captain_id', users.filter((u) => !r || u.team_id === r.id), r && r.captain_id, '— capitán —') }]),
    crud('Gremios (para el registro)', 'guilds', guilds, [txt('name', 'Nombre del gremio', '260px')]),
    crud('Alianzas enemigas', 'alliances', alliances, [txt('name', 'Nombre'), txt('tag', 'Tag', '90px'), txt('notes', 'Notas', '240px')]));
}

async function clasesTab() {
  const [classes, maps] = await Promise.all([api('GET', '/admin/classes'), api('GET', '/admin/maps')]);
  const section = (title, table, rows, kind) => {
    const f = el('form', { class: 'row', onsubmit: async (e) => { e.preventDefault(); await act(() => api('POST', `/admin/${table}`, new FormData(f), true), 'Agregado'); refresh(); } },
      el('input', { name: 'name', placeholder: 'Nombre', required: true, style: { width: '200px' } }), el('input', { name: 'image', type: 'file', accept: 'image/png,image/jpeg,image/webp', style: { width: '240px' } }), el('button', { class: 'btn sm', type: 'submit' }, 'Agregar'));
    return windowBox(title, el('div', { class: 'stack' }, f, el('div', { class: 'grid g3' }, rows.map((r) => {
      const rf = el('form', { class: 'stack tile', onsubmit: async (e) => { e.preventDefault(); const fd = new FormData(rf); fd.set('active', rf.active.checked ? '1' : '0'); if (!rf.image.files.length) fd.delete('image'); await act(() => api('POST', `/admin/${table}/${r.id}`, fd, true), 'Guardado'); refresh(); } },
        el('div', { class: 'row' }, el('div', { class: 'slot' }, el('div', { class: 'ic' }, itemIcon(r, kind))), el('input', { name: 'name', value: r.name, style: { flex: 1 } })),
        el('input', { name: 'image', type: 'file', accept: 'image/png,image/jpeg,image/webp' }),
        el('div', { class: 'row between' }, el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'active', checked: !!r.active }), 'Activo'), el('button', { class: 'btn dark sm', type: 'submit' }, 'Guardar')));
      return rf;
    }))), { left: true });
  };
  const pending = maps.filter((m) => m.status === 'pending');
  const bulkIn = el('input', { type: 'file', multiple: true, accept: 'image/png,image/jpeg,image/webp', class: 'hidden', onchange: async () => {
    const fd = new FormData(); [...bulkIn.files].forEach((f) => fd.append('images', f, f.name));
    const r = await act(() => api('POST', '/admin/classes/bulk', fd, true));
    toast(`${r.done.length} íconos asignados${r.skipped.length ? ` · sin coincidencia: ${r.skipped.join(', ')}` : ''}`, !!r.skipped.length); refresh();
  } });
  return el('div', { class: 'stack' },
    pending.length ? windowBox(`Mapas propuestos por la alianza (${pending.length})`, el('div', { class: 'grid g3' }, pending.map((m) => el('div', { class: 'tile stack' },
      m.image ? el('img', { class: 'imgprev', src: asset(m.image), alt: m.name }) : null, el('b', {}, m.name), el('div', { class: 'small muted' }, 'Propuesto por ', m.proposer || '?', m.notes ? ` · ${m.notes}` : ''),
      el('div', { class: 'row' }, el('button', { class: 'btn green sm', onclick: () => act(() => api('POST', `/admin/maps/${m.id}/review`, { approve: true }), 'Mapa agregado').then(refresh) }, icon('check'), 'Agregar'),
        el('button', { class: 'btn red sm', onclick: () => act(() => api('POST', `/admin/maps/${m.id}/review`, { approve: false }), 'Descartado').then(refresh) }, icon('x'), 'Descartar'))))), { ico: 'map' }) : null,
    windowBox('Íconos de clase: carga rápida', el('div', { class: 'stack' },
      el('p', { class: 'muted small' }, 'Selecciona varios archivos a la vez. Se asignan solos por nombre: "iop.png", "yopuka.png", "cra.png", "ecaflip.png"… (acepta nombres en español, francés o inglés).'),
      bulkIn, el('button', { class: 'btn', onclick: () => bulkIn.click() }, icon('upload'), 'Elegir íconos')), { ico: 'image' }),
    el('p', { class: 'small muted' }, 'Dofus Touch tiene 15 clases. Las 4 que solo existen en Dofus PC quedaron desactivadas. Ankama anunció la clase Bellaphones para Dofus Touch a fines de 2026: cuando salga, agrégala aquí.'),
    section('Mapas de Koliseo', 'maps', maps.filter((m) => m.status !== 'pending'), 'map'), section('Clases', 'classes', classes, 'class'));
}

async function anunciosTab() {
  const home = await api('GET', '/home');
  const f = el('form', { class: 'stack', onsubmit: async (e) => { e.preventDefault(); const o = formToObject(f); o.pinned = f.pinned.checked; await act(() => api('POST', '/admin/announcements', o), 'Publicado'); refresh(); } },
    el('input', { name: 'title', placeholder: 'Título', required: true, maxlength: 100 }), el('textarea', { name: 'body', placeholder: 'Mensaje', required: true, maxlength: 3000 }),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'pinned' }), 'Fijar arriba'), el('button', { class: 'btn', type: 'submit' }, 'Publicar anuncio'));
  return el('div', { class: 'grid g2' }, windowBox('Nuevo anuncio', f), windowBox('Publicados', el('div', { class: 'stack' }, home.announcements.map((a) => el('div', { class: 'tile row between' },
    el('div', {}, el('b', {}, a.title), el('div', { class: 'small muted' }, fmtDate(a.created_at))),
    el('button', { class: 'btn red sm', onclick: () => confirm('¿Borrar anuncio?') && act(() => api('DELETE', `/admin/announcements/${a.id}`)).then(refresh) }, 'Borrar'))))));
}

async function sitioTab() {
  const s = await api('GET', '/admin/settings');
  const banners = [['img/dofus-touch-2026.jpg', 'Dofus Touch 2026'], ['img/dofus-touch-2027.jpg', 'Dofus Touch 2027']];
  if (!banners.some((b) => b[0] === s.banner)) banners.push([s.banner, 'Banner personalizado']);
  const prev = el('img', { class: 'imgprev', src: asset(s.banner), alt: '' });
  const f = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    fd.set('registration_open', f.registration_open.checked ? '1' : '0');
    if (!f.banner_file.files.length) fd.delete('banner_file');
    await act(() => api('POST', '/admin/settings', fd, true), 'Ajustes guardados'); refresh();
  } },
  el('div', { class: 'grid g2' },
    el('div', { class: 'stack' },
      el('div', {}, el('label', {}, 'Banner principal'), sel('banner', banners, s.banner), el('div', { class: 'small muted' }, 'O sube uno nuevo:'), el('input', { type: 'file', name: 'banner_file', accept: 'image/png,image/jpeg,image/webp' })),
      el('div', {}, el('label', {}, 'Año de la temporada'), el('input', { type: 'number', name: 'season_year', min: 2020, max: 2100, value: s.season_year })),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'registration_open', checked: s.registration_open === '1' }), 'Registro de nuevos miembros abierto'),
      el('div', {}, el('label', {}, 'Secuencia de draft por defecto (A/B : ban/pick : class/map)'), el('textarea', { name: 'default_draft_preset' }, s.default_draft_preset))),
    el('div', {}, el('label', {}, 'Vista previa'), prev)),
  el('button', { class: 'btn gold', type: 'submit' }, 'Guardar ajustes'));
  f.banner.onchange = () => { prev.src = asset(f.banner.value); };
  return f;
}

async function historialTab() {
  const box = el('div');
  const q = el('input', { placeholder: 'Filtrar (acción, usuario, objetivo, detalle)…' });
  let page = 0;
  const load = async () => {
    const rows = await api('GET', `/admin/audit?page=${page}&q=${encodeURIComponent(q.value)}`);
    mount(box, el('div', { class: 'tablewrap' }, el('table', { class: 't' },
      el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Fecha'), el('th', {}, 'Quién'), el('th', {}, 'Acción'), el('th', {}, 'Objetivo'), el('th', {}, 'Detalle'))),
      el('tbody', {}, rows.map((r) => el('tr', {}, el('td', {}, r.id), el('td', { class: 'small' }, fmtDate(r.at)), el('td', {}, r.username || '—', el('div', { class: 'small muted' }, r.ip || '')),
        el('td', {}, el('code', {}, r.action)), el('td', { class: 'small' }, r.target || ''), el('td', { class: 'small muted', style: { maxWidth: '420px', wordBreak: 'break-word' } }, (r.details || '').slice(0, 400)))))),
    el('div', { class: 'row' }, page > 0 ? el('button', { class: 'btn dark sm', onclick: () => { page--; load(); } }, '← Más recientes') : null,
      rows.length === 100 ? el('button', { class: 'btn dark sm', onclick: () => { page++; load(); } }, 'Más antiguos →') : null)));
  };
  q.onchange = () => { page = 0; load(); };
  await load();
  return el('div', { class: 'stack' }, el('div', { class: 'row' }, q,
    el('button', { class: 'btn gold sm', onclick: async () => { const r = await act(() => api('GET', '/admin/audit/verify')); toast(r.ok ? `✔ Historial íntegro (${r.checked} registros)` : `✘ ¡Historial alterado en el registro #${r.brokenAt}!`, !r.ok); } }, 'Verificar integridad')), box);
}
