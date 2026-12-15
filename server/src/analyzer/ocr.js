'use strict';
// OCR con el binario de Tesseract del sistema (apt install tesseract-ocr tesseract-ocr-spa).
// No se usa shell: los argumentos van por execFile/spawn y la imagen por stdin.
const { spawn } = require('child_process');

const TESSERACT_BIN = process.env.TESSERACT_BIN || 'tesseract';

function runTesseract(pngBuffer, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(TESSERACT_BIN, ['stdin', 'stdout', ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, OMP_THREAD_LIMIT: '1' },
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error('OCR timeout')); }, timeoutMs);
    proc.stdout.on('data', (d) => { out += d.toString('utf8'); if (out.length > 5e6) proc.kill('SIGKILL'); });
    proc.stderr.on('data', (d) => { err += d.toString('utf8'); });
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error('Tesseract falló: ' + err.slice(0, 200)));
      resolve(out);
    });
    proc.stdin.on('error', () => {});
    proc.stdin.end(pngBuffer);
  });
}

/** Devuelve palabras con caja: {text, conf, x, y, w, h} en coordenadas de la imagen escalada / scale */
async function ocrWords(pngBuffer, scale = 1, psm = 11) {
  const tsv = await runTesseract(pngBuffer, ['-l', 'spa+eng', '--psm', String(psm), 'tsv']);
  const words = [];
  for (const line of tsv.split('\n').slice(1)) {
    const c = line.split('\t');
    if (c.length < 12) continue;
    const text = (c[11] || '').trim();
    const conf = parseFloat(c[10]);
    if (!text || conf < 0) continue;
    words.push({
      text, conf,
      x: +c[6] / scale, y: +c[7] / scale, w: +c[8] / scale, h: +c[9] / scale,
    });
  }
  return words;
}

async function ocrLine(pngBuffer) {
  const txt = await runTesseract(pngBuffer, ['-l', 'spa+eng', '--psm', '7']);
  return txt.trim();
}

module.exports = { ocrWords, ocrLine, runTesseract };
