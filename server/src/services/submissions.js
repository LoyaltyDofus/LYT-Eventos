'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db } = require('../db');
const cfg = require('../config');
const { analyzeScreenshot } = require('../analyzer/screenshot');
const { mergeParts, sameName } = require('../analyzer/fight');
const { inspect, signatureDistance } = require('../analyzer/forensics');
const { scoringOf, computePoints } = require('../scoring');
const { audit } = require('../audit');
const { HttpError, normName, jsonParse } = require('../util');
const { notifyDiscord } = require('./discord');

// Cola: como máximo 2 análisis simultáneos (OCR es pesado)
let running = 0; const waiting = [];
async function withSlot(fn) {
  if (running >= 2) await new Promise((r) => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; const n = waiting.shift(); if (n) n(); }
}

function eventIsOpen(ev) {
  const t = Date.now();
  return ev.published && t >= ev.start_at && t <= ev.end_at + 12 * 3600e3; // 12 h de gracia para subir
}

async function processSubmission(req, eventId, files, allianceId, comment, opts = {}) {
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
  if (!ev || !ev.published) throw new HttpError(404, 'Evento no encontrado');
  // Modo de pruebas: solo el superadmin, que puede jugar como cualquier equipo de prueba
  if (ev.is_test && req.user.role !== 'superadmin') throw new HttpError(404, 'Evento no encontrado');
  const user = ev.is_test && opts.teamId ? { ...req.user, team_id: opts.teamId } : req.user;
  const T = ev.is_test ? 1 : 0; // los duplicados se buscan solo dentro del mismo "mundo" (pruebas o real)
  if (!jsonParse(ev.modules, []).includes('captures')) throw new HttpError(400, 'Este evento no recibe capturas de combates');
  if (!eventIsOpen(ev)) throw new HttpError(400, 'El evento no está activo: no se aceptan capturas');
  if (!user.team_id) throw new HttpError(400, 'No tienes equipo asignado. Pide a un admin que te asigne uno.');
  const hasTeams = db.prepare('SELECT COUNT(*) c FROM event_teams WHERE event_id = ?').get(eventId).c > 0;
  if (hasTeams && !db.prepare('SELECT 1 FROM event_teams WHERE event_id = ? AND team_id = ?').get(eventId, user.team_id)) {
    throw new HttpError(403, 'Tu equipo no participa en este evento');
  }
  if (!files || !files.length) throw new HttpError(400, 'Sube al menos una captura');
  if (files.length > cfg.MAX_IMAGES_PER_FIGHT) throw new HttpError(400, `Máximo ${cfg.MAX_IMAGES_PER_FIGHT} capturas por combate`);
  let alliance = null;
  if (allianceId) {
    alliance = db.prepare('SELECT * FROM alliances WHERE id = ? AND active = 1').get(allianceId);
    if (!alliance) throw new HttpError(400, 'Alianza no válida');
  }

  return withSlot(async () => {
    const hard = [], soft = [];
    const images = [];
    const parts = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const tag = files.length > 1 ? `Captura ${i + 1}: ` : '';
      const fo = await inspect(f.buffer, { eventStart: ev.start_at, eventEnd: ev.end_at });
      fo.hard.forEach((m) => hard.push(tag + m));
      fo.soft.forEach((m) => soft.push(tag + m));
      if (!fo.format || fo.hard.some((m) => /no es una imagen|dañada/.test(m))) continue;
      // Duplicados exactos (archivo o píxeles), dentro del envío y contra lo ya subido (no rechazado)
      if (images.some((im) => im.fo.pixelHash === fo.pixelHash)) hard.push(tag + 'Subiste la misma imagen dos veces');
      const dup = db.prepare(`SELECT si.submission_id FROM submission_images si JOIN submissions s ON s.id = si.submission_id JOIN events e ON e.id = s.event_id
        WHERE (si.sha256 = ? OR si.pixel_hash = ?) AND s.status != 'rejected' AND e.is_test = ? LIMIT 1`).get(fo.sha256, fo.pixelHash, T);
      if (dup) hard.push(`${tag}Esta imagen ya fue subida antes (envío #${dup.submission_id})`);
      else {
        // Casi duplicados: misma captura re-guardada, redimensionada o editada
        const cands = db.prepare(`SELECT si.submission_id, si.signature FROM submission_images si JOIN submissions s ON s.id = si.submission_id JOIN events e ON e.id = s.event_id
          WHERE s.status != 'rejected' AND e.is_test = ? AND si.aspect BETWEEN ? AND ?`).all(T, fo.aspect - 0.04, fo.aspect + 0.04);
        let best = null;
        for (const c of cands) { const d = signatureDistance(fo.signature, c.signature); if (!best || d < best.d) best = { d, id: c.submission_id }; }
        if (best && best.d < 4.5) hard.push(`${tag}Es casi idéntica a una captura ya subida (envío #${best.id}); posible re-guardado o edición`);
        else if (best && best.d < 6) soft.push(`${tag}Muy parecida a la captura del envío #${best.id}`);
      }
      let an;
      try { an = await analyzeScreenshot(f.buffer); }
      catch (e) { hard.push(tag + 'No se pudo analizar la imagen'); continue; }
      if (!an.result) hard.push(tag + 'No se lee "Victoria" ni "Derrota". La captura debe verse completa y nítida');
      if (!an.rows.length) hard.push(tag + 'No se leen los participantes del combate');
      an.warnings.forEach((w) => soft.push(tag + w));
      parts.push(an);
      images.push({ f, fo, an });
    }

    let fight = parts.length ? mergeParts(parts) : null;
    if (fight) {
      hard.push(...fight.errors);
      soft.push(...fight.flags);
      // Mismo combate subido antes (por otra persona del equipo, o recortado distinto)
      const sameFight = db.prepare(`SELECT id, user_id FROM submissions WHERE fingerprint = ? AND status != 'rejected' AND event_id IN (SELECT id FROM events WHERE is_test = ?) LIMIT 1`).get(fight.fingerprint, T);
      if (sameFight) hard.push(`Este combate ya fue registrado (envío #${sameFight.id})`);
      else if (fight.duration) {
        // misma duración/turnos y mayoría de participantes iguales => probable mismo combate con lectura distinta
        const similar = db.prepare(`SELECT id, fight FROM submissions WHERE event_id = ? AND duration = ? AND turns IS ? AND status != 'rejected'`).all(eventId, fight.duration, fight.turns);
        for (const s of similar) {
          const other = jsonParse(s.fight, {});
          const names = [...(other.allies || []), ...(other.enemies || [])].map((r) => r.name);
          const mine = [...fight.allies, ...fight.enemies].map((r) => r.name);
          const common = mine.filter((n) => names.some((m) => sameName(n, m))).length;
          if (common >= Math.max(2, Math.ceil(mine.length * 0.6))) { hard.push(`Este combate parece ya registrado (envío #${s.id})`); break; }
        }
      }
      // Personajes registrados
      let myChars = db.prepare("SELECT name FROM characters WHERE user_id = ? AND status = 'approved'").all(user.id).map((c) => c.name);
      // Pruebas: el superadmin puede "ser" el personaje que tomó la captura
      if (ev.is_test && opts.assumeOwner && fight.selfName) myChars = [...myChars, fight.selfName];
      const allyMine = fight.allies.filter((a) => myChars.some((c) => sameName(c, a.name)));
      if (!myChars.length) soft.push('No tienes personajes aprobados en tu perfil');
      else if (fight.selfName && !myChars.some((c) => sameName(c, fight.selfName))) {
        soft.push(`La captura fue tomada por "${fight.selfName}", que no es uno de tus personajes registrados`);
      } else if (!fight.selfName && !allyMine.length) soft.push('Ninguno de tus personajes aparece en tu bando');
      if (!fight.selfName) soft.push('No se detectó la flecha del personaje que tomó la captura');
      // aliados que pertenecen a otros equipos
      const allChars = db.prepare("SELECT c.name, c.norm, u.team_id, u.id uid FROM characters c JOIN users u ON u.id = c.user_id WHERE c.status = 'approved'").all();
      const otherTeam = [];
      for (const a of fight.allies) {
        const c = allChars.find((x) => sameName(x.name, a.name));
        if (c) { a.user_id = c.uid; a.norm = c.norm; if (c.team_id && c.team_id !== user.team_id) otherTeam.push(a.name); }
      }
      if (otherTeam.length && !(ev.is_test && opts.assumeOwner)) soft.push('Aliados registrados en otro equipo: ' + otherTeam.join(', '));
      if (!alliance && fight.type !== 'defensa_prisma' && fight.type !== 'defensa_recaudador') soft.push('No se indicó la alianza enemiga');
    } else hard.push('Ninguna captura pudo analizarse');

    const isFocus = !!(alliance && ev.focus_alliance_id && alliance.id === ev.focus_alliance_id);
    const pts = fight ? computePoints(fight, scoringOf(ev), isFocus) : { points: 0, breakdown: [] };
    const hardU = [...new Set(hard)], softU = [...new Set(soft)];
    const status = hardU.length ? 'rejected' : (softU.length || !ev.auto_approve) ? 'pending_review' : 'approved';

    const t = Date.now();
    const subId = db.transaction(() => {
      const r = db.prepare(`INSERT INTO submissions(event_id,user_id,team_id,alliance_id,status,result,fight_type,enemies_killed,is_focus,points,
        fingerprint,duration,turns,fight,flags,errors,comment,created_at,ip) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        eventId, user.id, user.team_id, alliance ? alliance.id : null, status,
        fight ? fight.result : null, fight ? fight.type : null, fight ? fight.enemiesKilled : 0, isFocus ? 1 : 0, pts.points,
        fight ? fight.fingerprint : null, fight ? fight.duration : null, fight ? fight.turns : null,
        JSON.stringify({ ...(fight || {}), breakdown: pts.breakdown }), JSON.stringify(softU), JSON.stringify(hardU), comment || null, t, req.ip);
      const id = r.lastInsertRowid;
      const dir = path.join(cfg.UPLOAD_DIR, String(new Date(t).getUTCFullYear()));
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (const im of images) {
        const file = `${crypto.randomBytes(16).toString('hex')}.${im.fo.format === 'jpeg' ? 'jpg' : im.fo.format}`;
        fs.writeFileSync(path.join(dir, file), im.f.buffer, { mode: 0o600 });
        db.prepare(`INSERT INTO submission_images(submission_id,file,mime,bytes,sha256,pixel_hash,dhash,signature,aspect,width,height,analysis,forensic,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, path.relative(cfg.UPLOAD_DIR, path.join(dir, file)), `image/${im.fo.format}`, im.f.buffer.length,
          im.fo.sha256, im.fo.pixelHash, im.fo.dhash, im.fo.signature, im.fo.aspect, im.fo.width, im.fo.height,
          JSON.stringify(im.an), JSON.stringify({ hard: im.fo.hard, soft: im.fo.soft, info: im.fo.info }), t);
      }
      return id;
    })();
    audit(req, 'submission.create', `submission:${subId}`, { event: eventId, status, points: pts.points, result: fight && fight.result, type: fight && fight.type, errors: hardU, flags: softU });
    if (status === 'approved') notifyDiscord(subId);
    return { id: subId, status, points: pts.points, breakdown: pts.breakdown, errors: hardU, flags: softU, fight, isFocus };
  });
}

module.exports = { processSubmission, eventIsOpen };
