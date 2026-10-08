const { _electron: electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const ELECTRON_BIN = require('electron');

function makeWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-e2e-ws-'));
  fs.writeFileSync(path.join(ws, 'alpha.js'), 'export const needle = 1;\nconst keep = true;\n');
  fs.writeFileSync(path.join(ws, 'notes.md'), '# Notes\n\nneedle in a haystack\n');
  fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'src', 'util.js'), 'export function util() { return needle; }\n');
  return ws;
}

const launchArgs = () => {
  const args = [ROOT];
  // Match a normal `npm start` (GPU on) unless the test opts into the
  // software-rendering path with E2E_GPU=0.
  if (process.env.E2E_GPU !== '1') args.push('--disable-gpu');
  args.push('--no-sandbox');
  return args;
};

async function firstRendererWindow(app, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const found = app.windows().find((p) => p.url().includes('/ui/index.html'));
    if (found) return found;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`renderer window not found; windows = ${app.windows().map((p) => p.url())}`);
}

async function launchApp(opts = {}) {
  const userData = opts.userData || fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-e2e-user-'));
  const workspace = opts.workspace || makeWorkspace();

  const app = await electron.launch({
    args: launchArgs(),
    env: {
      ...process.env,
      LIBREIDE_TEST: '1',
      LIBREIDE_USER_DATA_DIR: userData,
      // Hermetic embeddings: deterministic stub, thread transport.
      LIBREIDE_EMBEDDER: opts.embedder || 'stub',
      LIBREIDE_WORKER: opts.worker || 'thread',
      // Pin a deterministic, non-interactive-config shell for the PTY terminal.
      ...(process.platform === 'win32'
        ? {}
        : { LIBREIDE_SHELL: process.env.LIBREIDE_SHELL || '/bin/sh' }),
    },
  });

  // A WebContentsView (chat fixture) can finish loading before the renderer's
  // BrowserWindow, so `firstWindow()` is not reliably the shell UI. Pick the
  // window that actually serves ui/index.html.
  const window = await firstRendererWindow(app);
  await window.waitForLoadState('domcontentloaded');
  // The renderer's init() awaits a few IPC calls; give it a tick.
  try {
    await window.waitForSelector('#toolbar', { timeout: 15000 });
  } catch (err) {
    const urls = app.windows().map((p) => p.url());
    console.error('[launchApp] toolbar wait failed; windows =', urls);
    throw err;
  }

  // The app now opens a Home tab on launch; most specs want a chat view, so the
  // launcher opens one by default (pass `service: false` for the Home-only case).
  const initialService = opts.service === undefined ? 'deepseek' : opts.service;
  if (initialService) {
    await window.evaluate((s) => window.api.createTab(s), initialService);
    await window.waitForFunction(
      () => window.api.listTabs().then((r) => (r.tabs || []).some((t) => t.active && t.kind === 'chat')),
      null,
      { timeout: 10000 }
    );
  }

  const info = {
    app,
    window,
    userData,
    workspace,
    ownsWorkspace: !opts.workspace,

    state: () => app.evaluate(() => global.__libreideTestHooks.state()),
    recordNavigation: (service, url) =>
      app.evaluate(
        (_e, [s, u]) => global.__libreideTestHooks.recordNavigation(s, u),
        [service, url]
      ),
    openService: (service) =>
      window.evaluate((s) => window.api.createTab(s), service),
    openHome: () => window.evaluate(() => window.api.openHome()),
    listTabs: () => window.evaluate(() => window.api.listTabs()),
    closeTab: (id) => window.evaluate((i) => window.api.closeTab(i), id),
    evalChat: (service, expr) =>
      app.evaluate((_e, [s, x]) => global.__libreideTestHooks.evalChat(s, x), [service, expr]),
    attach: (service, filePath) =>
      app.evaluate((_e, [s, f]) => global.__libreideTestHooks.attach(s, f), [service, filePath]),
    resize: (width, height) =>
      app.evaluate((_e, [w, h]) => global.__libreideTestHooks.resize(w, h), [width, height]),
    setOpenDialog: (filePaths) =>
      app.evaluate(({ dialog }, paths) => {
        dialog.showOpenDialog = async () => ({
          canceled: paths.length === 0,
          filePaths: paths,
        });
      }, filePaths),
    setMessageBox: (response) =>
      app.evaluate(({ dialog }, r) => {
        dialog.showMessageBox = async () => ({ response: r });
      }, response),

    readSettings: () =>
      JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')),

    async waitForIndex(min = 1, timeout = 8000) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const count = await window.evaluate(() => window.api.getIndexSize());
        if (count >= min) return count;
        await window.waitForTimeout(100);
      }
      throw new Error(`index did not reach ${min}`);
    },

    async close() {
      try { await app.close(); } catch {}
      if (!opts.userData) {
        try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
      }
      if (!opts.workspace) {
        try { fs.rmSync(workspace, { recursive: true, force: true }); } catch {}
      }
    },
  };

  return info;
}

// Spawn a second copy of the app against an existing userData dir to exercise
// the single-instance lock. Resolves with the exit code.
function spawnSecondInstance(userData, timeout = 10000) {
  const { spawn } = require('node:child_process');
  return new Promise((resolve, reject) => {
    const child = spawn(ELECTRON_BIN, launchArgs(), {
      env: { ...process.env, LIBREIDE_TEST: '1', LIBREIDE_USER_DATA_DIR: userData },
      stdio: 'ignore',
    });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error('second instance did not exit within timeout'));
    }, timeout);
    child.on('exit', (code) => { clearTimeout(timer); resolve(code); });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

module.exports = { launchApp, spawnSecondInstance, makeWorkspace, ROOT };
