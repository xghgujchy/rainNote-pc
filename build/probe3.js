const { createRequire } = require('module');
const req = createRequire(__filename);
try { const e = req('electron'); console.log('cr type', typeof e); } catch (err) { console.log('cr err', err.message.slice(0,150)); }
console.log('isPackaged?', typeof process.resourcesPath);
