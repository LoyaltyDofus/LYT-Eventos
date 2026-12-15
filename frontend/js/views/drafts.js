import { state, el, api, windowBox, toast, chip, fmtDate, mount, itemIcon, teamTag, isAdmin, formToObject, stream, icon, modal } from '../core.js';
import { onLeave } from '../app.js';

const ACT = { ban: 'Ban', pick: 'Pick' };
const POOL = { class: 'clase', map: 'mapa' };

export async function draftsView() {
  const [list, cat] = await Promise.all([api('GET', '/drafts'), api('GET', '/catalog')]);
  const myTeam = state.me.team;
  const form = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const o = formToObject(form);
    o.exclusive_picks = form.exclusive_picks.checked; o.random_sides = form.random_sides.checked;
    try { const r = await api('POST', '/drafts', o); location.hash = `#/drafts/${r.id}`; } catch (err) { toast(err.message, true); }
  } },
  el('div', { class: 'grid g2' },
    el('div', {}, el('label', {}, 'Equipo A'), el('select', { name: 'team_a', required: true }, cat.teams.map((t) => el('option', { value: t.id, selected: myTeam && myTeam.id === t.id }, t.name)))),
    el('div', {}, el('label', {}, 'Equipo B (rival)'), el('select', { name: 'team_b', required: true }, el('option', { value: '' }, 'Elige rival'), cat.teams.filter((t) => !myTeam || t.id !== myTeam.id).map((t) => el('option', { value: t.id }, t.name)))),
    el('div', {}, el('label', {}, 'Segundos por elección'), el('input', { name: 'seconds', type: 'number', min: 10, max: 300, value: '30' })),
    el('div', { class: 'stack' }, el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'exclusive_picks' }), 'Picks exclusivos (una clase elegida no la puede tomar el rival)'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'random_sides' }), 'Sortear quién es A y quién es B'))),
  el('button', { class: 'btn gold block', type: 'submit' }, 'Crear draft'));

  const statusChip = (s) => chip({ running: 'En curso', waiting: 'Esperando', done: 'Terminado', cancelled: 'Cancelado' }[s], { running: 'lime', waiting: 'warn', done: 'ok', cancelled: 'bad' }[s]);
  return [el('div', { class: 'pagehead' }, el('h1', {}, 'Drafts'), el('p', {}, 'Cada equipo prohíbe y elige mapas y clases por turnos, como en KTArena.')), el('div', { class: 'grid side' },
    windowBox('Drafts', list.length ? el('div', { class: 'tablewrap' }, el('table', { class: 't' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Enfrentamiento'), el('th', {}, 'Tipo'), el('th', {}, 'Estado'), el('th', {}, 'Creado'), el('th', {}, ''))),
      el('tbody', {}, list.map((d) => el('tr', {},
        el('td', {}, teamTag(d.a, d.a_color), ' vs ', teamTag(d.b, d.b_color)), el('td', {}, d.practice ? 'Práctica' : el('b', { class: 'gold' }, d.event || 'Oficial')),
        el('td', {}, statusChip(d.status)), el('td', { class: 'small' }, fmtDate(d.created_at)),
        el('td', {}, el('a', { class: 'btn sm', href: `#/drafts/${d.code}` }, d.status === 'done' ? 'Ver' : 'Entrar'))))))) : el('div', { class: 'empty' }, icon('dice'), 'Aún no hay drafts.'), { ico: 'list' }),
    el('div', {}, windowBox('Practicar un draft', el('div', {}, el('p', { class: 'small muted' }, 'Crea un draft de práctica contra otro equipo y comparte el enlace. Los drafts oficiales los crean los admins desde cada partida del torneo.'), form), { ico: 'plus' }),
      windowBox('¿Falta un mapa de Koliseo?', el('div', { class: 'stack' },
        el('p', { class: 'small muted' }, 'Si te tocó un mapa que no está en la lista, mándanos una captura y su nombre. Un admin lo revisa y se agrega para todos.'),
        el('button', { class: 'btn ghost block', onclick: proposeMap }, icon('map'), 'Proponer un mapa')), { ico: 'map' })))];
}

function proposeMap() {
  let file = null;
  const preview = el('div', { class: 'thumbs' });
  const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'hidden', onchange: () => { file = input.files[0]; preview.replaceChildren(el('div', { class: 'thumb' }, el('img', { src: URL.createObjectURL(file), alt: '' }))); } });
  const name = el('input', { maxlength: 40, placeholder: 'Ej. Koliseo — Ruinas de Amakna' });
  const notes = el('input', { maxlength: 200, placeholder: 'Opcional: en qué modo salió (1v1, 3v3)…' });
  const btn = el('button', { class: 'btn gold block', onclick: async () => {
    if (!file || name.value.trim().length < 2) return toast('Agrega la captura y el nombre', true);
    const fd = new FormData(); fd.append('image', file, file.name); fd.append('name', name.value.trim()); if (notes.value) fd.append('notes', notes.value);
    btn.disabled = true;
    try { const r = await api('POST', '/maps/propose', fd, true); toast(r.message); m.close(); } catch (e) { toast(e.message, true); btn.disabled = false; }
  } }, 'Enviar mapa');
  const m = modal('Proponer un mapa de Koliseo', el('div', { class: 'stack' },
    el('div', { class: 'drop', role: 'button', tabindex: '0', onclick: () => input.click() }, el('div', { class: 'big' }, icon('image')), el('b', {}, 'Captura del mapa'), el('span', { class: 'small muted' }, 'Ideal: la vista del mapa al iniciar el combate.')), input, preview,
    el('div', {}, el('label', {}, 'Nombre'), name), el('div', {}, el('label', {}, 'Notas'), notes), btn));
}

export async function draftRoomView(id) {
  const root = el('div', {}, el('div', { class: 'empty' }, 'Conectando…'));
  let view = null, selected = null, clockIv = null;
  const stop = stream(`/api/drafts/${encodeURIComponent(id)}/stream`,
    (data) => { view = data; view.skew = Date.now() - view.now; draw(); },
    () => toast('Conexión del draft perdida; recarga la página', true));
  onLeave(() => { stop(); clearInterval(clockIv); });

  const findItem = (pool, iid) => view.pools[pool].find((x) => x.id === iid) || { name: '?' };
  const slotsFor = (team, pool) => {
    const done = view.actions.filter((a) => a.team === team && a.pool === pool);
    const planned = view.seq.map((s, i) => ({ ...s, i })).filter((s) => s.team === team && s.pool === pool);
    return el('div', { class: 'slots' }, planned.map((p) => {
      const a = done.find((x) => x.step === p.i);
      const it = a ? findItem(pool, a.itemId) : null;
      const cur = view.status === 'running' && view.step === p.i;
      return el('div', { class: `slot ${p.action}${a ? ' filled' : ''}${cur ? ' current' : ''}${a && a.random ? ' random' : ''}`, title: a && a.random ? 'Elegido al azar por tiempo' : '' },
        el('div', { class: 'ic' }, it ? itemIcon(it, pool) : cur ? '?' : ''),
        el('div', {}, a ? a.name : ACT[p.action]));
    }));
  };

  function draw() {
    const v = view;
    const step = v.status === 'running' ? v.seq[v.step] : null;
    const myTurn = step && v.myTeam === step.team;
    root.style.setProperty('--colA', v.teams.A.color); root.style.setProperty('--colB', v.teams.B.color);
    const timer = el('div', { class: 'timer' }, v.status === 'done' ? '✓' : v.status === 'cancelled' ? '×' : v.status === 'waiting' ? '…' : '');
    const NS = 'http://www.w3.org/2000/svg', R = 52, C = 2 * Math.PI * R;
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 120 120');
    const mk = (cls) => { const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', 60); c.setAttribute('cy', 60); c.setAttribute('r', R); c.setAttribute('class', cls); svg.appendChild(c); return c; };
    mk('bg'); const fg = mk('fg'); fg.setAttribute('stroke-dasharray', C); fg.setAttribute('stroke-dashoffset', v.status === 'running' ? 0 : C * (v.status === 'done' ? 0 : 1));
    const ring = el('div', { class: 'timer-ring' }, svg, timer);
    clearInterval(clockIv);
    if (v.status === 'running' && v.deadline) {
      const tick = () => {
        const ms = Math.max(0, v.deadline - (Date.now() - v.skew)); const s = Math.ceil(ms / 1000);
        timer.textContent = s; ring.classList.toggle('low', s <= 5);
        fg.setAttribute('stroke-dashoffset', C * (1 - ms / (v.seconds * 1000)));
      };
      tick(); clockIv = setInterval(tick, 250);
    }
    const teamCard = (side) => el('div', { class: 'team-card' + (step && step.team === side ? ' turn' : '') },
      el('h3', {}, teamTag(v.teams[side].name, v.teams[side].color), ' ', el('span', { class: 'small muted' }, side), v.myTeam === side ? chip('Tu equipo', 'lime') : null),
      v.status === 'waiting' ? el('div', {}, v.ready[side] ? chip('✔ Listo', 'ok') : chip('Esperando…', 'warn')) : null,
      v.seq.some((s) => s.pool === 'map' && s.team === side) ? [el('div', { class: 'small muted' }, 'Mapas'), slotsFor(side, 'map')] : null,
      el('div', { class: 'small muted' }, 'Clases'), slotsFor(side, 'class'));

    const seqBar = el('div', { class: 'seq' }, v.seq.map((s, i) => el('span', { class: `${s.team} ${i < v.step || v.status === 'done' ? 'done' : ''} ${i === v.step && v.status === 'running' ? 'cur' : ''}` }, `${i + 1}. ${s.team} ${ACT[s.action]} ${POOL[s.pool]}`)));

    let center;
    if (v.status === 'waiting') {
      center = el('div', { class: 'center stack' },
        el('p', {}, 'El draft empieza cuando ambos equipos marquen "Listo".'),
        v.myTeam && !v.ready[v.myTeam] ? el('button', { class: 'btn gold lg', onclick: () => api('POST', `/drafts/${v.id}/ready`).catch((e) => toast(e.message, true)) }, icon('check'), 'Estamos listos') : null,
        v.myTeam && v.ready[v.myTeam] ? el('p', { class: 'ok' }, 'Tu equipo está listo. Esperando al rival…') : null,
        !v.myTeam ? el('p', { class: 'muted' }, 'Estás como espectador.') : null);
    } else if (v.status === 'running') {
      const pool = v.pools[step.pool];
      const confirm = el('button', { class: 'btn gold', disabled: !selected || !myTurn, onclick: async () => {
        confirm.disabled = true;
        try { await api('POST', `/drafts/${v.id}/pick`, { item_id: selected }); selected = null; } catch (e) { toast(e.message, true); confirm.disabled = false; }
      } }, step.action === 'ban' ? '🚫 Confirmar ban' : '✅ Confirmar pick');
      center = el('div', { class: 'stack' },
        el('div', { class: 'turnbanner' + (myTurn ? '' : ' wait') }, myTurn
          ? `¡Tu turno! ${step.action === 'ban' ? 'Prohíbe' : 'Elige'} ${step.pool === 'map' ? 'un mapa' : 'una clase'}`
          : `Espera: ${v.teams[step.team].name} está ${step.action === 'ban' ? 'prohibiendo' : 'eligiendo'} ${step.pool === 'map' ? 'un mapa' : 'una clase'}`),
        myTurn ? el('div', { class: 'row between' }, el('span', { class: 'small muted' }, 'Toca una opción y confirma (o tócala dos veces).'), confirm) : null,
        el('div', { class: 'pool' + (step.pool === 'map' ? ' maps' : '') }, pool.map((it) => {
          const avail = v.available.includes(it.id);
          return el('div', { class: `pool-item${avail ? '' : ' off'}${selected === it.id ? ' sel' : ''}`, onclick: () => { if (!avail || !myTurn) return; selected = it.id; draw(); }, ondblclick: () => { if (avail && myTurn) { selected = it.id; confirm.click(); } } },
            el('div', { class: 'ic' }, itemIcon(it, step.pool)), it.name);
        })));
    } else {
      const picks = (side) => v.actions.filter((a) => a.team === side && a.action === 'pick');
      center = el('div', { class: 'stack' },
        el('h3', { class: 'center' }, v.status === 'done' ? 'Draft terminado' : 'Draft cancelado'),
        v.status === 'done' ? el('div', { class: 'grid g2' }, ['A', 'B'].map((s) => el('div', { class: 'tile' }, el('b', {}, v.teams[s].name),
          el('div', {}, picks(s).map((a) => chip(`${a.pool === 'map' ? '🗺 ' : ''}${a.name}${a.random ? ' (azar)' : ''}`, a.pool === 'map' ? 'gold' : 'lime')))))) : null);
    }
    const adminBar = isAdmin() ? el('div', { class: 'row' },
      v.status === 'waiting' ? el('button', { class: 'btn dark sm', onclick: () => api('POST', `/admin/drafts/${v.id}/control`, { op: 'start' }).catch((e) => toast(e.message, true)) }, 'Forzar inicio') : null,
      v.status !== 'done' && v.status !== 'cancelled' ? el('button', { class: 'btn red sm', onclick: () => api('POST', `/admin/drafts/${v.id}/control`, { op: 'cancel' }).catch((e) => toast(e.message, true)) }, 'Cancelar') : null,
      el('button', { class: 'btn dark sm', onclick: () => { if (confirm('¿Reiniciar el draft desde cero?')) api('POST', `/admin/drafts/${v.id}/control`, { op: 'reset' }).catch((e) => toast(e.message, true)); } }, 'Reiniciar')) : null;

    mount(root, windowBox(`Draft ${v.practice ? 'de práctica' : v.event ? '· ' + v.event : 'oficial'}`, el('div', { class: 'stack' },
      el('div', { class: 'draft-head' }, teamCard('A'), ring, teamCard('B')),
      seqBar, center, adminBar,
      el('div', { class: 'small muted' }, 'Comparte este enlace: ', el('code', {}, `${location.origin}${location.pathname}#/drafts/${v.code}`), '. Si se acaba el tiempo, se elige al azar.')),
    { actions: el('a', { class: 'btn dark sm', href: '#/drafts' }, '← Drafts') }));
  }
  return root;
}
