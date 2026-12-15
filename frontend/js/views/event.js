// Página de evento modular: cada evento muestra solo los módulos que tiene activos.
import { state, el, api, windowBox, toast, chip, mount, modal, icon, fmtDate, PHASE, teamTag, asset, bigClock, authImg, countUp, confetti, isAdmin } from '../core.js';
import { board } from './home.js';
import { scoringTable, restrictionsBox, bracketView, matchBox } from './events.js';

export const MODULE_INFO = {
  signup: { icon: 'calendar', label: 'Inscripción', desc: 'Confirma si vas. Los admins pasan lista el día del evento.' },
  captures: { icon: 'camera', label: 'Combates', desc: 'Sube capturas de tus peleas y suma puntos para tu equipo.' },
  challenges: { icon: 'star', label: 'Retos', desc: 'Completa misiones con prueba y gana puntos.' },
  contest: { icon: 'image', label: 'Concurso', desc: 'Sube tu mejor captura y vota por tus favoritas.' },
  raffle: { icon: 'dice', label: 'Sorteo', desc: 'Sorteo justo y verificable entre los inscritos.' },
  bracket: { icon: 'trophy', label: 'Playoffs', desc: 'Llaves del torneo y fase de grupos.' },
  drafts: { icon: 'map', label: 'Drafts', desc: 'Bans y picks de mapas y clases antes de pelear.' },
  ranking: { icon: 'target', label: 'Clasificación', desc: 'Tabla de puntos por equipo y por jugador.' },
};
const SECTION_SLUG = { resumen: 'info', inscripcion: 'signup', combates: 'captures', retos: 'challenges', concurso: 'contest', sorteo: 'raffle', playoffs: 'bracket', drafts: 'drafts', clasificacion: 'ranking', reglas: 'rules' };
const SLUG_OF = Object.fromEntries(Object.entries(SECTION_SLUG).map(([k, v]) => [v, k]));

function howTo(d) {
  const m = d.modules, steps = [];
  if (m.includes('signup')) steps.push(['calendar', 'Confirma tu asistencia', 'En Inscripción toca "Voy". Así los admins saben con quién cuentan.']);
  if (m.includes('drafts')) steps.push(['map', 'Haz el draft con tu equipo', 'Antes de cada partida, prohíban y elijan mapas y clases por turnos.']);
  if (m.includes('captures')) steps.push(['camera', 'Pelea y sube la captura', 'Al terminar cada combate, sube la ventana "Resultado del combate".']);
  if (m.includes('challenges')) steps.push(['star', 'Completa retos', 'Cada reto tiene puntos. Sube tu prueba y un admin la valida.']);
  if (m.includes('contest')) steps.push(['image', 'Participa y vota', 'Sube tu captura al concurso y vota por tus favoritas.']);
  if (m.includes('bracket')) steps.push(['trophy', 'Avanza en las llaves', 'Gana tus partidas para pasar de ronda.']);
  if (m.includes('raffle')) steps.push(['dice', 'Entra al sorteo', 'Los inscritos participan automáticamente.']);
  if (m.includes('ranking') || m.includes('captures') || m.includes('challenges')) steps.push(['target', 'Mira la clasificación', d.mode === 'solo' ? 'Compites por tu cuenta: cada punto es tuyo.' : 'Los puntos suman para tu equipo.']);
  return steps;
}

export async function eventDetailView(id, section) {
  let d = await api('GET', `/events/${id}`);
  const e = d.event;
  const live = e.phase === 'current';
  const sections = [['info', 'Resumen', 'info']];
  for (const m of ['signup', 'captures', 'challenges', 'contest', 'raffle', 'drafts', 'bracket']) if (d.modules.includes(m)) sections.push([m, MODULE_INFO[m].label, MODULE_INFO[m].icon]);
  if (d.standings || d.players) sections.push(['ranking', 'Clasificación', 'target']);
  sections.push(['rules', 'Reglas', 'list']);
  let current = SECTION_SLUG[section] || (live && d.modules.includes('captures') ? 'ranking' : 'info');
  if (!sections.some((s) => s[0] === current)) current = 'info';

  const body = el('div');
  const nav = el('div', { class: 'modnav' });
  const go = (key, push = true) => {
    current = key;
    if (push) history.replaceState(null, '', `#/eventos/${e.id}${key === 'info' ? '' : '/' + SLUG_OF[key]}`);
    nav.replaceChildren(...sections.map(([k, label, ico]) => el('button', { class: 'modbtn' + (k === current ? ' on' : ''), onclick: () => go(k) }, icon(ico), el('span', {}, label))));
    mount(body, el('div', { class: 'tabbody' }, renderSection(key)));
  };
  const refresh = async (key = current) => { d = await api('GET', `/events/${id}`); go(key, false); drawCta(); };

  // Acción principal del héroe según los módulos
  const cta = el('div', { class: 'row', style: { marginTop: '6px' } });
  function drawCta() {
    const items = [];
    if (d.modules.includes('signup') && e.phase !== 'past') {
      const mine = d.signup.mine;
      items.push(mine && mine.status === 'going' ? el('button', { class: 'btn green', onclick: () => go('signup') }, icon('check'), 'Ya estás inscrito')
        : el('button', { class: 'btn lg', onclick: () => go('signup') }, icon('calendar'), 'Inscribirme'));
    }
    if (d.modules.includes('captures') && live) items.push(el('a', { class: 'btn lg', href: `#/eventos/${e.id}/subir` }, icon('camera'), 'Subir combate'));
    if (d.modules.includes('challenges') && live) items.push(el('button', { class: 'btn ghost', onclick: () => go('challenges') }, icon('star'), 'Ver retos'));
    if (d.modules.includes('contest') && live && !d.contest.closed) items.push(el('button', { class: 'btn ghost', onclick: () => go('contest') }, icon('image'), 'Concurso'));
    if (isAdmin()) items.push(el('a', { class: 'btn ghost sm', href: `#/admin/gestionar/${e.id}` }, icon('settings'), 'Gestionar'));
    cta.replaceChildren(...items);
  }
  drawCta();

  const header = el('section', { class: 'hero' },
    el('img', { class: 'hero-bg', src: 'img/bg-1920.jpg', srcset: 'img/bg-1920.jpg 1920w, img/bg-3840.jpg 3840w', sizes: '100vw', alt: '' }),
    el('img', { class: 'hero-art', src: asset(e.banner) || 'img/dofus-touch-2026.jpg', alt: '' }),
    el('div', { class: 'overlay' },
      el('div', { class: 'row' }, el('span', { class: 'evicon' }, icon(e.icon || 'trophy')), chip(PHASE[e.phase][0], PHASE[e.phase][1] + (live ? ' live' : '')),
        e.is_test ? chip('PRUEBA: solo superadmins', 'warn') : null, chip(e.mode === 'solo' ? 'Individual' : 'Por equipos')),
      el('h1', {}, e.name),
      el('div', { class: 'meta' }, fmtDate(e.start_at), ' al ', fmtDate(e.end_at), e.location ? ['  ·  ', icon('map'), ' ', e.location] : null),
      e.phase !== 'past' ? el('div', {}, el('div', { class: 'small muted', style: { marginBottom: '6px' } }, live ? 'Termina en' : 'Empieza en'), bigClock(live ? e.end_at : e.start_at)) : null,
      cta));

  /* ---------- Secciones ---------- */
  function renderSection(key) {
    switch (key) {
      case 'info': return infoSection();
      case 'signup': return signupSection();
      case 'captures': return capturesSection();
      case 'challenges': return challengesSection();
      case 'contest': return contestSection();
      case 'raffle': return raffleSection();
      case 'drafts': return draftsSection();
      case 'bracket': return bracketSection();
      case 'ranking': return rankingSection();
      default: return rulesSection();
    }
  }

  function infoSection() {
    const steps = howTo(d);
    return el('div', { class: 'grid side' },
      el('div', {},
        windowBox('De qué trata', el('p', { class: 'pre' }, e.description || 'Sin descripción.'), { ico: 'info' }),
        steps.length ? windowBox('Cómo participar', el('ol', { class: 'howlist' }, steps.map(([ico, t, s]) => el('li', {}, el('span', { class: 'ico' }, icon(ico)), el('div', {}, el('b', {}, t), el('span', {}, s))))), { ico: 'flag' }) : null),
      el('div', {},
        e.prizes ? windowBox('Premios', el('p', { class: 'pre' }, e.prizes), { ico: 'trophy' }) : null,
        d.modules.includes('captures') ? windowBox('Puntos por combate', scoringTable(d.scoring, d.focus), { ico: 'sword' }) : null,
        d.teams.length ? windowBox('Equipos', el('div', { class: 'row' }, d.teams.map((t) => el('a', { class: 'chip', href: `#/equipos/${t.id}` }, teamTag(t.name, t.color)))), { ico: 'users' }) : null));
  }

  function signupSection() {
    const s = d.signup;
    const mine = s.mine ? s.mine.status : null;
    const past = e.phase === 'past';
    const opt = (status, label, ico, cls) => el('button', { class: `rsvp ${cls}${mine === status ? ' on' : ''}`, disabled: past, onclick: async () => {
      try { await api('POST', `/events/${e.id}/signup`, { status }); if (status === 'going' && mine !== 'going') confetti(); toast(status === 'going' ? '¡Listo, estás inscrito!' : 'Respuesta guardada'); refresh('signup'); } catch (x) { toast(x.message, true); }
    } }, icon(ico), el('b', {}, label), el('span', {}, `${s.counts[status]}`));
    const cap = e.capacity ? el('div', { class: 'capbar' }, el('div', { class: 'small muted' }, `${s.counts.going} de ${e.capacity} lugares`), el('div', { class: 'bar' }, el('i', { style: { width: `${Math.min(100, (s.counts.going / e.capacity) * 100)}%` } }))) : null;
    return el('div', { class: 'grid side' },
      windowBox(past ? 'La inscripción cerró' : '¿Vas a ir?', el('div', { class: 'stack' },
        el('div', { class: 'rsvps' }, opt('going', 'Voy', 'check', 'go'), opt('maybe', 'Tal vez', 'clock', 'maybe'), opt('no', 'No voy', 'x', 'no')),
        cap,
        mine === 'going' ? el('p', { class: 'ok' }, s.mine.checked_in_at ? '✓ Ya te pasaron lista. ¡Gracias por venir!' : 'El día del evento, un admin te marcará como presente.') : null,
        d.config.attendance_points ? el('p', { class: 'small muted' }, `Asistir da ${d.config.attendance_points} puntos ${d.mode === 'solo' ? 'para ti' : 'para tu equipo'}.`) : null), { ico: 'calendar' }),
      windowBox(`Asistentes (${s.counts.going + s.counts.maybe})`, s.list.length ? el('div', { class: 'people' }, s.list.map((p) => el('div', { class: 'person' + (p.me ? ' me' : '') },
        el('span', { class: 'dot', style: { background: p.color || '#6f8579' } }), el('span', {}, p.name), p.status === 'maybe' ? chip('tal vez', 'warn') : null, p.checked_in ? chip('presente', 'ok') : null))) : el('div', { class: 'empty' }, icon('users'), 'Nadie se ha inscrito aún. ¡Sé el primero!'), { ico: 'users' }));
  }

  function capturesSection() {
    return el('div', {},
      live ? el('a', { class: 'action main', href: `#/eventos/${e.id}/subir`, style: { marginBottom: '18px' } }, el('div', { class: 'ico' }, icon('camera')),
        el('div', {}, el('b', {}, 'Subir combate'), el('span', {}, 'Victoria o derrota: los enemigos eliminados también cuentan.'))) : null,
      windowBox('Últimos combates aprobados', d.fights.length ? el('div', { class: 'feed' }, d.fights.map((f) => el('div', { class: 'feeditem' },
        el('span', { class: f.result === 'victoria' ? 'ok' : 'danger' }, icon(f.result === 'victoria' ? 'trophy' : 'skull')),
        el('div', {}, el('b', {}, teamTag(f.team, f.team_color), ' · ', f.type_label, f.alliance ? ` vs ${f.alliance}` : '', f.is_focus ? ' 🎯' : ''),
          el('div', { class: 'small muted' }, f.uploader, ' · ', fmtDate(f.created_at), f.result === 'derrota' ? ` · ${f.enemies_killed} eliminados` : '')),
        el('b', { class: 'gold' }, `+${f.points}`)))) : el('div', { class: 'empty' }, icon('sword'), 'Todavía no hay combates aprobados.'), { ico: 'sword' }),
      d.allianceStats.length ? windowBox('Contra quién peleamos', el('table', { class: 't' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Alianza'), el('th', { class: 'num' }, 'Combates'), el('th', { class: 'num' }, 'Victorias'), el('th', { class: 'num' }, 'Eliminados'))),
        el('tbody', {}, d.allianceStats.map((a) => el('tr', {}, el('td', {}, a.name, d.focus && d.focus.name === a.name ? ' 🎯' : ''), el('td', { class: 'num' }, a.fights), el('td', { class: 'num' }, a.wins), el('td', { class: 'num' }, a.kills))))), { ico: 'target' }) : null);
  }

  function challengesSection() {
    if (!d.challenges.length) return el('div', { class: 'empty' }, icon('star'), 'Los admins todavía no publican retos.');
    const total = d.challenges.reduce((a, c) => a + c.points * c.max_per_user, 0);
    const mine = d.challenges.reduce((a, c) => a + c.points * c.mine.filter((m) => m.status === 'approved').length, 0);
    return el('div', {},
      el('div', { class: 'progresshead' }, el('div', {}, el('b', {}, 'Tu progreso'), el('div', { class: 'small muted' }, `${mine} de ${total} puntos posibles`)),
        el('div', { class: 'bar big' }, el('i', { style: { width: `${total ? (mine / total) * 100 : 0}%` } }))),
      el('div', { class: 'challenges' }, d.challenges.map((c) => {
        const ap = c.mine.filter((m) => m.status === 'approved').length, pe = c.mine.filter((m) => m.status === 'pending').length;
        const last = c.mine[0];
        const state_ = ap >= c.max_per_user ? 'done' : pe ? 'pending' : last && last.status === 'rejected' ? 'rejected' : 'todo';
        return el('article', { class: `chcard ${state_}` },
          el('div', { class: 'chtop' }, el('span', { class: 'ico' }, icon(c.icon || 'star')), el('span', { class: 'pts' }, `+${c.points}`)),
          el('h3', {}, c.title), c.description ? el('p', { class: 'small muted' }, c.description) : null,
          el('div', { class: 'small muted' }, c.done_by ? `${c.done_by} ${c.done_by === 1 ? 'persona lo completó' : 'personas lo completaron'}` : 'Nadie lo ha completado aún', c.max_per_user > 1 ? ` · hasta ${c.max_per_user} veces` : ''),
          state_ === 'done' ? el('div', { class: 'chstate ok' }, icon('check'), 'Completado')
            : state_ === 'pending' ? el('div', { class: 'chstate warn' }, icon('clock'), 'En revisión')
              : el('div', {}, state_ === 'rejected' ? el('div', { class: 'small danger' }, 'Rechazado', last.review_note ? `: ${last.review_note}` : '') : null,
                c.can_claim ? el('button', { class: 'btn block', onclick: () => claimModal(c) }, icon(c.proof === 'image' ? 'camera' : 'check'), ap ? 'Enviar otra vez' : 'Completar') : el('div', { class: 'small muted' }, live ? '' : 'Disponible cuando empiece el evento')));
      })));
  }
  function claimModal(c) {
    let file = null;
    const preview = el('div', { class: 'thumbs' });
    const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'hidden', onchange: () => { file = input.files[0]; const u = URL.createObjectURL(file); preview.replaceChildren(el('div', { class: 'thumb' }, el('img', { src: u, alt: '' }))); } });
    const note = el('input', { maxlength: 300, placeholder: 'Opcional: algo que el admin deba saber' });
    const btn = el('button', { class: 'btn gold lg block', onclick: async () => {
      if (c.proof === 'image' && !file) return toast('Agrega la captura de prueba', true);
      const fd = new FormData(); if (file) fd.append('image', file, file.name); if (note.value) fd.append('note', note.value);
      btn.disabled = true;
      try { await api('POST', `/events/${e.id}/challenges/${c.id}/claim`, fd, true); m.close(); toast('¡Enviado! Un admin lo revisará.'); refresh('challenges'); }
      catch (x) { toast(x.message, true); btn.disabled = false; }
    } }, 'Enviar');
    const m = modal(c.title, el('div', { class: 'stack' }, c.description ? el('p', {}, c.description) : null,
      c.proof === 'image' ? [el('div', { class: 'drop', role: 'button', tabindex: '0', onclick: () => input.click() }, el('div', { class: 'big' }, icon('camera')), el('b', {}, 'Agrega tu captura como prueba'), el('span', { class: 'small muted' }, 'Recortar está bien; editar no.')), input, preview] : el('p', { class: 'muted' }, 'Este reto no necesita captura.'),
      el('div', {}, el('label', {}, 'Comentario'), note), btn));
  }

  function contestSection() {
    const c = d.contest;
    const canEnter = live && !c.closed && c.my_entries < c.max_entries;
    const grid = el('div', { class: 'gallery' }, c.entries.map((x) => {
      const heart = el('button', { class: 'vote' + (x.my_vote ? ' on' : ''), disabled: c.closed || x.mine, title: x.mine ? 'Es tuya' : 'Votar', onclick: async () => {
        try { await api('POST', `/contest/${x.id}/vote`); refresh('contest'); } catch (err) { toast(err.message, true); }
      } }, icon('star'), x.votes != null ? el('span', {}, x.votes) : null);
      return el('figure', { class: 'entry' + (x.place && x.place <= 3 ? ` p${x.place}` : '') },
        authImg(`/api/contest/${x.id}/image`, { alt: x.title, loading: 'lazy', onclick: (ev) => modal(x.title, el('img', { class: 'imgprev', src: ev.target.src, alt: x.title })) }),
        x.place && x.place <= 3 ? el('span', { class: 'medal' }, ['🥇', '🥈', '🥉'][x.place - 1]) : null,
        el('figcaption', {}, el('div', {}, el('b', {}, x.title), el('div', { class: 'small muted' }, x.author, x.mine ? ' (tú)' : '')), heart));
    }));
    return el('div', {},
      el('div', { class: 'progresshead' },
        el('div', {}, el('b', {}, c.closed ? 'Concurso cerrado: resultados' : `Te quedan ${c.my_votes_left} de ${c.votes_per_user} votos`),
          el('div', { class: 'small muted' }, c.closed ? 'Gracias por participar.' : 'Los votos se revelan al cerrar el concurso. Toca la estrella para votar o quitar tu voto.')),
        canEnter ? el('button', { class: 'btn gold', onclick: entryModal }, icon('plus'), 'Participar') : null),
      c.prizes.length ? el('p', { class: 'small muted' }, 'Premios: ', c.prizes.map((p, i) => `${i + 1}º +${p} pts`).join(' · ')) : null,
      c.entries.length ? grid : el('div', { class: 'empty' }, icon('image'), canEnter ? '¡Sé el primero en participar!' : 'Aún no hay participaciones.'));
  }
  function entryModal() {
    let file = null;
    const preview = el('div', { class: 'thumbs' });
    const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'hidden', onchange: () => { file = input.files[0]; preview.replaceChildren(el('div', { class: 'thumb' }, el('img', { src: URL.createObjectURL(file), alt: '' }))); } });
    const title = el('input', { maxlength: 60, placeholder: 'Ponle un título' });
    const btn = el('button', { class: 'btn gold lg block', onclick: async () => {
      if (!file || title.value.trim().length < 2) return toast('Agrega la imagen y un título', true);
      const fd = new FormData(); fd.append('image', file, file.name); fd.append('title', title.value.trim());
      btn.disabled = true;
      try { await api('POST', `/events/${e.id}/contest`, fd, true); m.close(); confetti(); toast('¡Tu participación ya está en la galería!'); refresh('contest'); }
      catch (x) { toast(x.message, true); btn.disabled = false; }
    } }, 'Publicar participación');
    const m = modal('Participar en el concurso', el('div', { class: 'stack' },
      el('div', { class: 'drop', role: 'button', tabindex: '0', onclick: () => input.click() }, el('div', { class: 'big' }, icon('image')), el('b', {}, 'Elige tu imagen')), input, preview,
      el('div', {}, el('label', {}, 'Título'), title), btn));
  }

  function raffleSection() {
    if (!d.raffle.length) return el('div', { class: 'empty' }, icon('dice'), d.modules.includes('signup') ? 'El sorteo aún no se realiza. Inscríbete para participar.' : 'El sorteo aún no se realiza.');
    return el('div', { class: 'stack' }, d.raffle.map((r) => windowBox(r.prize || 'Sorteo', el('div', { class: 'stack' },
      r.i_won ? el('div', { class: 'band' }, icon('star'), '¡Ganaste este sorteo!') : null,
      el('div', { class: 'winners' }, r.winners.map((w, i) => el('div', { class: 'winner', style: { animationDelay: `${i * 120}ms` } }, el('span', { class: 'rank r1' }, i + 1), el('b', {}, w)))),
      el('p', { class: 'small muted' }, `Entre ${r.candidates} participantes (${{ going: 'inscritos que van', checked_in: 'presentes', all: 'todos los inscritos' }[r.pool]}) · ${fmtDate(r.created_at)}`),
      el('details', { class: 'small muted' }, el('summary', {}, '¿Cómo sé que fue justo?'), el('p', {}, 'Se generó una semilla aleatoria y el orden se calcula con SHA-256(semilla:id) de cada participante. Cualquiera puede repetir el cálculo. Semilla: '), el('code', { style: { wordBreak: 'break-all' } }, r.seed))), { ico: 'dice' })));
  }

  function draftsSection() {
    const box = el('div', {}, el('div', { class: 'skeleton' }));
    api('GET', '/drafts').then((list) => {
      const mine = list.filter((x) => x.event === e.name);
      mount(box, mine.length ? el('div', { class: 'stack' }, mine.map((x) => el('a', { class: 'tile row between', href: `#/drafts/${x.code}` },
        el('b', {}, x.a, el('span', { class: 'muted' }, ' vs '), x.b), x.status === 'running' ? chip('En vivo', 'lime live') : x.status === 'waiting' ? chip('Esperando', 'warn') : chip('Terminado', 'ok'))))
        : el('div', { class: 'empty' }, icon('map'), 'Aún no hay drafts de este evento. Los admins los crean desde cada partida.'),
      windowBox('Razas y mapas permitidos', restrictionsBox(d.restrictions), { ico: 'map' }));
    });
    return box;
  }

  function bracketSection() {
    const groups = d.matches.filter((m) => m.stage === 'grupos');
    return el('div', {},
      windowBox('Playoffs', bracketView(d.matches), { ico: 'trophy' }),
      groups.length ? windowBox('Fase de grupos', el('div', { class: 'stack' },
        el('table', { class: 't' }, el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Equipo'), el('th', { class: 'num' }, 'PJ'), el('th', { class: 'num' }, 'G'), el('th', { class: 'num' }, 'P'), el('th', { class: 'num' }, 'Rondas'))),
          el('tbody', {}, d.tournamentTable.map((t, i) => el('tr', {}, el('td', {}, el('span', { class: `rank r${i + 1}` }, i + 1)), el('td', {}, teamTag(t.name, t.color)), el('td', { class: 'num' }, t.played), el('td', { class: 'num' }, t.wins), el('td', { class: 'num' }, t.losses), el('td', { class: 'num' }, `${t.rounds_for}-${t.rounds_against}`))))),
        el('div', { class: 'grid g3' }, groups.map(matchBox))), { ico: 'users' }) : null);
  }

  function rankingSection() {
    const players = d.players || [];
    const pboard = players.length ? el('div', { class: 'board' }, players.slice(0, 50).map((p, i) => {
      const pts = el('span', {}, '0'); countUp(pts, p.points);
      return el('div', { class: 'board-row' + (p.user_id === state.me.id ? ' me' : '') }, el('span', { class: `rank r${i + 1}` }, i + 1),
        el('div', {}, el('div', { class: 'name' }, p.name, p.team ? el('span', { class: 'small muted', style: { fontWeight: 600 } }, ` · ${p.team}`) : null),
          el('div', { class: 'small muted' }, [p.fights ? `${p.fights} combates` : '', p.challenges ? `${p.challenges} retos` : '', p.attendance ? 'asistió' : ''].filter(Boolean).join(' · '))),
        el('div', { class: 'pts' }, pts, el('small', {}, 'pts')));
    })) : el('div', { class: 'empty' }, icon('target'), 'Aún no hay puntos.');
    return d.mode === 'solo' ? windowBox('Clasificación individual', pboard, { ico: 'target' })
      : el('div', { class: 'grid g2' }, windowBox('Equipos', board(d.standings || []), { ico: 'trophy' }), windowBox('Jugadores', pboard, { ico: 'star' }));
  }

  function rulesSection() {
    return el('div', { class: 'grid g2' },
      windowBox('Reglas', el('p', { class: 'pre' }, e.rules || 'Sin reglas publicadas.'), { ico: 'list' }),
      windowBox('Razas y mapas', restrictionsBox(d.restrictions), { ico: 'map' }));
  }

  go(current, false);
  return [header, nav, body];
}
