console.log('require:', typeof require, 'process.type:', process.type, 'versions:', process.versions.electron);
try { const e = require('electron'); console.log('electron export type:', typeof e, e && Object.keys(e).slice(0, 8)); } catch (err) { console.log('ERR', err.message.slice(0, 200)); }
