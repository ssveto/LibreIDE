const { app, BrowserWindow, WebContentsView, ipcMain, dialog, session } = require('electron');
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
  buildEditPromptFromPack,
  DEFAULT_EDIT_PROMPT,
} = require('./main/codeEditor');
const { refineInstruction } = require('./main/refinePrompt');
const { SemanticIndexer } = require('./main/embed/indexer');

const { safeStorage } = require('electron');

const { attachFileToService } = require('./main/attach/attach-driver');
const { searchWorkspace } = require('./main/search');
const {
  buildContextPack,
  formatPack,
  estimateTokens,
  findStaleItems,
  normalizeBudget: normalizePackBudget,
} = require('./main/contextPack');
const { expandSourceRename } = require('./main/sourceRename');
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
  buildUserAgent,
  applyClientHintsToSession,
  buildUserAgentDataScript,
} = require('./main/userAgent');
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
const QWEN_URL = 'https://chat.qwen.ai';
const MISTRAL_URL = 'https://chat.mistral.ai';
const MINIMAX_URL = 'https://chat.minimax.io';

// Remove the automation flag that marks this as a controlled browser
//app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

// Present a plain Chrome identity to every chat service instead of Electron's
// default UA, which advertises `Electron/<version>` and trips embedded-browser
// / bot heuristics. Client Hints are made to match per session in createChatView.
if (!process.env.AIDE_UA_DISABLED) {
  app.userAgentFallback = buildUserAgent();
}

if (!TEST_MODE) {
  try {
    require('electron-reloader')(module);
  } catch {}
}

let mainWindow = null;
let chatView = null;
let chatVisible = true;
const chatViews = new Map();   // service -> WebContentsView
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
  qwen: QWEN_URL,
  mistral: MISTRAL_URL,
  minimax: MINIMAX_URL,
};

const SERVICE_LABELS = {
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  glm: 'GLM',
  kimi: 'Kimi',
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  qwen: 'Qwen',
  mistral: 'Mistral',
  minimax: 'MiniMax',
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
  promptLibrary: [],
  packPrompt: '',
  recentConversations: {},
  terminalHeight: null,
  contextPackBudget: 32 * 1024,
  refinePrompts: true,
  semanticEnabled: false,
  semanticRerankAlpha: 0.5,
};

// Prompts always available in the Edit / Context Pack dropdowns. Built-ins
// cannot be deleted; users add their own on top of these.
const BUILTIN_PROMPTS = [
  {
    id: 'edit-default',
    scope: 'edit',
    name: 'Default SEARCH/REPLACE',
    text: DEFAULT_EDIT_PROMPT,
    builtin: true,
  },
  {
    id: 'pack-explain',
    scope: 'pack',
    name: 'Explain this code',
    text: 'Explain how the following code works. Walk through the main flow step by step, then call out anything surprising or risky.',
    builtin: true,
  },
  {
    id: 'pack-refactor',
    scope: 'pack',
    name: 'Plan a refactor',
    text: 'Propose a concrete refactor plan for the following code. List the steps in order and note any risks or behavior changes.',
    builtin: true,
  },
  {
    id: 'pack-review',
    scope: 'pack',
    name: 'Review for bugs',
    text: 'Review the following code for bugs, edge cases, and security issues. Be specific about inputs that break it.',
    builtin: true,
  },
];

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
  settings.contextPackBudget = normalizePackBudget(settings.contextPackBudget);
  settings.promptLibrary = normalizePromptLibrary(parsed.promptLibrary, settings.editPrompt);
  if (typeof settings.packPrompt !== 'string') settings.packPrompt = '';
  if (typeof settings.refinePrompts !== 'boolean') settings.refinePrompts = true;
  if (typeof settings.semanticEnabled !== 'boolean') settings.semanticEnabled = false;
  if (typeof settings.semanticRerankAlpha !== 'number' || settings.semanticRerankAlpha < 0 || settings.semanticRerankAlpha > 1) {
    settings.semanticRerankAlpha = 0.5;
  }
} catch {
  // First run
}

// Sanitize a stored prompt library. On first run (no array) migrate the legacy
// single `editPrompt` into a user entry so existing text is not lost.
function normalizePromptLibrary(raw, legacyEditPrompt) {
  if (!Array.isArray(raw)) {
    const list = [];
    if (typeof legacyEditPrompt === 'string' && legacyEditPrompt && legacyEditPrompt !== DEFAULT_EDIT_PROMPT) {
      list.push({ id: 'edit-custom', scope: 'edit', name: 'Custom', text: legacyEditPrompt });
    }
    return list;
  }
  return raw
    .filter((e) => e && typeof e === 'object' && typeof e.text === 'string')
    .map((e) => ({
      id: typeof e.id === 'string' && e.id ? e.id : `p-${Math.random().toString(36).slice(2, 10)}`,
      scope: e.scope === 'pack' ? 'pack' : 'edit',
      name: typeof e.name === 'string' && e.name ? e.name : 'Untitled',
      text: e.text,
    }));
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
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'chat-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      partition: `persist:${service}`,
      userAgent: buildUserAgent(),
      additionalArguments: [
        `--aide-service=${service}`,
        // Preloads are sandboxed by default and cannot require local modules,
        // so ship the main-world identity shim as an argument instead.
        `--aide-ua-data=${Buffer.from(buildUserAgentDataScript(), 'utf8').toString('base64')}`,
        ...(process.env.ATTACH_DEBUG === '1' ? ['--aide-debug=1'] : []),
      ],
    },
  });

  // Make the Client-Hint headers name the same Chrome build as the UA string.
  applyClientHintsToSession(session.fromPartition(`persist:${service}`));

  // Keep popups (OAuth / SSO) inside the same partition and identity instead of
  // letting Electron spawn a default-preferences window that shares no session.
  view.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: {
      autoHideMenuBar: true,
      backgroundColor: '#1c1c1e',
      webPreferences: {
        partition: `persist:${service}`,
        userAgent: buildUserAgent(),
        contextIsolation: true,
        nodeIntegration: false,
      },
    },
  }));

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
    installCredentialHandlers(service, view.webContents);
  });

  view.webContents.on('did-frame-finish-load', () => layoutChatViews());

  view.webContents.on('did-navigate-in-page', () => {
    installCredentialHandlers(service, view.webContents);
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

// Credentials are never injected as page-visible globals. The chat preload
// (isolated world) owns the autofill + login-watch logic; main only pushes the
// decoded credential over IPC when a view loads.
function pushCredentials(service, wc) {
  if (!wc || wc.isDestroyed()) return;
  const c = loadCreds()[service];
  if (!c || !c.email) return;
  try {
    wc.send('aide-autofill', { email: c.email, password: c.password });
  } catch {}
}

async function tryAutofill(service, wc) {
  pushCredentials(service, wc);
}

const fileIndexer = new FileIndexer();

// Background semantic index (opt-in). Created lazily; it never starts a worker
// until semantic search is enabled, so disabled installs pay nothing.
let semanticIndexer = null;

function semanticStorePath() {
  return path.join(app.getPath('userData'), 'vector-index.bin');
}

function semanticEmbedderKind() {
  // Tests use the deterministic stub; never load a native model in tests.
  if (process.env.AIDE_EMBEDDER === 'stub' || TEST_MODE) return 'stub';
  return 'real';
}

async function ensureSemanticIndexer() {
  if (semanticIndexer) return semanticIndexer;
  const kind = semanticEmbedderKind();
  let modelPath = null;
  if (kind === 'real') {
    try {
      const { resolveEffectiveModelPath } = require('./main/embed/model');
      modelPath = resolveEffectiveModelPath(app.getPath('userData'));
    } catch { /* model module unavailable */ }
  }
  semanticIndexer = new SemanticIndexer({
    workerKind: process.env.AIDE_WORKER === 'thread' ? 'thread' : 'auto',
    storePath: semanticStorePath(),
    embedderKind: kind,
    modelPath,
  });
  semanticIndexer.on('error', (err) => console.error('[main] semantic worker error:', err));
  await semanticIndexer.init();
  return semanticIndexer;
}

function broadcastSemanticStatus(status) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('semantic-status', status);
}

// Cached lexical reranker for the semantic path. Rebuilt if alpha changes.
let rerankerCache = null;
function rerankOptions() {
  const fallback = require('./main/embed/tuning').loadConfig().rerankAlpha;
  const alpha = settings.semanticRerankAlpha != null
    ? settings.semanticRerankAlpha
    : (typeof fallback === 'number' ? fallback : 0.5);
  if (rerankerCache && rerankerCache.alpha === alpha) return rerankerCache;
  const { makeLexicalReranker } = require('./main/embed/reranker');
  rerankerCache = { alpha, rerank: makeLexicalReranker({ alpha }) };
  return rerankerCache;
}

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
    mainWindow = null;
    chatView = null;
  });
}

function installCredentialHandlers(service, wc) {
  pushCredentials(service, wc);
}

// ---------- File Indexer Initialization ----------

function initIndexer() {
  fileIndexer.setSources(settings.sources || []);
    fileIndexer.setFileSelection({
      disabledPaths: settings.disabledPaths || [],
      pinnedFiles: settings.pinnedFiles || [],
    });
    fileIndexer.on('index-updated', (count) => broadcastIndexUpdate(count));
    fileIndexer.on('file-changed', (evt) => {
      if (!semanticIndexer || !evt || !evt.path) return;
      if (evt.type === 'unlink') {
        semanticIndexer.removeFile(path.resolve(evt.path)).catch(() => {});
        return;
      }
      const rec = fileIndexer.index.find((f) => f.path === evt.path);
      if (rec) semanticIndexer.scheduleFileChange(rec);
    });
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
      disabledPaths: settings.disabledPaths || [],
    });
  } catch (err) {
    return { ok: false, engine: 'rg', command: null, results: [], truncated: false,
      error: err.message };
  }
});

ipcMain.handle('build-context-pack', async (_e, opts = {}) => {
  try {
    const wantSemantic = Boolean(
      settings.semanticEnabled && !(opts.expand && opts.expand.semantic === false)
    );

    let semanticResults = null;
    if (wantSemantic) {
      const text = (opts.semanticQuery != null ? String(opts.semanticQuery) : String(opts.query || ''));
      if (text.trim()) {
        try {
          const idx = await ensureSemanticIndexer();
          const raw = await idx.query(text, 40);
          // Rerank before fusion so exact identifier/keyword matches rise above
          // merely-similar neighbours (see main/embed/reranker.js).
          semanticResults = raw.length ? rerankOptions().rerank(text, raw) : raw;
        } catch (err) {
          console.warn('[main] semantic query failed:', err.message);
          semanticResults = null;
        }
      }
    }

    return await buildContextPack({
      opts: {
        query: opts.query || '',
        caseSensitive: Boolean(opts.caseSensitive),
        regex: Boolean(opts.regex),
        wholeWord: Boolean(opts.wholeWord),
      },
      roots: enabledSourcePaths(),
      files: fileIndexer.index,
      disabledPaths: settings.disabledPaths || [],
      budgetBytes:
        opts.budgetBytes != null ? opts.budgetBytes : settings.contextPackBudget,
      expand: {
        references: !(opts.expand && opts.expand.references === false),
        imports: !(opts.expand && opts.expand.imports === false),
        semantic: wantSemantic && Array.isArray(semanticResults),
      },
      semanticResults,
    });
  } catch (err) {
    return { ok: false, engine: 'rg', command: null, results: [], truncated: false,
      items: [], text: '', bytes: 0, tokens: 0, error: err.message };
  }
});

// Report pack items whose backing file changed (or vanished) since the build.
ipcMain.handle('context-pack-stale', async (_e, payload = {}) => {
  try {
    const raw = Array.isArray(payload.items) ? payload.items : [];
    const items = raw.map((it) => ({
      id: it && it.id,
      path: it && it.path,
      mtimeMs: it && it.mtimeMs,
    }));
    const res = await findStaleItems(items);
    return { ok: true, stale: res.stale, missing: res.missing };
  } catch (err) {
    return { ok: false, error: err.message, stale: [], missing: [] };
  }
});

// Hand a context pack to Edit mode. `files` mode tags every distinct parent
// file and writes a full-file edit prompt; `snippets` mode writes a lean prompt
// from the packed declarations only.
function sanitizePackItem(it) {
  return {
    relPath: it && it.relPath ? String(it.relPath) : '',
    startLine: Number(it && it.startLine) || 1,
    endLine: Number(it && it.endLine) || Number(it && it.startLine) || 1,
    imports: typeof (it && it.imports) === 'string' ? it.imports : '',
    body: String((it && it.body) || ''),
  };
}

ipcMain.handle('pack-to-edit', async (_e, payload = {}) => {
  try {
    const mode = payload.mode === 'snippets' ? 'snippets' : 'files';
    const instruction = typeof payload.instruction === 'string' ? payload.instruction : '';
    const preamble = typeof payload.preamble === 'string' ? payload.preamble : '';
    const items = Array.isArray(payload.items) ? payload.items : [];
    if (items.length === 0) return { ok: false, error: 'Nothing in pack' };

    if (mode === 'snippets') {
      const safeItems = items.map(sanitizePackItem);
      const refined = settings.refinePrompts !== false && instruction.trim()
        ? refineInstruction(instruction, {
            targets: safeItems.map((i) => i.relPath),
            mode: 'snippets',
          })
        : null;
      const prompt = buildEditPromptFromPack(
        refined ? refined.instruction : instruction,
        safeItems,
        { preamble, reminder: refined ? refined.notes : null }
      );
      await fs.promises.writeFile(EDIT_PROMPT_PATH, prompt, 'utf8');
      const fileCount = new Set(items.map((i) => i && i.path).filter(Boolean)).size;
      return {
        ok: true,
        mode,
        path: EDIT_PROMPT_PATH,
        relPath: 'edit-prompt.md',
        bytes: Buffer.byteLength(prompt, 'utf8'),
        fileCount,
      };
    }

    // files mode: distinct parent paths, confined to configured workspaces.
    const files = [];
    const seen = new Set();
    for (const it of items) {
      const p = it && it.path;
      if (!p) continue;
      const abs = path.resolve(p);
      if (seen.has(abs)) continue;
      seen.add(abs);
      if (!isInsideWorkspace(abs, allSourcePaths())) {
        return { ok: false, error: `File outside workspace: ${abs}` };
      }
      files.push(abs);
    }
    if (files.length === 0) return { ok: false, error: 'Nothing in pack' };

    editSet.clear();
    for (const f of files) editSet.add(f);
    editMode = true;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edit-set-changed', Array.from(editSet));
    }

    const loaded = await loadEditTargets(files);
    const effective = instruction && instruction.trim()
      ? instruction
      : '(Apply the plan from your previous response.)';
    const refined = settings.refinePrompts !== false && instruction.trim()
      ? refineInstruction(effective, {
          targets: files.map(
            (f) => relativeToAnyWorkspace(f, allSourcePaths()) || path.basename(f)
          ),
          mode: 'files',
        })
      : null;
    const prompt = buildEditPrompt(refined ? refined.instruction : effective, loaded, {
      fromPlan: true,
      preamble,
      reminder: refined ? refined.notes : null,
    });
    await fs.promises.writeFile(EDIT_PROMPT_PATH, prompt, 'utf8');
    return {
      ok: true,
      mode,
      path: EDIT_PROMPT_PATH,
      relPath: 'edit-prompt.md',
      bytes: Buffer.byteLength(prompt, 'utf8'),
      fileCount: loaded.length,
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('get-pack-budget', () => normalizePackBudget(settings.contextPackBudget));

ipcMain.handle('set-pack-budget', (_e, value) => {
  settings.contextPackBudget = normalizePackBudget(value);
  saveSettings();
  return settings.contextPackBudget;
});

// ---------- IPC: Semantic search (M3) ----------

ipcMain.handle('get-semantic-enabled', () => settings.semanticEnabled === true);

ipcMain.handle('set-semantic-enabled', (_e, on) => {
  settings.semanticEnabled = Boolean(on);
  saveSettings();
  return settings.semanticEnabled;
});

ipcMain.handle('get-semantic-rerank-alpha', () => (
  typeof settings.semanticRerankAlpha === 'number' ? settings.semanticRerankAlpha : 0.5
));

ipcMain.handle('set-semantic-rerank-alpha', (_e, value) => {
  const v = Number(value);
  settings.semanticRerankAlpha = Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.5;
  rerankerCache = null;
  saveSettings();
  return settings.semanticRerankAlpha;
});

ipcMain.handle('semantic-status', () => {
  if (semanticIndexer) return { enabled: settings.semanticEnabled === true, ...semanticIndexer.status() };
  return {
    enabled: settings.semanticEnabled === true,
    available: false,
    ready: false,
    indexing: false,
    total: 0,
    done: 0,
    chunks: 0,
  };
});

// Build (or rebuild) the semantic index for the current file set.
ipcMain.handle('rebuild-semantic-index', async (_e, { force = false } = {}) => {
  try {
    const idx = await ensureSemanticIndexer();
    idx.removeListener('status', broadcastSemanticStatus);
    idx.removeListener('progress', broadcastSemanticStatus);
    idx.on('status', broadcastSemanticStatus);
    idx.on('progress', broadcastSemanticStatus);
    const res = await idx.indexFiles(fileIndexer.index, { force: Boolean(force) });
    return { ok: true, ...res, ...idx.status() };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('cancel-semantic-index', () => {
  if (semanticIndexer) semanticIndexer.cancel();
  return { ok: true };
});

// Model download (M5). The URL + checksum come from the caller/config; nothing
// is hard-coded to a specific host, and signature verification is enforced when
// a sha256 is supplied.
ipcMain.handle('semantic-model-status', () => {
  try {
    const { modelPaths, isModelInstalled, DEFAULT_MODEL } = require('./main/embed/model');
    const paths = modelPaths(app.getPath('userData'));
    return {
      ok: true,
      installed: isModelInstalled(app.getPath('userData')),
      modelId: DEFAULT_MODEL.id,
      dir: paths.dir,
      path: paths.model,
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('download-semantic-model', async (_e, opts = {}) => {
  try {
    const { downloadModel, modelPaths, resolveModelDownload } = require('./main/embed/model');
    const manifestPaths = [
      process.resourcesPath ? path.join(process.resourcesPath, 'models', 'manifest.json') : null,
      typeof app.getAppPath === 'function'
        ? path.join(app.getAppPath(), 'resources', 'models', 'manifest.json')
        : null,
    ].filter(Boolean);
    const resolved = resolveModelDownload({ ...opts, manifestPaths });
    if (!resolved) return { ok: false, error: 'No model URL configured' };

    const paths = modelPaths(app.getPath('userData'), resolved.modelId);
    const result = await downloadModel({
      url: resolved.url,
      dest: paths.model,
      sha256: resolved.sha256 || null,
      expectedBytes: opts.expectedBytes || resolved.bytes,
      onProgress: (received, total) => {
        broadcastSemanticStatus({
          enabled: settings.semanticEnabled === true,
          downloading: true,
          received,
          total,
        });
      },
    });
    // A fresh model invalidates the old vectors.
    if (semanticIndexer) {
      try { await semanticIndexer.dispose(); } catch {}
      semanticIndexer = null;
    }
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// Re-format a user-adjusted subset of already-fetched pack items, so toggling
// candidates in the composer does not re-run the content search.
ipcMain.handle('format-context-pack', (_e, payload = {}) => {
  try {
    const raw = Array.isArray(payload.items) ? payload.items : [];
    const safe = raw.map((it) => ({
      relPath: String((it && it.relPath) || ''),
      kind: ['definition', 'declaration', 'window'].includes(it && it.kind)
        ? it.kind
        : 'window',
      startLine: Number(it && it.startLine) || 1,
      endLine: Number(it && it.endLine) || Number(it && it.startLine) || 1,
      lang: typeof (it && it.lang) === 'string' ? it.lang : 'text',
      imports: typeof (it && it.imports) === 'string' ? it.imports : '',
      body: String((it && it.body) || ''),
    }));
    const text = formatPack(safe, payload.query || '');
    const bytes = safe.reduce(
      (n, it) => n + Buffer.byteLength(it.body, 'utf8') + Buffer.byteLength(it.imports, 'utf8'),
      0
    );
    return { ok: true, text, bytes, tokens: estimateTokens(bytes), count: safe.length };
  } catch (err) {
    return { ok: false, error: err.message, text: '', bytes: 0, tokens: 0, count: 0 };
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
    const refined = settings.refinePrompts !== false && instruction && instruction.trim()
      ? refineInstruction(effectiveInstruction, {
          targets: targets.map(
            (t) => relativeToAnyWorkspace(t, allSourcePaths()) || path.basename(t)
          ),
          mode: 'files',
        })
      : null;
    const prompt = buildEditPrompt(
      refined ? refined.instruction : effectiveInstruction,
      loaded,
      {
        fromPlan: Boolean(fromPlan),
        preamble: typeof opts.preamble === 'string' ? opts.preamble : '',
        reminder: refined ? refined.notes : null,
      }
    );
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
    const result = validateEdits(expandWorkspaceEdits(edits).edits, allSourcePaths());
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

// ---------- IPC: Prompt library (Edit + Context Pack dropdowns) ----------

// Built-ins first (in a stable order), then user prompts, filtered by scope.
ipcMain.handle('list-prompts', (_e, scope) => {
  const want = scope === 'pack' ? 'pack' : (scope === 'edit' ? 'edit' : null);
  const builtins = BUILTIN_PROMPTS
    .filter((p) => !want || p.scope === want)
    .map((p) => ({ ...p }));
  const users = (settings.promptLibrary || [])
    .filter((p) => !want || p.scope === want)
    .map((p) => ({ ...p }));
  return { ok: true, prompts: [...builtins, ...users] };
});

ipcMain.handle('save-prompt', (_e, payload = {}) => {
  const scope = payload.scope === 'pack' ? 'pack' : 'edit';
  const name = typeof payload.name === 'string' && payload.name.trim()
    ? payload.name.trim()
    : 'Untitled';
  const text = typeof payload.text === 'string' ? payload.text : '';
  if (!Array.isArray(settings.promptLibrary)) settings.promptLibrary = [];

  // Built-ins live in code and are immutable; users copy them instead.
  if (payload.id && BUILTIN_PROMPTS.some((p) => p.id === payload.id)) {
    return { ok: false, error: 'Built-in prompts cannot be modified' };
  }

  if (payload.id) {
    const existing = settings.promptLibrary.find((p) => p.id === payload.id);
    if (!existing) return { ok: false, error: 'Prompt not found' };
    if (existing.scope !== scope) return { ok: false, error: 'Prompt scope mismatch' };
    existing.name = name;
    existing.text = text;
    saveSettings();
    return { ok: true, prompt: { ...existing } };
  }

  const prompt = {
    id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    scope,
    name,
    text,
  };
  settings.promptLibrary.push(prompt);
  saveSettings();
  return { ok: true, prompt: { ...prompt } };
});

ipcMain.handle('delete-prompt', (_e, id) => {
  if (BUILTIN_PROMPTS.some((p) => p.id === id)) {
    return { ok: false, deleted: false, error: 'Built-in prompts cannot be deleted' };
  }
  if (!Array.isArray(settings.promptLibrary)) settings.promptLibrary = [];
  const before = settings.promptLibrary.length;
  settings.promptLibrary = settings.promptLibrary.filter((p) => p.id !== id);
  const deleted = settings.promptLibrary.length !== before;
  if (deleted) saveSettings();
  return { ok: true, deleted };
});

ipcMain.handle('get-pack-prompt', () => (
  typeof settings.packPrompt === 'string' ? settings.packPrompt : ''
));

ipcMain.handle('set-pack-prompt', (_e, text) => {
  if (typeof text !== 'string') return settings.packPrompt || '';
  settings.packPrompt = text;
  saveSettings();
  return settings.packPrompt;
});

// ---------- IPC: Deterministic prompt refinement (Stage 1) ----------

ipcMain.handle('refine-instruction', (_e, payload = {}) => {
  const instruction = typeof payload.instruction === 'string' ? payload.instruction : '';
  try {
    if (settings.refinePrompts === false) {
      return { ok: true, instruction, task: 'raw', notes: [], bypassed: true, disabled: true };
    }
    const targets = Array.isArray(payload.targets) ? payload.targets : [];
    const mode = payload.mode === 'snippets'
      ? 'snippets'
      : (payload.mode === 'pack' ? 'pack' : 'files');
    const res = refineInstruction(instruction, { targets, mode });
    return { ok: true, ...res };
  } catch (err) {
    return {
      ok: false,
      error: err.message || String(err),
      instruction,
      task: 'raw',
      notes: [],
    };
  }
});

ipcMain.handle('get-refine-prompts', () => settings.refinePrompts !== false);

ipcMain.handle('set-refine-prompts', (_e, on) => {
  settings.refinePrompts = Boolean(on);
  saveSettings();
  return settings.refinePrompts;
});

// Expand `replace-in-sources` blocks into ordinary per-file edits. When files
// are tagged in Edit mode, the rename is confined to that tagged set so the
// file-specific intent is preserved; otherwise every indexed file is eligible
// (subject to the block's INCLUDE globs and default exclusions).
function expandWorkspaceEdits(edits) {
  const tagged = editSet && editSet.size ? Array.from(editSet) : null;
  const out = [];
  for (const e of edits) {
    if (e && e.action === 'replace-in-sources') {
      const res = expandSourceRename(e, {
        files: fileIndexer.index,
        onlyPaths: tagged,
      });
      if (res.error) out.push({ ...e, action: 'replace', error: res.error });
      else out.push(...res.edits);
      continue;
    }
    out.push(e);
  }
  return { edits: out };
}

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
  return { edits, validated: validateEdits(expandWorkspaceEdits(edits).edits, allSourcePaths()) };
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
  if (semanticIndexer) {
    try { semanticIndexer.dispose(); } catch { /* best effort */ }
    semanticIndexer = null;
  }
});