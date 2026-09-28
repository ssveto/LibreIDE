const { app, BrowserWindow, WebContentsView, ipcMain, dialog } = require('electron');
const crypto = require('crypto');
//app.disableHardwareAcceleration();
const path = require('path');
const fs = require('fs');
const os = require('os');
const { FileIndexer } = require('./main/fileIndexer');
const { TerminalRunner, resolveTerminalCwd } = require('./main/terminal');
const {
  parseEdits,
  validateEdits,
  applyEdits,
  applyOne,
  previewEdits,
  isInsideWorkspace,
  relativeToAnyWorkspace,
  buildEditPrompt,
  DEFAULT_EDIT_PROMPT,
} = require('./main/codeEditor');

const { safeStorage } = require('electron');

const { attachFileToService } = require('./main/attach/attach-driver');
const { searchWorkspace } = require('./main/search');
const {
  clampSidePanelWidth,
  sidePanelWidthFor,
  clampTerminalHeight,
  terminalHeightFor,
  TERMINAL_FAB_SIZE,
  TERMINAL_FAB_MARGIN,
} = require('./main/layout');
const { getActiveService } = require('./main/serviceUrl');
const {
  matchConversation,
  upsertRecent,
  updateTitle,
  labelFor,
  newChatUrl,
  newChatShortcut,
} = require('./main/recents');

// Test seam: run against a throwaway userData directory so E2E never touches
// the developer's real settings/credentials. Must run before any getPath call.
if (process.env.AIDE_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.AIDE_USER_DATA_DIR));
}

// Test seam: load hermetic local fixture pages instead of the live chat sites.
const TEST_MODE = process.env.AIDE_TEST === '1';

const TOOLBAR_HEIGHT = 52;
const MAX_RECENTS_PER_SERVICE = 10;
const RECENTS_SHOWN = 3;
const DEEPSEEK_URL = 'https://chat.deepseek.com';
const GEMINI_URL = 'https://gemini.google.com/app';
const GLM_URL = 'https://chat.z.ai';
const KIMI_URL = 'https://www.kimi.com';
const CLAUDE_URL = 'https://claude.ai';
const CHATGPT_URL = 'https://chatgpt.com';

// Remove the automation flag that marks this as a controlled browser
//app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

if (!TEST_MODE) {
  try {
    require('electron-reloader')(module);
  } catch {}
}

let mainWindow = null;
let chatView = null;
let chatVisible = true;
const chatViews = new Map();   // service -> WebContentsView
const chatViewNonces = new Map(); // service -> credential-capture nonce
let sidePanelVisible = false;
// Native overlay view layered above the chat views; it never resizes them.
let terminalView = null;
let terminalOpen = false;
const terminalRunner = new TerminalRunner();
const CHAT_URLS = {
  deepseek: DEEPSEEK_URL,
  gemini: GEMINI_URL,
  glm: GLM_URL,
  kimi: KIMI_URL,
  claude: CLAUDE_URL,
  chatgpt: CHATGPT_URL,
};

const SERVICE_LABELS = {
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  glm: 'GLM',
  kimi: 'Kimi',
  claude: 'Claude',
  chatgpt: 'ChatGPT',
};

const CREDS_PATH = path.join(app.getPath('userData'), 'credentials.bin');
let credsCache = null;
// Guards against stacking multiple "Save password?" dialogs at once.
let savePromptOpen = false;

// ---------- Single-instance lock ----------
// A second copy of the app would try to open the same `persist:<service>`
// partitions, hitting the IndexedDB LOCK and logging the user out of the chat
// services. Refuse to start a second copy; instead focus the window that's
// already running.
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  return;               // top-level return is valid in CommonJS
}

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

// ---------- Settings Persistence ----------

const settingsPath = path.join(app.getPath('userData'), 'settings.json');
let settings = {
  sources: [],
  disabledPaths: [],
  pinnedFiles: [],
  activeService: 'deepseek',
  sidePanelWidth: null,
  editPrompt: DEFAULT_EDIT_PROMPT,
  recentConversations: {},
  terminalHeight: null,
};

try {
  const raw = fs.readFileSync(settingsPath, 'utf-8');
  const parsed = JSON.parse(raw);
  settings = { ...settings, ...parsed };
  if (typeof settings.editPrompt !== 'string') {
    settings.editPrompt = DEFAULT_EDIT_PROMPT;
  }
  // Migrate the legacy `workspaces: string[]` shape into source objects. The
  // first time we save, `workspaces` is dropped entirely.
  if (Array.isArray(parsed.sources)) {
    settings.sources = parsed.sources
      .filter((s) => s && typeof s.path === 'string')
      .map((s) => ({
        path: path.resolve(s.path),
        enabled: s.enabled !== false,
        label: typeof s.label === 'string' ? s.label : null,
      }));
  } else if (Array.isArray(parsed.workspaces)) {
    settings.sources = parsed.workspaces.map((w) => ({
      path: path.resolve(w),
      enabled: true,
      label: null,
    }));
  } else {
    settings.sources = [];
  }
  delete settings.workspaces;
  if (!Array.isArray(parsed.disabledPaths)) {
    settings.disabledPaths = [];
  } else {
    settings.disabledPaths = parsed.disabledPaths.map((p) => path.resolve(p));
  }
  if (!Array.isArray(parsed.pinnedFiles)) {
    settings.pinnedFiles = [];
  } else {
    settings.pinnedFiles = parsed.pinnedFiles.map((p) => path.resolve(p));
  }
  if (
    !settings.recentConversations ||
    typeof settings.recentConversations !== 'object' ||
    Array.isArray(settings.recentConversations)
  ) {
    settings.recentConversations = {};
  }
} catch {
  // First run
}

function saveSettings() {
  try {
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  } catch (err) {
    console.error('[main] Failed to save settings:', err);
  }
}

// Every configured root (enabled or not) is a valid confinement boundary so a
// disabled repo's files can still be opened in the editor.
function allSourcePaths() {
  return (settings.sources || []).map((s) => s.path);
}

// Only enabled roots contribute to the index, content search, and `/` mentions.
function enabledSourcePaths() {
  return (settings.sources || [])
    .filter((s) => s.enabled !== false)
    .map((s) => s.path);
}

function sourceFilePath(absPath, sources = allSourcePaths()) {
  const abs = path.resolve(absPath);
  for (const root of sources) {
    const rel = path.relative(root, abs);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return true;
  }
  return false;
}

// ---------- Chat View Management ----------

function serviceRecents(service) {
  const list = settings.recentConversations[service];
  return Array.isArray(list) ? list : [];
}

function recentConversationsFor(service, limit = RECENTS_SHOWN) {
  return serviceRecents(service)
    .slice(0, limit)
    .map((entry) => ({ ...entry, label: labelFor(service, entry) }));
}

function broadcastRecents() {
  const payload = {
    service: settings.activeService,
    items: recentConversationsFor(settings.activeService),
  };
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('recents-updated', payload);
  }
}

// Called on every navigation inside a chat view. Only conversation URLs are
// recorded; the new-chat landing page and login routes are ignored.
function recordConversation(service, url) {
  const hit = matchConversation(service, url);
  if (!hit) return;

  const prev = serviceRecents(service);
  const existing = prev.find((e) => e && e.id === hit.id);
  const entry = {
    id: hit.id,
    url: hit.url,
    title: (existing && existing.title) || '',
    ts: Date.now(),
  };
  settings.recentConversations[service] = upsertRecent(
    prev,
    entry,
    MAX_RECENTS_PER_SERVICE
  );
  saveSettings();
  broadcastRecents();
}

function refreshConversationTitle(service, url, title) {
  if (typeof title !== 'string' || !title.trim()) return;
  const hit = matchConversation(service, url);
  if (!hit) return;

  const prev = serviceRecents(service);
  if (!prev.some((e) => e && e.id === hit.id)) return;

  const next = updateTitle(prev, hit.id, title.trim());
  if (next === prev) return;

  settings.recentConversations[service] = next;
  saveSettings();
  broadcastRecents();
}

// Right-hand search/editor sidebar sizing lives in ./main/layout so the same
// math can be unit-tested with plain Node (no Electron required).

function createChatView(service) {
  const nonce = crypto.randomBytes(16).toString('hex');
  chatViewNonces.set(service, nonce);

  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'chat-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      partition: `persist:${service}`,
      backgroundThrottling: false,
      additionalArguments: [
        `--aide-nonce=${nonce}`,
        `--aide-service=${service}`,
        ...(process.env.ATTACH_DEBUG === '1' ? ['--aide-debug=1'] : []),
      ],
    },
  });

  if (TEST_MODE) {
    // Hermetic fixture page; never hits the network or requires a login.
    view.webContents.loadFile(
      path.join(__dirname, 'tests', 'e2e', 'fixtures', 'chat', `${service}.html`)
    );
  } else {
    view.webContents.loadURL(CHAT_URLS[service]);
  }

  view.webContents.on('did-finish-load', () => {
    layoutChatViews();
    setTimeout(layoutChatViews, 120);
    setTimeout(layoutChatViews, 400);
    if (!TEST_MODE) installCredentialHandlers(service, view.webContents, nonce);
  });

  view.webContents.on('did-frame-finish-load', () => layoutChatViews());

  view.webContents.on('did-navigate-in-page', () => {
    if (!TEST_MODE) installCredentialHandlers(service, view.webContents, nonce);
  });

  // Track in-page navigations to conversation URLs for the quick bar.
  view.webContents.on('did-navigate', (_e, url) => recordConversation(service, url));
  view.webContents.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (isMainFrame === false) return;
    recordConversation(service, url);
  });
  view.webContents.on('page-title-updated', (_e, title) => {
    try {
      refreshConversationTitle(service, view.webContents.getURL(), title);
    } catch {}
  });

  return view;
}

function broadcastIndexUpdate(count) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('index-updated', count);
  }
}

function getOrCreateChatView(service) {
  let view = chatViews.get(service);
  if (view && !view.webContents.isDestroyed()) return view;

  view = createChatView(service);
  chatViews.set(service, view);

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.contentView.addChildView(view);
    layoutChatViews();
    // Re-raise the terminal overlay: addChildView puts the newest view on top.
    raiseTerminalView();
  }
  return view;
}

function setActiveService(service) {
  if (!CHAT_URLS[service]) return false;
  settings.activeService = service;
  saveSettings();
  getOrCreateChatView(service);
  chatView = chatViews.get(service);
  layoutChatViews();
  broadcastRecents();
  return true;
}

function layoutChatViews({ nudge = false } = {}) {
  if (!mainWindow) return;

  const { width, height } = mainWindow.getContentBounds();
  const reserved = sidePanelVisible ? sidePanelWidthFor(settings.sidePanelWidth, width) : 0;
  const activeBounds = chatVisible
    ? {
        x: 0,
        y: TOOLBAR_HEIGHT,
        width: Math.max(0, width - reserved),
        height: Math.max(0, height - TOOLBAR_HEIGHT),
      }
    : { x: 0, y: 0, width: 0, height: 0 };

  for (const [service, view] of chatViews) {
    if (view.webContents.isDestroyed()) continue;

    if (service === settings.activeService) {
      view.setBounds(activeBounds);

      if (nudge && activeBounds.width > 2 && activeBounds.height > 2) {
        // A 1px change forces the embedded renderer to recompute layout.
        // Revert on the next frame.
        view.setBounds({
          ...activeBounds,
          width: activeBounds.width + 1,
          height: activeBounds.height + 1,
        });
        setTimeout(() => {
          if (!view.webContents.isDestroyed()) view.setBounds(activeBounds);
        }, 16);
      }
    } else {
      view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
  }

  layoutTerminalView();
}

function updateViewBounds() {
  layoutChatViews({ nudge: true });
}

function setChatViewVisible(visible) { 
  chatVisible = Boolean(visible); 
  layoutChatViews(); 
}

// ---------- Terminal (command runner) ----------
// A WebContentsView layered *above* the chat views. Collapsed it is a small
// floating button in the bottom-right; expanded it spans the chat area at the
// bottom. It overlays chat without ever resizing it.

function createTerminalView() {
  if (terminalView && !terminalView.webContents.isDestroyed()) return terminalView;

  terminalView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'terminal-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  if (typeof terminalView.setBackgroundColor === 'function') {
    terminalView.setBackgroundColor('#1c1c1e');
  }
  terminalView.webContents.loadFile(path.join(__dirname, 'ui', 'terminal.html'));
  terminalView.webContents.on('did-finish-load', () => {
    layoutTerminalView();
    pushTerminalState();
  });

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.contentView.addChildView(terminalView);
    layoutTerminalView();
  }
  return terminalView;
}

// addChildView always appends on top, so any later chat view would cover the
// terminal. Re-adding it moves it back to the top of the z-order.
function raiseTerminalView() {
  if (!terminalView || terminalView.webContents.isDestroyed()) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (typeof mainWindow.contentView.removeChildView === 'function') {
      mainWindow.contentView.removeChildView(terminalView);
    }
  } catch {}
  try {
    mainWindow.contentView.addChildView(terminalView);
  } catch {}
}

function terminalCwd() {
  return resolveTerminalCwd(settings.sources, os.homedir());
}

function layoutTerminalView() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!terminalView || terminalView.webContents.isDestroyed()) return;

  const { width, height } = mainWindow.getContentBounds();
  const reserved = sidePanelVisible ? sidePanelWidthFor(settings.sidePanelWidth, width) : 0;
  const availWidth = Math.max(0, width - reserved);

  if (!terminalOpen) {
    terminalView.setBounds({
      x: Math.max(0, availWidth - TERMINAL_FAB_SIZE - TERMINAL_FAB_MARGIN),
      y: Math.max(0, height - TERMINAL_FAB_SIZE - TERMINAL_FAB_MARGIN),
      width: TERMINAL_FAB_SIZE,
      height: TERMINAL_FAB_SIZE,
    });
    return;
  }

  const panelHeight = terminalHeightFor(settings.terminalHeight, height);
  terminalView.setBounds({
    x: 0,
    y: Math.max(0, height - panelHeight),
    width: availWidth,
    height: panelHeight,
  });
}

function terminalState() {
  return {
    open: terminalOpen,
    height: terminalHeightFor(
      settings.terminalHeight,
      mainWindow && !mainWindow.isDestroyed()
        ? mainWindow.getContentBounds().height
        : 860
    ),
    cwd: terminalCwd(),
    running: terminalRunner.running,
  };
}

function pushTerminalState() {
  if (!terminalView || terminalView.webContents.isDestroyed()) return;
  terminalView.webContents.send('terminal-state', terminalState());
}

function setTerminalOpen(open) {
  terminalOpen = Boolean(open);
  if (!terminalView) createTerminalView();
  layoutTerminalView();
  raiseTerminalView();
  pushTerminalState();
  return terminalOpen;
}

function activeServiceForWebContents(wc) {
  try {
    return getActiveService(wc.getURL());
  } catch {
    return 'unknown';
  }
}

function loadCreds() {
  if (credsCache) return credsCache;
  try {
    const buf = fs.readFileSync(CREDS_PATH);
    const json = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(buf)
      : buf.toString('utf8');
    credsCache = JSON.parse(json);
  } catch {
    credsCache = {};
  }
  return credsCache;
}

function saveCreds(creds) {
  credsCache = creds;
  const json = JSON.stringify(creds);
  const buf = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(json)
    : Buffer.from(json, 'utf8');
  fs.writeFileSync(CREDS_PATH, buf, { mode: 0o600 });
}

function buildAutofillScript(email, password) {
  return `(() => {
    // Refresh the stored credential on every injection so SPA navigations
    // (e.g. logout -> login page) refill with the latest values.
    window.__aideAutofillCreds = {
      email: ${JSON.stringify(email)},
      password: ${JSON.stringify(password)},
    };

    const EMAIL_SEL =
      'input[type="email"], input[name="email"], input[name="login"], ' +
      'input[name="username"], input[autocomplete="username"], ' +
      'input[autocomplete="email"], input[placeholder*="mail" i]';

    function setNativeValue(el, value) {
      const proto = Object.getPrototypeOf(el);
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input',  { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function fillNow() {
      const creds = window.__aideAutofillCreds || {};
      if (!creds.email) return false;
      let did = false;
      const e = document.querySelector(EMAIL_SEL);
      const p = document.querySelector('input[type="password"]');
      if (e && !e.value) { setNativeValue(e, creds.email);    did = true; }
      if (p && !p.value) { setNativeValue(p, creds.password); did = true; }
      const rm = document.querySelector(
        'input[type="checkbox"][name*="remember" i], ' +
        'input[type="checkbox"][id*="remember" i]'
      );
      if (rm && !rm.checked) rm.click();
      return did;
    }

    // Bind the focus listener once per page; it reads the live creds global.
    if (!window.__aideAutofillFocusBound) {
      window.__aideAutofillFocusBound = true;
      document.addEventListener('focusin', (ev) => {
        const t = ev.target;
        if (!t || !t.matches) return;
        if (t.matches(EMAIL_SEL) || t.matches('input[type="password"]')) {
          const creds = window.__aideAutofillCreds || {};
          if (!creds.email) return;
          const e = document.querySelector(EMAIL_SEL);
          const p = document.querySelector('input[type="password"]');
          if (e && !e.value) setNativeValue(e, creds.email);
          if (p && !p.value) setNativeValue(p, creds.password);
        }
      }, true);
    }

    // Re-arm the retry loop on every injection (the previous one may have
    // already given up after its 30s window).
    if (window.__aideAutofillIv) clearInterval(window.__aideAutofillIv);
    fillNow();
    let tries = 0;
    window.__aideAutofillIv = setInterval(() => {
      if (fillNow() || ++tries > 120) {
        clearInterval(window.__aideAutofillIv);
        window.__aideAutofillIv = null;
      }
    }, 250);
  })();`;
}

async function tryAutofill(service, wc) {
  const c = loadCreds()[service];
  if (!c || !c.email || !c.password) return;
  try {
    await wc.executeJavaScript(buildAutofillScript(c.email, c.password), true);
  } catch {}
}

const fileIndexer = new FileIndexer();

// ---------- Edit-mode state ----------
let editMode = false;
const editSet = new Set();                       
const MAX_EDIT_FILE_BYTES = 100 * 1024;          
const MAX_SAVE_FILE_BYTES = 10 * 1024 * 1024;    // keep in step with get-file-content
const EDIT_PROMPT_PATH = path.join(app.getPath('userData'), 'edit-prompt.md');

// ---------- Window Creation ----------

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 480,
    minHeight: 600,
    title: 'Aide',
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    
  });

  mainWindow.loadFile(path.join(__dirname, 'ui', 'index.html'));

  // Pre-initialize the default services plus whatever was last active.
  // GLM/Kimi/Claude/ChatGPT are created lazily on first switch to keep
  // startup light.
  for (const service of new Set(['deepseek', 'gemini', settings.activeService])) {
    if (CHAT_URLS[service]) getOrCreateChatView(service);
  }

  chatView = chatViews.get(settings.activeService);

  // Layer the terminal overlay above the (already-added) chat views.
  createTerminalView();

  mainWindow.on('resize', updateViewBounds);
  mainWindow.on('maximize', updateViewBounds);
  mainWindow.on('unmaximize', updateViewBounds);
  mainWindow.on('show', updateViewBounds);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    // Delay slightly to ensure window DPI scaling has stabilized
    [0, 40, 150, 400, 800].forEach((ms) => setTimeout(updateViewBounds, ms));
  });

  mainWindow.on('closed', () => {
    terminalRunner.killAll();
    for (const v of chatViews.values()) {
      try { if (!v.webContents.isDestroyed()) v.webContents.close(); } catch {}
    }
    try {
      if (terminalView && !terminalView.webContents.isDestroyed()) {
        terminalView.webContents.close();
      }
    } catch {}
    terminalView = null;
    chatViews.clear();
    chatViewNonces.clear();
    mainWindow = null;
    chatView = null;
  });
}

function installCredentialHandlers(service, wc, nonce) {
  if (wc.isDestroyed()) return;

  const saved = loadCreds()[service];
  const fill = saved && saved.email
    ? wc.executeJavaScript(buildAutofillScript(saved.email, saved.password), true)
        .catch(() => {})
    : Promise.resolve();

  fill.then(() => {
    if (wc.isDestroyed()) return;
    wc.executeJavaScript(buildLoginWatcherScript(nonce, service), true)
      .catch(() => {});
  });
}

function buildLoginWatcherScript(nonce, service) {
  return `(() => {
    const NONCE   = ${JSON.stringify(nonce)};
    const SERVICE = ${JSON.stringify(service)};

    // Reset per-navigation capture state. Re-injection must NOT early-return:
    // an SPA can navigate back to a login form without a full page reload.
    window.__aideWatcherPending = null;
    window.__aideWatcherSaved = false;
    window.__aideWatcherLoggedInSince = 0;

    const EMAIL_SEL =
      'input[type="email"], input[name="email"], input[name="login"], ' +
      'input[name="username"], input[autocomplete="username"], ' +
      'input[autocomplete="email"], input[placeholder*="mail" i]';

    function remember() {
      const e = document.querySelector(EMAIL_SEL);
      const p = document.querySelector('input[type="password"]');
      if (e && p && e.value && p.value) {
        window.__aideWatcherPending = { email: e.value.trim(), password: p.value };
      }
    }
    window.__aideRemember = remember;

    function looksLoggedIn() {
      if (SERVICE === 'deepseek') {
        return location.hostname.includes('deepseek.com')
            && !location.pathname.startsWith('/sign_in')
            && !location.pathname.startsWith('/sign-up')
            && !document.querySelector('input[type="password"]');
      }
      if (SERVICE === 'gemini') {
        return location.hostname.includes('gemini.google.com')
            && !document.querySelector('input[type="password"]');
      }
      if (SERVICE === 'glm') {
        return location.hostname.includes('z.ai')
            && !document.querySelector('input[type="password"]');
      }
      if (SERVICE === 'kimi') {
        return (location.hostname.includes('kimi.com')
             || location.hostname.includes('moonshot.cn'))
            && !document.querySelector('input[type="password"]');
      }
      if (SERVICE === 'chatgpt') {
        return (location.hostname.includes('chatgpt.com')
             || location.hostname.includes('chat.openai.com'))
            && !document.querySelector('input[type="password"]');
      }
      if (SERVICE === 'claude') {
        return location.hostname.includes('claude.ai')
            && !document.querySelector('input[type="password"]');
      }
      return false;
    }

    function startPolling() {
      if (window.__aidePoller) return;
      let tries = 0;
      window.__aidePoller = setInterval(() => {
        tries++;
        const pending = window.__aideWatcherPending;
        if (pending && !window.__aideWatcherSaved && looksLoggedIn()) {
          // Wait for ~1.5s of stable "logged in" state before offering to
          // save, so a transient render can't trigger a false prompt.
          if (!window.__aideWatcherLoggedInSince) {
            window.__aideWatcherLoggedInSince = Date.now();
            return;
          }
          if (Date.now() - window.__aideWatcherLoggedInSince < 1500) return;

          window.__aideWatcherSaved = true;
          window.postMessage({
            __aide_nonce: NONCE,
            type: 'credentials',
            email: pending.email,
            password: pending.password,
          }, '*');
          window.__aideWatcherPending = null;
          clearInterval(window.__aidePoller);
          window.__aidePoller = null;
        } else {
          if (!looksLoggedIn()) window.__aideWatcherLoggedInSince = 0;
          if (tries > 120) {
            clearInterval(window.__aidePoller);
            window.__aidePoller = null;
          }
        }
      }, 500);
    }
    window.__aideStartPolling = startPolling;

    // Bind listeners once per page load; handlers read live window state.
    if (!window.__aideWatcherBound) {
      window.__aideWatcherBound = true;
      document.addEventListener('input',  () => window.__aideRemember(), true);
      document.addEventListener('change', () => window.__aideRemember(), true);
      document.addEventListener('submit', () => window.__aideRemember(), true);
      document.addEventListener('click', (ev) => {
        const btn = ev.target && ev.target.closest &&
                    ev.target.closest('button, [role="button"], input[type="submit"]');
        if (!btn) return;
        const label = (btn.innerText || btn.value || '').toLowerCase();
        if (/sign\\s*in|log\\s*in|continue|next|submit/.test(label)) window.__aideRemember();
      }, true);

      document.addEventListener('input',  () => window.__aideStartPolling(), true);
      document.addEventListener('change', () => window.__aideStartPolling(), true);
      document.addEventListener('submit', () => window.__aideStartPolling(), true);
      document.addEventListener('click',  () => window.__aideStartPolling(), true);
    }
  })();`;
}

// ---------- File Indexer Initialization ----------

function initIndexer() {
  fileIndexer.setSources(settings.sources || []);
    fileIndexer.setFileSelection({
      disabledPaths: settings.disabledPaths || [],
      pinnedFiles: settings.pinnedFiles || [],
    });
    fileIndexer.on('index-updated', (count) => broadcastIndexUpdate(count)); 
  fileIndexer
    .buildIndex()
    .then(() => {
      fileIndexer.startWatching();
      console.log(`[main] Indexed ${fileIndexer.index.length} files.`);
      broadcastIndexUpdate(fileIndexer.index.length);
    })
    .catch((err) => console.error('[main] Index build failed:', err));
}

// ---------- IPC: File Search & Prompt Item ----------

ipcMain.handle('save-file', async (_e, payload = {}) => {
  try {
    const { filePath, content } = payload;
    if (typeof filePath !== 'string' || typeof content !== 'string') {
      return { ok: false, error: 'Invalid payload' };
    }
    const abs = path.resolve(filePath);
    if (!isInsideWorkspace(abs, allSourcePaths())) {
      return { ok: false, error: 'Path outside workspace' };
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_SAVE_FILE_BYTES) {
      return { ok: false, error: 'Content too large to save (>10 MB)' };
    }
    const stat = await fs.promises.stat(abs).catch(() => null);
    if (!stat || !stat.isFile()) {
      return { ok: false, error: 'Target is not a file' };
    }
    await fs.promises.writeFile(abs, content, 'utf-8');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('search-files', (event, query) => {
  try {
    const q = (query || '').toLowerCase();
    const results = fileIndexer.search(query || '').map((f) => ({
      path: f.path,
      relPath: f.relPath,
      size: f.size,
      isText: f.isText,
    }));

    if (editMode && fs.existsSync(EDIT_PROMPT_PATH)) {
      const rel = 'edit-prompt.md';
      if (!q || rel.includes(q)) {
        let size = 0;
        try { size = fs.statSync(EDIT_PROMPT_PATH).size; } catch {}
        results.unshift({
          path: EDIT_PROMPT_PATH,
          relPath: rel,
          size,
          isText: true,
          inline: true,
        });
      }
    }
    return results;
  } catch (err) {
    console.error('[main] search-files error:', err);
    return [];
  }
});

ipcMain.handle('search-contents', async (_e, opts = {}) => {
  try {
    return await searchWorkspace({
      opts: {
        query: opts.query || '',
        caseSensitive: Boolean(opts.caseSensitive),
        regex: Boolean(opts.regex),
        wholeWord: Boolean(opts.wholeWord),
      },
      roots: enabledSourcePaths(),
      files: fileIndexer.index,
    });
  } catch (err) {
    return { ok: false, engine: 'rg', command: null, results: [], truncated: false,
      error: err.message };
  }
});

ipcMain.handle('get-file-content', async (event, filePath) => {
  try {
    const abs = path.resolve(filePath);
    const isPrompt = abs === path.resolve(EDIT_PROMPT_PATH);
    if (!isPrompt && !isInsideWorkspace(abs, allSourcePaths())) {
      return { error: 'Path outside workspace' };
    }
    const stat = await fs.promises.stat(abs);
    if (stat.size > 10 * 1024 * 1024) {
      return { error: 'File too large to inline (>10 MB)' };
    }
    const content = await fs.promises.readFile(abs, 'utf-8');
    return { content };
  } catch (err) {
    return { error: err.message };
  }
});

// ---------- IPC: Edit Mode & Tag Set ----------

ipcMain.handle('set-edit-mode', (_e, on) => {
  editMode = Boolean(on);
  return editMode;
});

ipcMain.handle('get-edit-mode', () => editMode);

ipcMain.on('tag-file', (_e, filePath) => {
  if (!editMode || !filePath) return;
  const abs = path.resolve(filePath);
  if (!isInsideWorkspace(abs, allSourcePaths())) return;

  editSet.add(abs);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('edit-set-changed', Array.from(editSet));
  }
});

ipcMain.handle('get-edit-set', () => Array.from(editSet));

ipcMain.handle('remove-edit-tag', (_e, filePath) => {
  editSet.delete(path.resolve(filePath));
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('edit-set-changed', Array.from(editSet));
  }
  return Array.from(editSet);
});

ipcMain.handle('clear-edit-set', () => {
  editSet.clear();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('edit-set-changed', []);
  }
  return [];
});

// ---------- IPC: Build Prompt File ----------

async function loadEditTargets(paths) {
  const loaded = [];
  for (const p of paths) {
    const abs = path.resolve(p);
    if (!isInsideWorkspace(abs, allSourcePaths())) {
      throw new Error(`File outside workspace: ${abs}`);
    }
    const stat = await fs.promises.stat(abs);
    if (stat.size > MAX_EDIT_FILE_BYTES) {
      throw new Error(`File too large to edit (${stat.size} bytes):${abs}`);
    }
    const content = await fs.promises.readFile(abs, 'utf8');
    loaded.push({
      path: abs,
      relPath: relativeToAnyWorkspace(abs, allSourcePaths()),
      content,
    });
  }
  return loaded;
}

ipcMain.handle('write-edit-instructions', async (_e, opts = {}) => {
  try {
    const { instruction, fromPlan, files } = opts;
    const targets = (files && files.length) ? files : Array.from(editSet);
    if (targets.length === 0) {
      return { ok: false, error: 'No files tagged. Turn on Edit mode, then /-mention files.' };
    }
    const loaded = await loadEditTargets(targets);
    const effectiveInstruction =
      instruction && instruction.trim()
        ? instruction
        : '(Apply the plan from your previous response.)';
    const prompt = buildEditPrompt(effectiveInstruction, loaded, {
      fromPlan: Boolean(fromPlan),
    });
    await fs.promises.writeFile(EDIT_PROMPT_PATH, prompt, 'utf8');
    return {
      ok: true,
      path: EDIT_PROMPT_PATH,
      relPath: 'edit-prompt.md',
      bytes: Buffer.byteLength(prompt, 'utf8'),
      fileCount: loaded.length,
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// ---------- IPC: Chat Scraping & Validation ----------

const SCRAPE_LAST_ASSISTANT_JS = `(() => {
  const roleSelectors = [
    '[data-message-author-role="assistant"]',
    '[data-role="assistant"]',
    '[class*="assistant"] [class*="markdown"]',
  ];
  for (const sel of roleSelectors) {
    const nodes = document.querySelectorAll(sel);
    if (nodes.length) {
      const t = (nodes[nodes.length - 1].innerText || '').trim();
      if (t) return t;
    }
  }
  const selectors = ['[class*="ds-markdown"]', 'message-content',
                     '[class*="message-content"]', '.prose'];
  for (const sel of selectors) {
    const nodes = document.querySelectorAll(sel);
    for (let i = nodes.length - 1; i >= 0; i--) {
      const t = (nodes[i].innerText || '').trim();
      if (t.includes('<<<<<<< SEARCH')) return t;
    }
  }
  return '';
})()`;

ipcMain.handle('read-edits-from-chat', async () => {
  try {
    if (!chatView || chatView.webContents.isDestroyed()) {
      return { ok: false, error: 'Chat view not available' };
    }
    const raw = await chatView.webContents.executeJavaScript(
      SCRAPE_LAST_ASSISTANT_JS,
      true
    );
    if (!raw || !raw.trim()) {
      return { ok: false, error: 'No assistant message found in chat view' };
    }
    const edits = parseEdits(raw);
    if (edits.length === 0) {
      return {
        ok: false,
        error: 'No SEARCH/REPLACE blocks found in the last assistant message',
        raw,
      };
    }
    const result = validateEdits(edits, allSourcePaths());
    return {
      ok: result.ok,
      error: result.error,
      edits: result.edits.map((e) => ({
        file: e.file,
        absPath: e.absPath,
        oldText: e.oldText,
        newText: e.newText,
        error: e.error,
      })),
      raw,
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// ---------- IPC: Apply Edits ----------

ipcMain.handle('apply-edits', async (_e, { edits }) => {
  try {
    const validated = validateEdits(edits, allSourcePaths());
    // Blocks apply independently; invalid ones are reported, not fatal.
    const results = applyEdits(validated.edits);
    // applyEdits reports the original (possibly relative) `file` plus the
    // resolved `absPath`; the edit set stores absolute paths.
    for (const r of results) if (r.ok) editSet.delete(r.absPath || r.file);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edit-set-changed', Array.from(editSet));
    }
    return { ok: results.every((r) => r.ok), results };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// ---------- IPC: Edit Panel (prompt template + text-to-edits) ----------

ipcMain.handle('get-edit-prompt', () => settings.editPrompt || DEFAULT_EDIT_PROMPT);

ipcMain.handle('set-edit-prompt', (_e, text) => {
  if (typeof text !== 'string') return settings.editPrompt || DEFAULT_EDIT_PROMPT;
  settings.editPrompt = text;
  saveSettings();
  return settings.editPrompt;
});

ipcMain.handle('reset-edit-prompt', () => {
  settings.editPrompt = DEFAULT_EDIT_PROMPT;
  saveSettings();
  return settings.editPrompt;
});

// Parse raw assistant text pasted into the Edit panel into validated edits.
// Shared by preview and apply so both agree on matches.
function parseValidateFromText(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { error: 'No text to apply' };
  }
  const edits = parseEdits(raw);
  if (edits.length === 0) {
    return { error: 'No SEARCH/REPLACE blocks or DELETE FILE actions found' };
  }
  return { edits, validated: validateEdits(edits, allSourcePaths()) };
}

// Preview the parsed reply as unified diffs without writing anything.
ipcMain.handle('preview-edits', async (_e, raw) => {
  try {
    const parsed = parseValidateFromText(raw);
    if (parsed.error) return { ok: false, error: parsed.error };
    return previewEdits(parsed.validated.edits);
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// Apply the parsed reply. Blocks are independent: valid ones apply even when
// others fail, and the response enumerates what happened per block.
ipcMain.handle('apply-edits-from-text', async (_e, raw) => {
  try {
    const parsed = parseValidateFromText(raw);
    if (parsed.error) return { ok: false, error: parsed.error };

    const validated = parsed.validated.edits;
    const results = [];
    for (const e of validated) {
      if (!e.ok) {
        results.push({ file: e.file, ok: false, error: e.error, action: e.action });
        continue;
      }
      results.push(applyOne(e));
    }

    for (const r of results) if (r.ok) editSet.delete(r.absPath || r.file);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edit-set-changed', Array.from(editSet));
    }

    const applied = results.filter((r) => r.ok).length;
    const failed = results.length - applied;
    return {
      ok: failed === 0,
      applied,
      failed,
      total: results.length,
      results,
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// Focus the active chat composer and insert the given text at the caret.
// Mirrors the insertion logic in chat-preload.js, which cannot be reached from
// the renderer because the chat view is a separate WebContentsView.
function buildInsertIntoChatScript(text) {
  const serialized = JSON.stringify(text);
  return `(() => {
    const text = ${serialized};
    const isEditable = (el) => {
      if (!el) return false;
      if (el.tagName === 'TEXTAREA') return true;
      if (el.tagName === 'INPUT' && el.type === 'text') return true;
      return el.isContentEditable;
    };
    const candidates = Array.from(document.querySelectorAll(
      'textarea, input[type="text"], [contenteditable="true"], [role="textbox"]'
    )).filter((el) => isEditable(el) && el.offsetParent !== null);
    if (candidates.length === 0) return { ok: false, error: 'No chat input found' };
    const el = candidates[candidates.length - 1];
    el.focus();

    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value')?.set;
      const joined = (el.value || '') + text;
      if (setter) setter.call(el, joined); else el.value = joined;
      el.setSelectionRange(joined.length, joined.length);
    } else {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      if (sel) { sel.removeAllRanges(); sel.addRange(range); }
      const ok = document.execCommand('insertText', false, text);
      if (!ok) el.textContent = (el.textContent || '') + text;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  })()`;
}

ipcMain.handle('insert-into-chat', async (_e, text) => {
  try {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, error: 'Nothing to insert' };
    }
    const view = chatViews.get(settings.activeService);
    const wc = view && view.webContents;
    if (!wc || wc.isDestroyed()) {
      return { ok: false, error: 'Chat view not available' };
    }
    const res = await wc.executeJavaScript(buildInsertIntoChatScript(text), true);
    return res && typeof res === 'object' ? res : { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// ---------- IPC: CDP File Attachment (driver + adapter registry) ----------

ipcMain.handle('attach-file', async (_event, payload) => {
  // Backwards-compatible: callers may pass a bare path string or { filePath }.
  const filePath = typeof payload === 'string' ? payload : payload && payload.filePath;

  if (!filePath) return { success: false, error: 'No file path supplied' };

  const view = chatViews.get(settings.activeService);
  const wc = view && view.webContents;
  if (!wc || wc.isDestroyed()) {
    return { success: false, error: 'Chat view not available' };
  }

  return attachFileToService(wc, settings.activeService, filePath);
});

// ---------- IPC: Sources & File Selection ----------

function sourcesPayload() {
  return (settings.sources || []).map((s) => {
    const files = fileIndexer.index.filter((f) => sourceFilePath(f.path, [s.path]));
    return {
      path: s.path,
      enabled: s.enabled !== false,
      label: s.label || null,
      fileCount: files.length,
      pinnedCount: files.filter((f) => f.pinned).length,
    };
  });
}

async function rebuildAndBroadcast() {
  fileIndexer.setSources(settings.sources || []);
  fileIndexer.setFileSelection({
    disabledPaths: settings.disabledPaths || [],
    pinnedFiles: settings.pinnedFiles || [],
  });
  await fileIndexer.buildIndex();
  fileIndexer.startWatching();
  broadcastIndexUpdate(fileIndexer.index.length);
}

async function addSourceFromDialog() {
  if (!mainWindow) return false;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    title: 'Select a folder to index',
  });

  if (result.canceled || result.filePaths.length === 0) return false;

  const newPath = path.resolve(result.filePaths[0]);
  if (settings.sources.some((s) => s.path === newPath)) return false;
  settings.sources.push({ path: newPath, enabled: true, label: null });
  saveSettings();
  await rebuildAndBroadcast();
  return true;
}

function pruneSourceState(targetPath) {
  const under = (p) => {
    const rel = path.relative(targetPath, p);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  settings.disabledPaths = (settings.disabledPaths || []).filter((p) => !under(p));
  settings.pinnedFiles = (settings.pinnedFiles || []).filter((p) => !under(p));
}

async function removeSourceInternal(sourcePath) {
  const targetPath = path.resolve(sourcePath);
  const before = settings.sources.length;
  settings.sources = settings.sources.filter((s) => s.path !== targetPath);
  if (settings.sources.length === before) return false;
  pruneSourceState(targetPath);
  saveSettings();
  await rebuildAndBroadcast();
  return true;
}

ipcMain.handle('get-sources', () => sourcesPayload());

ipcMain.handle('add-source', async () => {
  await addSourceFromDialog();
  return sourcesPayload();
});

ipcMain.handle('remove-source', async (_e, sourcePath) => {
  await removeSourceInternal(sourcePath);
  return sourcesPayload();
});

ipcMain.handle('set-source-enabled', async (_e, sourcePath, enabled) => {
  const target = (settings.sources || []).find((s) => s.path === path.resolve(sourcePath));
  if (target) {
    target.enabled = Boolean(enabled);
    saveSettings();
    await rebuildAndBroadcast();
  }
  return sourcesPayload();
});

ipcMain.handle('list-source-files', async (_e, sourcePath) => {
  const target = path.resolve(sourcePath || '');
  const source = (settings.sources || []).find((s) => s.path === target);
  if (!source) return [];
  return fileIndexer.scanDirectory(target);
});

ipcMain.handle('set-path-enabled', async (_e, filePath, enabled) => {
  const abs = path.resolve(filePath || '');
  if (!filePath || !sourceFilePath(abs)) return sourcesPayload();
  const set = new Set(settings.disabledPaths || []);
  if (enabled) {
    for (const p of Array.from(set)) {
      if (p === abs) set.delete(p);
    }
  } else {
    set.add(abs);
  }
  settings.disabledPaths = Array.from(set);
  saveSettings();
  await rebuildAndBroadcast();
  return sourcesPayload();
});

ipcMain.handle('set-file-pinned', (_e, filePath, pinned) => {
  const abs = path.resolve(filePath || '');
  if (!filePath || !sourceFilePath(abs)) return settings.pinnedFiles || [];
  const set = new Set(settings.pinnedFiles || []);
  if (pinned) set.add(abs);
  else set.delete(abs);
  settings.pinnedFiles = Array.from(set);
  saveSettings();
  fileIndexer.setFileSelection({ pinnedFiles: settings.pinnedFiles });
  broadcastIndexUpdate(fileIndexer.index.length);
  return settings.pinnedFiles;
});

ipcMain.handle('get-index-size', () => fileIndexer.index.length);

ipcMain.handle('list-indexed-files', () => {
  return fileIndexer.index
    .slice()
    .sort((a, b) => a.relPath.localeCompare(b.relPath))
    .map((f) => ({
      path: f.path,
      relPath: f.relPath,
      isText: f.isText,
      pinned: Boolean(f.pinned),
    }));
});

// Legacy "workspace" wording: thin shims so older callers keep working.
ipcMain.handle('get-workspaces', () => allSourcePaths());

ipcMain.handle('add-workspace', async () => {
  await addSourceFromDialog();
  return allSourcePaths();
});

ipcMain.handle('remove-workspace', async (_e, workspacePath) => {
  await removeSourceInternal(workspacePath);
  return allSourcePaths();
});

// ---------- IPC: Service Switching ----------

ipcMain.handle('switch-service', async (_e, service) => {
  if (!CHAT_URLS[service]) {
    return { success: false, error: `Unknown service: ${service}` };
  }
  const target = service;
  if (target === settings.activeService) return { success: true, activeService: target };

  setActiveService(target);

  return { success: true, activeService: target };
});

ipcMain.handle('get-active-service-setting', () => settings.activeService);

// ---------- IPC: Quick bar (new chat + recent conversations) ----------

ipcMain.handle('get-recent-conversations', (_e, serviceArg) => {
  const service = CHAT_URLS[serviceArg] ? serviceArg : settings.activeService;
  return recentConversationsFor(service);
});

ipcMain.handle('open-conversation', async (_e, payload = {}) => {
  const { url } = payload;
  const requested = payload.service;
  const service = CHAT_URLS[requested] ? requested : settings.activeService;

  // Only ever navigate to a URL that really is a conversation for this
  // service; never let the renderer point the view at an arbitrary page.
  if (!matchConversation(service, url)) {
    return { success: false, error: 'Not a valid conversation URL' };
  }
  if (service !== settings.activeService) setActiveService(service);

  const view = chatViews.get(service);
  const wc = view && view.webContents;
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) {
    return { success: false, error: 'Chat view unavailable' };
  }
  await wc.loadURL(url);
  return { success: true, service, url };
});

ipcMain.handle('new-chat', async (_e, serviceArg) => {
  const service = CHAT_URLS[serviceArg] ? serviceArg : settings.activeService;
  if (service !== settings.activeService) setActiveService(service);

  const view = chatViews.get(service);
  const wc = view && view.webContents;
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) {
    return { success: false, error: 'Chat view unavailable' };
  }

  // Some services (Gemini) only start a new chat through an in-page shortcut;
  // navigating to the base URL just reopens the previous conversation.
  const shortcut = newChatShortcut(service);
  if (shortcut && typeof wc.sendInputEvent === 'function') {
    if (typeof wc.focus === 'function') wc.focus();
    const key = { keyCode: shortcut.keyCode, modifiers: shortcut.modifiers };
    wc.sendInputEvent({ type: 'keyDown', ...key });
    wc.sendInputEvent({ type: 'keyUp', ...key });
    return { success: true, service, mode: 'shortcut' };
  }

  const url = newChatUrl(service);
  if (!url) return { success: false, error: `No new-chat URL for ${service}` };
  await wc.loadURL(url);
  return { success: true, service, mode: 'url', url };
});


ipcMain.handle('get-active-service', (event) => activeServiceForWebContents(event.sender));

ipcMain.handle('set-chat-visible', (event, visible) => {
  setChatViewVisible(Boolean(visible));
  return true;
});

ipcMain.handle('set-side-panel-visible', (event, visible) => {
  sidePanelVisible = Boolean(visible);
  layoutChatViews({ nudge: true });
  return true;
});

ipcMain.handle('set-side-panel-width', (event, width, persist = true) => {
  const { width: winWidth } = mainWindow ? mainWindow.getContentBounds() : { width: 1280 };
  settings.sidePanelWidth = clampSidePanelWidth(width, winWidth);
  if (persist) saveSettings();
  layoutChatViews({ nudge: true });
  return settings.sidePanelWidth;
});

ipcMain.handle('get-side-panel-width', () => {
  const { width } = mainWindow ? mainWindow.getContentBounds() : { width: 1280 };
  return sidePanelWidthFor(settings.sidePanelWidth, width);
});

// ---------- IPC: Terminal ----------

function sendToTerminal(channel, payload) {
  if (!terminalView || terminalView.webContents.isDestroyed()) return;
  terminalView.webContents.send(channel, payload);
}

ipcMain.handle('terminal-get-state', () => terminalState());

ipcMain.handle('terminal-set-open', (_e, open) => setTerminalOpen(open));

ipcMain.handle('terminal-set-height', (_e, height, persist = true) => {
  const { height: winHeight } = mainWindow
    ? mainWindow.getContentBounds()
    : { height: 860 };
  settings.terminalHeight = clampTerminalHeight(height, winHeight);
  if (persist) saveSettings();
  layoutTerminalView();
  pushTerminalState();
  return settings.terminalHeight;
});

ipcMain.handle('terminal-run', (_e, payload = {}) => {
  if (!terminalView) createTerminalView();
  const result = terminalRunner.run(payload.command, {
    cwd: terminalCwd(),
    onData: (stream, data) => sendToTerminal('terminal-output', { stream, data }),
    onExit: (info) => {
      sendToTerminal('terminal-exit', info);
      pushTerminalState();
    },
  });
  if (result.ok) pushTerminalState();
  return result;
});

ipcMain.handle('terminal-kill', () => {
  const killed = terminalRunner.kill();
  pushTerminalState();
  return killed;
});

ipcMain.handle('save-credentials', (_e, { service, email, password }) => {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, error: 'OS keychain unavailable; refusing to save plaintext.' };
  }
  if (!service || !email || !password) return { ok: false, error: 'Missing fields' };
  const creds = loadCreds();
  creds[service] = { email, password };
  saveCreds(creds);
  return { ok: true };
});

ipcMain.handle('clear-credentials', (_e, service) => {
  const creds = loadCreds();
  if (service) delete creds[service]; else credsCache = {};
  saveCreds(credsCache);
  return { ok: true };
});

ipcMain.handle('has-credentials', (_e, service) => {
  const c = loadCreds()[service];
  return Boolean(c && c.email);
});

ipcMain.on('chat-credentials-captured', async (_e, { service, email, password }) => {
  if (!service || !email || !password) return;

  const creds = loadCreds();
  const prev = creds[service] || {};
  // Don't nag: skip if already saved unchanged, or the user chose "Never".
  if (prev.never) return;
  if (prev.email === email && prev.password === password) return;
  if (savePromptOpen) return;

  if (!safeStorage.isEncryptionAvailable()) {
    console.warn('[creds] safeStorage unavailable; not offering to save.');
    return;
  }

  const label = SERVICE_LABELS[service] || service;
  const opts = {
    type: 'question',
    buttons: ['Save', 'Never', 'Not now'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    title: 'Save password?',
    message: `Save password for ${label}?`,
    detail:
      `Username: ${email}\n\n` +
      'Aide will store it encrypted on this computer and fill it in next time.',
  };

  savePromptOpen = true;
  try {
    const { response } =
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, opts)
        : await dialog.showMessageBox(opts);

    if (response === 0) {
      const next = loadCreds();
      next[service] = { email, password };
      saveCreds(next);
      console.log('[creds] saved credentials for', service);
    } else if (response === 1) {
      const next = loadCreds();
      next[service] = { never: true };
      saveCreds(next);
      console.log('[creds] will not save credentials for', service);
    }
  } catch (err) {
    console.warn('[creds] save prompt failed:', err);
  } finally {
    savePromptOpen = false;
  }
});

ipcMain.handle('autofill-active', async () => {
  const wc = chatViews.get(settings.activeService)?.webContents;
  if (!wc || wc.isDestroyed()) return { ok: false, error: 'No active view' };
  await tryAutofill(settings.activeService, wc);
  return { ok: true };
});

// ---------- App Lifecycle ----------

// Read/write observation surface used only by the Playwright E2E suite. Gated
// behind AIDE_TEST so it never exists in a normal run.
if (TEST_MODE) {
  global.__aideTestHooks = {
    recents: (service) => recentConversationsFor(service || settings.activeService),
    recordNavigation: (service, url) => {
      recordConversation(service, url);
      return recentConversationsFor(service);
    },
    state: () => ({
      chatVisible,
      sidePanelVisible,
      activeService: settings.activeService,
      chatServices: [...chatViews.keys()],
      bounds: Object.fromEntries(
        [...chatViews]
          .filter(([, v]) => !v.webContents.isDestroyed())
          .map(([s, v]) => [s, v.getBounds()])
      ),
      terminalOpen,
      terminalBounds:
        terminalView &&
        !terminalView.webContents.isDestroyed() &&
        typeof terminalView.getBounds === 'function'
          ? terminalView.getBounds()
          : null,
    }),
    nonces: () => Object.fromEntries(chatViewNonces),
    fixtures: () => CHAT_URLS,
    resize: (width, height) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      mainWindow.setContentSize(width, height);
      return true;
    },
    attach: (service, filePath) => {
      const v = chatViews.get(service);
      if (!v || v.webContents.isDestroyed()) {
        return Promise.resolve({ success: false, error: 'Chat view not available' });
      }
      return attachFileToService(v.webContents, service, filePath);
    },
    evalChat: (service, expression) => {
      const v = chatViews.get(service);
      if (!v || v.webContents.isDestroyed()) return Promise.resolve(null);
      return v.webContents.executeJavaScript(expression, true).catch(() => null);
    },
    postToChat: (service, payload) => {
      const v = chatViews.get(service);
      if (!v || v.webContents.isDestroyed()) return Promise.resolve(false);
      return v.webContents.executeJavaScript(
        `window.postMessage(${JSON.stringify(payload)}, '*'); true;`
      );
    },
  };
}

app.whenReady().then(() => {
  if (process.platform === 'linux') {
    try {
      const backend = safeStorage.getSelectedStorageBackend?.();
      if (backend === 'basic_text') {
        console.warn(
          '[creds] No OS keyring detected; safeStorage is using the weak ' +
            '"basic_text" backend. Saved credentials are only weakly encrypted.'
        );
      }
    } catch {}
  }

  createWindow();
  initIndexer();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  fileIndexer.stopWatching();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  fileIndexer.stopWatching();
});