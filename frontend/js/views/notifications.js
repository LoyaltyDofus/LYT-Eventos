// Campanita de avisos: aprobaciones, retos, sorteos, drafts, nuevos eventos.
import { el, api, icon, fmtDate, mount } from '../core.js';

let unread = 0;
const badges = new Set();
let timer = null;
function paint() { for (const b of badges) { if (!b.isConnected) { badges.delete(b); continue; } b.textContent = unread > 9 ? '9+' : unread; b.classList.toggle('hidden', !unread); } }
export async function pollNotifications() {
  try { const r = await api('GET', '/notifications'); unread = r.unread; paint(); return r; } catch (e) { return null; }
}
export function startPolling() { if (!timer) { pollNotifications(); timer = setInterval(pollNotifications, 30000); } }
const KIND_ICON = { submission: 'camera', challenge: 'star', raffle: 'dice', contest: 'image', event: 'calendar', account: 'check', points: 'trophy', admin: 'shield', map: 'map', draft: 'dice' };

export function bell(variant = 'top') {
  const badge = el('span', { class: 'badge hidden' });
  badges.add(badge);
  const panel = el('div', { class: 'notifpanel hidden', role: 'dialog', 'aria-label': 'Avisos' });
  const btn = el('button', { class: variant === 'rail' ? 'navbtn' : 'btn ghost icon bellbtn', 'aria-label': 'Avisos', onclick: async (ev) => {
    ev.stopPropagation();
    const open = panel.classList.toggle('hidden') === false;
    if (!open) return;
    mount(panel, el('div', { class: 'skeleton', style: { height: '60px' } }));
    const r = await pollNotifications();
    if (!r) return mount(panel, el('div', { class: 'empty' }, 'No se pudieron cargar los avisos.'));
    mount(panel, el('div', { class: 'row between', style: { padding: '12px 14px 6px' } }, el('b', {}, 'Avisos'), r.unread ? el('span', { class: 'small muted' }, `${r.unread} nuevos`) : null),
      r.items.length ? el('div', { class: 'notiflist' }, r.items.map((n) => el('a', { class: 'notif' + (n.read_at ? '' : ' new'), href: n.link || '#/', onclick: () => panel.classList.add('hidden') },
        el('span', { class: 'ico' }, icon(KIND_ICON[n.kind] || 'info')), el('div', {}, el('b', {}, n.title), n.body ? el('div', { class: 'small muted' }, n.body) : null, el('div', { class: 'small muted' }, fmtDate(n.created_at))))))
        : el('div', { class: 'empty' }, icon('check'), 'Estás al día.'));
    if (r.unread) { await api('POST', '/notifications/read'); unread = 0; paint(); }
  } }, icon('bell'), variant === 'rail' ? 'Avisos' : null, badge);
  document.addEventListener('click', (e) => { if (!panel.contains(e.target)) panel.classList.add('hidden'); });
  paint();
  return el('div', { class: 'bellwrap ' + variant }, btn, panel);
}
