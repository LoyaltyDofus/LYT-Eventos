import { state, el, mount, api, toast, isAdmin, ROLE, setToken, API } from './core.js';
import { loginView, registerView, twoFaView, pendingView } from './views/auth.js';
import { homeView } from './views/home.js';
import { eventsView, eventDetailView } from './views/events.js';
import { submitView, mySubmissionsView } from './views/submit.js';
import { draftsView, draftRoomView } from './views/drafts.js';
import { teamsView, teamDetailView } from './views/teams.js';
import { profileView } from './views/profile.js';
import { adminView } from './views/admin.js';

// Evita que otra página meta este sitio en un iframe (clickjacking)
if (window.top !== window.self) { try { window.top.location = window.self.location; } catch (e) { document.body.textContent = ''; } }
const app = document.getElementById('app');
let cleanup = null;
export function onLeave(fn) { cleanup = fn; }

const routes = [
  [/^#\/login$/, loginView, 'public'],
  [/^#\/registro$/, registerView, 'public'],
  [/^#\/2fa$/, twoFaView, 'auth'],
  [/^#\/pendiente$/, pendingView, 'auth'],
  [/^#\/$|^#?$/, homeView],
  [/^#\/eventos$/, eventsView],
  [/^#\/eventos\/(\d+)$/, eventDetailView],
  [/^#\/eventos\/(\d+)\/subir$/, submitView],
  [/^#\/mis-envios$/, mySubmissionsView],
  [/^#\/drafts$/, draftsView],
  [/^#\/drafts\/([\w-]+)$/, draftRoomView],
  [/^#\/equipos$/, teamsView],
  [/^#\/equipos\/(\d+)$/, teamDetailView],
  [/^#\/perfil$/, profileView],
  [/^#\/admin(?:\/(\w+))?$/, adminView, 'admin'],
];

export async function loadMe() {
  if (!state.token) { state.me = null; state.need2fa = false; return { user: null }; }
  const r = await api('GET', '/auth/me');
  state.me = r.user; state.need2fa = !!r.need2fa;
  if (!r.user) setToken(null);
  return r;
}

function layout(content) {
  const me = state.me;
  const nav = el('nav', { class: 'nav' },
    [['#/', 'Inicio'], ['#/eventos', 'Eventos'], ['#/drafts', 'Drafts'], ['#/equipos', 'Equipos'], ['#/mis-envios', 'Mis envíos'], ...(isAdmin() ? [['#/admin', 'Administración']] : [])]
      .map(([h, t]) => el('a', { href: h, class: (location.hash || '#/') === h || (h !== '#/' && location.hash.startsWith(h)) ? 'active' : '' }, t)));
  return [
    el('header', { class: 'topbar' },
      el('a', { class: 'brand', href: '#/' }, el('img', { src: 'img/lyt-shield.png', alt: 'LYT' }), el('div', {}, el('b', {}, 'LYT Eventos'), el('span', {}, 'Alianza Loyalty'))),
      el('button', { class: 'btn dark sm menu-toggle', onclick: () => nav.classList.toggle('open') }, '☰'),
      nav,
      el('div', { class: 'userbox' },
        el('a', { href: '#/perfil', class: 'small' }, me.display_name, ' · ', ROLE[me.role]),
        el('button', { class: 'btn dark sm', onclick: logout }, 'Salir'))),
    el('main', { class: 'container' }, content),
    el('footer', { class: 'foot' }, 'LYT · Loyalty — Dofus Touch. Sitio de la alianza; Dofus Touch es marca de Ankama.'),
  ];
}

async function logout() {
  try { await api('POST', '/auth/logout'); } catch (e) { /* igual se cierra localmente */ }
  setToken(null); state.me = null;
  location.hash = '#/login';
}

export async function render() {
  if (cleanup) { try { cleanup(); } catch (e) { /* */ } cleanup = null; }
  const hash = location.hash || '#/';
  let match = null;
  for (const [re, view, kind] of routes) { const m = hash.match(re); if (m) { match = { view, kind, params: m.slice(1) }; break; } }
  if (!match) { location.hash = '#/'; return; }
  if (state.me === null || state.me === undefined) { try { await loadMe(); } catch (e) { state.me = null; } }
  const me = state.me;
  if (match.kind === 'public') {
    if (me && me.status === 'active' && !state.need2fa) { location.hash = '#/'; return; }
    mount(app, await match.view(...match.params));
    return;
  }
  if (!me) { location.hash = '#/login'; return; }
  if (me.status === 'pending' && hash !== '#/pendiente') { location.hash = '#/pendiente'; return; }
  if (state.need2fa && hash !== '#/2fa') { location.hash = '#/2fa'; return; }
  if (match.kind === 'auth') { mount(app, await match.view(...match.params)); return; }
  if (match.kind === 'admin' && !isAdmin()) { location.hash = '#/'; return; }
  mount(app, layout(el('div', { class: 'empty' }, 'Cargando…')));
  try {
    const content = await match.view(...match.params);
    mount(app, layout(content));
    window.scrollTo(0, 0);
  } catch (e) {
    if (e.code === 'NEED_2FA_SETUP') { toast(e.message, true); location.hash = '#/perfil'; return; }
    mount(app, layout(el('div', { class: 'window' }, el('div', { class: 'wbody empty' }, e.message || 'Error'))));
  }
}

window.addEventListener('hashchange', render);
if (!API) {
  mount(app, el('div', { class: 'auth-wrap' }, el('div', { class: 'window' }, el('div', { class: 'wbody' },
    el('h2', {}, 'Falta configurar la API'), el('p', {}, 'Define la variable LYT_API_URL en GitHub (Settings → Secrets and variables → Actions → Variables) y vuelve a publicar.')))));
} else render();
