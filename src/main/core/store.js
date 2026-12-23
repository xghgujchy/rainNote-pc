'use strict';
/**
 * 本地数据存储：笔记库 / 便签 / 笔记本 / 设置
 * 数据落在 app.getPath('userData') 下，原子写入 + 备份
 */
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'library.json');
    this.backupFile = path.join(dir, 'library.bak.json');
    this.data = this.load();
  }
  load() {
    const empty = { version: 1, notes: [], notebooks: [], settings: {}, updatedAt: 0 };
    for (const f of [this.file, this.backupFile]) {
      try {
        if (fs.existsSync(f)) {
          const d = JSON.parse(fs.readFileSync(f, 'utf8'));
          if (d && Array.isArray(d.notes)) return { ...empty, ...d };
        }
      } catch (e) { /* 尝试备份 */ }
    }
    return empty;
  }
  save() {
    this.data.updatedAt = Date.now();
    const json = JSON.stringify(this.data);
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, json, 'utf8');
    try { if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.backupFile); } catch (e) { /* ignore */ }
    fs.renameSync(tmp, this.file);
    return true;
  }
  get(key, def) {
    if (key === 'notes') return this.data.notes;
    if (key === 'notebooks') return this.data.notebooks;
    if (key === 'settings') return this.data.settings;
    return def;
  }
  setNotes(notes) { this.data.notes = notes || []; this.save(); }
  addNote(note) {
    this.data.notes.unshift(note);
    this.save();
    return note;
  }
  updateNote(id, patch) {
    const i = this.data.notes.findIndex(n => n.id === id);
    if (i < 0) return null;
    this.data.notes[i] = { ...this.data.notes[i], ...patch, updatedAt: Date.now() };
    this.save();
    return this.data.notes[i];
  }
  deleteNote(id) {
    const i = this.data.notes.findIndex(n => n.id === id);
    if (i < 0) return false;
    this.data.notes.splice(i, 1);
    this.save();
    return true;
  }
  getNote(id) { return this.data.notes.find(n => n.id === id) || null; }
  setNotebooks(list) { this.data.notebooks = list || []; this.save(); }
  getSettings() { return this.data.settings || {}; }
  setSettings(s) { this.data.settings = { ...this.data.settings, ...s }; this.save(); }
}

module.exports = { Store };
