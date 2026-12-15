// Tour de bienvenida: la primera vez que alguien entra, se le explica la navegación paso a paso.
import { state, el, icon } from '../core.js';

const STEPS = [
  { sel: '[data-tour="home"]', title: 'Inicio', text: 'Aquí ves el evento del momento, tu lugar en la tabla y lo que te toca hacer.' },
  { sel: '[data-tour="events"]', title: 'Eventos', text: 'Todos los eventos de la alianza: guerras PvP, torneos, retos, concursos y actividades. También en calendario.' },
  { sel: '[data-tour="upload"]', title: 'Subir combate', text: 'El botón dorado: sube la captura de tu pelea y gana puntos para tu equipo.' },
  { sel: '[data-tour="drafts"]', title: 'Drafts', text: 'Antes de pelear en torneo, tu equipo prohíbe y elige mapas y clases por turnos.' },
  { sel: '[data-tour="bell"]', title: 'Avisos', text: 'Te avisamos cuando aprueban tus capturas, ganas un sorteo o tu equipo tiene un draft.' },
  { sel: '[data-tour="me"]', title: 'Tu perfil', text: 'Tus personajes, tus envíos y tu seguridad. Puedes repetir este tour desde aquí.' },
];
const key = () => `lyt_tour_${state.me ? state.me.id : 0}`;
let pending = false;
export function maybeTour() { try { if (!pending && !localStorage.getItem(key())) { pending = true; setTimeout(startTour, 700); } } catch (e) { /* */ } }
export function startTour() {
  if (document.querySelector('.tour')) return;
  let i = 0;
  const hole = el('div', { class: 'tourhole' });
  const card = el('div', { class: 'tourcard', role: 'dialog', 'aria-live': 'polite' });
  const layer = el('div', { class: 'tour' }, hole, card);
  document.body.appendChild(layer);
  const done = () => { pending = false; layer.remove(); try { localStorage.setItem(key(), '1'); } catch (e) { /* */ } removeEventListener('resize', place); };
  const visible = (n) => n && n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && n.offsetParent !== null;
  function place() {
    const s = STEPS[i];
    const target = [...document.querySelectorAll(s.sel)].find(visible);
    if (!target) { if (i < STEPS.length - 1) { i++; return place(); } return done(); }
    const r = target.getBoundingClientRect();
    Object.assign(hole.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
    card.replaceChildren(
      el('div', { class: 'small muted' }, `${i + 1} de ${STEPS.length}`), el('h3', {}, s.title), el('p', {}, s.text),
      el('div', { class: 'row between' }, el('button', { class: 'btn ghost sm', onclick: done }, 'Saltar'),
        el('button', { class: 'btn sm', onclick: () => { if (++i >= STEPS.length) done(); else place(); } }, i === STEPS.length - 1 ? '¡Entendido!' : 'Siguiente', icon('right'))));
    const cw = Math.min(320, innerWidth - 24);
    let left = Math.min(Math.max(12, r.left + r.width / 2 - cw / 2), innerWidth - cw - 12);
    let top = r.bottom + 16;
    if (top + 190 > innerHeight) top = Math.max(12, r.top - 200);
    if (r.right < 140) { left = r.right + 18; top = Math.min(Math.max(12, r.top - 20), innerHeight - 210); }
    Object.assign(card.style, { left: `${left}px`, top: `${top}px`, width: `${cw}px` });
  }
  addEventListener('resize', place);
  place();
}
