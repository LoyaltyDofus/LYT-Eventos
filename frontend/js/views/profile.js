import { state, el, api, windowBox, toast, chip, formToObject, mount, ROLE } from '../core.js';
import { loadMe, render } from '../app.js';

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

  return el('div', { class: 'grid g2' },
    windowBox('Mi perfil', el('dl', { class: 'kv' },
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
    windowBox('Seguridad · Verificación en 2 pasos', twofa),
    windowBox('Cambiar contraseña', pwForm));
}
