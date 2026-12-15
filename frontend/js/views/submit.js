import { onLeave } from '../app.js';
import { el, api, windowBox, toast, chip, statusChip, fmtDate, modal, mount, authImg, icon, countUp, confetti } from '../core.js';

const TYPE_ICON = { defensa_prisma: 'castle', defensa_recaudador: 'shield', ataque_prisma: 'sword', ataque_recaudador: 'sword', agresion: 'sword' };

export function fightSummary(r) {
  const f = r.fight || {};
  const side = (title, arr) => el('div', { class: 'side-box' }, el('h4', {}, title),
    (arr || []).map((p) => el('div', { class: 'row', style: { gap: '6px', margin: '3px 0' } },
      p.dead ? el('span', { class: 'danger', title: 'Eliminado' }, icon('skull')) : el('span', { class: 'ok' }, icon('check')),
      el('span', {}, p.name), p.self ? chip('tomó la captura', 'gold') : null,
      p.kind === 'prism' ? chip('Prisma', 'gold') : p.kind === 'collector' || p.kind === 'npc' ? chip('Recaudador', 'gold') : null)));
  return el('div', { class: 'analysis stack' },
    el('div', { class: 'row' }, statusChip(r.status),
      f.result ? (f.result === 'victoria' ? chip('Victoria', 'ok') : chip('Derrota', 'bad')) : null,
      f.typeLabel ? chip(f.typeLabel, 'lime') : null, r.isFocus || r.is_focus ? chip('Alianza focus', 'gold') : null,
      f.duration ? el('span', { class: 'small muted' }, `${f.duration} · ${f.turns ?? '?'} turnos`) : null),
    r.status !== 'rejected' ? el('div', {}, el('b', { class: 'gold', style: { fontSize: '1.4rem' } }, `+${r.points} pts`), ' ',
      el('span', { class: 'small muted' }, (f.breakdown || r.breakdown || []).join(' · '))) : null,
    f.result === 'derrota' ? el('div', {}, 'Enemigos eliminados: ', el('b', {}, `${f.enemiesKilled}/${f.enemyPlayers}`)) : null,
    (r.errors || []).length ? el('div', { class: 'tile' }, el('b', { class: 'danger' }, 'Por qué no se aceptó'), el('ul', { class: 'list-reasons' }, r.errors.map((x) => el('li', {}, x)))) : null,
    (r.flags || []).length ? el('div', { class: 'tile' }, el('b', { class: 'warn' }, 'Lo revisará un admin'), el('ul', { class: 'list-reasons' }, r.flags.map((x) => el('li', {}, x)))) : null,
    r.review_note ? el('div', { class: 'tile' }, el('b', {}, 'Nota del admin: '), r.review_note) : null,
    f.allies ? el('div', { class: 'grid g2' }, side('Tu bando', f.allies), side('Bando enemigo', f.enemies)) : null);
}

export async function submitView(eventIdParam) {
  // Elegir evento automáticamente si no viene en la URL
  let eventId = eventIdParam;
  if (!eventId) {
    const evs = await api('GET', '/events');
    const open = evs.current.filter((e) => e.kind === 'pvp_puntos');
    if (!open.length) {
      return windowBox('Subir combate', el('div', { class: 'empty' }, icon('calendar'), el('p', {}, 'Ahora no hay ningún evento de puntos abierto.'),
        el('a', { class: 'btn ghost', href: '#/eventos' }, 'Ver eventos')), { ico: 'camera' });
    }
    if (open.length > 1) {
      return [el('div', { class: 'pagehead' }, el('h1', {}, 'Subir combate'), el('p', {}, '¿Para qué evento es tu combate?')),
        el('div', { class: 'grid g2' }, open.map((e) => el('a', { class: 'action', href: `#/eventos/${e.id}/subir` }, el('div', { class: 'ico' }, icon('trophy')), el('div', {}, el('b', {}, e.name), el('span', {}, 'Toca para elegir')))))];
    }
    eventId = open[0].id;
  }
  const [ev, alliances] = await Promise.all([api('GET', `/events/${eventId}`), api('GET', '/alliances')]);
  const files = [];
  let allianceId = null;
  let comment = '';
  let step = 0;
  const box = el('div');
  const labels = ['Tu captura', '¿Contra quién?', 'Enviar'];

  const stepper = () => el('div', { class: 'steps' }, labels.flatMap((l, i) => [
    i ? el('div', { class: 'line' + (i <= step ? ' done' : '') }) : null,
    el('div', { class: 'st' + (i === step ? ' on' : '') + (i < step ? ' done' : '') }, el('i', {}, i < step ? '✓' : i + 1), el('span', {}, l)),
  ]));
  const go = (n, back = false) => { step = n; mount(box, stepper(), el('div', { class: 'stepbody' + (back ? ' back' : '') }, [s1, s2, s3][n]())); };

  const thumbsOf = (scan = false) => el('div', { class: 'thumbs' }, files.map((f, i) => {
    const url = URL.createObjectURL(f);
    return el('div', { class: 'thumb' + (scan ? ' scan' : '') }, el('img', { src: url, alt: `Parte ${i + 1}` }),
      el('span', { class: 'chip lbl' }, files.length > 1 ? `Parte ${i + 1}` : 'Captura'),
      scan ? null : el('button', { class: 'btn red icon sm', type: 'button', 'aria-label': 'Quitar', onclick: () => { files.splice(i, 1); go(0); } }, icon('x')));
  }));

  function addFiles(list) {
    for (const f of list) {
      if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) { toast(`${f.name}: solo imágenes PNG o JPG`, true); continue; }
      if (f.size > 8 * 1024 * 1024) { toast(`${f.name}: pesa más de 8 MB`, true); continue; }
      if (files.length >= 4) { toast('Máximo 4 capturas por combate', true); break; }
      files.push(f);
    }
    go(0);
  }
  onLeave(() => { document.onpaste = null; });
  document.onpaste = (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) addFiles(f); };

  function s1() {
    const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, class: 'hidden', onchange: () => { addFiles(input.files); input.value = ''; } });
    const drop = el('div', { class: 'drop', role: 'button', tabindex: '0', onclick: () => input.click(), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') input.click(); } },
      el('div', { class: 'big' }, icon(files.length ? 'plus' : 'upload')),
      el('b', {}, files.length ? 'Agregar otra parte' : 'Toca aquí para elegir tu captura'),
      el('span', { class: 'muted small' }, 'También puedes arrastrarla o pegarla (Ctrl+V).'));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
    return el('div', {},
      input, files.length < 4 ? drop : null, files.length ? thumbsOf() : null,
      el('div', { class: 'howto' },
        el('div', {}, el('b', {}, 'La ventana completa'), 'Debe verse "Resultado del combate", la duración, Victoria o Derrota y los dos bandos.'),
        el('div', {}, el('b', {}, '¿No cabe? Usa 2 capturas'), 'Haz scroll en el juego y sube la parte de arriba y la de abajo del mismo combate.'),
        el('div', {}, el('b', {}, 'Sin editar'), 'Recortar sí. Retocar o usar IA se detecta y se rechaza.')),
      el('div', { class: 'row between', style: { marginTop: '18px' } }, el('span', { class: 'small muted' }, files.length ? `${files.length} de 4 capturas` : ''),
        el('button', { class: 'btn lg', disabled: !files.length, onclick: () => go(1) }, 'Siguiente', icon('right'))));
  }

  function s2() {
    const focus = ev.focus;
    const opts = [{ id: '', name: 'Fue una defensa', ico: 'castle', sub: 'Defendimos prisma o recaudador' }, ...alliances.map((a) => ({ id: String(a.id), name: a.name, tag: a.tag, focus: focus && focus.id === a.id }))];
    const wrap = el('div', { class: 'choices' });
    const draw = () => wrap.replaceChildren(...opts.map((o) => el('button', { type: 'button', class: 'choice' + (allianceId === o.id ? ' on' : ''), onclick: () => { allianceId = o.id; draw(); } },
      o.ico ? icon(o.ico) : null, o.name, o.tag ? el('span', { class: 'muted small' }, `[${o.tag}]`) : null, o.focus ? chip(`Focus ×${ev.scoring.multiplicador_focus}`, 'gold') : null)));
    draw();
    return el('div', {},
      el('h3', {}, '¿Contra qué alianza peleaste?'),
      el('p', { class: 'muted' }, focus ? `La alianza focus de este evento es ${focus.name}: esos combates valen ×${ev.scoring.multiplicador_focus}.` : 'Elige la alianza enemiga. Si fue una defensa, elige la primera opción.'),
      wrap,
      el('div', { class: 'field', style: { marginTop: '18px' } }, el('label', {}, 'Comentario (opcional)'),
        el('input', { maxlength: 300, value: comment, placeholder: 'Algo que el admin deba saber', oninput: (e) => { comment = e.target.value; } })),
      el('div', { class: 'row between' }, el('button', { class: 'btn ghost', onclick: () => go(0, true) }, icon('left'), 'Atrás'),
        el('button', { class: 'btn lg', onclick: () => { if (allianceId === null) return toast('Elige contra quién peleaste (o "Fue una defensa")', true); go(2); } }, 'Siguiente', icon('right'))));
  }

  function s3() {
    const a = alliances.find((x) => String(x.id) === allianceId);
    const btn = el('button', { class: 'btn gold lg', onclick: send }, icon('upload'), 'Enviar combate');
    const preview = thumbsOf();
    async function send() {
      btn.disabled = true; btn.replaceChildren(el('span', { class: 'spin' }), 'Leyendo tu captura…');
      preview.replaceWith(thumbsOf(true));
      const fd = new FormData();
      files.forEach((f) => fd.append('images', f, f.name));
      if (allianceId) fd.append('alliance_id', allianceId);
      if (comment) fd.append('comment', comment);
      try {
        const r = await api('POST', `/events/${eventId}/submissions`, fd, true);
        showResult(r);
      } catch (e) { toast(e.message, true); go(2); }
    }
    return el('div', {},
      el('h3', {}, 'Revisa y envía'),
      el('dl', { class: 'kv', style: { marginBottom: '14px' } },
        el('dt', {}, 'Evento'), el('dd', {}, ev.event.name),
        el('dt', {}, 'Contra'), el('dd', {}, a ? a.name : 'Defensa'),
        el('dt', {}, 'Capturas'), el('dd', {}, files.length)),
      preview,
      el('p', { class: 'small muted', style: { marginTop: '12px' } }, 'Revisaremos tu captura automáticamente en unos segundos.'),
      el('div', { class: 'row between' }, el('button', { class: 'btn ghost', onclick: () => go(1, true) }, icon('left'), 'Atrás'), btn));
  }

  function showResult(r) {
    const ok = r.status === 'approved', rev = r.status === 'pending_review';
    const pts = el('span', {}, '0');
    mount(box, el('div', { class: 'result stepbody' },
      el('div', { class: 'badge-big ' + (ok ? 'ok' : rev ? 'warn' : 'bad') }, icon(ok ? 'check' : rev ? 'clock' : 'x')),
      el('h2', {}, ok ? '¡Combate aprobado!' : rev ? 'Enviado a revisión' : 'No se pudo aceptar'),
      el('p', { class: 'muted' }, ok ? 'Los puntos ya cuentan para tu equipo.' : rev ? 'Un admin lo revisará pronto. Te avisamos en Mis envíos.' : 'Corrige lo de abajo y vuelve a intentarlo.'),
      r.status !== 'rejected' ? el('div', { class: 'points' }, '+', pts, el('small', {}, ' pts')) : null,
      el('div', { class: 'reasons' }, fightSummary(r)),
      el('div', { class: 'row', style: { justifyContent: 'center', marginTop: '18px' } },
        el('button', { class: 'btn', onclick: () => { files.length = 0; allianceId = null; comment = ''; go(0); } }, icon('camera'), 'Subir otro'),
        el('a', { class: 'btn ghost', href: `#/eventos/${eventId}` }, 'Ver clasificación'))));
    if (r.status !== 'rejected') countUp(pts, r.points, 1100);
    if (ok) confetti();
  }

  go(0);
  return [
    el('div', { class: 'pagehead' }, el('h1', {}, 'Subir combate'), el('p', {}, ev.event.name)),
    el('section', { class: 'window' }, el('div', { class: 'wbody', style: { paddingTop: '22px' } }, box)),
  ];
}

export async function mySubmissionsView() {
  const rows = await api('GET', '/me/submissions');
  const open = async (id) => {
    const s = await api('GET', `/submissions/${id}`);
    modal(`Envío #${s.id}`, el('div', { class: 'stack' }, fightSummary(s),
      el('div', { class: 'grid g2' }, s.images.map((im) => authImg(`/api/submissions/${s.id}/images/${im.id}`, { class: 'imgprev', alt: 'captura' })))));
  };
  return [
    el('div', { class: 'pagehead row between' }, el('div', {}, el('h1', {}, 'Mis envíos'), el('p', {}, 'Aquí ves si tus capturas fueron aprobadas.')),
      el('a', { class: 'btn', href: '#/subir' }, icon('camera'), 'Subir combate')),
    rows.length ? el('div', { class: 'stack' }, rows.map((s) => el('button', { class: 'tile row between', style: { width: '100%', textAlign: 'left', cursor: 'pointer', color: 'inherit', font: 'inherit' }, onclick: () => open(s.id) },
      el('div', { class: 'row' },
        el('span', { class: s.status === 'approved' ? 'ok' : s.status === 'rejected' ? 'danger' : 'warn' }, icon(s.status === 'approved' ? 'check' : s.status === 'rejected' ? 'x' : 'clock')),
        el('div', {}, el('b', {}, s.type_label || 'Combate', s.alliance ? ` vs ${s.alliance}` : ''), el('div', { class: 'small muted' }, s.event, ' · ', fmtDate(s.created_at)))),
      el('div', { class: 'row' }, statusChip(s.status), s.status === 'rejected' ? null : el('b', { class: 'gold' }, `+${s.points}`), icon('right'))))) :
      el('div', { class: 'window' }, el('div', { class: 'wbody empty' }, icon('camera'), el('p', {}, 'Aún no has subido combates.'), el('a', { class: 'btn', href: '#/subir' }, 'Subir mi primer combate'))),
  ];
}
