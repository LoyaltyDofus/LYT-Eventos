'use strict';
const { verifyChain } = require('../audit');
const r = verifyChain();
console.log(r.ok ? `✔ Historial íntegro (${r.checked} registros)` : `✘ Historial ALTERADO en el registro #${r.brokenAt}`);
process.exit(r.ok ? 0 : 2);
