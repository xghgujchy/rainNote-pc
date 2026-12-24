'use strict';
/**
 * 本地数据存储：笔记库（笔记本 → 分区 → 页面）/ 设置
 * 数据落在 app.getPath('userData') 下，原子写入 + 备份
 *
 * 数据结构：
 *   notebooks: [{ id, name, createdAt, sections: [{ id, name, createdAt }] }]
 *   notes:     [{ id, title, content, format: 'md'|'html', notebookId, sectionId, createdAt, updatedAt, ... }]
 */
const fs = require('fs');
const path = require('path');

function makeId(prefix) {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

const DEFAULT_NOTEBOOK_NAME = '我的笔记本';
const DEFAULT_SECTION_NAME = '默认分区';

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'library.json');
    this.backupFile = path.join(dir, 'library.bak.json');
    this.data = this.load();
    this.migrate();
  }
  load() {
    const empty = { version: 2, notes: [], notebooks: [], settings: {}, updatedAt: 0 };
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

  /* ---------- 兼容旧版本数据：补齐 笔记本/分区/format 字段 ---------- */
  migrate() {
    let changed = false;
    if (!Array.isArray(this.data.notebooks)) { this.data.notebooks = []; changed = true; }

    // 规范化已有笔记本
    const nbs = [];
    for (const nb of this.data.notebooks) {
      if (!nb || typeof nb !== 'object') { changed = true; continue; }
      const sections = (Array.isArray(nb.sections) ? nb.sections : [])
        .filter(s => s && typeof s === 'object')
        .map(s => ({ id: s.id || makeId('sec'), name: s.name || '未命名分区', createdAt: s.createdAt || Date.now() }));
      const item = { id: nb.id || makeId('nb'), name: nb.name || '未命名笔记本', createdAt: nb.createdAt || Date.now(), sections };
      if (item.id !== nb.id || item.name !== nb.name || sections.length !== (Array.isArray(nb.sections) ? nb.sections.length : 0)) changed = true;
      nbs.push(item);
    }
    this.data.notebooks = nbs;

    // 没有任何笔记本时创建默认笔记本
    if (!this.data.notebooks.length) {
      this.data.notebooks.push({
        id: makeId('nb'), name: DEFAULT_NOTEBOOK_NAME, createdAt: Date.now(),
        sections: [{ id: makeId('sec'), name: DEFAULT_SECTION_NAME, createdAt: Date.now() }],
      });
      changed = true;
    }
    // 每个笔记本至少有一个分区
    for (const nb of this.data.notebooks) {
      if (!nb.sections.length) {
        nb.sections.push({ id: makeId('sec'), name: DEFAULT_SECTION_NAME, createdAt: Date.now() });
        changed = true;
      }
    }

    // 规范化笔记：format / notebookId / sectionId
    const first = this.data.notebooks[0];
    const validNb = new Map(this.data.notebooks.map(nb => [nb.id, nb]));
    for (const n of this.data.notes) {
      if (!n || typeof n !== 'object') continue;
      if (n.format !== 'html' && n.format !== 'md') { n.format = 'md'; changed = true; }
      const nb = validNb.get(n.notebookId);
      if (!nb) {
        n.notebookId = first.id;
        n.sectionId = first.sections[0].id;
        changed = true;
      } else if (!nb.sections.some(s => s.id === n.sectionId)) {
        n.sectionId = nb.sections[0].id;
        changed = true;
      }
    }
    this.data.version = 2;
    if (changed) { try { this.save(); } catch (e) { /* ignore */ } }
  }

  get(key, def) {
    if (key === 'notes') return this.data.notes;
    if (key === 'notebooks') return this.data.notebooks;
    if (key === 'settings') return this.data.settings;
    return def;
  }
  setNotes(notes) { this.data.notes = notes || []; this.save(); }
  addNote(note) {
    const nb = this.data.notebooks.find(x => x.id === note.notebookId) || this.data.notebooks[0];
    if (!note.notebookId || !nb.sections.some(s => s.id === note.sectionId)) {
      note.notebookId = nb.id;
      note.sectionId = (nb.sections.find(s => s.id === note.sectionId) || nb.sections[0]).id;
    }
    if (note.format !== 'html') note.format = 'md';
    this.data.notes.unshift(note);
    this.save();
    return note;
  }
  updateNote(id, patch) {
    const i = this.data.notes.findIndex(n => n.id === id);
    if (i < 0) return null;
    const next = { ...this.data.notes[i], ...patch, updatedAt: Date.now() };
    // 校验归属
    const nb = this.data.notebooks.find(x => x.id === next.notebookId);
    if (!nb || !nb.sections.some(s => s.id === next.sectionId)) {
      const d = this.data.notebooks[0];
      next.notebookId = d.id; next.sectionId = d.sections[0].id;
    }
    this.data.notes[i] = next;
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

  /* ---------- 笔记本 ---------- */
  getNotebooks() { return this.data.notebooks; }
  setNotebooks(list) {
    this.data.notebooks = Array.isArray(list) ? list : [];
    this.migrate();
    this.save();
  }
  addNotebook(name) {
    const nb = { id: makeId('nb'), name: (name || '').trim() || '未命名笔记本', createdAt: Date.now(), sections: [{ id: makeId('sec'), name: DEFAULT_SECTION_NAME, createdAt: Date.now() }] };
    this.data.notebooks.push(nb);
    this.save();
    return nb;
  }
  renameNotebook(id, name) {
    const nb = this.data.notebooks.find(x => x.id === id);
    if (!nb) return null;
    const n = (name || '').trim();
    if (!n) return null;
    nb.name = n;
    this.save();
    return nb;
  }
  deleteNotebook(id) {
    const idx = this.data.notebooks.findIndex(x => x.id === id);
    if (idx < 0) return false;
    this.data.notebooks.splice(idx, 1);
    // 被删笔记本下的页面转移到剩余的笔记本；若没有则重建默认笔记本
    let target = this.data.notebooks[0];
    if (!target) {
      target = { id: makeId('nb'), name: DEFAULT_NOTEBOOK_NAME, createdAt: Date.now(), sections: [{ id: makeId('sec'), name: DEFAULT_SECTION_NAME, createdAt: Date.now() }] };
      this.data.notebooks.push(target);
    }
    for (const n of this.data.notes) {
      if (n.notebookId === id) { n.notebookId = target.id; n.sectionId = target.sections[0].id; }
    }
    this.save();
    return true;
  }

  /* ---------- 分区 ---------- */
  addSection(notebookId, name) {
    const nb = this.data.notebooks.find(x => x.id === notebookId);
    if (!nb) return null;
    const sec = { id: makeId('sec'), name: (name || '').trim() || '未命名分区', createdAt: Date.now() };
    nb.sections.push(sec);
    this.save();
    return sec;
  }
  renameSection(notebookId, sectionId, name) {
    const nb = this.data.notebooks.find(x => x.id === notebookId);
    if (!nb) return null;
    const sec = nb.sections.find(s => s.id === sectionId);
    if (!sec) return null;
    const n = (name || '').trim();
    if (!n) return null;
    sec.name = n;
    this.save();
    return sec;
  }
  deleteSection(notebookId, sectionId) {
    const nb = this.data.notebooks.find(x => x.id === notebookId);
    if (!nb) return false;
    const idx = nb.sections.findIndex(s => s.id === sectionId);
    if (idx < 0) return false;
    nb.sections.splice(idx, 1);
    if (!nb.sections.length) nb.sections.push({ id: makeId('sec'), name: DEFAULT_SECTION_NAME, createdAt: Date.now() });
    const target = nb.sections[0];
    for (const n of this.data.notes) {
      if (n.notebookId === notebookId && n.sectionId === sectionId) n.sectionId = target.id;
    }
    this.save();
    return true;
  }

  /* ---------- 移动页面 ---------- */
  moveNote(noteId, notebookId, sectionId) {
    const nb = this.data.notebooks.find(x => x.id === notebookId);
    if (!nb) return null;
    const sec = nb.sections.find(s => s.id === sectionId) || nb.sections[0];
    return this.updateNote(noteId, { notebookId: nb.id, sectionId: sec.id });
  }

  getSettings() { return this.data.settings || {}; }
  setSettings(s) { this.data.settings = { ...this.data.settings, ...s }; this.save(); }
}

module.exports = { Store, makeId };
