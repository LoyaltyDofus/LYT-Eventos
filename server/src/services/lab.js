'use strict';
/**
 * Laboratorio de pruebas (solo superadmin).
 *  - labAnalyze: corre TODO el validador de capturas paso a paso SIN guardar nada y devuelve
 *    el resultado de cada filtro, tiempos, filas leídas e imágenes anotadas con lo detectado.
 *  - healthChecks: revisa que cada pieza del sistema funcione en este servidor.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const sharp = require('sharp');
const { db } = require('../db');
const cfg = require('../config');
const { analyzeScreenshot } = require('../analyzer/screenshot');
const { mergeParts, sameName } = require('../analyzer/fight');
const { inspect, signatureDistance } = require('../analyzer/forensics');
const { ocrLine } = require('../analyzer/ocr');
const { scoringOf, computePoints } = require('../scoring');
const { verifyChain } = require('../audit');
const { jsonParse } = require('../util');
const drafts = require('./drafts');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Dibuja sobre la captura lo que el lector detectó. Devuelve un data URL JPEG. */
async function annotate(buffer, an) {
  const meta = await sharp(buffer).rotate().metadata();
  const W = meta.autoOrient ? meta.autoOrient.width : meta.width;
  const H = meta.autoOrient ? meta.autoOrient.height : meta.height;
  const g = an.geom || { rows: [], bands: [] };
  const fs_ = Math.max(11, Math.round(W / 70));
  const parts = [];
  for (const b of g.bands) {
    const col = b.type === 'winners' ? '#a6d64b' : b.type === 'losers' ? '#e8673f' : '#f0b43c';
    parts.push(`<rect x="2" y="${b.y0}" width="${W - 4}" height="${b.y1 - b.y0}" fill="none" stroke="${col}" stroke-width="3" stroke-dasharray="10 6"/>`);
    parts.push(`<rect x="${W - 170}" y="${b.y0 + 4}" width="164" height="${fs_ + 10}" rx="6" fill="${col}"/><text x="${W - 162}" y="${b.y0 + fs_ + 8}" font-size="${fs_}" font-family="DejaVu Sans, Arial" font-weight="bold" fill="#111">${b.type === 'winners' ? 'GANADORES' : b.type === 'losers' ? 'PERDEDORES' : '¿?'}</text>`);
  }
  for (const r of g.rows) {
    const col = r.section === 'winners' ? '#a6d64b' : r.section === 'losers' ? '#e8673f' : '#f0b43c';
    const y = r.cy - r.h; const hh = r.h * 2;
    parts.push(`<rect x="${r.nameLeft - 4}" y="${y}" width="${Math.max(20, r.nameRight - r.nameLeft + 8)}" height="${hh}" fill="none" stroke="${col}" stroke-width="2" rx="4"/>`);
    if (r.skull) {
      const [x0, y0, x1, y1] = r.skull;
      parts.push(`<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="${r.dead ? 'rgba(232,103,63,.25)' : 'none'}" stroke="${r.dead ? '#e8673f' : '#6f8579'}" stroke-width="2" rx="4"/>`);
      if (r.dead) parts.push(`<text x="${x0 + 2}" y="${y1 + fs_}" font-size="${fs_ * 0.8}" font-family="DejaVu Sans, Arial" font-weight="bold" fill="#ff9c7a">MUERTO</text>`);
    }
    if (r.icon && r.icon !== 'none' && r.iconX) {
      const c2 = r.self ? '#e8b52a' : '#7fb3ff';
      parts.push(`<rect x="${r.iconX - 3}" y="${y}" width="${r.h * 2.4}" height="${hh}" fill="none" stroke="${c2}" stroke-width="${r.self ? 3 : 1.5}" rx="4"/>`);
      if (r.self) {
        const lx = r.iconX + r.h * 2.6, lw = fs_ * 11;
        parts.push(`<rect x="${lx - 4}" y="${r.cy - fs_ * 0.8}" width="${lw}" height="${fs_ * 1.5}" rx="6" fill="#e8b52a"/><text x="${lx + 2}" y="${r.cy + fs_ / 3}" font-size="${fs_}" font-family="DejaVu Sans, Arial" font-weight="bold" fill="#2b1d00">◀ tomó la captura</text>`);
      }
    }
    if (r.kind !== 'player') parts.push(`<text x="${r.nameRight + 10}" y="${r.cy + fs_ / 3}" font-size="${fs_ * 0.85}" font-family="DejaVu Sans, Arial" fill="#f6d77a">${r.kind === 'prism' ? 'PRISMA' : 'RECAUDADOR'}</text>`);
  }
  for (const [box, label, col] of [[g.result, an.result ? an.result.toUpperCase() : '', '#e8b52a'], [g.duration, an.duration ? `${an.duration} · ${an.turns ?? '?'} turnos` : '', '#7fd6ff']]) {
    if (!box) continue;
    parts.push(`<rect x="${box.x - 4}" y="${box.y - 4}" width="${box.w + 8}" height="${box.h + 8}" fill="none" stroke="${col}" stroke-width="3" rx="5"/>`);
    parts.push(`<text x="${box.x}" y="${box.y + box.h + fs_ + 8}" font-size="${fs_}" font-family="DejaVu Sans, Arial" font-weight="bold" fill="${col}">${esc(label)}</text>`);
  }
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`);
  // sharp aplica resize antes que composite: primero se dibuja a tamaño completo y luego se reduce
  const full = await sharp(buffer).rotate().removeAlpha().composite([{ input: svg, top: 0, left: 0 }]).png().toBuffer();
  const out = await sharp(full).resize({ width: Math.min(W, 1400), withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  return `data:image/jpeg;base64,${out.toString('base64')}`;
}

const step = (title, status, detail, extra) => ({ title, status, detail, ...(extra || {}) }); // status: ok | warn | fail | info

async function labAnalyze(files, { eventId, allianceId, scope = 'real' } = {}) {
  const t0 = Date.now();
  const T = scope === 'test' ? 1 : 0;
  const ev = eventId ? db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) : null;
  const steps = [];
  const images = [];
  const parts = [];
  const hard = [], soft = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const tag = files.length > 1 ? `Captura ${i + 1}` : 'Captura';
    const ti = Date.now();
    const fo = await inspect(f.buffer, ev ? { eventStart: ev.start_at, eventEnd: ev.end_at } : {});
    const tForensic = Date.now() - ti;
    steps.push(step(`${tag}: formato real y tamaño`, fo.format && !fo.hard.some((m) => /imagen|Resolución|extensión/.test(m)) ? 'ok' : 'fail',
      fo.format ? `${fo.format.toUpperCase()} ${fo.width}×${fo.height}, ${(f.buffer.length / 1024).toFixed(0)} KB` : 'No es una imagen PNG/JPG/WEBP real'));
    if (!fo.format) { hard.push(...fo.hard); continue; }
    const ai = fo.hard.filter((m) => /IA/.test(m));
    steps.push(step(`${tag}: marcas de IA (C2PA, Stable Diffusion, DALL·E…)`, ai.length ? 'fail' : 'ok', ai.length ? ai.join('; ') : 'Sin marcas de IA en metadatos'));
    const ed = fo.soft.filter((m) => /edición|Historial|modificación/.test(m));
    steps.push(step(`${tag}: programas de edición en metadatos`, ed.length ? 'warn' : 'ok', ed.length ? ed.join('; ') : `Sin rastros${fo.info.software ? ` (Software: ${fo.info.software})` : ''}${fo.info.device ? ` · Dispositivo: ${fo.info.device}` : ''}`));
    if (fo.info.ela) steps.push(step(`${tag}: ELA (zonas re-comprimidas)`, fo.soft.some((m) => /ELA/.test(m)) ? 'warn' : 'ok', `Media ${fo.info.ela.mean}, desviación ${fo.info.ela.sd}, zonas anómalas ${(fo.info.ela.outlierRatio * 100).toFixed(2)}% (límite 1.5%)`));
    else steps.push(step(`${tag}: ELA (zonas re-comprimidas)`, 'info', 'Solo aplica a JPG; esta imagen es ' + fo.format.toUpperCase()));
    const fecha = fo.soft.filter((m) => /fecha/i.test(m));
    steps.push(step(`${tag}: fecha en metadatos`, fecha.length ? 'warn' : fo.info.dateTaken ? 'ok' : 'info', fecha.length ? fecha.join('; ') : fo.info.dateTaken ? `Tomada: ${new Date(fo.info.dateTaken).toLocaleString('es-MX')}` : 'La imagen no trae fecha (normal en capturas de celular)'));
    fo.hard.forEach((m) => hard.push(`${tag}: ${m}`)); fo.soft.forEach((m) => soft.push(`${tag}: ${m}`));

    // Duplicados (solo informa, no guarda nada)
    const exact = db.prepare(`SELECT si.submission_id, s.status FROM submission_images si JOIN submissions s ON s.id = si.submission_id JOIN events e ON e.id = s.event_id
      WHERE (si.sha256 = ? OR si.pixel_hash = ?) AND e.is_test = ? ORDER BY s.status = 'rejected' LIMIT 1`).get(fo.sha256, fo.pixelHash, T);
    if (images.some((im) => im.fo.pixelHash === fo.pixelHash)) { steps.push(step(`${tag}: duplicado exacto`, 'fail', 'Es la misma imagen que otra de este mismo envío')); hard.push(`${tag}: imagen repetida en el envío`); }
    else steps.push(step(`${tag}: duplicado exacto (archivo y píxeles)`, exact && exact.status !== 'rejected' ? 'fail' : 'ok', exact ? `Ya existe en el envío #${exact.submission_id} (${exact.status})` : 'No se había subido antes'));
    if (exact && exact.status !== 'rejected') hard.push(`${tag}: ya subida (#${exact.submission_id})`);
    const cands = db.prepare(`SELECT si.submission_id, si.signature FROM submission_images si JOIN submissions s ON s.id = si.submission_id JOIN events e ON e.id = s.event_id
      WHERE s.status != 'rejected' AND e.is_test = ? AND si.aspect BETWEEN ? AND ?`).all(T, fo.aspect - 0.04, fo.aspect + 0.04);
    let best = null;
    for (const c of cands) { const d = signatureDistance(fo.signature, c.signature); if (!best || d < best.d) best = { d, id: c.submission_id }; }
    steps.push(step(`${tag}: casi duplicado (re-guardada, redimensionada o editada)`, best && best.d < 4.5 && !(exact) ? 'fail' : best && best.d < 6 ? 'warn' : 'ok',
      best ? `Distancia más cercana: ${best.d.toFixed(2)} (envío #${best.id}). Rechazo < 4.5 · revisión < 6 · capturas distintas suelen dar > 10` : 'No hay capturas parecidas guardadas'));
    if (best && best.d < 4.5 && !exact) hard.push(`${tag}: casi idéntica al envío #${best.id}`);

    const ta = Date.now();
    let an;
    try { an = await analyzeScreenshot(f.buffer); } catch (e) { steps.push(step(`${tag}: lectura (OCR)`, 'fail', 'No se pudo analizar: ' + e.message)); hard.push(`${tag}: no se pudo analizar`); continue; }
    const tOcr = Date.now() - ta;
    steps.push(step(`${tag}: ventana "Resultado del combate"`, an.titleOk ? 'ok' : 'warn', an.titleOk ? 'Reconocida' : 'No se leyó el título; ¿está recortada?'));
    steps.push(step(`${tag}: Victoria / Derrota`, an.result ? 'ok' : 'fail', an.result ? `Leído: ${an.result.toUpperCase()}` : 'No se lee ninguna de las dos palabras'));
    steps.push(step(`${tag}: duración y turnos`, an.duration ? 'ok' : 'warn', an.duration ? `${an.duration} · ${an.turns ?? '?'} turnos` : 'No se leyó la duración'));
    steps.push(step(`${tag}: secciones Ganadores/Perdedores`, an.bands.length ? 'ok' : 'warn', an.bands.length ? an.bands.map((b) => (b.type === 'winners' ? 'Ganadores' : b.type === 'losers' ? 'Perdedores' : '¿?')).join(' + ') : 'No se vio ninguna franja; se deducirá con las otras partes'));
    steps.push(step(`${tag}: participantes leídos`, an.rows.length ? (an.warnings.length ? 'warn' : 'ok') : 'fail', `${an.rows.length} filas${an.warnings.length ? ' · ' + an.warnings.join('; ') : ''}`, { rows: an.rows }));
    if (!an.result) hard.push(`${tag}: sin Victoria/Derrota`);
    images.push({ fo, an, annotated: await annotate(f.buffer, an), timings: { forense_ms: tForensic, ocr_ms: tOcr } });
    parts.push(an);
  }

  let fight = null, points = null, verdict = 'rejected';
  if (parts.length) {
    fight = mergeParts(parts);
    steps.push(step('Unión de las partes del combate', fight.errors.some((e) => /mismo combate|ambos bandos/.test(e)) ? 'fail' : 'ok',
      parts.length > 1 ? `${parts.length} partes con misma duración/turnos/resultado` : 'Una sola captura'));
    const incoh = fight.errors.filter((e) => /Inconsistencia|más de un/.test(e));
    steps.push(step('Coherencia: resultado vs. bando de quien tomó la captura', incoh.length ? 'fail' : fight.selfName ? 'ok' : 'warn',
      incoh.length ? incoh.join('; ') : fight.selfName ? `"${fight.selfName}" está en el bando correcto` : 'No se detectó la flecha verde (personaje propio)'));
    steps.push(step('Ambos bandos visibles', fight.allies.length && fight.enemies.length ? 'ok' : 'fail', `Tu bando: ${fight.allies.length} · Bando enemigo: ${fight.enemies.length}`));
    const same = db.prepare(`SELECT id FROM submissions WHERE fingerprint = ? AND status != 'rejected' AND event_id IN (SELECT id FROM events WHERE is_test = ?) LIMIT 1`).get(fight.fingerprint, T);
    steps.push(step('Mismo combate ya registrado (aunque lo haya subido otro)', same ? 'fail' : 'ok', same ? `Sí: envío #${same.id}` : 'No'));
    if (same) hard.push(`combate ya registrado (#${same.id})`);
    steps.push(step('Tipo de combate detectado', 'info', fight.typeLabel));
    steps.push(step('Enemigos eliminados', 'info', `${fight.enemiesKilled} de ${fight.enemyPlayers}`));
    hard.push(...fight.errors); soft.push(...fight.flags);
    if (ev) {
      const isFocus = !!(allianceId && ev.focus_alliance_id && Number(allianceId) === ev.focus_alliance_id);
      points = computePoints(fight, scoringOf(ev), isFocus);
      steps.push(step(`Puntos con las reglas de "${ev.name}"`, 'info', `${points.points} pts — ${points.breakdown.join(' · ')}${isFocus ? ' (alianza focus)' : ''}`));
    } else steps.push(step('Puntos', 'info', 'Elige un evento para calcular los puntos con sus reglas'));
  }
  const H = [...new Set(hard)], S = [...new Set(soft)];
  verdict = H.length ? 'rejected' : S.length || (ev && !ev.auto_approve) ? 'pending_review' : 'approved';
  return {
    verdict, errors: H, flags: S, steps, fight, points,
    note: 'Prueba en seco: no se guardó nada. Al subirlo de verdad también se valida que el personaje con la flecha sea de quien sube.',
    images: images.map((im) => ({ annotated: im.annotated, timings: im.timings, width: im.fo.width, height: im.fo.height, sha256: im.fo.sha256, info: im.fo.info })),
    total_ms: Date.now() - t0,
  };
}

/* ---------------------- Salud del sistema ---------------------- */
function run(cmd, args, input) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const to = setTimeout(() => p.kill('SIGKILL'), 15000);
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(to); resolve({ code: -1, out, err: e.message }); });
    p.on('close', (code) => { clearTimeout(to); resolve({ code, out, err }); });
    if (input) p.stdin.end(input); else p.stdin.end();
  });
}

async function healthChecks() {
  const checks = [];
  const add = async (name, fn) => {
    const t = Date.now();
    try { const r = await fn(); checks.push({ name, status: r.status || 'ok', detail: r.detail, ms: Date.now() - t }); }
    catch (e) { checks.push({ name, status: 'fail', detail: e.message, ms: Date.now() - t }); }
  };
  await add('Base de datos (lectura, escritura e integridad)', async () => {
    const ok = db.prepare('PRAGMA quick_check').get();
    db.prepare("INSERT INTO settings(key, value) VALUES ('healthcheck', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(Date.now()));
    const size = fs.statSync(cfg.DB_PATH).size;
    return { status: Object.values(ok)[0] === 'ok' ? 'ok' : 'fail', detail: `quick_check: ${Object.values(ok)[0]} · tamaño ${(size / 1048576).toFixed(2)} MB` };
  });
  await add('Carpetas de datos escribibles', async () => {
    for (const d of [cfg.UPLOAD_DIR, cfg.MEDIA_DIR, cfg.BACKUP_DIR]) { const f = path.join(d, `.w${Date.now()}`); fs.writeFileSync(f, 'x'); fs.unlinkSync(f); }
    return { detail: 'uploads, media y backups OK' };
  });
  await add('Espacio en disco', async () => {
    const st = fs.statfsSync ? fs.statfsSync(cfg.DATA_DIR) : null;
    if (!st) return { status: 'info', detail: 'No disponible en esta versión de Node' };
    const free = (st.bavail * st.bsize) / 1073741824;
    return { status: free < 2 ? 'warn' : 'ok', detail: `${free.toFixed(1)} GB libres` };
  });
  await add('Tesseract OCR instalado (español e inglés)', async () => {
    const v = await run(process.env.TESSERACT_BIN || 'tesseract', ['--version']);
    const l = await run(process.env.TESSERACT_BIN || 'tesseract', ['--list-langs']);
    const langs = (l.out + l.err).split('\n').map((x) => x.trim());
    const ok = v.code === 0 && langs.includes('spa') && langs.includes('eng');
    return { status: ok ? 'ok' : 'fail', detail: ok ? (v.out + v.err).split('\n')[0] + ' · spa, eng' : 'Falta tesseract o los idiomas: sudo apt-get install tesseract-ocr tesseract-ocr-spa tesseract-ocr-eng' };
  });
  await add('OCR de prueba ("Victoria" y "Derrota")', async () => {
    const res = [];
    for (const word of ['Victoria', 'Derrota']) {
      const png = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="420" height="90"><rect width="100%" height="100%" fill="#2a2b27"/><text x="20" y="60" font-size="44" font-family="DejaVu Sans, Arial" fill="#ececec">${word}</text></svg>`)).png().toBuffer();
      const big = await sharp(png).flatten({ background: '#2a2b27' }).resize({ width: 840 }).grayscale().negate({ alpha: false }).png().toBuffer();
      res.push(await ocrLine(big));
    }
    const ok = /victoria/i.test(res[0]) && /derrota/i.test(res[1]);
    return { status: ok ? 'ok' : 'fail', detail: `Leyó: "${res.join('", "')}"` };
  });
  await add('Procesador de imágenes (sharp)', async () => ({ detail: `libvips ${sharp.versions.vips} · formatos: jpeg, png, webp` }));
  await add('Historial inalterado (cadena SHA-256)', async () => { const r = verifyChain(); return { status: r.ok ? 'ok' : 'fail', detail: r.ok ? `${r.checked} registros íntegros` : `ALTERADO en el registro #${r.brokenAt}` }; });
  await add('Protección del historial (triggers)', async () => {
    try { db.prepare('UPDATE audit_log SET action = action WHERE id = -1').run(); } catch (e) { return { detail: 'UPDATE/DELETE bloqueados' }; }
    const t = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'audit_no_%'").get().c;
    return { status: t === 2 ? 'ok' : 'fail', detail: `${t}/2 triggers activos` };
  });
  await add('Configuración de seguridad', async () => {
    const issues = [];
    if (!cfg.FRONTEND_ORIGINS.length) issues.push('FRONTEND_ORIGINS vacío');
    if (!cfg.REQUIRE_ADMIN_2FA) issues.push('2FA de admins desactivada');
    const admins = db.prepare("SELECT username FROM users WHERE role IN ('admin','superadmin') AND status = 'active' AND totp_enabled = 0").all();
    if (admins.length) issues.push(`admins sin 2FA: ${admins.map((a) => a.username).join(', ')}`);
    return { status: issues.length ? 'warn' : 'ok', detail: issues.length ? issues.join(' · ') : `Frontend permitido: ${cfg.FRONTEND_ORIGINS.join(', ')} · 2FA obligatoria` };
  });
  await add('Catálogo para drafts', async () => {
    const c = db.prepare('SELECT COUNT(*) c FROM classes WHERE active = 1').get().c;
    const m = db.prepare('SELECT COUNT(*) c FROM maps WHERE active = 1').get().c;
    const preset = db.prepare("SELECT value FROM settings WHERE key = 'default_draft_preset'").get().value;
    const seq = drafts.parsePreset(preset);
    const needMaps = seq.filter((s) => s.pool === 'map').length;
    return { status: m < needMaps + 1 && needMaps ? 'warn' : 'ok', detail: `${c} clases · ${m} mapas activos${m < needMaps + 1 && needMaps ? ` (la secuencia usa ${needMaps} pasos de mapa: agrega más mapas)` : ''} · secuencia de ${seq.length} pasos` };
  });
  await add('Respaldos', async () => {
    const files = fs.readdirSync(cfg.BACKUP_DIR).filter((f) => /^lyt-.*\.db$/.test(f)).sort();
    if (!files.length) return { status: 'warn', detail: 'Aún no hay respaldos (el automático corre a las 03:30). Usa "Probar respaldo".' };
    const last = fs.statSync(path.join(cfg.BACKUP_DIR, files[files.length - 1])).mtimeMs;
    const h = (Date.now() - last) / 3600e3;
    return { status: h > 30 ? 'warn' : 'ok', detail: `${files.length} respaldos · último hace ${h.toFixed(1)} h` };
  });
  await add('Aviso a Discord', async () => ({ status: cfg.DISCORD_WEBHOOK_URL ? 'ok' : 'info', detail: cfg.DISCORD_WEBHOOK_URL ? 'Webhook configurado' : 'No configurado (opcional)' }));
  await add('Servidor', async () => ({ status: 'info', detail: `Node ${process.version} · encendido hace ${(process.uptime() / 3600).toFixed(1)} h · memoria ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB · carga ${os.loadavg()[0].toFixed(2)}` }));
  await add('Actividad', async () => {
    const q = (sql) => db.prepare(sql).get().c;
    return { status: 'info', detail: `${q("SELECT COUNT(*) c FROM users WHERE status='active'")} miembros activos · ${q('SELECT COUNT(*) c FROM sessions WHERE expires_at > ' + Date.now())} sesiones abiertas · ${q("SELECT COUNT(*) c FROM submissions WHERE status='pending_review'")} capturas en revisión` };
  });
  return checks;
}

/* ---------------------- Entorno de prueba ---------------------- */
const TEST_TEAMS = [['[PRUEBA] Equipo Rojo', '#e8673f'], ['[PRUEBA] Equipo Azul', '#4ea3ff'], ['[PRUEBA] Equipo Verde', '#a6d64b'], ['[PRUEBA] Equipo Dorado', '#e8b52a']];

function sandboxStatus() {
  const teams = db.prepare('SELECT id, name, color FROM teams WHERE is_test = 1 ORDER BY id').all();
  const events = db.prepare('SELECT id, name, kind FROM events WHERE is_test = 1 ORDER BY id').all();
  const subs = db.prepare('SELECT COUNT(*) c FROM submissions WHERE event_id IN (SELECT id FROM events WHERE is_test = 1)').get().c;
  const dr = db.prepare("SELECT id, code, status FROM drafts WHERE is_test = 1 ORDER BY id DESC LIMIT 5").all();
  return { active: events.length > 0, teams, events, submissions: subs, drafts: dr };
}

function createSandbox(userId) {
  const now = Date.now();
  db.transaction(() => {
    const ids = [];
    for (const [n, c] of TEST_TEAMS) {
      const ex = db.prepare('SELECT id FROM teams WHERE name = ?').get(n);
      ids.push(ex ? ex.id : db.prepare('INSERT INTO teams(name, color, motto, is_test, created_at) VALUES (?,?,?,1,?)').run(n, c, 'Equipo de pruebas', now).lastInsertRowid);
    }
    if (!db.prepare("SELECT 1 FROM events WHERE is_test = 1 AND kind = 'pvp_puntos'").get()) {
      const focus = db.prepare('SELECT id FROM alliances WHERE active = 1 ORDER BY id LIMIT 1').get();
      const e = db.prepare(`INSERT INTO events(name, kind, description, rules, prizes, start_at, end_at, scoring, restrictions, focus_alliance_id, auto_approve, published, is_test, created_by, created_at, updated_at)
        VALUES ('[PRUEBA] Guerra de prueba', 'pvp_puntos', 'Evento de pruebas: solo lo ven los superadmins. Nada de aquí cuenta para la alianza.', 'Mismas reglas que un evento real.', '', ?, ?, ?, '{}', ?, 1, 1, 1, ?, ?, ?)`)
        .run(now - 3600e3, now + 30 * 864e5, db.prepare("SELECT value FROM settings WHERE key='default_scoring'").get().value, focus ? focus.id : null, userId, now, now).lastInsertRowid;
      ids.forEach((t, i) => db.prepare('INSERT INTO event_teams(event_id, team_id, seed) VALUES (?,?,?)').run(e, t, i + 1));
    }
    if (!db.prepare("SELECT 1 FROM events WHERE is_test = 1 AND kind = 'torneo'").get()) {
      const classes = db.prepare('SELECT id FROM classes WHERE active = 1 ORDER BY id LIMIT 2').all().map((x) => x.id);
      const e = db.prepare(`INSERT INTO events(name, kind, description, rules, prizes, start_at, end_at, scoring, restrictions, auto_approve, published, is_test, created_by, created_at, updated_at)
        VALUES ('[PRUEBA] Torneo de prueba', 'torneo', 'Torneo de pruebas con bracket y drafts.', 'Bo3.', '', ?, ?, ?, ?, 0, 1, 1, ?, ?, ?)`)
        .run(now - 3600e3, now + 30 * 864e5, db.prepare("SELECT value FROM settings WHERE key='default_scoring'").get().value,
          JSON.stringify({ banned_classes: classes, allowed_maps: [], team_size: 3, max_same_class: 1, notes: 'Restricciones de ejemplo' }), userId, now, now).lastInsertRowid;
      ids.forEach((t, i) => db.prepare('INSERT INTO event_teams(event_id, team_id, seed) VALUES (?,?,?)').run(e, t, i + 1));
      // bracket de 4: 1v4, 2v3 y final
      db.prepare("INSERT INTO matches(event_id,stage,round,slot,team_a,team_b,created_at) VALUES (?, 'playoffs', 1, 1, ?, ?, ?)").run(e, ids[0], ids[3], now);
      db.prepare("INSERT INTO matches(event_id,stage,round,slot,team_a,team_b,created_at) VALUES (?, 'playoffs', 1, 2, ?, ?, ?)").run(e, ids[1], ids[2], now);
      db.prepare("INSERT INTO matches(event_id,stage,round,slot,created_at) VALUES (?, 'playoffs', 2, 1, ?)").run(e, now);
    }
  })();
  return sandboxStatus();
}

function purgeSandbox() {
  const evIds = db.prepare('SELECT id FROM events WHERE is_test = 1').all().map((x) => x.id);
  const teamIds = db.prepare('SELECT id FROM teams WHERE is_test = 1').all().map((x) => x.id);
  let files = 0;
  db.transaction(() => {
    for (const e of evIds) {
      for (const im of db.prepare('SELECT si.file FROM submission_images si JOIN submissions s ON s.id = si.submission_id WHERE s.event_id = ?').all(e)) {
        try { fs.unlinkSync(path.resolve(cfg.UPLOAD_DIR, im.file)); files++; } catch (x) { /* */ }
      }
      db.prepare('DELETE FROM submission_images WHERE submission_id IN (SELECT id FROM submissions WHERE event_id = ?)').run(e);
      db.prepare('DELETE FROM submissions WHERE event_id = ?').run(e);
      db.prepare('DELETE FROM adjustments WHERE event_id = ?').run(e);
      db.prepare('DELETE FROM drafts WHERE event_id = ?').run(e);
      db.prepare('DELETE FROM matches WHERE event_id = ?').run(e);
      db.prepare('DELETE FROM event_teams WHERE event_id = ?').run(e);
      db.prepare('DELETE FROM events WHERE id = ?').run(e);
    }
    db.prepare('DELETE FROM drafts WHERE is_test = 1').run();
    for (const t of teamIds) {
      db.prepare('DELETE FROM drafts WHERE team_a = ? OR team_b = ?').run(t, t);
      for (const c of ['team_a', 'team_b', 'winner']) db.prepare(`UPDATE matches SET ${c} = NULL WHERE ${c} = ?`).run(t);
      db.prepare('UPDATE teams SET captain_id = captain_id WHERE id = ?').run(t);
      db.prepare('UPDATE users SET team_id = NULL WHERE team_id = ?').run(t);
      db.prepare('DELETE FROM event_teams WHERE team_id = ?').run(t);
      db.prepare('DELETE FROM teams WHERE id = ?').run(t);
    }
  })();
  return { events: evIds.length, teams: teamIds.length, files };
}

module.exports = { labAnalyze, healthChecks, createSandbox, purgeSandbox, sandboxStatus, annotate };
