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
  searchFiles: (query) => ipcRenderer.invoke('search-files', query),
  buildContextPack: (opts) => ipcRenderer.invoke('build-context-pack', opts),
  formatContextPack: (payload) => ipcRenderer.invoke('format-context-pack', payload),
  checkPackStale: (payload) => ipcRenderer.invoke('context-pack-stale', payload),
  packToEdit: (payload) => ipcRenderer.invoke('pack-to-edit', payload),
  getPackBudget: () => ipcRenderer.invoke('get-pack-budget'),
  setPackBudget: (bytes) => ipcRenderer.invoke('set-pack-budget', bytes),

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

  // Home + browser-style tabs
  listTabs: () => ipcRenderer.invoke('tabs-list'),
  openHome: () => ipcRenderer.invoke('open-home'),
  createTab: (service) => ipcRenderer.invoke('tab-create', { service }),
  activateTab: (id) => ipcRenderer.invoke('tab-activate', id),
  closeTab: (id) => ipcRenderer.invoke('tab-close', id),
  onTabsUpdated: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('tabs-updated', h);
    return () => ipcRenderer.removeListener('tabs-updated', h);
  },
  getTabHistory: () => ipcRenderer.invoke('get-tab-history'),
  onTabHistoryUpdated: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('tab-history-updated', h);
    return () => ipcRenderer.removeListener('tab-history-updated', h);
  },
  routePrompt: (payload) => ipcRenderer.invoke('route-prompt', payload || {}),
  submitPrompt: (payload) => ipcRenderer.invoke('submit-prompt', payload || {}),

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

  // Terminal overlay (the toolbar button opens/toggles it)
  toggleTerminal: () => ipcRenderer.invoke('terminal-toggle'),
  setTerminalOpen: (open) => ipcRenderer.invoke('terminal-set-open', Boolean(open)),
  getTerminalState: () => ipcRenderer.invoke('terminal-get-state'),
  onTerminalOpenChanged: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('terminal-open-changed', h);
    return () => ipcRenderer.removeListener('terminal-open-changed', h);
  },

  // Detached code editor window
  editorPopout: (state) => ipcRenderer.invoke('editor-popout', state),
  editorPopoutSync: (state) => ipcRenderer.invoke('editor-popout-sync', state),
  editorOpenFile: (filePath, line) => ipcRenderer.invoke('editor-open-file', filePath, line),
  editorDockAck: () => ipcRenderer.invoke('editor-dock-ack'),
  focusEditorWindow: () => ipcRenderer.invoke('editor-focus'),
  getEditorState: () => ipcRenderer.invoke('editor-state'),
  onEditorPopoutAck: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('editor-popout-ack', h);
    return () => ipcRenderer.removeListener('editor-popout-ack', h);
  },
  onEditorReattach: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('editor-reattach', h);
    return () => ipcRenderer.removeListener('editor-reattach', h);
  },
  onEditorClosed: (cb) => {
    const h = () => cb();
    ipcRenderer.on('editor-closed', h);
    return () => ipcRenderer.removeListener('editor-closed', h);
  },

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

  // Prompt library (Edit + Context Pack dropdowns)
  listPrompts: (scope) => ipcRenderer.invoke('list-prompts', scope),
  savePrompt: (payload) => ipcRenderer.invoke('save-prompt', payload),
  deletePrompt: (id) => ipcRenderer.invoke('delete-prompt', id),
  getPackPrompt: () => ipcRenderer.invoke('get-pack-prompt'),
  setPackPrompt: (text) => ipcRenderer.invoke('set-pack-prompt', text),

  // Deterministic prompt refinement
  refineInstruction: (payload) => ipcRenderer.invoke('refine-instruction', payload || {}),
  getRefinePrompts: () => ipcRenderer.invoke('get-refine-prompts'),
  setRefinePrompts: (on) => ipcRenderer.invoke('set-refine-prompts', on),

  // Opt-in response watcher (notify when a finished reply is ready to review)
  getWatchResponses: () => ipcRenderer.invoke('get-watch-responses'),
  setWatchResponses: (on) => ipcRenderer.invoke('set-watch-responses', on),
  onChatResponseDetected: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('chat-response-detected', h);
    return () => ipcRenderer.removeListener('chat-response-detected', h);
  },

  // Home auto-submit (opt-in)
  getAutoSubmit: () => ipcRenderer.invoke('get-auto-submit'),
  setAutoSubmit: (on) => ipcRenderer.invoke('set-auto-submit', on),

  // Semantic search
  getSemanticEnabled: () => ipcRenderer.invoke('get-semantic-enabled'),
  setSemanticEnabled: (on) => ipcRenderer.invoke('set-semantic-enabled', on),
  getSemanticStatus: () => ipcRenderer.invoke('semantic-status'),
  getSemanticRerankAlpha: () => ipcRenderer.invoke('get-semantic-rerank-alpha'),
  setSemanticRerankAlpha: (v) => ipcRenderer.invoke('set-semantic-rerank-alpha', v),
  rebuildSemanticIndex: (opts) => ipcRenderer.invoke('rebuild-semantic-index', opts || {}),
  cancelSemanticIndex: () => ipcRenderer.invoke('cancel-semantic-index'),
  semanticModelStatus: () => ipcRenderer.invoke('semantic-model-status'),
  downloadSemanticModel: (opts) => ipcRenderer.invoke('download-semantic-model', opts || {}),
  onSemanticStatus: (cb) => {
    const h = (_e, status) => cb(status);
    ipcRenderer.on('semantic-status', h);
    return () => ipcRenderer.removeListener('semantic-status', h);
  },
  insertIntoChat: (payload) => ipcRenderer.invoke('insert-into-chat', payload),
  formatForChat: (payload) => ipcRenderer.invoke('format-for-chat', payload),
  previewEdits: (raw) => ipcRenderer.invoke('preview-edits', raw),
  applyEditsFromText: (payload) => ipcRenderer.invoke('apply-edits-from-text', payload),
});