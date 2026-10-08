const { ipcRenderer, contextBridge } = require('electron');

// Minimal bridge for the terminal WebContentsView. The terminal runs in its
// own native overlay view (above the chat views), so it gets a smaller,
// purpose-built surface than the main UI's `window.api`.
contextBridge.exposeInMainWorld('terminal', {
  getState: () => ipcRenderer.invoke('terminal-get-state'),

  setHeight: (height, persist = true) =>
    ipcRenderer.invoke('terminal-set-height', height, persist),

  // Open/close the terminal panel (the bar's Close button uses this).
  setOpen: (open) => ipcRenderer.invoke('terminal-set-open', Boolean(open)),

  restart: () => ipcRenderer.invoke('terminal-restart'),

  // Keystrokes -> PTY. Fire-and-forget (`send`) keeps typing latency low.
  sendInput: (data) => ipcRenderer.send('terminal-input', { data }),

  // The fitted grid -> PTY size, so the shell renders at the right dimensions.
  sendResize: (cols, rows) => ipcRenderer.send('terminal-resize', { cols, rows }),

  onData: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('terminal-data', h);
    return () => ipcRenderer.removeListener('terminal-data', h);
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
