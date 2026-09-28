const { ipcRenderer, contextBridge } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Sources (folders) & per-file selection
  getSources: () => ipcRenderer.invoke('get-sources'),
  addSource: () => ipcRenderer.invoke('add-source'),
  removeSource: (path) => ipcRenderer.invoke('remove-source', path),
  setSourceEnabled: (path, enabled) => ipcRenderer.invoke('set-source-enabled', path, enabled),
  listSourceFiles: (path) => ipcRenderer.invoke('list-source-files', path),
  setPathEnabled: (path, enabled) => ipcRenderer.invoke('set-path-enabled', path, enabled),
  setFilePinned: (path, pinned) => ipcRenderer.invoke('set-file-pinned', path, pinned),
  getIndexSize: () => ipcRenderer.invoke('get-index-size'),
  listIndexedFiles: () => ipcRenderer.invoke('list-indexed-files'),
  searchContents: (opts) => ipcRenderer.invoke('search-contents', opts),

  // Legacy workspace aliases (kept for compatibility)
  getWorkspaces: () => ipcRenderer.invoke('get-workspaces'),
  addWorkspace: () => ipcRenderer.invoke('add-workspace'),
  removeWorkspace: (path) => ipcRenderer.invoke('remove-workspace', path),

  // File read/write (workspace-confined in main)
  readFile: (filePath) => ipcRenderer.invoke('get-file-content', filePath),
  saveFile: (payload) => ipcRenderer.invoke('save-file', payload),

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

  // Quick bar: new chat + recent conversations
  getRecentConversations: (service) =>
    ipcRenderer.invoke('get-recent-conversations', service),
  openConversation: (payload) => ipcRenderer.invoke('open-conversation', payload),
  newChat: (service) => ipcRenderer.invoke('new-chat', service),
  onRecentsUpdated: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('recents-updated', h);
    return () => ipcRenderer.removeListener('recents-updated', h);
  },

  // UI overlay state
  setChatVisible: (visible) => ipcRenderer.invoke('set-chat-visible', visible),
  setSidePanelVisible: (visible) => ipcRenderer.invoke('set-side-panel-visible', visible),
  setSidePanelWidth: (width, persist = true) => ipcRenderer.invoke('set-side-panel-width', width, persist),
  getSidePanelWidth: () => ipcRenderer.invoke('get-side-panel-width'),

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

  saveCredentials: (payload) => ipcRenderer.invoke('save-credentials', payload),
clearCredentials: (service) => ipcRenderer.invoke('clear-credentials', service),
hasCredentials: (service) => ipcRenderer.invoke('has-credentials', service),
autofillActive: () => ipcRenderer.invoke('autofill-active'),

  writeEditInstructions: (opts) =>
    ipcRenderer.invoke('write-edit-instructions', opts || {}),

  readEditsFromChat: () => ipcRenderer.invoke('read-edits-from-chat'),

  applyEdits: (edits) => ipcRenderer.invoke('apply-edits', { edits }),

  // Edit panel
  getEditPrompt: () => ipcRenderer.invoke('get-edit-prompt'),
  setEditPrompt: (text) => ipcRenderer.invoke('set-edit-prompt', text),
  resetEditPrompt: () => ipcRenderer.invoke('reset-edit-prompt'),
  insertIntoChat: (text) => ipcRenderer.invoke('insert-into-chat', text),
  previewEdits: (raw) => ipcRenderer.invoke('preview-edits', raw),
  applyEditsFromText: (raw) => ipcRenderer.invoke('apply-edits-from-text', raw),
});