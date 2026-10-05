const { ipcRenderer, contextBridge } = require('electron');

// Minimal bridge for the detached code-editor window. The buffer lives in this
// window while detached; main brokers file reads/saves and the dock handoff.
contextBridge.exposeInMainWorld('editorHost', {
  getInitialState: () => ipcRenderer.invoke('editor-window-initial-state'),
  ready: () => ipcRenderer.invoke('editor-window-ready'),
  saveFile: (payload) => ipcRenderer.invoke('editor-save', payload),
  setState: (state) => ipcRenderer.send('editor-window-state', state),

  dock: (state) => ipcRenderer.invoke('editor-dock', state),
  confirmClose: () => ipcRenderer.invoke('editor-window-confirm-close'),
  cancelClose: () => ipcRenderer.invoke('editor-window-cancel-close'),
  focus: () => ipcRenderer.invoke('editor-focus'),

  // A file was routed here while detached (from search / sources / pack).
  onLoad: (cb) => {
    const h = (_e, state) => cb(state);
    ipcRenderer.on('editor-window-load', h);
    return () => ipcRenderer.removeListener('editor-window-load', h);
  },

  // The main process intercepted an OS/Cmd-W close and needs the renderer to
  // confirm discarding unsaved changes before the window actually closes.
  onRequestClose: (cb) => {
    const h = () => cb();
    ipcRenderer.on('editor-window-request-close', h);
    return () => ipcRenderer.removeListener('editor-window-request-close', h);
  },
});
