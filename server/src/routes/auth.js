'use strict';
const express = require('express');
const { db } = require('../db');
const sec = require('../security');
const { audit } = require('../audit');
const { str, int, wrap, HttpError, NAME_RE, USERNAME_RE, PHONE_RE, normName } = require('../util');

const r = express.Router();
// Límite por IP+usuario (varios jugadores pueden compartir IP) y uno general por IP
const loginLimiter = sec.rateLimit('login', 10, 15 * 60e3, (req) => `${req.ip}:${String((req.body && req.body.username) || '').toLowerCase().slice(0, 40)}`);
const loginIpLimiter = sec.rateLimit('loginip', 60, 15 * 60e3);
const regLimiter = sec.rateLimit('register', 5, 60 * 60e3);

r.get('/public-info', (req, res) => {
  const get = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k).value;
  res.json({ banner: get('banner'), season_year: get('season_year') });
});

r.get('/register-options', (req, res) => {
  res.json({
    open: db.prepare("SELECT value FROM settings WHERE key='registration_open'").get().value === '1',
    guilds: db.prepare('SELECT id, name FROM guilds WHERE active = 1 ORDER BY name').all(),
    teams: db.prepare('SELECT id, name, color FROM teams WHERE active = 1 AND is_test = 0 ORDER BY name').all(),
    ranks: ['Líder', 'Mano derecha', 'Tesorero', 'Protector', 'Reclutador', 'Veterano', 'Miembro', 'A prueba', 'Otro'],
  });
});

r.post('/register', regLimiter, wrap(async (req, res) => {
  if (db.prepare("SELECT value FROM settings WHERE key='registration_open'").get().value !== '1') throw new HttpError(403, 'El registro está cerrado');
  const b = req.body || {};
  if (b.website) throw new HttpError(400, 'Solicitud inválida'); // honeypot anti-bots
  const username = str(b.username, 'Usuario', { min: 3, max: 24, re: USERNAME_RE });
  const display = str(b.display_name, 'Nombre', { min: 2, max: 40 });
  const phone = str(b.phone, 'Celular', { min: 8, max: 20, re: PHONE_RE });
  const guildId = int(b.guild_id, 'Gremio', { min: 1 });
  const rank = str(b.guild_rank, 'Rango en el gremio', { min: 2, max: 30 });
  const teamId = int(b.team_id, 'Equipo', { min: 1 });
  const pw = String(b.password || '');
  const probs = sec.passwordProblems(pw, username);
  if (probs.length) throw new HttpError(400, 'Contraseña: ' + probs.join(', '));
  const chars = (Array.isArray(b.characters) ? b.characters : String(b.characters || '').split(/[,\n]/))
    .map((c) => String(c).trim()).filter(Boolean);
  if (!chars.length) throw new HttpError(400, 'Registra al menos un personaje (tal como aparece en el juego)');
  if (chars.length > 8) throw new HttpError(400, 'Máximo 8 personajes');
  for (const c of chars) if (!NAME_RE.test(c)) throw new HttpError(400, `Nombre de personaje inválido: ${c}`);
  if (!db.prepare('SELECT 1 FROM guilds WHERE id = ? AND active = 1').get(guildId)) throw new HttpError(400, 'Gremio inválido');
  if (!db.prepare('SELECT 1 FROM teams WHERE id = ? AND active = 1 AND is_test = 0').get(teamId)) throw new HttpError(400, 'Equipo inválido');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new HttpError(409, 'Ese usuario ya existe');
  for (const c of chars) if (db.prepare('SELECT 1 FROM characters WHERE norm = ?').get(normName(c))) throw new HttpError(409, `El personaje ${c} ya está registrado por otra persona`);
  const hash = sec.hashPassword(pw);
  const t = Date.now();
  const id = db.transaction(() => {
    const u = db.prepare(`INSERT INTO users(username,display_name,phone,guild_id,guild_rank,requested_team_id,password_hash,created_at,pw_changed_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(username, display, phone, guildId, rank, teamId, hash, t, t);
    for (const c of chars) db.prepare('INSERT INTO characters(user_id,name,norm,created_at) VALUES (?,?,?,?)').run(u.lastInsertRowid, c, normName(c), t);
    return u.lastInsertRowid;
  })();
  req.auditUser = { id, username }; audit(req, 'user.register', `user:${id}`, { display, guildId, rank, teamId, chars });
  res.json({ ok: true, message: 'Registro enviado. Un administrador debe aprobar tu cuenta.' });
}));

r.post('/login', loginIpLimiter, loginLimiter, wrap(async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').slice(0, 40);
  const pw = String(b.password || '').slice(0, 200);
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  const generic = new HttpError(401, 'Usuario o contraseña incorrectos');
  if (!u) { sec.verifyPassword(pw, sec.DUMMY_HASH); throw generic; }
  if (u.locked_until > Date.now()) throw new HttpError(429, 'Cuenta bloqueada temporalmente por intentos fallidos. Intenta más tarde.');
  if (!sec.verifyPassword(pw, u.password_hash)) {
    const fails = u.failed_logins + 1;
    const lock = fails >= 5 ? Date.now() + 15 * 60e3 * Math.min(8, 2 ** (fails - 5)) : 0;
    db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?').run(fails, lock, u.id);
    req.auditUser = { id: u.id, username: u.username }; audit(req, 'auth.login_failed', `user:${u.id}`, { fails });
    throw generic;
  }
  if (u.status === 'rejected' || u.status === 'banned') throw new HttpError(403, u.status === 'banned' ? 'Cuenta suspendida' : 'Tu solicitud fue rechazada');
  db.prepare('UPDATE users SET failed_logins = 0, locked_until = 0, last_login = ? WHERE id = ?').run(Date.now(), u.id);
  sec.destroySession(req);
  const token = sec.createSession(u.id, req);
  req.auditUser = u; audit(req, 'auth.login', `user:${u.id}`, null);
  res.json({ ok: true, token, need2fa: !!u.totp_enabled, status: u.status });
}));

r.post('/2fa', sec.rateLimit('2fa', 10, 10 * 60e3), wrap(async (req, res) => {
  if (!req.user || !req.session) throw new HttpError(401, 'Inicia sesión');
  const u = db.prepare('SELECT id, totp_secret, totp_enabled FROM users WHERE id = ?').get(req.user.id);
  if (!u.totp_enabled) throw new HttpError(400, '2FA no está activado');
  if (!sec.verifyTotp(u.totp_secret, req.body && req.body.code, u.id)) {
    audit(req, 'auth.2fa_failed', `user:${u.id}`, null);
    throw new HttpError(401, 'Código incorrecto');
  }
  db.prepare('UPDATE sessions SET totp_ok = 1 WHERE id = ?').run(req.session.id);
  audit(req, 'auth.2fa_ok', `user:${u.id}`, null);
  res.json({ ok: true });
}));

r.post('/logout', (req, res) => {
  if (req.user) audit(req, 'auth.logout', `user:${req.user.id}`, null);
  sec.destroySession(req);
  res.json({ ok: true });
});

r.get('/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const u = req.user;
  const chars = db.prepare('SELECT id, name, status FROM characters WHERE user_id = ? ORDER BY name').all(u.id);
  const team = u.team_id ? db.prepare('SELECT id, name, color FROM teams WHERE id = ?').get(u.team_id) : null;
  const guild = u.guild_id ? db.prepare('SELECT id, name FROM guilds WHERE id = ?').get(u.guild_id) : null;
  res.json({
    need2fa: !!(u.totp_enabled && !req.session.totp_ok),
    user: { id: u.id, username: u.username, display_name: u.display_name, phone: u.phone, guild, guild_rank: u.guild_rank, team, role: u.role, status: u.status, totp_enabled: !!u.totp_enabled, characters: chars },
  });
});

r.post('/me/password', sec.requireAuth, sec.rateLimit('pwchange', 5, 3600e3), wrap(async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!sec.verifyPassword(String(req.body.current || ''), u.password_hash)) throw new HttpError(401, 'Contraseña actual incorrecta');
  const pw = String(req.body.password || '');
  const probs = sec.passwordProblems(pw, u.username);
  if (probs.length) throw new HttpError(400, 'Contraseña: ' + probs.join(', '));
  db.prepare('UPDATE users SET password_hash = ?, pw_changed_at = ? WHERE id = ?').run(sec.hashPassword(pw), Date.now(), u.id);
  sec.invalidateUserSessions(u.id, req.session.id);
  audit(req, 'user.password_change', `user:${u.id}`, null);
  res.json({ ok: true });
}));

r.post('/me/2fa/setup', (req, res, next) => {
  if (!req.user || req.user.status !== 'active') return res.status(401).json({ error: 'Inicia sesión' });
  if (req.user.totp_enabled) return res.status(400).json({ error: '2FA ya está activo' });
  const secret = sec.newTotpSecret();
  db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(secret, req.user.id);
  const uri = `otpauth://totp/${encodeURIComponent('LYT Eventos:' + req.user.username)}?secret=${secret}&issuer=${encodeURIComponent('LYT Eventos')}`;
  require('qrcode').toString(uri, { type: 'svg', margin: 1, width: 200 }).then((svg) => res.json({ secret, uri, svg })).catch(next);
});

r.post('/me/2fa/enable', sec.rateLimit('2faen', 10, 600e3), wrap(async (req, res) => {
  if (!req.user || req.user.status !== 'active') throw new HttpError(401, 'Inicia sesión');
  const u = db.prepare('SELECT totp_secret, totp_enabled FROM users WHERE id = ?').get(req.user.id);
  if (u.totp_enabled) throw new HttpError(400, '2FA ya está activo');
  if (!sec.verifyTotp(u.totp_secret, req.body.code, req.user.id)) throw new HttpError(400, 'Código incorrecto. Revisa la hora de tu teléfono.');
  db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(req.user.id);
  db.prepare('UPDATE sessions SET totp_ok = 1 WHERE id = ?').run(req.session.id);
  sec.invalidateUserSessions(req.user.id, req.session.id);
  audit(req, 'user.2fa_enabled', `user:${req.user.id}`, null);
  res.json({ ok: true });
}));

r.post('/me/characters', sec.requireAuth, sec.rateLimit('chars', 20, 3600e3), wrap(async (req, res) => {
  const name = str(req.body.name, 'Personaje', { min: 2, max: 30, re: NAME_RE });
  if (db.prepare('SELECT COUNT(*) c FROM characters WHERE user_id = ?').get(req.user.id).c >= 8) throw new HttpError(400, 'Máximo 8 personajes');
  if (db.prepare('SELECT 1 FROM characters WHERE norm = ?').get(normName(name))) throw new HttpError(409, 'Ese personaje ya está registrado');
  const r2 = db.prepare('INSERT INTO characters(user_id,name,norm,created_at) VALUES (?,?,?,?)').run(req.user.id, name, normName(name), Date.now());
  audit(req, 'character.add', `character:${r2.lastInsertRowid}`, { name });
  res.json({ ok: true, message: 'Personaje enviado; un admin debe aprobarlo.' });
}));

r.delete('/me/characters/:id', sec.requireAuth, wrap(async (req, res) => {
  const c = db.prepare('SELECT * FROM characters WHERE id = ? AND user_id = ?').get(int(req.params.id, 'id'), req.user.id);
  if (!c) throw new HttpError(404, 'No encontrado');
  db.prepare('DELETE FROM characters WHERE id = ?').run(c.id);
  audit(req, 'character.remove', `character:${c.id}`, { name: c.name });
  res.json({ ok: true });
}));

module.exports = r;
