'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch, ...args) => ipcRenderer.invoke(ch, ...args);
const on = (ch, cb) => { const h = (_e, payload) => cb(payload); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld('moji', {
  appInfo: () => invoke('app:info'),
  store: {
    all: () => invoke('store:all'),
    addNote: (n) => invoke('store:add-note', n),
    updateNote: (id, patch) => invoke('store:update-note', id, patch),
    deleteNote: (id) => invoke('store:delete-note', id),
    setNotebooks: (list) => invoke('store:set-notebooks', list),
    setSettings: (s) => invoke('store:set-settings', s),
    recent: () => invoke('store:recent'),
    addNotebook: (name) => invoke('store:add-notebook', name),
    renameNotebook: (id, name) => invoke('store:rename-notebook', id, name),
    deleteNotebook: (id) => invoke('store:delete-notebook', id),
    addSection: (nb, name) => invoke('store:add-section', nb, name),
    renameSection: (nb, sec, name) => invoke('store:rename-section', nb, sec, name),
    deleteSection: (nb, sec) => invoke('store:delete-section', nb, sec),
    moveNote: (noteId, nb, sec) => invoke('store:move-note', noteId, nb, sec),
  },
  assets: {
    pickImages: () => invoke('assets:pick-images').catch(() => []),
    importFile: (p) => invoke('assets:import-file', p).catch((e) => ({ error: e.message || String(e) })),
    saveDataUrl: (dataUrl, name) => invoke('assets:save-data-url', { dataUrl, name }).catch((e) => ({ error: e.message || String(e) })),
    gc: () => invoke('assets:gc').catch(() => 0),
    count: () => invoke('assets:count').catch(() => 0),
  },
  md: {
    render: (c) => invoke('md:render', c),
    renderDoc: (c, t) => invoke('md:render-doc', c, t),
  },
  file: {
    openDialog: (opts) => invoke('file:open-dialog', opts || {}),
    openFolderDialog: () => invoke('file:open-folder-dialog'),
    listDir: (dir) => invoke('file:list-dir', dir),
    read: (p) => invoke('file:read', p),
    write: (p, t) => invoke('file:write', p, t),
    saveAs: (opts) => invoke('file:save-as', opts),
    exportNote: (opts) => invoke('file:export', opts),
    exportPreview: (opts) => invoke('file:export-preview', opts),
    docxToPdf: (opts) => invoke('file:docx-to-pdf', opts),
    pdfToDocx: (opts) => invoke('file:pdf-to-docx', opts),
    openExternal: (p) => invoke('file:open-external', p),
    showInFolder: (p) => invoke('file:show-in-folder', p),
    trash: (p) => invoke('file:trash', p),
    create: (opts) => invoke('file:create', opts),
  },
  note: { toPdf: (n) => invoke('note:to-pdf', n) },
  clipboard: { read: () => invoke('clipboard:read'), write: (t) => invoke('clipboard:write', t) },
  dialog: { pickFolder: () => invoke('dialog:pick-folder'), message: (o) => invoke('dialog:message', o) },
  openPath: (p) => invoke('app:open-path', p),
  update: {
    check: () => invoke('update:check').catch(() => null),
    download: (opts) => invoke('update:download', opts).catch((e) => ({ ok: false, error: e.message || String(e) })),
    install: (opts) => invoke('update:install', opts).catch((e) => ({ ok: false, error: e.message || String(e) })),
    openRelease: (url) => invoke('update:open-release', url).catch(() => false),
    restart: () => invoke('update:restart').catch(() => false),
    onProgress: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('update:progress', h); return () => ipcRenderer.removeListener('update:progress', h); },
  },
  onMenu: (cb) => {
    const offs = ['new-note', 'open-file', 'open-folder', 'save', 'save-as', 'find', 'toggle-sidebar', 'toggle-split', 'md-guide', 'check-update', 'about']
      .map(name => { const ch = 'menu:' + name; const h = (_e, p) => cb(name, p); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); });
    return () => offs.forEach(f => f());
  },
});
