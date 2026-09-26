const { ipcRenderer, contextBridge } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Workspace management
  getWorkspaces: () => ipcRenderer.invoke('get-workspaces'),
  addWorkspace: () => ipcRenderer.invoke('add-workspace'),
  removeWorkspace: (path) => ipcRenderer.invoke('remove-workspace', path),
  getIndexSize: () => ipcRenderer.invoke('get-index-size'),
  searchFileContents: (opts) => ipcRenderer.invoke('search-file-contents', opts),

  // Index status push
  onIndexUpdated: (cb) => {
    const h = (_e, count) => cb(count);
    ipcRenderer.on('index-updated', h);
    return () => ipcRenderer.removeListener('index-updated', h);
  },

  // Service switching
  switchService: (service) => ipcRenderer.invoke('switch-service', service),
  getActiveServiceSetting: () => ipcRenderer.invoke('get-active-service-setting'),
  getActiveService: () => ipcRenderer.invoke('get-active-service'),

  // UI overlay state
  setChatVisible: (visible) => ipcRenderer.invoke('set-chat-visible', visible),
  setChatMode: (mode) => ipcRenderer.invoke('set-chat-mode', mode),
  getChatMode: () => ipcRenderer.invoke('get-chat-mode'),

  // Edit-mode state
  setEditMode: (on) => ipcRenderer.invoke('set-edit-mode', on),
  getEditMode: () => ipcRenderer.invoke('get-edit-mode'),
  getEditSet: () => ipcRenderer.invoke('get-edit-set'),
  removeEditTag: (p) => ipcRenderer.invoke('remove-edit-tag', p),
  clearEditSet: () => ipcRenderer.invoke('clear-edit-set'),
  onEditSetChanged: (cb) => {
    const h = (_e, list) => cb(list);
    ipcRenderer.on('edit-set-changed', h);
    return () => ipcRenderer.removeListener('edit-set-changed', h);
  },

  writeEditInstructions: (opts) =>
    ipcRenderer.invoke('write-edit-instructions', opts || {}),

  readEditsFromChat: () => ipcRenderer.invoke('read-edits-from-chat'),

  applyEdits: (edits) => ipcRenderer.invoke('apply-edits', { edits }),
});