// Pont sécurisé entre l'interface et le processus principal.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  setupStatus: () => ipcRenderer.invoke('setup:status'),
  setupConfirm: (opts) => ipcRenderer.invoke('setup:confirm', opts),
  setupChoose: (opts) => ipcRenderer.invoke('setup:choose', opts),
  info: () => ipcRenderer.invoke('library:info'),
  list: () => ipcRenderer.invoke('library:list'),
  classify: () => ipcRenderer.invoke('classify:run'),
  importDropped: (files) => ipcRenderer.invoke('import:drop', files.map((f) => webUtils.getPathForFile(f))),
  setFavorite: (id, fav) => ipcRenderer.invoke('item:favorite', id, fav),
  setDate: (id, date) => ipcRenderer.invoke('item:setDate', id, date),
  showInFolder: (id) => ipcRenderer.invoke('item:show', id),
  openExternal: (id) => ipcRenderer.invoke('item:openExternal', id),
  trash: (id) => ipcRenderer.invoke('item:trash', id),
  restore: (id) => ipcRenderer.invoke('item:restore', id),
  emptyTrash: () => ipcRenderer.invoke('trash:empty'),
  deleteDuplicates: () => ipcRenderer.invoke('duplicates:delete'),
  openFolder: (which) => ipcRenderer.invoke('folder:open', which),
  listAlbums: () => ipcRenderer.invoke('albums:list'),
  copyToAlbum: (ids, opts) => ipcRenderer.invoke('albums:copy', ids, opts),
  openLastAlbum: () => ipcRenderer.invoke('albums:open'),
  on: (channel, fn) => {
    const allowed = [
      'classify:start', 'classify:progress', 'import:copying', 'import:progress',
      'sync:start', 'sync:progress', 'sync:end', 'library:changed', 'setup:copying',
      'duplicates:start', 'duplicates:progress', 'albums:start', 'albums:progress',
    ];
    if (allowed.includes(channel)) ipcRenderer.on(channel, (_e, data) => fn(data));
  },
});
