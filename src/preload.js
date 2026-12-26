// Pont sécurisé entre l'interface et le processus principal.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  setupStatus: () => ipcRenderer.invoke('setup:status'),
  setupConfirm: (opts) => ipcRenderer.invoke('setup:confirm', opts),
  setupChoose: (opts) => ipcRenderer.invoke('setup:choose', opts),
  info: () => ipcRenderer.invoke('library:info'),
  list: () => ipcRenderer.invoke('library:list'),
  classify: () => ipcRenderer.invoke('classify:run'),
  stopClassify: () => ipcRenderer.invoke('classify:stop'),
  importDropped: (files) => ipcRenderer.invoke('import:drop', files.map((f) => webUtils.getPathForFile(f))),
  setFavorite: (id, fav) => ipcRenderer.invoke('item:favorite', id, fav),
  setDate: (id, date) => ipcRenderer.invoke('item:setDate', id, date),
  showInFolder: (id) => ipcRenderer.invoke('item:show', id),
  openExternal: (id) => ipcRenderer.invoke('item:openExternal', id),
  trash: (id) => ipcRenderer.invoke('item:trash', id),
  details: (id) => ipcRenderer.invoke('item:details', id),
  openMap: (lat, lon) => ipcRenderer.invoke('map:open', lat, lon),
  trashMany: (ids) => ipcRenderer.invoke('items:trash', ids),
  restoreMany: (ids) => ipcRenderer.invoke('items:restore', ids),
  setDateMany: (ids, date, name) => ipcRenderer.invoke('items:setDate', ids, date, name),
  restore: (id) => ipcRenderer.invoke('item:restore', id),
  emptyTrash: () => ipcRenderer.invoke('trash:empty'),
  deleteDuplicates: () => ipcRenderer.invoke('duplicates:delete'),
  openFolder: (which) => ipcRenderer.invoke('folder:open', which),
  addToAlbum: (name, ids) => ipcRenderer.invoke('albums:add', name, ids),
  removeFromAlbum: (name, ids) => ipcRenderer.invoke('albums:remove', name, ids),
  renameAlbum: (name, newName) => ipcRenderer.invoke('albums:rename', name, newName),
  deleteAlbum: (name) => ipcRenderer.invoke('albums:delete', name),
  listGroups: () => ipcRenderer.invoke('groups:list'),
  copyToGroup: (ids, opts) => ipcRenderer.invoke('groups:copy', ids, opts),
  openGroup: (name) => ipcRenderer.invoke('groups:open', name),
  deleteGroup: (name) => ipcRenderer.invoke('groups:delete', name),
  on: (channel, fn) => {
    const allowed = [
      'classify:start', 'classify:progress', 'import:copying', 'import:progress',
      'sync:start', 'sync:progress', 'sync:end', 'library:changed', 'setup:copying',
      'duplicates:start', 'duplicates:progress', 'groups:start', 'groups:progress', 'groups:deleting', 'batch:progress', 'library:synced',
    ];
    if (allowed.includes(channel)) ipcRenderer.on(channel, (_e, data) => fn(data));
  },
});
