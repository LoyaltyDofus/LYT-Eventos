'use strict';
const crypto = require('crypto');
const { db } = require('./db');
const cfg = require('./config');

// ---------- Contraseñas (scrypt, sal por usuario) ----------
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  try {
    const [alg, n, saltB, keyB] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const key = Buffer.from(keyB, 'base64');
    const test = crypto.scryptSync(pw, Buffer.from(saltB, 'base64'), key.length, { ...SCRYPT, N: +n });
    return crypto.timingSafeEqual(key, test);
  } catch (e) { return false; }
}
// Hash ficticio para igualar tiempos cuando el usuario no existe
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

function passwordProblems(pw, username) {
  const p = [];
  if (typeof pw !== 'string' || pw.length < 10) p.push('mínimo 10 caracteres');
  if (pw && pw.length > 128) p.push('máximo 128 caracteres');
  if (!/[a-zA-Z]/.test(pw || '') || !/\d/.test(pw || '')) p.push('debe tener letras y números');
  if (username && pw && pw.toLowerCase().includes(String(username).toLowerCase())) p.push('no debe contener tu usuario');
  return p;
}

// ---------- TOTP (RFC 6238) para 2FA ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(s) {
  s = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0, value = 0; const out = [];
  for (const c of s) { const i = B32.indexOf(c); if (i < 0) continue; value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function totpAt(secret, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const usedTotp = new Map(); // anti-replay
function verifyTotp(secret, code, userId) {
  if (!secret || !/^\d{6}$/.test(String(code || ''))) return false;
  const c = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) {
    const cand = totpAt(secret, c + d);
    if (crypto.timingSafeEqual(Buffer.from(cand), Buffer.from(String(code)))) {
      const key = `${userId}:${c + d}`;
      if (usedTotp.has(key)) return false;
      usedTotp.set(key, Date.now());
      if (usedTotp.size > 5000) for (const [k, t] of usedTotp) if (Date.now() - t > 120000) usedTotp.delete(k);
      return true;
    }
  }
  return false;
}
function newTotpSecret() { return base32Encode(crypto.randomBytes(20)); }

// ---------- Sesiones (token Bearer; el frontend vive en otro dominio: GitHub Pages) ----------
// Se usa un token en el encabezado Authorization en vez de cookies: no depende de cookies de terceros
// (Safari/Chrome las bloquean) y es inmune a CSRF. En la base de datos solo se guarda el hash del token.
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(userId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const t = Date.now();
  db.prepare('INSERT INTO sessions(id,user_id,csrf,created_at,expires_at,ip,ua) VALUES (?,?,?,?,?,?,?)')
    .run(sha(token), userId, '-', t, t + cfg.SESSION_HOURS * 3600e3, req.ip, String(req.get('user-agent') || '').slice(0, 200));
  return token;
}
function bearer(req) {
  const h = req.get('authorization') || '';
  const m = h.match(/^Bearer ([A-Za-z0-9_-]{20,100})$/);
  return m ? m[1] : null;
}
function destroySession(req) {
  const token = bearer(req);
  if (token) db.prepare('DELETE FROM sessions WHERE id = ?').run(sha(token));
}
const userCols = 'u.id,u.username,u.display_name,u.phone,u.guild_id,u.guild_rank,u.team_id,u.requested_team_id,u.role,u.status,u.totp_enabled,u.created_at,u.last_login';
function loadSession(req, _res, next) {
  req.user = null; req.session = null;
  const token = bearer(req);
  if (token) {
    const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sha(token));
    if (s && s.expires_at > Date.now()) {
      const u = db.prepare(`SELECT ${userCols} FROM users u WHERE u.id = ?`).get(s.user_id);
      if (u && (u.status === 'active' || u.status === 'pending')) { req.user = u; req.session = s; }
    } else if (s) db.prepare('DELETE FROM sessions WHERE id = ?').run(s.id);
  }
  next();
}
function invalidateUserSessions(userId, exceptId) {
  if (exceptId) db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, exceptId);
  else db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

// ---------- CORS + origen ----------
// Solo el frontend oficial (GitHub Pages) puede llamar a la API desde un navegador.
function originAllowed(origin) { return cfg.FRONTEND_ORIGINS.includes(origin); }
function cors(req, res, next) {
  const origin = req.get('origin');
  if (origin && originAllowed(origin)) {
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Expose-Headers': 'Content-Disposition, Retry-After',
      'Access-Control-Max-Age': '600',
    });
  }
  res.vary('Origin');
  if (req.method === 'OPTIONS') return res.sendStatus(origin && originAllowed(origin) ? 204 : 403);
  next();
}
function originGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin && !originAllowed(origin)) return res.status(403).json({ error: 'Origen no permitido' });
  next();
}

// ---------- Rate limiting (memoria) ----------
const buckets = new Map();
function rateLimit(name, max, windowMs, keyFn) {
  return (req, res, next) => {
    const key = `${name}:${keyFn ? keyFn(req) : req.ip}`;
    const t = Date.now();
    let b = buckets.get(key);
    if (!b || t - b.start > windowMs) { b = { start: t, n: 0 }; buckets.set(key, b); }
    b.n++;
    if (b.n > max) {
      res.set('Retry-After', String(Math.ceil((b.start + windowMs - t) / 1000)));
      return res.status(429).json({ error: 'Demasiadas solicitudes. Espera un momento.' });
    }
    next();
  };
}
setInterval(() => { const t = Date.now(); for (const [k, b] of buckets) if (t - b.start > 3600e3) buckets.delete(k); }, 600e3).unref();

// ---------- Autorización ----------
const ROLE_LEVEL = { member: 1, captain: 2, admin: 3, superadmin: 4 };
function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Inicia sesión' });
  if (req.user.status !== 'active') return res.status(403).json({ error: 'Tu cuenta está pendiente de aprobación' });
  if (req.user.totp_enabled && !req.session.totp_ok) return res.status(403).json({ error: 'Verificación en 2 pasos requerida', code: 'NEED_2FA' });
  next();
}
function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Inicia sesión' });
    if (req.user.status !== 'active' || (ROLE_LEVEL[req.user.role] || 0) < ROLE_LEVEL[role]) {
      return res.status(403).json({ error: 'No tienes permiso' });
    }
    if (ROLE_LEVEL[role] >= ROLE_LEVEL.admin && cfg.REQUIRE_ADMIN_2FA) {
      if (!req.user.totp_enabled) return res.status(403).json({ error: 'Los administradores deben activar la verificación en 2 pasos (Mi perfil → Seguridad).', code: 'NEED_2FA_SETUP' });
      if (!req.session.totp_ok) return res.status(403).json({ error: 'Verificación en 2 pasos requerida', code: 'NEED_2FA' });
    }
    next();
  };
}

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, passwordProblems,
  newTotpSecret, verifyTotp, totpAt,
  createSession, destroySession, loadSession, invalidateUserSessions,
  cors, originGuard, rateLimit, requireAuth, requireRole, ROLE_LEVEL, sha,
};
