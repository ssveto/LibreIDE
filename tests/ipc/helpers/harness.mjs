import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { reset, state, createElectron } from './electronStub.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAIN_PATH = path.resolve(HERE, '..', '..', '..', 'main.js');

// main.js uses a CommonJS top-level `return` (single-instance guard) that
// Vite/Rollup cannot parse as ESM. Load it through Node's native require and
// intercept `require('electron')` at the module-loader level instead. This also
// keeps real CJS semantics (top-level return, single evaluation).
let electronMock = null;
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    if (!electronMock) electronMock = createElectron();
    return electronMock;
  }
  return originalLoad.apply(this, arguments);
};

function clearMain() {
  try { delete require.cache[require.resolve(MAIN_PATH)]; } catch {}
}

/**
 * Boot `main.js` against the mocked Electron module and return an invocation
 * surface for its IPC handlers/listeners.
 */
export async function launchMain(opts = {}) {
  const userData = opts.userData || fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-ipc-'));
  fs.mkdirSync(userData, { recursive: true });

  const settings = opts.settings
    || { workspaces: [], activeService: 'deepseek', sidePanelWidth: null };
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings, null, 2));

  reset({
    userData,
    encryptionAvailable: opts.encryptionAvailable !== false,
    encryptionBackend: opts.encryptionBackend,
    openDialogResult: opts.openDialogResult,
    windowWidth: opts.windowWidth,
    windowHeight: opts.windowHeight,
  });
  if (opts.messageBox === 'save') state.messageBoxResponse = 0;
  else if (opts.messageBox === 'never') state.messageBoxResponse = 1;
  else if (opts.messageBox === 'notnow') state.messageBoxResponse = 2;

  process.env.LIBREIDE_TEST = '1';
  process.env.LIBREIDE_USER_DATA_DIR = userData;
  // Semantic tests force the deterministic stub + thread transport.
  process.env.LIBREIDE_EMBEDDER = (opts.env && opts.env.LIBREIDE_EMBEDDER) || 'stub';
  process.env.LIBREIDE_WORKER = (opts.env && opts.env.LIBREIDE_WORKER) || 'thread';
  // Terminal tests point at a `node-pty` stub; the real addon is built for the
  // Electron ABI and can't load under plain Node.
  process.env.LIBREIDE_PTY = (opts.env && opts.env.LIBREIDE_PTY)
    || path.join(HERE, 'ptyStub.cjs');

  clearMain();
  require(MAIN_PATH);
  // Let the whenReady().then(createWindow/initIndexer) microtask settle.
  await new Promise((r) => setTimeout(r, 0));

  return makeApi(userData);
}

function makeApi(userData) {
  return {
    userData,
    state,

    hasHandler: (channel) => state.handles.has(channel),
    handler: (channel) => state.handles.get(channel),
    listener: (channel) => state.listeners.get(channel),

    async invoke(channel, ...args) {
      const handler = state.handles.get(channel);
      if (!handler) throw new Error(`No ipcMain.handle registered for "${channel}"`);
      return handler({ sender: makeSender() }, ...args);
    },

    async invokeAs(url, channel, ...args) {
      const handler = state.handles.get(channel);
      if (!handler) throw new Error(`No ipcMain.handle registered for "${channel}"`);
      return handler({ sender: makeSender(url) }, ...args);
    },

    async send(channel, ...args) {
      const listener = state.listeners.get(channel);
      if (!listener) throw new Error(`No ipcMain.on registered for "${channel}"`);
      return listener({ sender: makeSender() }, ...args);
    },

    readSettings() {
      return JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'));
    },

    readCredsRaw() {
      const p = path.join(userData, 'credentials.bin');
      return fs.existsSync(p) ? fs.readFileSync(p) : null;
    },

    cleanup() {
      try { if (state.app) state.app.emit('before-quit'); } catch {}
      try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
      delete process.env.LIBREIDE_TEST;
      delete process.env.LIBREIDE_USER_DATA_DIR;
      delete process.env.LIBREIDE_EMBEDDER;
      delete process.env.LIBREIDE_WORKER;
      delete process.env.LIBREIDE_PTY;
      clearMain();
    },
  };
}

function makeSender(url = 'file:///ui/index.html') {
  return {
    getURL: () => url,
    isDestroyed: () => false,
    send: (ch, ...args) => state.sentChannels.push({ ch, args }),
  };
}
