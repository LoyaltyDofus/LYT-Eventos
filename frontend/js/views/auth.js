import { state, el, api, toast, mount, setToken, asset, icon, reduceMotion } from '../core.js';
import { loadMe, render, onLeave } from '../app.js';

/* ---------- Fondo animado: banner con rayos de luz + motas de wakfu ---------- */
function motes(canvas) {
  const ctx = canvas.getContext('2d');
  let W, H, raf;
  const resize = () => { W = canvas.width = innerWidth * devicePixelRatio; H = canvas.height = innerHeight * devicePixelRatio; };
  resize(); addEventListener('resize', resize);
  const dpr = devicePixelRatio;
  const ps = Array.from({ length: 46 }, () => ({
    x: Math.random(), y: Math.random(), r: (Math.random() * 2.2 + 0.8) * dpr, s: Math.random() * 0.00035 + 0.00012,
    w: Math.random() * Math.PI * 2, gold: Math.random() < 0.55,
  }));
  const draw = (t) => {
    ctx.clearRect(0, 0, W, H);
    for (const p of ps) {
      p.y -= p.s; if (p.y < -0.05) { p.y = 1.05; p.x = Math.random(); }
      const x = (p.x + Math.sin(t / 2600 + p.w) * 0.012) * W, y = p.y * H;
      const a = 0.35 + Math.sin(t / 700 + p.w) * 0.3;
      const g = ctx.createRadialGradient(x, y, 0, x, y, p.r * 5);
      g.addColorStop(0, p.gold ? `rgba(246,215,122,${a})` : `rgba(150,230,190,${a})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, p.r * 5, 0, Math.PI * 2); ctx.fill();
    }
    raf = requestAnimationFrame(draw);
  };
  if (!reduceMotion()) raf = requestAnimationFrame(draw);
  return () => { cancelAnimationFrame(raf); removeEventListener('resize', resize); };
}

function scene(banner, card) {
  const canvas = el('canvas', { id: 'motes', 'aria-hidden': 'true' });
  const stop = motes(canvas);
  onLeave(stop);
  return el('div', { class: 'auth' },
    el('div', { class: 'auth-bg', 'aria-hidden': 'true' }, el('img', { src: 'img/bg-1920.jpg', srcset: 'img/bg-1920.jpg 1920w, img/bg-3840.jpg 3840w', sizes: '100vw', alt: '' }), el('div', { class: 'rays' }), canvas),
    el('div', { class: 'auth-card' },
      el('img', { class: 'auth-crest', src: 'img/lyt-shield.png', alt: 'Escudo de la alianza Loyalty' }),
      card,
      el('div', { class: 'auth-foot' }, 'Alianza Loyalty · Dofus Touch')));
}

function inputIco(ico, attrs) {
  const input = el('input', attrs);
  const wrap = el('div', { class: 'inputwrap' }, icon(ico), input);
  if (attrs.type === 'password') {
    const eye = el('button', { type: 'button', class: 'eye', 'aria-label': 'Mostrar contraseña', onclick: () => {
      const show = input.type === 'password'; input.type = show ? 'text' : 'password';
      eye.replaceChildren(icon(show ? 'eyeoff' : 'eye'));
    } }, icon('eye'));
    wrap.appendChild(eye);
  }
  return wrap;
}
const busy = (btn, on, text) => { btn.disabled = on; btn.replaceChildren(...(on ? [el('span', { class: 'spin' }), text] : [text])); };

export async function loginView(mode = 'login') {
  let banner = 'img/dofus-touch-2026.jpg';
  let opts = null;
  try { banner = asset((await api('GET', '/auth/public-info')).banner) || banner; } catch (e) { /* */ }

  const panel = el('div', { class: 'auth-panel' });
  const seg = el('div', { class: 'seg' + (mode === 'register' ? ' right' : '') }, el('div', { class: 'pill' }));
  const bLogin = el('button', { type: 'button', class: mode === 'login' ? 'on' : '', onclick: () => show('login') }, 'Entrar');
  const bReg = el('button', { type: 'button', class: mode === 'register' ? 'on' : '', onclick: () => show('register') }, 'Crear cuenta');
  seg.append(bLogin, bReg);
  const body = el('div');
  panel.append(el('img', { class: 'auth-banner', src: banner, alt: 'Dofus Touch' }), el('h1', {}, 'LYT Eventos'), el('p', { class: 'sub' }, 'Torneos y guerras PvP de la alianza Loyalty'), seg, body);

  async function show(m) {
    seg.classList.toggle('right', m === 'register'); bLogin.classList.toggle('on', m === 'login'); bReg.classList.toggle('on', m === 'register');
    history.replaceState(null, '', m === 'login' ? '#/login' : '#/registro');
    if (m === 'login') mount(body, loginForm());
    else {
      if (!opts) { try { opts = await api('GET', '/auth/register-options'); } catch (e) { toast(e.message, true); return; } }
      mount(body, opts.open ? registerWizard(opts) : el('p', { class: 'center muted' }, 'El registro está cerrado por ahora. Pídele a un administrador de LYT que lo abra.'));
    }
  }

  function loginForm() {
    const btn = el('button', { class: 'btn lg block', type: 'submit' }, 'Entrar');
    const f = el('form', { class: 'stepbody', onsubmit: async (e) => {
      e.preventDefault();
      busy(btn, true, 'Entrando…');
      try {
        const r = await api('POST', '/auth/login', { username: f.username.value.trim(), password: f.password.value });
        setToken(r.token);
        await loadMe();
        location.hash = r.need2fa ? '#/2fa' : r.status === 'pending' ? '#/pendiente' : '#/';
        render();
      } catch (err) { toast(err.message, true); busy(btn, false, 'Entrar'); }
    } },
    el('div', { class: 'field' }, el('label', { for: 'u' }, 'Usuario'), inputIco('user', { id: 'u', name: 'username', autocomplete: 'username', required: true, maxlength: 24, placeholder: 'Tu usuario de LYT' })),
    el('div', { class: 'field' }, el('label', { for: 'p' }, 'Contraseña'), inputIco('lock', { id: 'p', name: 'password', type: 'password', autocomplete: 'current-password', required: true, maxlength: 128, placeholder: '••••••••••' })),
    btn,
    el('p', { class: 'center small muted', style: { marginTop: '14px' } }, '¿Primera vez? Toca ', el('a', { href: '#/registro', onclick: (e) => { e.preventDefault(); show('register'); } }, 'Crear cuenta'), '.'));
    return f;
  }

  await show(mode);
  return scene(banner, panel);
}

/* ---------- Registro en 3 pasos ---------- */
function registerWizard(opts) {
  const data = { display_name: '', phone: '', guild_id: '', guild_rank: '', team_id: '', characters: [], username: '', password: '' };
  let step = 0;
  const box = el('div');
  const labels = ['Tú', 'Tu alianza', 'Tu acceso'];

  const stepper = () => el('div', { class: 'steps' }, labels.flatMap((l, i) => [
    i ? el('div', { class: 'line' + (i <= step ? ' done' : '') }) : null,
    el('div', { class: 'st' + (i === step ? ' on' : '') + (i < step ? ' done' : '') }, el('i', {}, i < step ? '✓' : i + 1), el('span', {}, l)),
  ]));

  function go(n, back = false) { step = n; mount(box, stepper(), el('div', { class: 'stepbody' + (back ? ' back' : '') }, [s1, s2, s3][n]())); }

  function s1() {
    const f = el('form', { onsubmit: (e) => {
      e.preventDefault();
      data.display_name = f.display_name.value.trim(); data.phone = f.phone.value.trim();
      go(1);
    } },
    el('div', { class: 'field' }, el('label', {}, '¿Cómo te llamas?'), inputIco('user', { name: 'display_name', required: true, minlength: 2, maxlength: 40, value: data.display_name, placeholder: 'Tu nombre o apodo' })),
    el('div', { class: 'field' }, el('label', {}, 'Tu celular'), inputIco('phone', { name: 'phone', type: 'tel', required: true, pattern: '\\+?[0-9 \\(\\)\\-]{8,20}', value: data.phone, placeholder: '55 1234 5678' }),
      el('span', { class: 'hint' }, 'Solo lo ven los administradores.')),
    el('button', { class: 'btn lg block', type: 'submit' }, 'Siguiente', icon('right')));
    return f;
  }

  function choiceGroup(items, key, render = (x) => x.name) {
    const wrap = el('div', { class: 'choices' });
    const draw = () => wrap.replaceChildren(...items.map((it) => {
      const val = String(it.id ?? it);
      return el('button', { type: 'button', class: 'choice' + (String(data[key]) === val ? ' on' : ''), onclick: () => { data[key] = val; draw(); } },
        it.color ? el('span', { class: 'dot', style: { background: it.color } }) : null, render(it));
    }));
    draw();
    return wrap;
  }

  function s2() {
    const tagsBox = el('div', { class: 'tags' });
    const inp = el('input', { placeholder: data.characters.length ? 'Agregar otro…' : 'Escribe tu personaje y presiona Enter', maxlength: 30 });
    const add = () => {
      const v = inp.value.trim().replace(/,$/, '');
      if (!v) return;
      if (!/^[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\-_.]{1,29}$/.test(v)) return toast('Escribe el nombre tal cual aparece en el juego (sin espacios)', true);
      if (data.characters.length >= 8) return toast('Máximo 8 personajes', true);
      if (!data.characters.some((c) => c.toLowerCase() === v.toLowerCase())) data.characters.push(v);
      inp.value = ''; drawTags();
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } });
    inp.addEventListener('blur', add);
    const drawTags = () => {
      tagsBox.replaceChildren(...data.characters.map((c, i) => el('span', { class: 'tag' }, c, el('button', { type: 'button', 'aria-label': `Quitar ${c}`, onclick: () => { data.characters.splice(i, 1); drawTags(); } }, '×'))), inp);
      inp.placeholder = data.characters.length ? 'Agregar otro…' : 'Escribe tu personaje y presiona Enter';
    };
    drawTags();
    const guildSel = el('select', { required: true, onchange: () => { data.guild_id = guildSel.value; } }, el('option', { value: '' }, 'Elige tu gremio'),
      opts.guilds.map((g) => el('option', { value: g.id, selected: String(data.guild_id) === String(g.id) }, g.name)));
    return el('div', {},
      el('div', { class: 'field' }, el('label', {}, 'Tu gremio'), guildSel),
      el('div', { class: 'field' }, el('label', {}, 'Tu rango en el gremio'), choiceGroup(opts.ranks, 'guild_rank', (x) => x)),
      el('div', { class: 'field' }, el('label', {}, '¿A qué equipo quieres entrar?'), opts.teams.length ? choiceGroup(opts.teams, 'team_id') : el('p', { class: 'muted small' }, 'Aún no hay equipos creados.')),
      el('div', { class: 'field' }, el('label', {}, 'Tus personajes del juego'), tagsBox,
        el('span', { class: 'hint' }, 'Escríbelos exactamente como salen en Dofus Touch. Así reconocemos tus capturas.')),
      el('div', { class: 'row between' },
        el('button', { type: 'button', class: 'btn ghost', onclick: () => go(0, true) }, icon('left'), 'Atrás'),
        el('button', { type: 'button', class: 'btn', onclick: () => {
          add();
          data.guild_id = guildSel.value;
          if (!data.guild_id) return toast('Elige tu gremio', true);
          if (!data.guild_rank) return toast('Elige tu rango', true);
          if (!data.team_id) return toast('Elige un equipo', true);
          if (!data.characters.length) return toast('Agrega al menos un personaje', true);
          go(2);
        } }, 'Siguiente', icon('right'))));
  }

  function s3() {
    const meter = el('i');
    const tip = el('span', { class: 'hint' }, 'Mínimo 10 caracteres, con letras y números.');
    const btn = el('button', { class: 'btn gold lg', type: 'submit' }, 'Enviar solicitud');
    const f = el('form', { onsubmit: async (e) => {
      e.preventDefault();
      if (f.password.value !== f.password2.value) return toast('Las contraseñas no coinciden', true);
      data.username = f.username.value.trim(); data.password = f.password.value;
      busy(btn, true, 'Enviando…');
      try {
        await api('POST', '/auth/register', { ...data, website: f.website.value });
        mount(box, el('div', { class: 'center stepbody' },
          el('div', { class: 'done-anim' }, icon('check')),
          el('h2', {}, '¡Solicitud enviada!'),
          el('p', { class: 'muted' }, 'Un administrador de LYT revisará tus datos. Cuando te aprueben podrás entrar con tu usuario.'),
          el('button', { class: 'btn block', type: 'button', onclick: () => { location.hash = '#/login'; render(); } }, 'Ir a Entrar')));
      } catch (err) { toast(err.message, true); busy(btn, false, 'Enviar solicitud'); }
    } },
    el('div', { class: 'field' }, el('label', {}, 'Elige un usuario para entrar'), inputIco('user', { name: 'username', required: true, pattern: '[A-Za-z0-9_.\\-]{3,24}', maxlength: 24, autocomplete: 'username', value: data.username, placeholder: 'ej. perreito' }),
      el('span', { class: 'hint' }, 'Sin espacios: letras, números, punto o guion.')),
    el('div', { class: 'field' }, el('label', {}, 'Contraseña'), inputIco('lock', { name: 'password', type: 'password', required: true, minlength: 10, maxlength: 128, autocomplete: 'new-password', oninput: (e) => {
      const v = e.target.value; let sc = 0;
      if (v.length >= 10) sc++; if (/[a-zA-Z]/.test(v) && /\d/.test(v)) sc++; if (v.length >= 14) sc++; if (/[^A-Za-z0-9]/.test(v)) sc++;
      meter.style.width = `${(sc / 4) * 100}%`; meter.style.background = ['#e8673f', '#e8673f', '#f0b43c', '#a6d64b', '#a6d64b'][sc];
      tip.textContent = sc < 2 ? 'Mínimo 10 caracteres, con letras y números.' : sc < 3 ? 'Bien. Más larga = más segura.' : '¡Muy segura!';
    } }), el('div', { class: 'strength' }, meter), tip),
    el('div', { class: 'field' }, el('label', {}, 'Repite la contraseña'), inputIco('lock', { name: 'password2', type: 'password', required: true, minlength: 10, maxlength: 128, autocomplete: 'new-password' })),
    el('div', { class: 'honey', 'aria-hidden': 'true' }, el('input', { name: 'website', tabindex: '-1', autocomplete: 'off' })),
    el('div', { class: 'row between' }, el('button', { type: 'button', class: 'btn ghost', onclick: () => go(1, true) }, icon('left'), 'Atrás'), btn));
    return f;
  }
  go(0);
  return box;
}

/* ---------- 2FA y cuenta pendiente ---------- */
export async function twoFaView() {
  const btn = el('button', { class: 'btn lg block', type: 'submit' }, 'Verificar');
  const f = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    busy(btn, true, 'Verificando…');
    try { await api('POST', '/auth/2fa', { code: f.code.value }); await loadMe(); location.hash = '#/'; render(); }
    catch (err) { toast(err.message, true); busy(btn, false, 'Verificar'); f.code.select(); }
  } },
  el('h1', {}, 'Verificación'),
  el('p', { class: 'sub' }, 'Abre tu app autenticadora y escribe el código de 6 dígitos.'),
  el('div', { class: 'field' }, el('input', { name: 'code', inputmode: 'numeric', pattern: '\\d{6}', maxlength: 6, required: true, autocomplete: 'one-time-code', autofocus: true, placeholder: '000000', style: { textAlign: 'center', fontSize: '1.8rem', letterSpacing: '10px', fontFamily: 'Fredoka' } })),
  btn,
  el('p', { class: 'center', style: { marginTop: '12px' } }, el('a', { href: '#/login', onclick: async (e) => { e.preventDefault(); try { await api('POST', '/auth/logout'); } catch (x) { /* */ } setToken(null); state.me = null; location.hash = '#/login'; } }, 'Usar otra cuenta')));
  return scene('img/dofus-touch-2026.jpg', el('div', { class: 'auth-panel' }, f));
}

export async function pendingView() {
  return scene('img/dofus-touch-2026.jpg', el('div', { class: 'auth-panel center' },
    el('div', { class: 'done-anim', style: { background: 'rgba(240,180,60,.15)', color: 'var(--amber)' } }, icon('clock')),
    el('h1', {}, 'Casi listo'),
    el('p', { class: 'sub' }, `${state.me.display_name}, tu solicitud está en revisión. Un administrador de LYT te aprobará pronto.`),
    el('div', { class: 'stack' },
      el('button', { class: 'btn block', onclick: async () => { await loadMe(); if (state.me.status === 'active') { location.hash = '#/'; render(); } else toast('Todavía está en revisión'); } }, 'Revisar de nuevo'),
      el('button', { class: 'btn ghost block', onclick: async () => { try { await api('POST', '/auth/logout'); } catch (e) { /* */ } setToken(null); state.me = null; location.hash = '#/login'; } }, 'Salir'))));
}
