const { ipcRenderer, contextBridge } = require('electron');

// Minimal bridge for the terminal WebContentsView. The terminal runs in its
// own native overlay view (above the chat views), so it gets a smaller,
// purpose-built surface than the main UI's `window.api`.
contextBridge.exposeInMainWorld('terminal', {
  run: (command) => ipcRenderer.invoke('terminal-run', { command }),
  kill: () => ipcRenderer.invoke('terminal-kill'),
  getState: () => ipcRenderer.invoke('terminal-get-state'),

  setOpen: (open) => ipcRenderer.invoke('terminal-set-open', Boolean(open)),
  setHeight: (height, persist = true) =>
    ipcRenderer.invoke('terminal-set-height', height, persist),

  onOutput: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('terminal-output', h);
    return () => ipcRenderer.removeListener('terminal-output', h);
  },

  onExit: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('terminal-exit', h);
    return () => ipcRenderer.removeListener('terminal-exit', h);
  },

  onState: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('terminal-state', h);
    return () => ipcRenderer.removeListener('terminal-state', h);
  },
});
