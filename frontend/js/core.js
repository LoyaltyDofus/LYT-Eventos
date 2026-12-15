// Utilidades del cliente. Todo el texto se inserta con textContent (nunca innerHTML con datos) para evitar XSS.
// URL de la API (tu servidor). La define config.js, que el deploy de GitHub Pages genera automáticamente.
export const API = String((window.LYT_CONFIG && window.LYT_CONFIG.API_URL) || '').replace(/\/+$/, '');
const TOKEN_KEY = 'lyt_token';
function readToken() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
export const state = { me: null, token: readToken(), catalog: null };
export function setToken(t) {
  state.token = t || null;
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* modo privado */ }
}
const authHeaders = () => (state.token ? { Authorization: `Bearer ${state.token}` } : {});

/** Rutas de imágenes: /media/* vive en la API; img/* en GitHub Pages. */
export function asset(p) {
  if (!p) return '';
  if (p.startsWith('/media/')) return API + p;
  if (p.startsWith('/img/')) return p.slice(1);
  return p;
}

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  append(e, children);
  return e;
}
function append(e, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    e.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); return node; };
export const mount = (node, ...children) => { clear(node); append(node, children); return node; };

export async function api(method, url, body, isForm = false) {
  const headers = { ...authHeaders() };
  const opts = { method, headers, credentials: 'omit', cache: 'no-store' };
  if (body !== undefined) {
    if (isForm) opts.body = body;
    else { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  }
  let r;
  try { r = await fetch(API + '/api' + url, opts); }
  catch (e) { throw new Error('No hay conexión con el servidor de LYT. Intenta en un momento.'); }
  let data = null;
  try { data = await r.json(); } catch (e) { /* vacío */ }
  if (!r.ok) {
    const err = new Error((data && data.error) || `Error ${r.status}`);
    err.status = r.status; err.code = data && data.code;
    if (r.status === 401 && state.token && !url.startsWith('/auth/login')) { setToken(null); state.me = null; location.hash = '#/login'; }
    if (err.code === 'NEED_2FA') location.hash = '#/2fa';
    throw err;
  }
  return data;
}

/** Descarga algo protegido (capturas, CSV) con el token y devuelve un object URL. */
export async function authBlob(path) {
  const r = await fetch(API + path, { headers: authHeaders(), credentials: 'omit' });
  if (!r.ok) throw new Error(`No se pudo cargar (${r.status})`);
  return URL.createObjectURL(await r.blob());
}
/** <img> de una ruta protegida de la API. */
export function authImg(path, attrs = {}) {
  const img = el('img', { alt: '', ...attrs });
  authBlob(path).then((u) => { img.src = u; }).catch(() => { img.alt = 'No se pudo cargar la imagen'; });
  return img;
}
export async function download(path, filename) {
  try {
    const u = await authBlob(path);
    const a = el('a', { href: u, download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 10000);
  } catch (e) { toast(e.message, true); }
}

/** Server-Sent Events con encabezado Authorization (EventSource no permite encabezados). */
export function stream(path, onData, onError) {
  const ctl = new AbortController();
  let stopped = false;
  (async function connect(retry = 0) {
    try {
      const r = await fetch(API + path, { headers: { ...authHeaders(), Accept: 'text/event-stream' }, signal: ctl.signal, cache: 'no-store' });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      retry = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = chunk.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
          if (data) { try { onData(JSON.parse(data)); } catch (e) { /* */ } }
        }
      }
      throw new Error('cerrado');
    } catch (e) {
      if (stopped) return;
      if (retry >= 5) { if (onError) onError(e); return; }
      setTimeout(() => connect(retry + 1), 1000 * (retry + 1));
    }
  })();
  return () => { stopped = true; ctl.abort(); };
}

export function toast(msg, err = false) {
  const t = el('div', { class: 'toast' + (err ? ' err' : ''), role: err ? 'alert' : 'status' }, icon(err ? 'alert' : 'check'), el('span', {}, msg));
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, err ? 7000 : 3800);
}
export async function guard(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); throw e; }
}

export function windowBox(title, body, { actions, left, ico } = {}) {
  return el('section', { class: 'window' },
    el('div', { class: 'wtitle' + (left ? ' left' : '') }, ico ? icon(ico) : null, title, actions ? el('div', { class: 'actions' }, actions) : null),
    el('div', { class: 'wbody' }, body));
}

export function modal(title, content, { onClose } = {}) {
  const close = () => { bg.remove(); if (onClose) onClose(); };
  const bg = el('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) close(); } },
    windowBox(title, content, { actions: el('button', { class: 'btn icon sm', title: 'Cerrar', onclick: close }, '✕') }));
  document.body.appendChild(bg);
  const onKey = (e) => { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } };
  document.addEventListener('keydown', onKey);
  return { close };
}

export function tabs(items, initial) {
  const bar = el('div', { class: 'tabs' });
  const body = el('div');
  const btns = [];
  const show = (i) => {
    btns.forEach((b, j) => b.classList.toggle('active', i === j));
    mount(body, el('div', { class: 'tabbody' }, typeof items[i].render === 'function' ? items[i].render() : items[i].render));
  };
  items.forEach((it, i) => { const b = el('button', { type: 'button', onclick: () => show(i) }, it.label); btns.push(b); bar.appendChild(b); });
  show(Math.max(0, items.findIndex((x) => x.key === initial)));
  return el('div', {}, bar, body);
}

export const fmtDate = (t) => (t ? new Date(t).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const fmtDay = (t) => (t ? new Date(t).toLocaleDateString('es-MX', { dateStyle: 'medium' }) : '—');
export const toLocalInput = (t) => { const d = new Date(t - new Date(t).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
export const fromLocalInput = (v) => new Date(v).getTime();

export function countdown(target, prefix = '') {
  const span = el('span', { class: 'countdown' });
  const tick = () => {
    if (!span.isConnected && span.dataset.started) return clearInterval(iv);
    span.dataset.started = '1';
    let s = Math.max(0, Math.floor((target - Date.now()) / 1000));
    const d = Math.floor(s / 86400); s %= 86400;
    const h = Math.floor(s / 3600); s %= 3600;
    const m = Math.floor(s / 60); s %= 60;
    span.textContent = `${prefix}${d ? d + 'd ' : ''}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };
  const iv = setInterval(tick, 1000); tick();
  return span;
}

export const STATUS = {
  approved: ['Aprobado', 'ok'], pending_review: ['En revisión', 'warn'], rejected: ['Rechazado', 'bad'],
  pending: ['Pendiente', 'warn'], active: ['Activo', 'ok'], banned: ['Suspendido', 'bad'],
};
export const chip = (text, cls = '') => el('span', { class: 'chip ' + cls }, text);
export const statusChip = (s) => chip(...(STATUS[s] || [s, '']));
export const PHASE = { current: ['En curso', 'lime'], upcoming: ['Próximo', 'gold'], past: ['Finalizado', ''] };
export const KIND = { pvp_puntos: 'PvP por puntos', torneo: 'Torneo PvP', otro: 'Evento' };
export const ROLE = { member: 'Miembro', captain: 'Capitán', admin: 'Admin', superadmin: 'Superadmin' };
export const isAdmin = () => state.me && ['admin', 'superadmin'].includes(state.me.role);

export function teamTag(name, color) { return el('span', {}, el('span', { class: 'dot', style: { background: color || '#888' } }), name || '—'); }

export function itemIcon(item, kind = 'class') {
  const src = kind === 'class' ? item.icon : item.image;
  return src ? el('img', { src: asset(src), alt: item.name, loading: 'lazy' }) : el('span', {}, (item.name || '?').slice(0, 2).toUpperCase());
}

export function formToObject(form) {
  const o = {};
  for (const [k, v] of new FormData(form).entries()) o[k] = v;
  return o;
}


// ---------------- Íconos (SVG propios, trazo 2px) ----------------
const ICONS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  calendar: 'M4 6h16v15H4z M4 10h16 M8 3v5 M16 3v5',
  camera: 'M4 8h3l2-3h6l2 3h3v12H4z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  dice: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M8.5 8.5h.01 M15.5 8.5h.01 M12 12h.01 M8.5 15.5h.01 M15.5 15.5h.01',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-1a6 6 0 0 1 12 0v1 M16 3.5a4 4 0 0 1 0 7.5 M22 21v-1a6 6 0 0 0-4-5.6',
  user: 'M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M4 22v-1a8 8 0 0 1 16 0v1',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-4',
  logout: 'M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4 M10 17l5-5-5-5 M15 12H3',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12 M18 6L6 18',
  alert: 'M12 8v5 M12 16.5h.01 M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  trophy: 'M8 4h8v6a4 4 0 0 1-8 0z M8 6H4v1a4 4 0 0 0 4 4 M16 6h4v1a4 4 0 0 1-4 4 M12 14v4 M8 21h8 M9 18h6',
  sword: 'M14.5 3.5H20v5.5L9 20l-5-5z M7 13l4 4 M3 21l3-3',
  flag: 'M5 21V4 M5 4h11l-2 4 2 4H5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  plus: 'M12 5v14 M5 12h14',
  left: 'M15 18l-6-6 6-6', right: 'M9 18l6-6-6-6',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeoff: 'M3 3l18 18 M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1 M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6 M9.9 9.9a3 3 0 0 0 4.2 4.2',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4',
  phone: 'M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z M11 18h2',
  castle: 'M4 21V9l2 1V6h3v3h2V6h2v3h2V6h3v4l2-1v12z M10 21v-4a2 2 0 0 1 4 0v4',
  star: 'M12 3l2.7 5.6 6.2.9-4.5 4.4 1 6.1L12 17.2 6.6 20l1-6.1L3.1 9.5l6.2-.9z',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  image: 'M4 4h16v16H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01',
  map: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z M9 3v15 M15 6v15',
  skull: 'M12 3a8 8 0 0 0-8 8c0 2.5 1.2 4.3 3 5.5V20h10v-3.5c1.8-1.2 3-3 3-5.5a8 8 0 0 0-8-8z M9 12h.01 M15 12h.01 M10 20v-2 M14 20v-2',
  key: 'M15 7a4 4 0 1 1-3.9 4.9L3 20v-3h3v-3h3l2.1-2.1A4 4 0 0 1 15 7z M16 10h.01',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 11v5 M12 7.5h.01',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M21 21l-4.3-4.3',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.94 1.94 0 0 0 3.4 0',
  heart: 'M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z',
};
const SVGNS = 'http://www.w3.org/2000/svg';
export function icon(name, cls = '') {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'i ' + cls); svg.setAttribute('aria-hidden', 'true');
  for (const d of (ICONS[name] || ICONS.info).split(' M').map((x, i) => (i ? 'M' + x : x))) {
    const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); svg.appendChild(p);
  }
  return svg;
}

// ---------------- Animaciones ----------------
export const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export function countUp(node, to, ms = 900) {
  const target = Number(to) || 0;
  if (reduceMotion()) { node.textContent = target; return node; }
  const t0 = performance.now();
  const dec = Math.abs(target % 1) > 0 ? 1 : 0;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms); const e = 1 - Math.pow(1 - k, 3);
    node.textContent = (target * e).toFixed(dec);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return node;
}
export function confetti() {
  if (reduceMotion()) return;
  const c = el('canvas', { id: 'confetti' });
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  const W = (c.width = innerWidth), H = (c.height = innerHeight);
  const cols = ['#e8b52a', '#f6d77a', '#a6d64b', '#f1e9d6', '#e8673f'];
  const parts = Array.from({ length: 140 }, () => ({ x: W / 2, y: H * 0.35, vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 13 - 4, r: Math.random() * 6 + 3, c: cols[(Math.random() * cols.length) | 0], a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3 }));
  let f = 0;
  (function draw() {
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) { p.vy += 0.35; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore(); }
    if (++f < 150) requestAnimationFrame(draw); else c.remove();
  })();
}
/** Reloj grande días/horas/min/seg */
export function bigClock(target) {
  const parts = ['d', 'h', 'm', 's'].map((k) => el('b', {}, '0', el('small', {}, { d: 'días', h: 'horas', m: 'min', s: 'seg' }[k])));
  const box = el('div', { class: 'clock', role: 'timer' }, parts);
  const tick = () => {
    if (!box.isConnected && box.dataset.started) return clearInterval(iv);
    box.dataset.started = '1';
    let s = Math.max(0, Math.floor((target - Date.now()) / 1000));
    const v = [Math.floor(s / 86400), Math.floor((s % 86400) / 3600), Math.floor((s % 3600) / 60), s % 60];
    v.forEach((n, i) => { parts[i].firstChild.nodeValue = String(n).padStart(2, '0'); });
  };
  const iv = setInterval(tick, 1000); tick();
  return box;
}
export const skeleton = (n = 2) => Array.from({ length: n }, () => el('div', { class: 'skeleton' }));
