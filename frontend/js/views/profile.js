import { state, el, api, windowBox, toast, chip, formToObject, mount, ROLE, icon, setToken, isAdmin } from '../core.js';
import { loadMe, render, startTour } from '../app.js';

export async function profileView() {
  await loadMe();
  const me = state.me;
  const charForm = el('form', { class: 'row', onsubmit: async (e) => {
    e.preventDefault();
    try { const r = await api('POST', '/auth/me/characters', formToObject(charForm)); toast(r.message); render(); } catch (err) { toast(err.message, true); }
  } }, el('input', { name: 'name', placeholder: 'Nombre exacto del personaje', maxlength: 30, required: true, style: { flex: 1 } }), el('button', { class: 'btn sm', type: 'submit' }, 'Agregar'));

  const pwForm = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const o = formToObject(pwForm);
    if (o.password !== o.password2) return toast('Las contraseñas no coinciden', true);
    try { await api('POST', '/auth/me/password', o); toast('Contraseña actualizada; se cerraron tus otras sesiones'); pwForm.reset(); } catch (err) { toast(err.message, true); }
  } },
  el('input', { name: 'current', type: 'password', placeholder: 'Contraseña actual', required: true, autocomplete: 'current-password' }),
  el('input', { name: 'password', type: 'password', placeholder: 'Nueva contraseña (mín. 10, letras y números)', required: true, minlength: 10, autocomplete: 'new-password' }),
  el('input', { name: 'password2', type: 'password', placeholder: 'Repite la nueva contraseña', required: true, minlength: 10, autocomplete: 'new-password' }),
  el('button', { class: 'btn sm', type: 'submit' }, 'Cambiar contraseña'));

  const twofa = el('div', { class: 'stack' });
  if (me.totp_enabled) mount(twofa, el('p', {}, chip('✔ Activada', 'ok'), ' Tu cuenta pide un código de tu app autenticadora al entrar.'));
  else {
    mount(twofa, el('p', { class: 'small' }, ['admin', 'superadmin'].includes(me.role) ? el('b', { class: 'warn' }, 'Obligatoria para administradores. ') : '', 'Protege tu cuenta aunque alguien conozca tu contraseña.'),
      el('button', { class: 'btn gold sm', onclick: async () => {
        try {
          const r = await api('POST', '/auth/me/2fa/setup');
          const qr = el('div', { class: 'qr' });
          const svg = new DOMParser().parseFromString(r.svg, 'image/svg+xml').documentElement;
          if (svg && svg.nodeName === 'svg') { svg.querySelectorAll('script').forEach((s) => s.remove()); qr.appendChild(document.importNode(svg, true)); }
          const f = el('form', { class: 'row', onsubmit: async (e) => {
            e.preventDefault();
            try { await api('POST', '/auth/me/2fa/enable', formToObject(f)); toast('Verificación en 2 pasos activada'); render(); } catch (err) { toast(err.message, true); }
          } }, el('input', { name: 'code', inputmode: 'numeric', pattern: '\\d{6}', maxlength: 6, placeholder: 'Código de 6 dígitos', required: true }), el('button', { class: 'btn sm', type: 'submit' }, 'Activar'));
          mount(twofa, el('p', { class: 'small' }, '1) Escanea el QR con Google Authenticator / Authy / Microsoft Authenticator.'), qr,
            el('p', { class: 'small muted' }, 'O escribe la clave manualmente: ', el('code', {}, r.secret)), el('p', { class: 'small' }, '2) Escribe el código que te muestra la app:'), f);
        } catch (err) { toast(err.message, true); }
      } }, 'Activar verificación en 2 pasos'));
  }

  const quick = el('div', { class: 'actions-grid' },
    el('a', { class: 'action', href: '#/mis-envios' }, el('div', { class: 'ico' }, icon('list')), el('div', {}, el('b', {}, 'Mis envíos'), el('span', {}, 'Estado de tus capturas'))),
    el('a', { class: 'action', href: me.team ? `#/equipos/${me.team.id}` : '#/equipos' }, el('div', { class: 'ico' }, icon('users')), el('div', {}, el('b', {}, me.team ? me.team.name : 'Equipos'), el('span', {}, 'Tu equipo y sus integrantes'))),
    isAdmin() ? el('a', { class: 'action', href: '#/admin' }, el('div', { class: 'ico' }, icon('shield')), el('div', {}, el('b', {}, 'Administración'), el('span', {}, 'Aprobar, revisar y configurar')))
      : el('button', { class: 'action', style: { cursor: 'pointer', font: 'inherit', textAlign: 'left' }, onclick: async () => { try { await api('POST', '/auth/logout'); } catch (e) { /* */ } setToken(null); state.me = null; location.hash = '#/login'; } }, el('div', { class: 'ico' }, icon('logout')), el('div', {}, el('b', {}, 'Salir'), el('span', {}, 'Cerrar sesión en este dispositivo'))));
  return [el('div', { class: 'pagehead' }, el('h1', {}, me.display_name), el('p', {}, ROLE[me.role], me.team ? ` del equipo ${me.team.name}` : '')), quick, el('div', { class: 'grid g2' },
    windowBox('Mis datos', el('dl', { class: 'kv' },
      el('dt', {}, 'Usuario'), el('dd', {}, me.username),
      el('dt', {}, 'Nombre'), el('dd', {}, me.display_name),
      el('dt', {}, 'Celular'), el('dd', {}, me.phone),
      el('dt', {}, 'Gremio'), el('dd', {}, me.guild ? me.guild.name : '—'),
      el('dt', {}, 'Rango'), el('dd', {}, me.guild_rank),
      el('dt', {}, 'Equipo'), el('dd', {}, me.team ? me.team.name : '—'),
      el('dt', {}, 'Rol'), el('dd', {}, ROLE[me.role]))),
    windowBox('Mis personajes', el('div', { class: 'stack' },
      el('p', { class: 'small muted' }, 'Deben coincidir con los nombres del juego. Los nuevos requieren aprobación de un admin.'),
      el('div', {}, me.characters.map((c) => el('div', { class: 'row between tile', style: { marginBottom: '6px' } },
        el('span', {}, c.name, ' ', chip(c.status === 'approved' ? 'Aprobado' : c.status === 'pending' ? 'Pendiente' : 'Rechazado', c.status === 'approved' ? 'ok' : c.status === 'pending' ? 'warn' : 'bad')),
        el('button', { class: 'btn red sm', onclick: async () => { if (!confirm(`¿Quitar ${c.name}?`)) return; try { await api('DELETE', `/auth/me/characters/${c.id}`); render(); } catch (e) { toast(e.message, true); } } }, 'Quitar')))),
      charForm)),
    windowBox('Verificación en 2 pasos', twofa, { ico: 'shield' }),
    windowBox('Cambiar contraseña', pwForm, { ico: 'key' }),
    windowBox('Ayuda', el('div', { class: 'stack' }, el('p', { class: 'small muted' }, '¿Olvidaste dónde está cada cosa?'), el('button', { class: 'btn ghost', onclick: () => { location.hash = '#/'; setTimeout(startTour, 600); } }, icon('info'), 'Ver el tour otra vez')), { ico: 'info' })),
    isAdmin() ? el('button', { class: 'btn ghost', onclick: async () => { try { await api('POST', '/auth/logout'); } catch (e) { /* */ } setToken(null); state.me = null; location.hash = '#/login'; } }, icon('logout'), 'Salir') : null];
}
