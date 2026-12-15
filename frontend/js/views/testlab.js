// Panel de PRUEBAS — solo superadmin. Todo corre contra el servidor real.
import { el, api, windowBox, tabs, toast, chip, mount, icon, fmtDate, teamTag, confetti, countUp } from '../core.js';
import { fightSummary } from './submit.js';
import { board } from './home.js';

const ST = { ok: ['check', 'ok', 'Bien'], warn: ['alert', 'warn', 'Revisar'], fail: ['x', 'danger', 'Falla'], info: ['info', 'muted', 'Info'] };
const statusIcon = (s) => el('span', { class: ST[s][1], title: ST[s][2] }, icon(ST[s][0]));
const act = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, true); throw e; } };
const busy = (btn, on, label) => { btn.disabled = on; btn.replaceChildren(...(on ? [el('span', { class: 'spin' }), label] : [label])); };

function picker({ max = 4, onChange }) {
  const files = [];
  const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, class: 'hidden', onchange: () => { add(input.files); input.value = ''; } });
  const thumbs = el('div', { class: 'thumbs' });
  const drop = el('div', { class: 'drop', role: 'button', tabindex: '0', onclick: () => input.click() },
    el('div', { class: 'big' }, icon('upload')), el('b', {}, 'Súbeme una captura para probar'),
    el('span', { class: 'muted small' }, 'Toca, arrastra o pega (Ctrl+V). Hasta 4 partes del mismo combate.'));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); });
  function add(list) {
    for (const f of list) { if (/^image\//.test(f.type) && files.length < max) files.push(f); }
    draw();
  }
  function draw() {
    thumbs.replaceChildren(...files.map((f, i) => {
      const u = URL.createObjectURL(f);
      return el('div', { class: 'thumb' }, el('img', { src: u, alt: '' }), el('span', { class: 'chip lbl' }, `Parte ${i + 1}`),
        el('button', { class: 'btn red icon sm', type: 'button', onclick: () => { files.splice(i, 1); draw(); } }, icon('x')));
    }));
    if (onChange) onChange(files);
  }
  const node = el('div', {}, input, drop, thumbs);
  node.addEventListener('paste', (e) => add(e.clipboardData.files));
  return { node, files, reset: () => { files.length = 0; draw(); } };
}

/* ---------------- Salud ---------------- */
function healthPane() {
  const out = el('div', {}, el('p', { class: 'muted' }, 'Revisa base de datos, OCR, carpetas, disco, historial, seguridad, catálogo de drafts y respaldos en este servidor.'));
  const btn = el('button', { class: 'btn lg', onclick: run }, icon('search'), 'Revisar todo');
  async function run() {
    busy(btn, true, 'Revisando…');
    try {
      const rows = await api('GET', '/admin/test/health');
      const fails = rows.filter((r) => r.status === 'fail').length, warns = rows.filter((r) => r.status === 'warn').length;
      mount(out, el('div', { class: 'band', style: { marginBottom: '12px', color: fails ? 'var(--ember)' : warns ? 'var(--amber)' : 'var(--leaf)' } },
        icon(fails ? 'x' : warns ? 'alert' : 'check'), fails ? `${fails} fallas` : warns ? `Todo funciona, con ${warns} avisos` : 'Todo funciona'),
      el('div', { class: 'stack' }, rows.map((r) => el('div', { class: 'tile row', style: { alignItems: 'flex-start' } }, statusIcon(r.status),
        el('div', { style: { flex: 1 } }, el('b', {}, r.name), el('div', { class: 'small muted' }, r.detail)), el('span', { class: 'small muted' }, `${r.ms} ms`)))));
    } catch (e) { toast(e.message, true); }
    busy(btn, false, 'Revisar de nuevo');
  }
  return el('div', { class: 'stack' }, btn, out);
}

/* ---------------- Laboratorio de capturas ---------------- */
async function labPane() {
  const [evs, alliances] = await Promise.all([api('GET', '/admin/events'), api('GET', '/alliances')]);
  const pvp = evs.filter((e) => e.kind === 'pvp_puntos');
  const pk = picker({});
  const evSel = el('select', {}, el('option', { value: '' }, 'Sin evento (no calcular puntos)'), pvp.map((e) => el('option', { value: e.id }, e.name)));
  const alSel = el('select', {}, el('option', { value: '' }, 'Sin alianza / defensa'), alliances.map((a) => el('option', { value: a.id }, a.name)));
  const scope = el('select', {}, el('option', { value: 'real' }, 'Datos reales de la alianza'), el('option', { value: 'test' }, 'Datos del entorno de prueba'));
  const out = el('div');
  const btn = el('button', { class: 'btn gold lg', onclick: run }, icon('search'), 'Analizar sin guardar');
  async function run() {
    if (!pk.files.length) return toast('Primero sube una captura', true);
    const fd = new FormData();
    pk.files.forEach((f) => fd.append('images', f, f.name));
    if (evSel.value) fd.append('event_id', evSel.value);
    if (alSel.value) fd.append('alliance_id', alSel.value);
    fd.append('scope', scope.value);
    busy(btn, true, 'Analizando…');
    try { renderLab(await api('POST', '/admin/test/analyze', fd, true)); } catch (e) { toast(e.message, true); }
    busy(btn, false, 'Analizar sin guardar');
  }
  function renderLab(r) {
    const V = { approved: ['check', 'ok', 'Se aprobaría automáticamente'], pending_review: ['clock', 'warn', 'Iría a revisión de un admin'], rejected: ['x', 'bad', 'Se rechazaría'] }[r.verdict];
    const groups = {};
    for (const s of r.steps) { const g = s.title.includes(':') && /^Captura/.test(s.title) ? s.title.split(':')[0] : 'Combate completo'; (groups[g] = groups[g] || []).push(s); }
    mount(out,
      el('div', { class: 'result', style: { marginTop: '8px' } }, el('div', { class: `badge-big ${V[1]}` }, icon(V[0])), el('h2', {}, V[2]),
        el('p', { class: 'muted small' }, `Análisis completo en ${(r.total_ms / 1000).toFixed(1)} s. ${r.note}`),
        r.points ? el('div', {}, r.verdict === 'rejected' ? el('div', { class: 'small muted' }, 'Si fuera válida valdría') : null, el('div', { class: 'points', style: r.verdict === 'rejected' ? { opacity: .45 } : {} }, '+', countUp(el('span', {}, '0'), r.points.points), el('small', {}, ' pts'))) : null),
      r.errors.length ? el('div', { class: 'tile' }, el('b', { class: 'danger' }, 'Motivos de rechazo'), el('ul', { class: 'list-reasons' }, r.errors.map((x) => el('li', {}, x)))) : null,
      r.flags.length ? el('div', { class: 'tile', style: { marginTop: '10px' } }, el('b', { class: 'warn' }, 'Irían a revisión'), el('ul', { class: 'list-reasons' }, r.flags.map((x) => el('li', {}, x)))) : null,
      el('h3', { style: { marginTop: '18px' } }, 'Cada filtro, paso a paso'),
      Object.entries(groups).map(([g, list]) => windowBox(g, el('div', { class: 'stack' }, list.map((s) => el('div', { class: 'row', style: { alignItems: 'flex-start', gap: '10px' } }, statusIcon(s.status),
        el('div', { style: { flex: 1 } }, el('b', {}, s.title.replace(/^Captura( \d)?: /, '')), el('div', { class: 'small muted' }, s.detail),
          s.rows ? el('div', { class: 'tablewrap', style: { marginTop: '6px' } }, el('table', { class: 't' }, el('thead', {}, el('tr', {}, el('th', {}, 'Bando'), el('th', {}, 'Nombre'), el('th', {}, 'Tipo'), el('th', { class: 'num' }, 'Nv'), el('th', {}, 'Muerto'), el('th', {}, 'Tomó captura'), el('th', { class: 'num' }, 'Confianza'))),
            el('tbody', {}, s.rows.map((x) => el('tr', {}, el('td', {}, x.section === 'winners' ? chip('Ganadores', 'ok') : x.section === 'losers' ? chip('Perdedores', 'bad') : chip('¿?', 'warn')), el('td', {}, x.name),
              el('td', {}, x.kind === 'prism' ? 'Prisma' : x.kind === 'player' ? 'Jugador' : 'Recaudador'), el('td', { class: 'num' }, x.level), el('td', {}, x.dead ? '☠️' : ''), el('td', {}, x.self ? '✓' : ''), el('td', { class: 'num' }, `${x.conf}%`)))))) : null)))), { ico: 'list' })),
      el('h3', {}, 'Lo que detectó en la imagen'),
      el('p', { class: 'small muted' }, 'Verde = Ganadores · Naranja = Perdedores · Recuadro rojo = calavera (muerto) · Dorado = quien tomó la captura · Azul = Victoria/duración.'),
      el('div', { class: 'stack' }, r.images.map((im, i) => el('figure', { style: { margin: 0 } }, el('img', { class: 'imgprev', src: im.annotated, alt: `Captura ${i + 1} anotada` }),
        el('figcaption', { class: 'small muted' }, `${im.width}×${im.height} · forense ${im.timings.forense_ms} ms · lectura ${im.timings.ocr_ms} ms · SHA-256 ${im.sha256.slice(0, 16)}…`)))),
      r.fight ? windowBox('Resumen del combate', fightSummary({ status: r.verdict, fight: r.fight, points: r.points ? r.points.points : 0, breakdown: r.points ? r.points.breakdown : [] }), { ico: 'sword' }) : null);
    out.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  return el('div', { class: 'stack' },
    el('p', { class: 'muted' }, 'Pásame la captura y te muestro, filtro por filtro, qué detecta el sistema: formato, IA, edición, duplicados, lectura, bandos, muertos, flecha y puntos. Es una prueba en seco: no se guarda nada.'),
    pk.node,
    el('div', { class: 'grid g3' }, el('div', {}, el('label', {}, 'Calcular puntos con el evento'), evSel), el('div', {}, el('label', {}, 'Alianza enemiga'), alSel), el('div', {}, el('label', {}, 'Buscar duplicados en'), scope)),
    btn, out);
}

/* ---------------- Entorno de prueba (en vivo) ---------------- */
async function sandboxPane() {
  const box = el('div');
  let poll = null;
  const stopPoll = () => { clearInterval(poll); poll = null; };
  async function load() {
    const sb = await api('GET', '/admin/test/sandbox');
    if (!sb.active) {
      stopPoll();
      return mount(box, el('div', { class: 'empty' }, icon('flag'),
        el('h3', {}, 'Crea un entorno de prueba'),
        el('p', {}, 'Se crean 4 equipos de prueba, una guerra de puntos y un torneo con bracket. Solo los ven los superadmins y nada cuenta para la alianza.'),
        el('button', { class: 'btn gold lg', onclick: async () => { await act(() => api('POST', '/admin/test/sandbox'), 'Entorno de prueba listo'); load(); } }, icon('plus'), 'Crear entorno de prueba')));
    }
    const pk = picker({});
    let team = String(sb.teams[0].id);
    const teamChoices = el('div', { class: 'choices' });
    const drawTeams = () => teamChoices.replaceChildren(...sb.teams.map((t) => el('button', { type: 'button', class: 'choice' + (team === String(t.id) ? ' on' : ''), onclick: () => { team = String(t.id); drawTeams(); } }, el('span', { class: 'dot', style: { background: t.color } }), t.name.replace('[PRUEBA] ', ''))));
    drawTeams();
    const alliances = await api('GET', '/alliances');
    const alSel = el('select', {}, el('option', { value: '' }, 'Defensa / sin alianza'), alliances.map((a) => el('option', { value: a.id }, a.name, sb.event && sb.event.focus_alliance_id === a.id ? ' (focus)' : '')));
    const own = el('input', { type: 'checkbox', checked: true });
    const result = el('div');
    const sendBtn = el('button', { class: 'btn gold lg', onclick: send }, icon('upload'), 'Subir de verdad al evento de prueba');
    async function send() {
      if (!pk.files.length) return toast('Primero sube una captura', true);
      const fd = new FormData();
      pk.files.forEach((f) => fd.append('images', f, f.name));
      fd.append('team_id', team); if (alSel.value) fd.append('alliance_id', alSel.value); if (own.checked) fd.append('assume_owner', '1');
      busy(sendBtn, true, 'Procesando…');
      try {
        const r = await api('POST', '/admin/test/submit', fd, true);
        mount(result, windowBox(r.status === 'approved' ? 'Aprobado' : r.status === 'pending_review' ? 'En revisión' : 'Rechazado', fightSummary(r), { ico: r.status === 'approved' ? 'check' : r.status === 'rejected' ? 'x' : 'clock' }));
        if (r.status === 'approved') confetti();
        pk.reset(); refreshLive();
      } catch (e) { toast(e.message, true); }
      busy(sendBtn, false, 'Subir de verdad al evento de prueba');
    }
    const live = el('div');
    async function refreshLive() {
      if (!live.isConnected && poll) return stopPoll();
      try {
        const s = await api('GET', '/admin/test/sandbox');
        mount(live, board(s.standings),
          s.recent.length ? el('div', { class: 'stack', style: { marginTop: '14px' } }, s.recent.map((x) => el('div', { class: 'row between small' },
            el('span', {}, `#${x.id} · ${x.team ? x.team.replace('[PRUEBA] ', '') : '—'} · ${x.type_label || '—'}`),
            el('span', { class: 'row' }, chip(x.status === 'approved' ? 'Aprobado' : x.status === 'rejected' ? 'Rechazado' : 'En revisión', x.status === 'approved' ? 'ok' : x.status === 'rejected' ? 'bad' : 'warn'), el('b', { class: 'gold' }, `+${x.points}`))))) : el('p', { class: 'small muted' }, 'Aún no hay envíos de prueba.'));
      } catch (e) { stopPoll(); }
    }
    mount(box,
      el('div', { class: 'grid side' },
        el('div', {},
          windowBox('Subir un combate de prueba', el('div', { class: 'stack' },
            el('p', { class: 'muted small' }, 'Pasa por exactamente los mismos filtros y puntos que un envío real, pero va al evento de prueba. Los duplicados se comparan solo contra otros envíos de prueba.'),
            pk.node,
            el('div', {}, el('label', {}, 'Juega como'), teamChoices),
            el('div', { class: 'grid g2' }, el('div', {}, el('label', {}, 'Alianza enemiga'), alSel),
              el('label', { class: 'check', style: { alignSelf: 'end' } }, own, 'Soy el personaje que tomó la captura')),
            sendBtn, result), { ico: 'camera' })),
        el('div', {},
          windowBox('Clasificación de prueba (en vivo)', live, { ico: 'trophy' }),
          windowBox('Probar todo lo demás', el('div', { class: 'stack' },
            sb.event ? el('a', { class: 'btn ghost block', href: `#/eventos/${sb.event.id}` }, icon('trophy'), 'Abrir la guerra de prueba') : null,
            sb.tournament ? el('a', { class: 'btn ghost block', href: `#/eventos/${sb.tournament.id}` }, icon('flag'), 'Abrir el torneo de prueba (bracket)') : null,
            el('button', { class: 'btn ghost block', onclick: async () => { const r = await act(() => api('POST', '/admin/test/draft', { seconds: 20 })); location.hash = `#/drafts/${r.id}`; } }, icon('dice'), 'Draft de prueba (controlas ambos equipos)'),
            el('a', { class: 'btn ghost block', href: '#/admin/capturas' }, icon('list'), 'Revisar envíos de prueba en Capturas'),
            el('p', { class: 'small muted' }, 'En el torneo de prueba puedes poner marcadores en Administración → Torneo y ver cómo avanza el bracket.'),
            el('button', { class: 'btn red block', onclick: async () => {
              if (!confirm('¿Borrar TODO el entorno de prueba? (equipos, eventos, envíos, drafts y capturas de prueba)')) return;
              const r = await act(() => api('DELETE', '/admin/test/sandbox'));
              toast(`Borrado: ${r.purged.events} eventos, ${r.purged.teams} equipos, ${r.purged.files} capturas`); load();
            } }, icon('x'), 'Borrar todo el entorno de prueba')), { ico: 'settings' }))));
    refreshLive();
    stopPoll(); poll = setInterval(refreshLive, 4000);
  }
  await load();
  return box;
}

/* ---------------- Calculadora ---------------- */
async function calcPane() {
  const evs = (await api('GET', '/admin/events')).filter((e) => e.kind === 'pvp_puntos');
  if (!evs.length) return el('div', { class: 'empty' }, 'Crea un evento de puntos primero.');
  const f = el('form', { class: 'grid g3', oninput: calc, onchange: calc },
    el('div', {}, el('label', {}, 'Evento (sus reglas)'), el('select', { name: 'event_id' }, evs.map((e) => el('option', { value: e.id }, e.name)))),
    el('div', {}, el('label', {}, 'Resultado'), el('select', { name: 'result' }, el('option', { value: 'victoria' }, 'Victoria'), el('option', { value: 'derrota' }, 'Derrota'))),
    el('div', {}, el('label', {}, 'Tipo'), el('select', { name: 'type' }, [['agresion', 'Agresión'], ['ataque_prisma', 'Ataque a prisma'], ['ataque_recaudador', 'Ataque a recaudador'], ['defensa_prisma', 'Defensa de prisma'], ['defensa_recaudador', 'Defensa de recaudador']].map(([v, t]) => el('option', { value: v }, t)))),
    el('div', {}, el('label', {}, 'Enemigos eliminados'), el('input', { name: 'killed', type: 'number', min: 0, max: 20, value: '0' })),
    el('label', { class: 'check', style: { alignSelf: 'end' } }, el('input', { type: 'checkbox', name: 'focus' }), 'Contra la alianza focus'));
  const out = el('div', { class: 'result' });
  let t = null;
  function calc() {
    clearTimeout(t);
    t = setTimeout(async () => {
      const o = { event_id: f.event_id.value, result: f.result.value, type: f.type.value, killed: f.killed.value, focus: f.focus.checked };
      try { const r = await api('POST', '/admin/test/score', o); mount(out, el('div', { class: 'points' }, '+', countUp(el('span', {}, '0'), r.points, 500), el('small', {}, ' pts')), el('p', { class: 'muted' }, r.breakdown.join(' · '))); } catch (e) { toast(e.message, true); }
    }, 150);
  }
  calc();
  return el('div', { class: 'stack' }, el('p', { class: 'muted' }, 'Prueba cuántos puntos daría un combate con las reglas actuales de cada evento.'), f, out);
}

/* ---------------- Herramientas ---------------- */
function toolsPane() {
  const out = el('div', { class: 'stack' });
  const log = (ok, txt) => out.prepend(el('div', { class: 'tile row' }, statusIcon(ok ? 'ok' : 'fail'), el('span', {}, txt), el('span', { class: 'small muted', style: { marginLeft: 'auto' } }, fmtDate(Date.now()))));
  const tool = (ico, title, sub, fn) => el('button', { class: 'action', style: { cursor: 'pointer', font: 'inherit', textAlign: 'left' }, onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { log(true, await fn()); } catch (err) { log(false, `${title}: ${err.message}`); }
    b.disabled = false;
  } }, el('div', { class: 'ico' }, icon(ico)), el('div', {}, el('b', {}, title), el('span', {}, sub)));
  return el('div', { class: 'stack' },
    el('div', { class: 'actions-grid' },
      tool('castle', 'Probar respaldo', 'Crea un respaldo y verifica que se pueda abrir', async () => { const r = await api('POST', '/admin/test/backup'); return `Respaldo ${r.file} (${(r.size / 1024).toFixed(0)} KB, ${r.users} usuarios) ${r.ok ? 'verificado' : 'DAÑADO'}`; }),
      tool('flag', 'Probar aviso a Discord', 'Manda un mensaje de prueba al canal', async () => { await api('POST', '/admin/test/discord'); return 'Mensaje enviado a Discord'; }),
      tool('shield', 'Verificar historial', 'Comprueba que nadie alteró el registro', async () => { const r = await api('GET', '/admin/audit/verify'); if (!r.ok) throw new Error(`Alterado en el registro #${r.brokenAt}`); return `Historial íntegro: ${r.checked} registros`; })),
    out);
}

export async function pruebasTab() {
  return el('div', {},
    el('div', { class: 'band', style: { marginBottom: '14px' } }, icon('shield'), 'Solo superadmins. Todo lo que hagas aquí queda en el Historial.'),
    tabs([
      { key: 'lab', label: 'Laboratorio de capturas', render: () => { const b = el('div', {}, ...skel()); labPane().then((c) => mount(b, c)); return b; } },
      { key: 'sandbox', label: 'Entorno de prueba en vivo', render: () => { const b = el('div', {}, ...skel()); sandboxPane().then((c) => mount(b, c)); return b; } },
      { key: 'health', label: 'Salud del sistema', render: healthPane },
      { key: 'calc', label: 'Calculadora de puntos', render: () => { const b = el('div', {}, ...skel()); calcPane().then((c) => mount(b, c)); return b; } },
      { key: 'tools', label: 'Herramientas', render: toolsPane },
    ], 'lab'));
}
const skel = () => [el('div', { class: 'skeleton' })];
