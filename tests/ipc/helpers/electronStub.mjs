import { EventEmitter } from 'node:events';

// A mutable, module-level singleton so `reset()` can clear state between tests
// while the already-created mock (returned by createElectron) keeps a live view
// of it. createElectron() must be called exactly once, by the vi.mock factory.
export const state = {
  userData: '/tmp/aide-ipc',
  encryptionAvailable: true,
  encryptionBackend: 'gnome_libsecret',
  messageBoxResponse: 2,
  openDialogResult: { canceled: true, filePaths: [] },
  singleInstanceLock: true,
  windowWidth: 1280,
  windowHeight: 860,
  handles: new Map(),
  listeners: new Map(),
  sentChannels: [],
  dialogCalls: [],
  windows: [],
  quitCalled: false,
  app: null,
};

export function reset(overrides = {}) {
  state.userData = overrides.userData || '/tmp/aide-ipc';
  state.encryptionAvailable = overrides.encryptionAvailable !== false;
  state.encryptionBackend = overrides.encryptionBackend || 'gnome_libsecret';
  state.messageBoxResponse = overrides.messageBoxResponse ?? 2;
  state.openDialogResult = overrides.openDialogResult || { canceled: true, filePaths: [] };
  state.singleInstanceLock = overrides.singleInstanceLock !== false;
  state.windowWidth = overrides.windowWidth ?? 1280;
  state.windowHeight = overrides.windowHeight ?? 860;
  state.handles = new Map();
  state.listeners = new Map();
  state.sentChannels = [];
  state.dialogCalls = [];
  state.windows = [];
  state.quitCalled = false;
}

function makeWebContents(url = 'file:///ui/index.html') {
  const wc = new EventEmitter();
  wc._url = url;
  wc._destroyed = false;
  wc.getURL = () => wc._url;
  wc.setURL = (u) => { wc._url = u; };
  wc.getTitle = () => wc._title || '';
  wc.isDestroyed = () => wc._destroyed;
  wc.close = () => { wc._destroyed = true; };
  wc.focus = () => {};
  wc.sendInputEvent = (ev) => {
    wc._inputEvents = wc._inputEvents || [];
    wc._inputEvents.push(ev);
  };
  wc.send = (ch, ...args) => state.sentChannels.push({ ch, args });
  wc.executeJavaScript = async () => undefined;
  wc.setWindowOpenHandler = (handler) => { wc._windowOpenHandler = handler; };
  wc.loadFile = () => Promise.resolve();
  wc.loadURL = () => Promise.resolve();
  return wc;
}

export function createElectron() {
  const app = new EventEmitter();
  app.getPath = (name) => (name === 'userData' ? state.userData : `/tmp/aide-${name}`);
  app.setPath = (name, p) => { if (name === 'userData') state.userData = p; };
  app.requestSingleInstanceLock = () => state.singleInstanceLock;
  app.quit = () => { state.quitCalled = true; };
  app.whenReady = () => Promise.resolve();
  app.disableHardwareAcceleration = () => {};
  app.commandLine = { appendSwitch: () => {} };
  state.app = app;

  const ipcMain = {
    handle: (ch, fn) => { state.handles.set(ch, fn); },
    on: (ch, fn) => { state.listeners.set(ch, fn); },
    removeHandler: (ch) => { state.handles.delete(ch); },
  };

  const dialog = {
    showOpenDialog: async (...args) => {
      state.dialogCalls.push({ type: 'open', args });
      return state.openDialogResult;
    },
    showMessageBox: async (...args) => {
      state.dialogCalls.push({ type: 'message', args });
      return { response: state.messageBoxResponse };
    },
  };

  const safeStorage = {
    isEncryptionAvailable: () => state.encryptionAvailable,
    encryptString: (s) => Buffer.from(`enc:${s}`, 'utf8'),
    decryptString: (b) => b.toString('utf8').replace(/^enc:/, ''),
    getSelectedStorageBackend: () => state.encryptionBackend,
  };

  class BrowserWindow extends EventEmitter {
    constructor(opts = {}) {
      super();
      this._opts = opts;
      this.webContents = makeWebContents();
      this.contentView = { addChildView: () => {} };
      state.windows.push(this);
    }
    static getAllWindows() { return state.windows; }
    static getFocusedWindow() { return state.windows[state.windows.length - 1] || null; }
    loadFile() { return Promise.resolve(); }
    loadURL() { return Promise.resolve(); }
    getContentBounds() { return { width: state.windowWidth, height: state.windowHeight }; }
    setContentSize(w, h) { state.windowWidth = w; state.windowHeight = h; }
    isDestroyed() { return false; }
    isMinimized() { return false; }
    restore() {}
    focus() {}
    show() {}
  }

  class WebContentsView {
    constructor(opts = {}) {
      this._opts = opts;
      this.webContents = makeWebContents();
    }
    setBounds() {}
  }

  // Minimal sessions surface for the User-Agent / Client-Hints wiring in
  // createChatView. `onBeforeSendHeaders` is a no-op here.
  const makeSession = () => ({ webRequest: { onBeforeSendHeaders: () => {} } });
  const session = {
    fromPartition: () => makeSession(),
    defaultSession: makeSession(),
  };

  return { app, ipcMain, dialog, safeStorage, BrowserWindow, WebContentsView, session, default: {} };
}
