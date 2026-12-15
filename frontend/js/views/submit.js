import { onLeave } from '../app.js';
import { el, api, windowBox, toast, chip, statusChip, fmtDate, modal, mount, authImg } from '../core.js';

export function fightSummary(r) {
  const f = r.fight || {};
  const side = (title, arr) => el('div', { class: 'side-box' }, el('h4', {}, title),
    (arr || []).map((p) => el('div', { class: 'small' }, p.dead ? '☠️ ' : '🟢 ', p.name, p.self ? el('b', { class: 'lime' }, ' ← tomó la captura') : '',
      p.kind === 'prism' ? chip('Prisma', 'gold') : p.kind === 'collector' || p.kind === 'npc' ? chip('Recaudador', 'gold') : '')));
  return el('div', { class: 'analysis stack' },
    el('div', { class: 'row' }, statusChip(r.status),
      f.result ? (f.result === 'victoria' ? chip('🏆 Victoria', 'ok') : chip('💀 Derrota', 'bad')) : null,
      f.typeLabel ? chip(f.typeLabel, 'lime') : null, r.isFocus || r.is_focus ? chip('🎯 Focus', 'gold') : null,
      f.duration ? el('span', { class: 'small muted' }, `⏱ ${f.duration} · ${f.turns ?? '?'} turnos`) : null),
    r.status !== 'rejected' ? el('div', {}, el('b', { class: 'gold', style: { fontSize: '1.4rem' } }, `+${r.points} pts`),
      ' ', el('span', { class: 'small muted' }, (f.breakdown || r.breakdown || []).join(' · '))) : null,
    f.result === 'derrota' ? el('div', {}, 'Enemigos eliminados: ', el('b', {}, `${f.enemiesKilled}/${f.enemyPlayers}`)) : null,
    (r.errors || []).length ? el('div', { class: 'tile' }, el('b', { class: 'danger' }, 'Motivos de rechazo'), el('ul', { class: 'list-reasons' }, r.errors.map((x) => el('li', {}, x)))) : null,
    (r.flags || []).length ? el('div', { class: 'tile' }, el('b', { class: 'warn' }, 'Para revisión de un admin'), el('ul', { class: 'list-reasons' }, r.flags.map((x) => el('li', {}, x)))) : null,
    r.review_note ? el('div', { class: 'tile' }, el('b', {}, 'Nota del admin: '), r.review_note) : null,
    f.allies ? el('div', { class: 'grid g2' }, side('Tu bando', f.allies), side('Bando enemigo', f.enemies)) : null);
}

export async function submitView(eventId) {
  const [ev, alliances] = await Promise.all([api('GET', `/events/${eventId}`), api('GET', '/alliances')]);
  const files = [];
  const thumbs = el('div', { class: 'thumbs' });
  const result = el('div');
  const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, class: 'hidden', onchange: () => { addFiles(input.files); input.value = ''; } });
  const drop = el('div', { class: 'drop', onclick: () => input.click() },
    el('div', { style: { fontSize: '2rem' } }, '📸'),
    el('b', {}, 'Arrastra aquí tus capturas o toca para elegirlas'),
    el('div', { class: 'small muted' }, 'PNG/JPG, máx. 4 por combate. Si usaste scroll, sube todas las partes del MISMO combate.'));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
  onLeave(() => { document.onpaste = null; });
  document.onpaste = (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) addFiles(f); };

  function addFiles(list) {
    for (const f of list) {
      if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) { toast(`${f.name}: formato no permitido`, true); continue; }
      if (f.size > 8 * 1024 * 1024) { toast(`${f.name}: más de 8 MB`, true); continue; }
      if (files.length >= 4) { toast('Máximo 4 capturas', true); break; }
      files.push(f);
    }
    drawThumbs();
  }
  function drawThumbs() {
    mount(thumbs, files.map((f, i) => {
      const url = URL.createObjectURL(f);
      return el('div', { class: 'thumb' }, el('img', { src: url, alt: '', onload: () => URL.revokeObjectURL(url) }),
        el('span', { class: 'chip lbl' }, `Parte ${i + 1}`),
        el('button', { class: 'btn red icon sm', type: 'button', onclick: () => { files.splice(i, 1); drawThumbs(); } }, '✕'));
    }));
  }
  const allianceSel = el('select', { name: 'alliance_id' }, el('option', { value: '' }, '— Defensa / no aplica —'),
    alliances.map((a) => el('option', { value: a.id }, a.name, a.tag ? ` [${a.tag}]` : '', ev.focus && ev.focus.id === a.id ? '  🎯 FOCUS' : '')));
  const comment = el('input', { maxlength: 300, placeholder: 'Opcional: algo que el admin deba saber' });
  const btn = el('button', { class: 'btn gold', type: 'button', onclick: send }, 'Enviar combate');

  async function send() {
    if (!files.length) return toast('Agrega al menos una captura', true);
    const fd = new FormData();
    files.forEach((f) => fd.append('images', f, f.name));
    if (allianceSel.value) fd.append('alliance_id', allianceSel.value);
    if (comment.value) fd.append('comment', comment.value);
    btn.disabled = true; btn.textContent = 'Analizando… (puede tardar unos segundos)';
    try {
      const r = await api('POST', `/events/${eventId}/submissions`, fd, true);
      mount(result, windowBox(r.status === 'approved' ? '✅ Combate aprobado' : r.status === 'pending_review' ? '🕵️ Enviado a revisión' : '❌ Captura rechazada', fightSummary(r)));
      if (r.status !== 'rejected') { files.length = 0; drawThumbs(); }
      result.scrollIntoView({ behavior: 'smooth' });
    } catch (e) { toast(e.message, true); } finally { btn.disabled = false; btn.textContent = 'Enviar combate'; }
  }

  return [
    windowBox(`Subir combate · ${ev.event.name}`, el('div', { class: 'stack' },
      input, drop, thumbs,
      el('div', { class: 'grid g2' },
        el('div', {}, el('label', {}, 'Alianza enemiga (para ataques y agresiones)'), allianceSel,
          el('div', { class: 'small muted' }, ev.focus ? `🎯 Focus actual: ${ev.focus.name} (×${ev.scoring.multiplicador_focus})` : 'Sin focus en este evento')),
        el('div', {}, el('label', {}, 'Comentario'), comment)),
      el('div', { class: 'row between' }, el('a', { href: `#/eventos/${eventId}` }, '← Volver al evento'), btn))),
    result,
    windowBox('Ejemplos válidos', el('ul', { class: 'small list-reasons' },
      el('li', {}, 'Una sola captura con todo el resultado (Ganadores y Perdedores visibles).'),
      el('li', {}, 'Dos capturas con scroll: parte 1 (arriba) y parte 2 (abajo) del mismo combate.'),
      el('li', {}, 'Se detecta automáticamente: Victoria/Derrota, defensa de prisma o recaudador, ataques, quién murió (calavera) y quién tomó la captura (flecha verde).'))),
  ];
}

export async function mySubmissionsView() {
  const rows = await api('GET', '/me/submissions');
  const open = async (id) => {
    const s = await api('GET', `/submissions/${id}`);
    modal(`Envío #${s.id} · ${s.event}`, el('div', { class: 'stack' }, fightSummary(s),
      el('div', { class: 'grid g2' }, s.images.map((im) => authImg(`/api/submissions/${s.id}/images/${im.id}`, { class: 'imgprev', alt: 'captura' })))));
  };
  return windowBox('Mis envíos', rows.length ? el('div', { class: 'tablewrap' }, el('table', { class: 't' },
    el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Fecha'), el('th', {}, 'Evento'), el('th', {}, 'Estado'), el('th', {}, 'Resultado'), el('th', {}, 'Tipo'), el('th', { class: 'num' }, 'Puntos'), el('th', {}, ''))),
    el('tbody', {}, rows.map((s) => el('tr', {},
      el('td', {}, s.id), el('td', { class: 'small' }, fmtDate(s.created_at)), el('td', {}, s.event), el('td', {}, statusChip(s.status)),
      el('td', {}, s.result || '—'), el('td', {}, s.type_label || '—', s.is_focus ? ' 🎯' : ''),
      el('td', { class: 'num' }, s.status === 'rejected' ? '—' : el('b', { class: 'gold' }, s.points)),
      el('td', {}, el('button', { class: 'btn dark sm', onclick: () => open(s.id) }, 'Ver'))))))) : el('div', { class: 'empty' }, 'Aún no has subido combates.'));
}
