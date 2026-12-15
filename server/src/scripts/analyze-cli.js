'use strict';
// Prueba el lector de capturas desde la terminal: npm run analyze -- parte1.png [parte2.png ...]
const fs = require('fs');
const { analyzeScreenshot } = require('../analyzer/screenshot');
const { mergeParts } = require('../analyzer/fight');
const { inspect } = require('../analyzer/forensics');

(async () => {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('Uso: npm run analyze -- captura1.png [captura2.png]'); process.exit(1); }
  const parts = [];
  for (const f of files) {
    const buf = fs.readFileSync(f);
    const fo = await inspect(buf);
    console.log(`\n# ${f}  forense: rechazo=${JSON.stringify(fo.hard)} revisión=${JSON.stringify(fo.soft)}`);
    const a = await analyzeScreenshot(buf);
    parts.push(a);
    for (const r of a.rows) console.log(`  [${r.section || '?'}] ${r.name} (${r.kind}, nv ${r.level})${r.dead ? ' ☠' : ''}${r.self ? ' ← propio' : ''}`);
  }
  const m = mergeParts(parts);
  console.log(`\nResultado: ${m.result} | ${m.typeLabel} | duración ${m.duration} (${m.turns} turnos) | propio: ${m.selfName}`);
  console.log(`Enemigos eliminados: ${m.enemiesKilled}/${m.enemyPlayers}`);
  if (m.errors.length) console.log('Errores:', m.errors);
  if (m.flags.length) console.log('Revisar:', m.flags);
})();
