import { state, el, mount, api, toast, isAdmin, ROLE, setToken, API, icon } from './core.js';
import { loginView, twoFaView, pendingView } from './views/auth.js';
import { homeView } from './views/home.js';
import { eventsView, eventDetailView } from './views/events.js';
import { submitView, mySubmissionsView } from './views/submit.js';
import { draftsView, draftRoomView } from './views/drafts.js';
import { teamsView, teamDetailView } from './views/teams.js';
import { profileView } from './views/profile.js';
import { adminView } from './views/admin.js';
import { manageEventView } from './views/manage.js';
import { startTour, maybeTour } from './views/tour.js';
import { bell, startPolling } from './views/notifications.js';

// Evita que otra página meta este sitio en un iframe (clickjacking)
if (window.top !== window.self) { try { window.top.location = window.self.location; } catch (e) { document.body.textContent = ''; } }
const app = document.getElementById('app');
let cleanup = null;
export function onLeave(fn) { cleanup = fn; }
export { startTour };

const routes = [
  [/^#\/login$/, () => loginView('login'), 'public'],
  [/^#\/registro$/, () => loginView('register'), 'public'],
  [/^#\/2fa$/, twoFaView, 'auth'],
  [/^#\/pendiente$/, pendingView, 'auth'],
  [/^#\/$|^#?$/, homeView, null, 'home'],
  [/^#\/eventos$/, eventsView, null, 'events'],
  [/^#\/subir$/, submitView, null, 'upload'],
  [/^#\/eventos\/(\d+)\/subir$/, submitView, null, 'upload'],
  [/^#\/eventos\/(\d+)(?:\/(\w+))?$/, eventDetailView, null, 'events'],
  [/^#\/mis-envios$/, mySubmissionsView, null, 'me'],
  [/^#\/drafts$/, draftsView, null, 'drafts'],
  [/^#\/drafts\/([\w-]+)$/, draftRoomView, null, 'drafts'],
  [/^#\/equipos$/, teamsView, null, 'me'],
  [/^#\/equipos\/(\d+)$/, teamDetailView, null, 'me'],
  [/^#\/perfil$/, profileView, null, 'me'],
  [/^#\/admin\/gestionar\/(\d+)(?:\/(\w+))?$/, manageEventView, 'admin', 'admin'],
  [/^#\/admin(?:\/(\w+))?$/, adminView, 'admin', 'admin'],
];

export async function loadMe() {
  if (!state.token) { state.me = null; state.need2fa = false; return { user: null }; }
  const r = await api('GET', '/auth/me');
  state.me = r.user; state.need2fa = !!r.need2fa;
  if (!r.user) setToken(null);
  return r;
}

const NAV = [
  { key: 'home', href: '#/', ico: 'home', label: 'Inicio' },
  { key: 'events', href: '#/eventos', ico: 'trophy', label: 'Eventos' },
  { key: 'upload', href: '#/subir', ico: 'camera', label: 'Subir', upload: true },
  { key: 'drafts', href: '#/drafts', ico: 'dice', label: 'Drafts' },
  { key: 'me', href: '#/perfil', ico: 'user', label: 'Yo' },
];

function navBtn(n, active) {
  if (n.upload) {
    return el('a', { class: 'navbtn upload' + (active === n.key ? ' active' : ''), href: n.href, title: 'Subir combate', dataset: { tour: n.key } },
      el('div', { class: 'egg' }, icon(n.ico)), el('span', {}, n.label));
  }
  return el('a', { class: 'navbtn' + (active === n.key ? ' active' : ''), href: n.href, dataset: { tour: n.key } }, icon(n.ico), n.label);
}

function layout(content, active) {
  const me = state.me;
  const adminBtn = isAdmin() ? el('a', { class: 'navbtn' + (active === 'admin' ? ' active' : ''), href: '#/admin' }, icon('shield'), 'Admin') : null;
  return el('div', { class: 'shell' },
    el('aside', { class: 'rail' },
      el('a', { href: '#/' }, el('img', { class: 'crest', src: 'img/lyt-shield.png', alt: 'Inicio LYT' })),
      NAV.map((n) => navBtn(n, active)),
      el('div', { class: 'spacer' }),
      el('div', { dataset: { tour: 'bell' } }, bell('rail')),
      adminBtn,
      el('button', { class: 'navbtn', style: { background: 'none', border: 0, cursor: 'pointer' }, onclick: logout }, icon('logout'), 'Salir')),
    el('div', { class: 'main' },
      el('div', { class: 'topline' },
        el('a', { href: '#/', class: 'row brandline', style: { color: 'inherit', textDecoration: 'none' } },
          el('img', { src: 'img/lyt-shield.png', alt: '', style: { width: '34px' } }), el('b', { style: { fontFamily: 'Fredoka', fontSize: '1.15rem', color: 'var(--gold)' } }, 'LYT Eventos')),
        el('div', { class: 'who' },
          el('div', { class: 'mobile-only', dataset: { tour: 'bell' } }, bell('top')),
          isAdmin() ? el('a', { class: 'btn dark sm', href: '#/admin' }, icon('shield'), 'Admin') : null,
          el('a', { href: '#/perfil', class: 'row', style: { color: 'inherit', textDecoration: 'none' } },
            el('span', { class: 'small' }, me.display_name)))),
      el('main', { class: 'container' }, el('div', { class: 'page' }, content)),
      el('footer', { class: 'foot' }, 'Alianza Loyalty · Dofus Touch es una marca de Ankama')),
    el('nav', { class: 'tabbar' }, NAV.map((n) => navBtn(n, active))));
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
  for (const [re, view, kind, nav] of routes) { const m = hash.match(re); if (m) { match = { view, kind, nav, params: m.slice(1) }; break; } }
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
  mount(app, layout([el('div', { class: 'skeleton', style: { height: '220px' } }), el('div', { class: 'skeleton' })], match.nav));
  try {
    const content = await match.view(...match.params);
    mount(app, layout(content, match.nav));
    window.scrollTo(0, 0);
    startPolling();
    maybeTour();
  } catch (e) {
    if (e.code === 'NEED_2FA_SETUP') { toast(e.message, true); location.hash = '#/perfil'; return; }
    mount(app, layout(el('div', { class: 'window' }, el('div', { class: 'wbody empty' }, icon('alert'), e.message || 'Algo salió mal. Recarga la página.')), match.nav));
  }
}

window.addEventListener('hashchange', render);
if (!API) {
  mount(app, el('div', { class: 'auth' }, el('div', { class: 'auth-panel', style: { maxWidth: '480px' } },
    el('h1', {}, 'Falta configurar la API'), el('p', { class: 'sub' }, 'Define la variable LYT_API_URL en GitHub (Settings → Secrets and variables → Actions → Variables) y vuelve a publicar.'))));
} else render();
