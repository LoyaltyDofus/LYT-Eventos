import { state, el, api, toast, windowBox, formToObject, setToken, asset } from '../core.js';
import { loadMe, render } from '../app.js';

function shell(title, body) {
  return el('div', { class: 'auth-wrap' }, el('div', { class: 'auth-card' },
    el('img', { class: 'auth-logo', src: 'img/lyt-shield.png', alt: 'Loyalty' }),
    windowBox(title, body)));
}

export async function loginView() {
  let banner = 'img/dofus-touch-2026.jpg';
  try { banner = asset((await api('GET', '/auth/public-info')).banner) || banner; } catch (e) { /* */ }
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try {
      const r = await api('POST', '/auth/login', formToObject(form));
      setToken(r.token);
      await loadMe();
      location.hash = r.need2fa ? '#/2fa' : r.status === 'pending' ? '#/pendiente' : '#/';
      render();
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  } },
  el('img', { class: 'auth-banner', src: banner, alt: 'Dofus Touch' }),
  el('div', { class: 'field' }, el('label', {}, 'Usuario'), el('input', { name: 'username', autocomplete: 'username', required: true, maxlength: 24 })),
  el('div', { class: 'field' }, el('label', {}, 'Contraseña'), el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, maxlength: 128 })));
  const btn = el('button', { class: 'btn', type: 'submit' }, 'Entrar');
  form.appendChild(el('div', { class: 'row between' }, btn, el('a', { href: '#/registro' }, '¿Nuevo en LYT? Regístrate')));
  return shell('Iniciar sesión', form);
}

export async function registerView() {
  const opts = await api('GET', '/auth/register-options');
  if (!opts.open) return shell('Registro', el('p', { class: 'center' }, 'El registro está cerrado por ahora. Contacta a un administrador.', el('br'), el('a', { href: '#/login' }, 'Volver')));
  const sel = (name, items, ph) => el('select', { name, required: true }, el('option', { value: '' }, ph), items.map((i) => el('option', { value: i.id ?? i }, i.name ?? i)));
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    const o = formToObject(form);
    if (o.password !== o.password2) return toast('Las contraseñas no coinciden', true);
    delete o.password2;
    btn.disabled = true;
    try {
      const r = await api('POST', '/auth/register', o);
      form.replaceWith(el('div', { class: 'center stack' }, el('h3', { class: 'lime' }, '¡Solicitud enviada!'), el('p', {}, r.message), el('a', { class: 'btn', href: '#/login' }, 'Ir a iniciar sesión')));
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  } },
  el('div', { class: 'grid g2' },
    el('div', { class: 'field' }, el('label', {}, 'Nombre'), el('input', { name: 'display_name', required: true, maxlength: 40 })),
    el('div', { class: 'field' }, el('label', {}, 'Celular'), el('input', { name: 'phone', type: 'tel', required: true, maxlength: 20, placeholder: '+52 55 1234 5678' })),
    el('div', { class: 'field' }, el('label', {}, 'Gremio'), sel('guild_id', opts.guilds, 'Elige tu gremio')),
    el('div', { class: 'field' }, el('label', {}, 'Rango en el gremio'), sel('guild_rank', opts.ranks, 'Elige tu rango')),
    el('div', { class: 'field' }, el('label', {}, 'Equipo al que quieres entrar'), sel('team_id', opts.teams, 'Elige un equipo')),
    el('div', { class: 'field' }, el('label', {}, 'Usuario para entrar'), el('input', { name: 'username', required: true, pattern: '[A-Za-z0-9_.\\-]{3,24}', maxlength: 24, autocomplete: 'username' }))),
  el('div', { class: 'field' }, el('label', {}, 'Tus personajes en Dofus Touch (separados por coma, tal cual aparecen en el juego)'),
    el('input', { name: 'characters', required: true, maxlength: 250, placeholder: 'Perreito-x, Felkhan' }),
    el('div', { class: 'small muted' }, 'Se usan para validar tus capturas: la flecha verde del combate debe apuntar a uno de estos personajes.')),
  el('div', { class: 'grid g2' },
    el('div', { class: 'field' }, el('label', {}, 'Contraseña'), el('input', { name: 'password', type: 'password', required: true, minlength: 10, maxlength: 128, autocomplete: 'new-password' })),
    el('div', { class: 'field' }, el('label', {}, 'Repite la contraseña'), el('input', { name: 'password2', type: 'password', required: true, minlength: 10, maxlength: 128, autocomplete: 'new-password' }))),
  el('div', { class: 'honey', 'aria-hidden': 'true' }, el('input', { name: 'website', tabindex: '-1', autocomplete: 'off' })),
  el('p', { class: 'small muted' }, 'Mínimo 10 caracteres con letras y números. Un administrador revisará tu solicitud antes de darte acceso.'));
  const btn = el('button', { class: 'btn gold', type: 'submit' }, 'Enviar solicitud');
  form.appendChild(el('div', { class: 'row between' }, btn, el('a', { href: '#/login' }, 'Ya tengo cuenta')));
  return shell('Registro en LYT', form);
}

export async function twoFaView() {
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/auth/2fa', formToObject(form)); await loadMe(); location.hash = '#/'; render(); }
    catch (err) { toast(err.message, true); }
  } },
  el('p', {}, 'Escribe el código de 6 dígitos de tu app autenticadora (Google Authenticator, Authy, etc.).'),
  el('div', { class: 'field' }, el('input', { name: 'code', inputmode: 'numeric', pattern: '\\d{6}', maxlength: 6, required: true, autocomplete: 'one-time-code', autofocus: true })),
  el('div', { class: 'row between' }, el('button', { class: 'btn', type: 'submit' }, 'Verificar'),
    el('button', { class: 'btn dark sm', type: 'button', onclick: async () => { try { await api('POST', '/auth/logout'); } catch (e) { /* */ } setToken(null); state.me = null; location.hash = '#/login'; } }, 'Cancelar')));
  return shell('Verificación en 2 pasos', form);
}

export async function pendingView() {
  return shell('Cuenta en revisión', el('div', { class: 'center stack' },
    el('p', {}, `Hola ${state.me.display_name}, tu solicitud está pendiente de aprobación por un administrador de la alianza.`),
    el('p', { class: 'muted small' }, 'Cuando te aprueben podrás ver eventos, subir capturas y participar en drafts.'),
    el('div', { class: 'row', style: { justifyContent: 'center' } },
      el('button', { class: 'btn', onclick: async () => { await loadMe(); if (state.me.status === 'active') { location.hash = '#/'; } else toast('Sigue pendiente'); } }, 'Volver a revisar'),
      el('button', { class: 'btn dark', onclick: async () => { try { await api('POST', '/auth/logout'); } catch (e) { /* */ } setToken(null); state.me = null; location.hash = '#/login'; } }, 'Salir'))));
}
