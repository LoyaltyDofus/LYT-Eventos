'use strict';
/**
 * Lector de la ventana "Resultado del combate" de Dofus Touch.
 * Extrae: resultado (Victoria/Derrota), duración, turnos, filas (nombre, nivel, sección,
 * muerto/calavera, flecha de "personaje propio"), prisma/recaudadores.
 */
const sharp = require('sharp');
const { ocrWords, ocrLine } = require('./ocr');

const BAND_RGB = [95, 106, 86]; // franja verde-gris de "Ganadores"/"Perdedores"

function norm(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

async function loadRaw(buffer) {
  const img = sharp(buffer, { failOn: 'error', limitInputPixels: 40e6 }).rotate();
  const { data, info } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, W: info.width, H: info.height, C: info.channels };
}

function px(raw, x, y) {
  const i = (Math.round(y) * raw.W + Math.round(x)) * raw.C;
  return [raw.data[i], raw.data[i + 1], raw.data[i + 2]];
}

/** Detecta franjas de sección por color. */
function findBands(raw) {
  const { W, H } = raw;
  const x0 = Math.floor(W * 0.25), x1 = Math.floor(W * 0.95);
  const step = Math.max(1, Math.floor((x1 - x0) / 120));
  const isBand = [];
  for (let y = 0; y < H; y++) {
    let hit = 0, n = 0;
    for (let x = x0; x < x1; x += step) {
      const [r, g, b] = px(raw, x, y);
      n++;
      if (Math.abs(r - BAND_RGB[0]) < 22 && Math.abs(g - BAND_RGB[1]) < 22 && Math.abs(b - BAND_RGB[2]) < 22) hit++;
    }
    isBand.push(hit / n > 0.6);
  }
  const bands = [];
  let start = -1;
  for (let y = 0; y <= H; y++) {
    if (y < H && isBand[y]) { if (start < 0) start = y; }
    else if (start >= 0) {
      if (y - start >= Math.max(10, H * 0.025)) bands.push({ y0: start, y1: y - 1 });
      start = -1;
    }
  }
  return bands;
}

/** Determina si una franja es Ganadores o Perdedores leyendo su texto (verde lima). */
async function classifyBand(buffer, raw, band) {
  const h = band.y1 - band.y0 + 1;
  const left = 0, width = Math.floor(raw.W * 0.6);
  try {
    const crop = await sharp(buffer).rotate().extract({ left, top: band.y0, width, height: h })
      .resize({ height: Math.max(60, h * 3) })
      .removeAlpha()
      // texto lima (G alto) -> negro sobre blanco
      .recomb([[0, 1, 0], [0, 1, 0], [0, 1, 0]])
      .threshold(160).negate().png().toBuffer();
    const t = norm(await ocrLine(crop));
    if (/gan|ador?es/.test(t) && !/perd/.test(t)) return 'winners';
    if (/perd|dedor/.test(t)) return 'losers';
  } catch (e) { /* ignore */ }
  // Respaldo: icono. Trofeo (marrón relleno) vs calavera; difícil — devolver desconocido
  return null;
}

/** Cuenta píxeles claros (calavera blanca/gris) en una región. */
function lightRatio(raw, x0, y0, x1, y1) {
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(raw.W - 1, Math.floor(x1)); y1 = Math.min(raw.H - 1, Math.floor(y1));
  let hit = 0, n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const [r, g, b] = px(raw, x, y);
    n++;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mn > 165 && mx - mn < 40) hit++;
  }
  return n ? hit / n : 0;
}

/** Busca iconos verdes a la derecha del nombre y diferencia flecha (1 componente) de "+persona" (2 componentes). */
function detectGreenIcon(raw, x0, y0, x1, y1) {
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(raw.W - 1, Math.floor(x1)); y1 = Math.min(raw.H - 1, Math.floor(y1));
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (w <= 0 || h <= 0) return { kind: 'none' };
  const mask = new Uint8Array(w * h);
  let count = 0, minX = w, maxX = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = px(raw, x0 + x, y0 + y);
    if (g > 150 && r > 110 && r < 230 && b < 110 && g - b > 90) { mask[y * w + x] = 1; count++; if (x < minX) minX = x; if (x > maxX) maxX = x; }
  }
  if (count < 12) return { kind: 'none' };
  // Componentes conexos (8-vecinos) dentro de la primera agrupación horizontal
  const lab = new Int32Array(w * h);
  const sizes = [];
  let next = 1;
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || lab[i]) continue;
    let size = 0;
    lab[i] = next; stack.push(i);
    while (stack.length) {
      const k = stack.pop(); size++;
      const kx = k % w, ky = (k / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = kx + dx, ny = ky + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (mask[j] && !lab[j]) { lab[j] = next; stack.push(j); }
      }
    }
    sizes.push(size); next++;
  }
  const big = sizes.filter((s) => s >= Math.max(6, count * 0.08)).length;
  return { kind: big >= 2 ? 'add_friend' : 'arrow', components: big, minX: x0 + minX };
}

const NAME_RE = /^[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\-_.]*$/;

/** Analiza una imagen. Devuelve objeto con hallazgos y advertencias. */
async function analyzeScreenshot(buffer) {
  const warnings = [];
  const raw = await loadRaw(buffer);
  const scale = raw.W < 1400 ? 2 : 1;
  const ocrBuf = await sharp(buffer).rotate().removeAlpha()
    .resize({ width: Math.round(raw.W * scale) }).png().toBuffer();
  const words = await ocrWords(ocrBuf, scale, 11);

  // --- Encabezado
  const top = words.filter((w) => w.y < raw.H * 0.4);
  let result = null, resultBox = null;
  for (const w of top) {
    const t = norm(w.text);
    if (/^victori/.test(t)) { result = 'victoria'; resultBox = w; }
    else if (/^derrot/.test(t)) { result = 'derrota'; resultBox = w; }
  }
  const durWord = words.find((w) => /\d{2}:\d{2}:\d{2}/.test(w.text));
  const titleOk = top.some((w) => /resultado/i.test(w.text)) || top.some((w) => /combate/i.test(w.text));
  const fullText = words.map((w) => w.text).join(' ');
  const dur = fullText.match(/(\d{2}:\d{2}:\d{2})/);
  const turns = fullText.match(/\(?\s*(\d{1,3})\s*turn/i);
  const duration = dur ? dur[1] : null;
  const turnCount = turns ? parseInt(turns[1], 10) : null;
  const header = {
    nombre: words.find((w) => /^nombre$/i.test(w.text)),
    niv: words.find((w) => /^(niv|nv)\.?$/i.test(w.text)),
  };

  // --- Filas: anclas = números de nivel en la columna "Niv."
  const levelWords = words.filter((w) => /^\d{1,3}$/.test(w.text) && +w.text >= 1 && +w.text <= 200 && w.conf > 50);
  let nivX = header.niv ? header.niv.x + header.niv.w / 2 : null;
  if (nivX == null && levelWords.length) {
    // agrupar por x
    const xs = levelWords.map((w) => w.x + w.w / 2);
    const buckets = {};
    for (const x of xs) { const k = Math.round(x / 15); buckets[k] = (buckets[k] || 0) + 1; }
    const best = Object.entries(buckets).sort((a, b) => b[1] - a[1])[0];
    nivX = best ? +best[0] * 15 : null;
  }
  const rowsRaw = nivX == null ? [] : levelWords
    .filter((w) => Math.abs(w.x + w.w / 2 - nivX) < raw.W * 0.05 && w.y > raw.H * 0.12)
    .sort((a, b) => a.y - b.y);
  // deduplicar anclas muy cercanas
  const anchors = [];
  for (const w of rowsRaw) {
    const cy = w.y + w.h / 2;
    if (anchors.length && Math.abs(anchors[anchors.length - 1].cy - cy) < w.h) continue;
    anchors.push({ cy, level: +w.text, h: w.h, x: w.x });
  }
  const diffs = [];
  for (let i = 1; i < anchors.length; i++) diffs.push(anchors[i].cy - anchors[i - 1].cy);
  const bands = findBands(raw);
  let pitch = median(diffs.filter((d) => d > 0));
  if (!pitch || pitch > raw.H * 0.3) pitch = bands.length ? (bands[0].y1 - bands[0].y0) * 0.85 : raw.H * 0.09;

  // --- Nombres por fila
  const isCand = (w) => w.conf > 30 && w.text.length >= 2 && NAME_RE.test(w.text) && /[A-Za-zÀ-ÿ]/.test(w.text);
  const lineTokens = (a) => words
    .filter((w) => Math.abs(w.y + w.h / 2 - a.cy) < a.h * 0.9 && w.x + w.w < a.x - 2)
    .sort((x, y) => x.x - y.x);
  // Columna de nombres: agrupación (cluster) de inicios de tokens con más filas distintas
  const starts = [];
  anchors.forEach((a, i) => { for (const w of lineTokens(a)) if (isCand(w) && w.conf > 60) starts.push({ x: w.x, i }); });
  let nameCol = raw.W * 0.13, bestCount = -1;
  for (const s0 of starts) {
    const members = starts.filter((s1) => Math.abs(s1.x - s0.x) < pitch * 0.3);
    const cnt = new Set(members.map((m) => m.i)).size;
    if (cnt > bestCount || (cnt === bestCount && s0.x > nameCol)) { bestCount = cnt; nameCol = median(members.map((m) => m.x)); }
  }
  const skullZone = [nameCol - pitch * 2.1, nameCol - pitch * 0.95];

  function buildName(tokens) {
    // quita tokens en zona de calavera/avatar de jugador y tokens que no son nombre
    let t = tokens.filter((w) => {
      const cx = w.x + w.w / 2;
      return cx > skullZone[1] && isCand(w) && !/^\+/.test(w.text);
    });
    if (!t.length) return null;
    // fusiona fragmentos pegados ("So" + "y-emma")
    const merged = [];
    for (const w of t) {
      const last = merged[merged.length - 1];
      if (last && w.x - (last.x + last.w) < Math.max(3, last.h * 0.25)) {
        last.text += w.text; last.w = w.x + w.w - last.x; last.conf = Math.min(last.conf, w.conf);
      } else merged.push({ ...w });
    }
    const first = merged[0], second = merged[1];
    if (/^prisma$/i.test(first.text)) return { name: 'Prisma de alianza', kind: 'prism', conf: first.conf, right: (merged[2] || second || first).x + (merged[2] || second || first).w, left: first.x };
    const noAvatar = first.x < nameCol - pitch * 0.4;
    if ((second && /^do(['’]|$)/i.test(second.text)) || (noAvatar && second && second.x - (first.x + first.w) < first.h)) {
      return { name: `${first.text} ${second.text.replace('’', "'")}`, kind: 'collector', conf: Math.min(first.conf, second.conf), right: second.x + second.w, left: first.x };
    }
    return { name: first.text.replace(/[.,]+$/, ''), kind: noAvatar ? 'npc' : 'player', conf: first.conf, right: first.x + first.w, left: first.x };
  }

  const rows = [];
  for (const a of anchors) {
    let best = buildName(lineTokens(a));
    // Segunda pasada: OCR ampliado de la fila
    if (!best || best.conf < 85) {
      try {
        const x0 = Math.max(0, Math.floor(skullZone[1]));
        const y0 = Math.max(0, Math.floor(a.cy - pitch * 0.33));
        const w = Math.max(10, Math.floor(nivX - raw.W * 0.03 - x0));
        const h = Math.min(raw.H - y0, Math.floor(pitch * 0.66));
        const crop = await sharp(buffer).rotate().removeAlpha().extract({ left: x0, top: y0, width: w, height: h })
          .resize({ width: w * 3 }).grayscale().negate().normalize().png().toBuffer();
        const ws = (await ocrWords(crop, 3, 7)).map((q) => ({ ...q, x: q.x + x0, y: q.y + y0 }));
        const alt = buildName(ws);
        if (alt && (!best || alt.conf > best.conf)) best = alt;
      } catch (e) { /* ignore */ }
    }
    if (!best) { warnings.push(`Fila sin nombre legible (nivel ${a.level})`); continue; }
    rows.push({ name: best.name, kind: best.kind, level: a.level, cy: a.cy, nameLeft: best.left, nameRight: best.right, textH: a.h, conf: Math.round(best.conf) });
  }
  if (rows.some((r) => r.conf < 60)) warnings.push('Hay nombres con baja confianza de lectura');

  // --- Calavera y flecha
  for (const r of rows) {
    const sx0 = nameCol - pitch * 2.0, sx1 = nameCol - pitch * 0.95;
    r.dead = lightRatio(raw, Math.max(0, sx0), r.cy - pitch * 0.3, Math.max(2, sx1), r.cy + pitch * 0.3) > 0.03;
    const icon = detectGreenIcon(raw, r.nameRight + 1, r.cy - r.textH * 1.2, Math.min(nivX - raw.W * 0.03, r.nameRight + r.textH * 4.5), r.cy + r.textH * 1.2);
    r.self = icon.kind === 'arrow';
    r.icon = icon.kind;
    r.iconX = icon.minX;
    r.skull = [Math.max(0, sx0), r.cy - pitch * 0.3, Math.max(2, sx1), r.cy + pitch * 0.3];
  }

  // --- Secciones
  for (const b of bands) b.type = await classifyBand(buffer, raw, b);
  // Inferencia por orden: si hay 2 franjas, la primera es Ganadores
  if (bands.length >= 2) { bands[0].type = bands[0].type || 'winners'; bands[1].type = bands[1].type || 'losers'; }
  if (bands.length === 1 && !bands[0].type) {
    const above = rows.some((r) => r.cy < bands[0].y0);
    if (above) bands[0].type = 'losers';
  }
  for (const r of rows) {
    const prev = [...bands].reverse().find((b) => b.y1 < r.cy);
    if (prev) r.section = prev.type;
    else {
      const nextB = bands.find((b) => b.y0 > r.cy);
      r.section = nextB && nextB.type === 'losers' ? 'winners' : null;
    }
  }
  const geom = {
    pitch, nivX,
    bands: bands.map((b) => ({ y0: b.y0, y1: b.y1, type: b.type })),
    result: resultBox ? { x: resultBox.x, y: resultBox.y, w: resultBox.w, h: resultBox.h } : null,
    duration: durWord ? { x: durWord.x, y: durWord.y, w: durWord.w, h: durWord.h } : null,
    rows: rows.map((r) => ({ name: r.name, cy: r.cy, h: r.textH, nameLeft: r.nameLeft, nameRight: r.nameRight, skull: r.skull, dead: r.dead, self: r.self, icon: r.icon, iconX: r.iconX, section: r.section, kind: r.kind })),
  };
  for (const r of rows) { delete r.nameLeft; delete r.nameRight; delete r.skull; delete r.iconX; }

  return {
    ok: !!result,
    titleOk,
    result,
    duration,
    turns: turnCount,
    width: raw.W, height: raw.H,
    bands: bands.map((b) => ({ type: b.type })),
    rows: rows.map((r) => ({ name: r.name, kind: r.kind, level: r.level, section: r.section, dead: r.dead, self: r.self, conf: r.conf })),
    warnings,
    geom,
  };
}

module.exports = { analyzeScreenshot, norm };
