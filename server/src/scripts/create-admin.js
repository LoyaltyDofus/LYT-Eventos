'use strict';
// Crea (o promueve) el primer superadmin desde la terminal del servidor.
// Uso: npm run create-admin -- <usuario> "<Nombre visible>"
const readline = require('readline');
const { db } = require('../db');
const sec = require('../security');
const { USERNAME_RE } = require('../util');
const { audit } = require('../audit');

(async () => {
  const [username, display] = process.argv.slice(2);
  if (!username || !USERNAME_RE.test(username)) { console.error('Uso: npm run create-admin -- <usuario> "<Nombre>"'); process.exit(1); }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((r) => rl.question(q, r));
  const pw = await ask('Contraseña (mín. 10, letras y números): ');
  rl.close();
  const probs = sec.passwordProblems(pw, username);
  if (probs.length) { console.error('Contraseña inválida: ' + probs.join(', ')); process.exit(1); }
  const ex = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  const t = Date.now();
  if (ex) {
    db.prepare("UPDATE users SET role = 'superadmin', status = 'active', password_hash = ?, pw_changed_at = ? WHERE id = ?").run(sec.hashPassword(pw), t, ex.id);
    sec.invalidateUserSessions(ex.id);
  } else {
    db.prepare(`INSERT INTO users(username, display_name, phone, guild_rank, password_hash, role, status, created_at, pw_changed_at)
      VALUES (?, ?, '0000000000', 'Admin', ?, 'superadmin', 'active', ?, ?)`).run(username, display || username, sec.hashPassword(pw), t, t);
  }
  audit({ ip: 'consola', user: { id: null, username: 'consola' } }, 'console.create_superadmin', `user:${username}`, null);
  console.log(`✔ Superadmin "${username}" listo. Al entrar, activa la verificación en 2 pasos en Mi perfil.`);
  process.exit(0);
})();
