'use strict';
// Avisos dentro de la página (campanita). Nunca bloquean la acción principal.
const { db } = require('../db');
const ins = db.prepare('INSERT INTO notifications(user_id, kind, title, body, link, created_at) VALUES (?,?,?,?,?,?)');
function notify(userId, kind, title, body, link) {
  try { if (userId) ins.run(userId, kind, String(title).slice(0, 120), body ? String(body).slice(0, 400) : null, link || null, Date.now()); } catch (e) { /* */ }
}
function notifyTeam(teamId, kind, title, body, link) {
  if (!teamId) return;
  for (const u of db.prepare("SELECT id FROM users WHERE team_id = ? AND status = 'active'").all(teamId)) notify(u.id, kind, title, body, link);
}
function notifyAll(kind, title, body, link) {
  const t = Date.now();
  db.transaction(() => { for (const u of db.prepare("SELECT id FROM users WHERE status = 'active'").all()) ins.run(u.id, kind, title, body || null, link || null, t); })();
}
module.exports = { notify, notifyTeam, notifyAll };
