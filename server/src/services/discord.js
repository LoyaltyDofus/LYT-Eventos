'use strict';
// Aviso opcional a un canal de Discord (webhook) cuando se aprueba un combate.
const cfg = require('../config');
const { db } = require('../db');
const { TYPE_LABELS } = require('../analyzer/fight');

async function notifyDiscord(submissionId) {
  if (!cfg.DISCORD_WEBHOOK_URL || !/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//.test(cfg.DISCORD_WEBHOOK_URL)) return;
  try {
    const s = db.prepare(`SELECT s.*, t.name team, e.name event, a.name alliance FROM submissions s
      LEFT JOIN teams t ON t.id = s.team_id JOIN events e ON e.id = s.event_id LEFT JOIN alliances a ON a.id = s.alliance_id WHERE s.id = ?`).get(submissionId);
    if (!s) return;
    const pts = s.points_override ?? s.points;
    const content = `⚔️ **${s.event}** · Equipo **${s.team || '?'}** — ${s.result === 'victoria' ? '🏆 Victoria' : '💀 Derrota'} · ${TYPE_LABELS[s.fight_type] || ''}`
      + `${s.alliance ? ` vs **${s.alliance}**` : ''}${s.is_focus ? ' 🎯 FOCUS' : ''} · **+${pts} pts**`;
    await fetch(cfg.DISCORD_WEBHOOK_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) { /* no bloquear */ }
}
module.exports = { notifyDiscord };
