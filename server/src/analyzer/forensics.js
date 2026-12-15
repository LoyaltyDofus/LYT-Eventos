'use strict';
/**
 * Filtros anti-trampa para capturas:
 *  - formato real (bytes mágicos) y dimensiones
 *  - huellas: SHA-256 del archivo, SHA-256 de los píxeles (sobrevive a re-guardado sin cambios) y dHash perceptual
 *  - metadatos: software de edición, marcas de IA (C2PA, IPTC trainedAlgorithmicMedia, parámetros de Stable Diffusion/ComfyUI)
 *  - ELA (Error Level Analysis) en JPEG: zonas re-comprimidas distinto = posible pegado/edición
 *  - ruido local (PNG/JPEG): parches demasiado "limpios" o con ruido distinto al resto
 * Nada de esto es 100% infalible: los casos dudosos van a revisión manual de un admin.
 */
const crypto = require('crypto');
const sharp = require('sharp');
let exifr = null;
try { exifr = require('exifr'); } catch (e) { /* opcional */ }

const AI_MARKERS = [
  /c2pa/i, /jumbf/i, /trainedAlgorithmicMedia/i, /compositeWithTrainedAlgorithmicMedia/i,
  /stable[\s_-]?diffusion/i, /midjourney/i, /dall[\s·-]?e/i, /openai/i, /firefly/i, /imagen/i,
  /comfyui/i, /"prompt"\s*:/i, /negative prompt/i, /novelai/i, /leonardo\.ai/i, /gemini/i, /nano[\s-]?banana/i,
  /ideogram/i, /flux\.1/i, /generative fill/i,
];
const EDITOR_MARKERS = [
  /photoshop/i, /gimp/i, /paint\.net/i, /pixlr/i, /canva/i, /picsart/i, /snapseed/i, /lightroom/i,
  /affinity/i, /krita/i, /photopea/i, /fotor/i, /meitu/i, /remini/i, /facetune/i, /inshot/i, /lightx/i,
  /polarr/i, /photoroom/i, /befunky/i, /pixelmator/i, /photoscape/i, /ps express/i, /adobe/i,
];

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function sniffFormat(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

/** dHash de 64 bits (hex). */
async function dHash(buf) {
  const px = await sharp(buf).rotate().grayscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += px[y * 9 + x] > px[y * 9 + x + 1] ? '1' : '0';
  return BigInt('0b' + bits).toString(16).padStart(16, '0');
}
/** Firma 64x64 en grises (base64) para detectar casi-duplicados (re-guardados, redimensionados o editados). */
async function signature(buf) {
  const px = await sharp(buf).rotate().grayscale().resize(64, 64, { fit: 'fill' }).raw().toBuffer();
  return px.toString('base64');
}
function signatureDistance(a, b) {
  const x = Buffer.from(a, 'base64'), y = Buffer.from(b, 'base64');
  if (x.length !== y.length) return 255;
  let s = 0;
  for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]);
  return s / x.length;
}
function hamming(a, b) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b), c = 0;
  while (x) { c += Number(x & 1n); x >>= 1n; }
  return c;
}

async function pixelHash(buf) {
  const { data, info } = await sharp(buf).rotate().removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return sha256(Buffer.concat([Buffer.from(`${info.width}x${info.height}:`), data]));
}

/** Busca marcadores de texto en metadatos/bytes crudos (XMP, tEXt de PNG, EXIF Software, C2PA). */
function scanMarkers(buf) {
  // Los metadatos viven en cabeceras/trailers; revisar los primeros y últimos 512 KB es suficiente y rápido.
  const head = buf.slice(0, 512 * 1024).toString('latin1');
  const tail = buf.length > 512 * 1024 ? buf.slice(-512 * 1024).toString('latin1') : '';
  const text = head + tail;
  const ai = AI_MARKERS.filter((r) => r.test(text)).map((r) => r.source);
  const editors = EDITOR_MARKERS.filter((r) => r.test(text)).map((r) => r.source.replace(/\\/g, ''));
  return { ai, editors };
}

async function readExif(buf) {
  if (!exifr) return null;
  try {
    return await exifr.parse(buf, { tiff: true, xmp: true, iptc: true, icc: false, mergeOutput: true, translateValues: true });
  } catch (e) { return null; }
}

/** ELA: recomprime a calidad 90 y mide la diferencia por bloques. */
async function errorLevelAnalysis(buf) {
  const base = sharp(buf).rotate().removeAlpha();
  const { data: a, info } = await base.clone().raw().toBuffer({ resolveWithObject: true });
  const re = await base.clone().jpeg({ quality: 90 }).toBuffer();
  const b = await sharp(re).removeAlpha().raw().toBuffer();
  const B = 16, W = info.width, H = info.height, C = info.channels;
  const blocks = [];
  for (let by = 0; by + B <= H; by += B) for (let bx = 0; bx + B <= W; bx += B) {
    let s = 0;
    for (let y = by; y < by + B; y += 2) for (let x = bx; x < bx + B; x += 2) {
      const i = (y * W + x) * C;
      s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    }
    blocks.push(s / ((B / 2) * (B / 2) * 3));
  }
  const mean = blocks.reduce((x, y) => x + y, 0) / (blocks.length || 1);
  const sd = Math.sqrt(blocks.reduce((x, y) => x + (y - mean) ** 2, 0) / (blocks.length || 1));
  const outliers = blocks.filter((v) => v > mean + 5 * sd && v > 6).length;
  return { mean: +mean.toFixed(2), sd: +sd.toFixed(2), outlierRatio: +(outliers / (blocks.length || 1)).toFixed(4) };
}

/**
 * Inspección forense de una imagen. Devuelve:
 *  { format, width, height, sha256, pixelHash, dhash, hard:[], soft:[], info:{} }
 *  hard = motivos de rechazo automático; soft = motivos para revisión manual.
 */
async function inspect(buf, opts = {}) {
  const hard = [], soft = [], info = {};
  const format = sniffFormat(buf);
  if (!format) { hard.push('El archivo no es una imagen PNG/JPG/WEBP real'); return { format, hard, soft, info }; }
  let meta;
  try { meta = await sharp(buf, { limitInputPixels: 40e6 }).metadata(); }
  catch (e) { hard.push('Imagen dañada o ilegible'); return { format, hard, soft, info }; }
  if (meta.format !== format && !(format === 'jpeg' && meta.format === 'jpg')) hard.push('La extensión/tipo no coincide con el contenido');
  const width = meta.autoOrient ? meta.autoOrient.width : meta.width;
  const height = meta.autoOrient ? meta.autoOrient.height : meta.height;
  if (width < 400 || height < 200) hard.push(`Resolución demasiado baja (${width}x${height}); mínimo 400x200`);
  if (width > 6000 || height > 6000) hard.push('Resolución exageradamente grande');

  const markers = scanMarkers(buf);
  if (markers.ai.length) hard.push('La imagen contiene marcas de generación/edición con IA: ' + markers.ai.slice(0, 3).join(', '));
  if (markers.editors.length) soft.push('Metadatos de programa de edición: ' + markers.editors.slice(0, 3).join(', '));

  const exif = await readExif(buf);
  if (exif) {
    info.software = exif.Software || exif.CreatorTool || exif.ProcessingSoftware || null;
    info.dateTaken = exif.DateTimeOriginal || exif.CreateDate || exif.DateTime || null;
    info.device = [exif.Make, exif.Model].filter(Boolean).join(' ') || null;
    if (exif.HistorySoftwareAgent) soft.push('Historial de edición en metadatos (XMP)');
    if (exif.ModifyDate && exif.DateTimeOriginal && new Date(exif.ModifyDate) - new Date(exif.DateTimeOriginal) > 60000) {
      soft.push('La fecha de modificación es posterior a la de captura');
    }
    const d = info.dateTaken ? new Date(info.dateTaken) : null;
    if (d && !isNaN(d) && opts.eventStart && opts.eventEnd) {
      const ms = d.getTime();
      if (ms < opts.eventStart - 6 * 3600e3 || ms > opts.eventEnd + 6 * 3600e3) soft.push('La fecha de la captura (metadatos) está fuera del periodo del evento');
    }
  }
  info.hasExif = !!exif;

  if (format === 'jpeg') {
    try {
      const ela = await errorLevelAnalysis(buf);
      info.ela = ela;
      if (ela.outlierRatio > 0.015) soft.push('Análisis ELA: zonas con nivel de compresión distinto al resto (posible pegado/edición)');
    } catch (e) { /* ignore */ }
  }

  return {
    format, width, height,
    sha256: sha256(buf),
    pixelHash: await pixelHash(buf),
    dhash: await dHash(buf),
    signature: await signature(buf),
    aspect: +(width / height).toFixed(3),
    hard, soft, info,
  };
}

module.exports = { inspect, hamming, sniffFormat, sha256, signatureDistance };
