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
  const t = el('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => t.remove(), err ? 7000 : 4000);
}
export async function guard(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); throw e; }
}

export function windowBox(title, body, { actions, left } = {}) {
  return el('section', { class: 'window' },
    el('div', { class: 'wtitle' + (left ? ' left' : '') }, title, actions ? el('div', { class: 'actions' }, actions) : null),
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
    mount(body, typeof items[i].render === 'function' ? items[i].render() : items[i].render);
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
