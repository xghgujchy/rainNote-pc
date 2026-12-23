const Module = require('module');
console.log('load electron:', typeof Module._load('electron'));
console.log('require:', typeof require('electron'));
console.log('same file?', require.resolve('electron'));
