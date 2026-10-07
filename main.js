const { app, BrowserWindow, WebContentsView, ipcMain, dialog, session, nativeTheme, Menu } = require('electron');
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
  applyContentOverride,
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
const { getAdapter } = require('./main/attach');
const { submitShortcut } = require('./main/submit');
const { searchWorkspace } = require('./main/search');
const {
  buildContextPack,
  formatPack,
  estimateTokens,
  findStaleItems,
  normalizeBudget: normalizePackBudget,
} = require('./main/contextPack');
const { expandSourceRename } = require('./main/sourceRename');
const { formatForChat } = require('./main/redact');
const {
  clampEditorWindowBounds,
  serializeEditorState,
} = require('./main/editorWindow');
const {
  clampSidePanelWidth,
  sidePanelWidthFor,
  clampTerminalHeight,
  terminalHeightFor,
  TERMINAL_TAB_WIDTH,
  TERMINAL_TAB_HEIGHT,
  TERMINAL_TAB_MARGIN,
  TERMINAL_TAB_SHIFT_X,
  TERMINAL_BAR_HEIGHT,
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
const { SERVICE_ORDER, routePrompt } = require('./main/router');
const {
  makeTab,
  addTab,
  closeTab,
  findTab,
  isHomeTab,
  nextActiveAfterClose,
  hibernateCandidates,
  upsertHistory,
  updateHistoryTitle,
} = require('./main/tabs');

// Test seam: run against a throwaway userData directory so E2E never touches
// the developer's real settings/credentials. Must run before any getPath call.
if (process.env.LIBREIDE_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.LIBREIDE_USER_DATA_DIR));
}

// Test seam: load hermetic local fixture pages instead of the live chat sites.
const TEST_MODE = process.env.LIBREIDE_TEST === '1';

// Chromium auto-selects a Linux keyring from the desktop environment. When
// XDG_CURRENT_DESKTOP is unset (common on tiling WMs and AppImage launches) it
// falls back to the weak `basic_text` backend even when gnome-keyring is
// running. Point it at the real store explicitly unless the user chose one.
// This must run before app.whenReady() for the Chromium process flag to register.
if (
  process.platform === 'linux' &&
  !app.commandLine.hasSwitch('password-store')
) {
  if (TEST_MODE) {
    // Hermetic E2E: force the weak backend so tests never touch (or prompt
    // against) the host keyring. The plain-text fallback in whenReady() then
    // keeps the persistence path exercisable deterministically.
    app.commandLine.appendSwitch('password-store', 'basic');
  } else {
    const de = [
      process.env.XDG_CURRENT_DESKTOP,
      process.env.DESKTOP_SESSION,
      process.env.GDESKTOP_SESSION,
    ]
      .filter(Boolean)
      .join(':')
      .toLowerCase();
    const store = /kde6|plasma6/.test(de)
      ? 'kwallet6'
      : /kde5|plasma5/.test(de)
        ? 'kwallet5'
        : /kde4/.test(de)
          ? 'kwallet'
          : /kde|plasma/.test(de)
            ? 'kwallet6'
            : 'gnome-libsecret';
    app.commandLine.appendSwitch('password-store', store);
  }
}

// ---------- Dark theme ----------
// LibreIDE ships a single dark theme. Forcing Chromium's theme source makes
// `prefers-color-scheme: dark` match in every renderer — the app shell AND each
// embedded chat WebContentsView — so services that honor the system preference
// render their dark UI instead of clashing with the dark chrome. It also makes
// Chromium-native UI (context menus, scrollbars, DevTools) dark.
nativeTheme.themeSource = 'dark';

// Some services hardcode a light UI and ignore prefers-color-scheme. Enable
// Chromium's auto-dark so those pages are dark at render time without mutating
// their DOM (images/colors are preserved). Must be set before app.whenReady()
// so the feature flag registers.
app.commandLine.appendSwitch('enable-features', 'WebContentsForceDark');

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
if (!process.env.LIBREIDE_UA_DISABLED) {
  app.userAgentFallback = buildUserAgent();
}

if (!TEST_MODE) {
  try {
    require('electron-reloader')(module);
  } catch {}
}

let mainWindow = null;
let chatVisible = true;
let sidePanelVisible = false;
// Browser-style tabs, newest-first (index 0 is leftmost). Each chat tab owns
// its own WebContentsView on the shared `persist:<service>` partition; a Home
// tab (`service === null`) has no view and shows the renderer's Home page.
let tabs = [];
let activeTabId = null;
const MAX_LIVE_CHAT_TABS = 8;
const TAB_HISTORY_CAP = 40;
// Native overlay view layered above the chat views; it never resizes them.
let terminalView = null;
let terminalOpen = false;
const terminalRunner = new TerminalRunner();

// Detached code-editor window (pop-out). The buffer is hosted either by the
// main renderer (docked) or by this window (detached); main brokers the
// two-phase handoff between them.
let editorWindow = null;
let editorDetached = false;
let editorWindowDirty = false;
let pendingEditorHandoff = null;
// True once the popout window has consumed `pendingEditorHandoff` (it mounted
// from it); distinguishes "update the pending handoff" from "push to the live
// window" when the inline buffer is synced during a popout.
let pendingEditorHandoffRead = false;
let editorWindowAllowClose = false;
let editorWindowBoundsTimer = null;
let mainClosePending = false;
// Set while docking so the window's `closed` handler does not tell the main
// renderer to clear the (just reattached) inline editor.
let editorSuppressClosedEvent = false;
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
// On a brand-new install the very first send should succeed without a sign-in,
// so bootstrap to a service that works anonymously. Once the user picks a
// service it sticks (last-used default thereafter).
const BOOTSTRAP_SERVICE = 'qwen';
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
  tabHistory: [],
  terminalHeight: null,
  contextPackBudget: 32 * 1024,
  refinePrompts: true,
  semanticEnabled: false,
  semanticRerankAlpha: 0.5,
  editorWindowBounds: null,
  watchResponses: false,
  // Opt-in: after injecting a prompt into a service composer, also fire its
  // send action. Off by default because sends are irreversible.
  autoSubmit: false,
};

// Prompts always available in the Edit, Context Pack, and Home dropdowns.
// Built-ins cannot be deleted; users add their own on top of these.
// Scopes: 'edit' (Edit overlay), 'pack' (Context Pack overlay + Home), and
// 'general' (Home only; context-free instructions).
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
  // General, context-free instructions. Home lists these alongside the pack
  // prompts; they are insert-only presets (no management UI yet).
  {
    id: 'general-explain',
    scope: 'general',
    name: 'Explain (Simplified English + diagrams)',
    text: `Explain the material below in ASD-STE100 Simplified Technical English.

Rules: short sentences, one idea per sentence (max 20 words); active voice, imperative for steps; common words with one meaning each; no idioms, slang, or figures of speech; expand each abbreviation on first use; vertical lists for procedures, tables for comparisons.

Structure: (1) one-paragraph summary; (2) main concepts, each in a short section; (3) a step-by-step procedure if the material describes a process; (4) a glossary with a one-sentence definition per term.

Then add a Mermaid diagram of the main flow, and links to authoritative documentation for each key claim. Mark anything you cannot verify as "unverified".`,
    builtin: true,
  },
  {
    id: 'general-plan',
    scope: 'general',
    name: 'Implementation plan',
    text: `Create a step-by-step implementation plan for the following task. Do not write the code yet.

Include: (1) a short restatement of the goal and your assumptions; (2) the ordered steps, each with the files or modules it touches; (3) the risky parts and how to reduce the risk; (4) a test plan; (5) open questions that need answers before you start.

Prefer small, reversible steps over one large change.`,
    builtin: true,
  },
  {
    id: 'general-debug',
    scope: 'general',
    name: 'Debug / root cause',
    text: `Help me find the root cause of the following problem. Do not guess a fix before you analyze.

(1) Restate the observed behavior, the expected behavior, and the smallest reproduction. (2) List the most likely causes, ranked, with the evidence for and against each. (3) Describe a test that confirms or rules out each cause. (4) When the cause is confirmed, propose the smallest fix and any side effects.

Ask for any information you are missing.`,
    builtin: true,
  },
  {
    id: 'general-tests',
    scope: 'general',
    name: 'Write tests',
    text: `Write tests for the following code. Cover the happy path, boundary and edge cases (empty, null, maximum, off-by-one), and error/failure cases.

Match the existing test framework and style. For each test, state in one line what it proves. Call out any behavior that is hard to test and why.`,
    builtin: true,
  },
  {
    id: 'general-docs',
    scope: 'general',
    name: 'Document this code',
    text: `Document the following code.

(1) A one-paragraph summary of what it does and why it exists. (2) Docstrings or comments for each public function: purpose, parameters, return value, and errors. (3) A short usage example. (4) Any non-obvious detail a future reader must know.

Match the existing documentation style. Do not restate the code; explain intent.`,
    builtin: true,
  },
  {
    id: 'general-teach',
    scope: 'general',
    name: 'Teach me',
    text: `Teach me the subject below from first principles, as if I am new to it.

(1) Start with the problem it solves and why it matters. (2) Build up the core ideas one at a time, each with a concrete example. (3) Show one small worked example end to end. (4) Give me three exercises, easiest first, with answers at the end. (5) List common mistakes and how to avoid them.

Use plain language. Define each term the first time you use it.`,
    builtin: true,
  },
  {
    id: 'general-summarize',
    scope: 'general',
    name: 'Summarize',
    text: `Summarize the material below.

(1) A short overview (three sentences or fewer). (2) Key points as a bullet list. (3) Decisions, action items, and next steps, with owners if stated. (4) Open questions or ambiguities.

Keep it factual. Do not add information that is not in the material.`,
    builtin: true,
  },
  {
    id: 'general-tradeoffs',
    scope: 'general',
    name: 'Tradeoff analysis',
    text: `Analyze the options for the decision below.

(1) State the decision and the constraints. (2) List the criteria that matter, in priority order. (3) Compare the options against the criteria in a table. (4) State your recommendation and the main reason for it. (5) Note what evidence would change the recommendation.

Be explicit about your assumptions.`,
    builtin: true,
  },
  {
    id: 'general-questions',
    scope: 'general',
    name: 'Ask questions first',
    text: `Before you answer, ask me the questions you need to give a good answer.

(1) List the assumptions you would otherwise make. (2) Ask the minimum set of questions that resolves the important ambiguities. (3) Wait for my answers.

Do not start the task until the questions are answered.`,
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
  if (!Array.isArray(settings.tabHistory)) settings.tabHistory = [];
  settings.contextPackBudget = normalizePackBudget(settings.contextPackBudget);
  settings.promptLibrary = normalizePromptLibrary(parsed.promptLibrary, settings.editPrompt);
  if (typeof settings.packPrompt !== 'string') settings.packPrompt = '';
  if (typeof settings.refinePrompts !== 'boolean') settings.refinePrompts = true;
  if (typeof settings.semanticEnabled !== 'boolean') settings.semanticEnabled = false;
  if (typeof settings.semanticRerankAlpha !== 'number' || settings.semanticRerankAlpha < 0 || settings.semanticRerankAlpha > 1) {
    settings.semanticRerankAlpha = 0.5;
  }
  if (typeof settings.watchResponses !== 'boolean') settings.watchResponses = false;
  if (typeof settings.autoSubmit !== 'boolean') settings.autoSubmit = false;
} catch {
  // First run: no settings file yet. Bootstrap to a login-free service.
  settings.activeService = BOOTSTRAP_SERVICE;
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
      scope: e.scope === 'pack' || e.scope === 'general' ? e.scope : 'edit',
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

// ---------- Tab model (Home + browser-style strip) ----------

function tabById(id) {
  return findTab(tabs, id);
}

function activeTab() {
  return tabById(activeTabId);
}

function chatTabsFor(service) {
  return tabs.filter((t) => t && t.kind === 'chat' && t.service === service);
}

// The WebContents of a chat tab, or null for Home / hibernated tabs.
function viewForTab(tab) {
  if (!tab || tab.kind !== 'chat') return null;
  if (!tab.view || tab.view.webContents.isDestroyed()) return null;
  return tab.view.webContents;
}

function activeView() {
  return viewForTab(activeTab());
}

// Resolve a service's WebContents for the legacy per-service handlers: prefer
// the active tab when it matches, else the newest live tab for that service.
function wcForService(service) {
  const at = activeTab();
  if (at && at.kind === 'chat' && at.service === service) {
    const wc = viewForTab(at);
    if (wc) return wc;
  }
  for (const t of chatTabsFor(service)) {
    const wc = viewForTab(t);
    if (wc) return wc;
  }
  return null;
}

function tabTitle(tab) {
  if (isHomeTab(tab)) return 'Home';
  const title = typeof tab.title === 'string' ? tab.title.trim() : '';
  return title || SERVICE_LABELS[tab.service] || tab.service || 'Chat';
}

function tabsPayload() {
  return tabs.map((t) => ({
    id: t.id,
    service: t.service,
    kind: t.kind,
    title: tabTitle(t),
    url: t.url || '',
    active: t.id === activeTabId,
    hibernated: Boolean(t.hibernated),
  }));
}

function broadcastTabs() {
  const payload = { tabs: tabsPayload() };
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('tabs-updated', payload);
  }
}

function tabHistoryPayload() {
  return (Array.isArray(settings.tabHistory) ? settings.tabHistory : [])
    .slice(0, 20)
    .map((e) => ({ ...e, label: labelFor(e.service, e) }));
}

function broadcastTabHistory() {
  const payload = { items: tabHistoryPayload() };
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('tab-history-updated', payload);
  }
}

function pushTabHistory(service, url, title = '') {
  const hit = matchConversation(service, url);
  if (!hit) return;
  const prev = Array.isArray(settings.tabHistory) ? settings.tabHistory : [];
  const existing = prev.find((e) => e && e.url === hit.url);
  settings.tabHistory = upsertHistory(
    prev,
    { service, id: hit.id, url: hit.url, title: title || (existing && existing.title) || '', ts: Date.now() },
    TAB_HISTORY_CAP
  );
  saveSettings();
  broadcastTabHistory();
}

// Record a navigation for a specific tab: tab URL plus the global
// reopen-history and the per-service recents (kept for the legacy quick bar).
function recordTabNavigation(tab, url) {
  if (!tab || tab.kind !== 'chat') return;
  tab.url = url;
  pushTabHistory(tab.service, url);
  recordConversation(tab.service, url);
}

function refreshTabTitle(tab, url, title) {
  if (!tab || tab.kind !== 'chat') return;
  if (typeof title !== 'string' || !title.trim()) return;
  const clean = title.trim();
  if (tab.title !== clean) {
    tab.title = clean;
    broadcastTabs();
  }
  refreshConversationTitle(tab.service, url, clean);

  const prev = Array.isArray(settings.tabHistory) ? settings.tabHistory : [];
  const next = updateHistoryTitle(prev, url, clean);
  if (next !== prev) {
    settings.tabHistory = next;
    saveSettings();
    broadcastTabHistory();
  }
}

// Create the view for a chat tab, or reconnect a hibernated one.
function ensureTabView(tab) {
  if (!tab || tab.kind !== 'chat') return null;
  if (tab.view && !tab.view.webContents.isDestroyed()) {
    if (tab.hibernated) {
      tab.hibernated = false;
      if (tab.url) {
        try { tab.view.webContents.loadURL(tab.url); } catch {}
      }
    }
    return tab.view;
  }
  return createChatViewForTab(tab);
}

// Unload the renderer of chat tabs beyond the cap, oldest first.
function enforceHibernate() {
  for (const tab of hibernateCandidates(tabs, activeTabId, MAX_LIVE_CHAT_TABS)) {
    if (tab.view && !tab.view.webContents.isDestroyed()) {
      try {
        if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.contentView.removeChildView === 'function') {
          mainWindow.contentView.removeChildView(tab.view);
        }
      } catch {}
      try { tab.view.webContents.close(); } catch {}
      tab.view = null;
      tab.hibernated = true;
    }
  }
}

function activateTab(id) {
  const tab = tabById(id);
  if (!tab) return false;
  activeTabId = tab.id;
  if (tab.kind === 'chat') {
    ensureTabView(tab);
    settings.activeService = tab.service;
    saveSettings();
  }
  enforceHibernate();
  layoutChatViews();
  broadcastTabs();
  broadcastRecents();
  return true;
}

function createChatTab(service, { activate = true, url = '' } = {}) {
  if (!CHAT_URLS[service]) return null;
  const tab = makeTab({ service, kind: 'chat', url });
  tabs = addTab(tabs, tab);
  if (activate) {
    activeTabId = tab.id;
    ensureTabView(tab);
    settings.activeService = service;
    saveSettings();
    enforceHibernate();
    layoutChatViews();
    broadcastRecents();
  }
  broadcastTabs();
  return tab;
}

function switchToService(service) {
  if (!CHAT_URLS[service]) return false;
  const existing = chatTabsFor(service)[0];
  if (existing) {
    activateTab(existing.id);
    return true;
  }
  return Boolean(createChatTab(service, { activate: true }));
}

function openHomeTab() {
  let tab = tabs.find((t) => t && t.kind === 'home');
  if (!tab) {
    tab = makeTab({ kind: 'home' });
    tabs = addTab(tabs, tab);
  }
  activateTab(tab.id);
  return tab;
}

function closeTabById(id) {
  const tab = tabById(id);
  if (!tab) return false;
  const wasActive = tab.id === activeTabId;
  const nextId = wasActive ? nextActiveAfterClose(tabs, id) : activeTabId;

  tabs = closeTab(tabs, id);
  if (tab.view && !tab.view.webContents.isDestroyed()) {
    try {
      if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.contentView.removeChildView === 'function') {
        mainWindow.contentView.removeChildView(tab.view);
      }
    } catch {}
    try { tab.view.webContents.close(); } catch {}
  }
  tab.view = null;

  if (wasActive) {
    const at = nextId ? tabById(nextId) : null;
    activeTabId = at ? at.id : null;
    if (at && at.kind === 'chat') {
      ensureTabView(at);
      settings.activeService = at.service;
      saveSettings();
    }
  }
  // Never leave the user with an empty shell: closing the last tab reopens Home.
  if (tabs.length === 0) {
    const home = makeTab({ kind: 'home' });
    tabs = addTab(tabs, home);
    activeTabId = home.id;
  }
  enforceHibernate();
  layoutChatViews();
  broadcastTabs();
  broadcastRecents();
  return true;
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

function createChatViewForTab(tab) {
  const service = tab.service;
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'chat-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      partition: `persist:${service}`,
      userAgent: buildUserAgent(),
      additionalArguments: [
        `--libreide-service=${service}`,
        // Preloads are sandboxed by default and cannot require local modules,
        // so ship the main-world identity shim as an argument instead.
        `--libreide-ua-data=${Buffer.from(buildUserAgentDataScript(), 'utf8').toString('base64')}`,
        ...(settings.watchResponses === true ? ['--libreide-watch-responses=1'] : []),
        ...(process.env.ATTACH_DEBUG === '1' ? ['--libreide-debug=1'] : []),
      ],
    },
  });

  // Paint the view dark before the page's own CSS loads so a light-background
  // chat service never flashes white against the dark app chrome.
  if (typeof view.setBackgroundColor === 'function') {
    view.setBackgroundColor('#1c1c1e');
  }

  // Make the Client-Hint headers name the same Chrome build as the UA string.
  applyClientHintsToSession(session.fromPartition(`persist:${service}`));

  // Popups keep the service partition (OAuth / SSO needs the session), but
  // only real web origins may pop in-app: arbitrary schemes (file:,
  // javascript:, data:) open nothing.
  view.webContents.setWindowOpenHandler(({ url } = {}) => {
    let parsed;
    try { parsed = new URL(url || ''); } catch { parsed = null; }
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
      return { action: 'deny' };
    }
    return {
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
    };
  });
  hardenSessionPermissions(view.webContents.session);

  if (TEST_MODE) {
    // Hermetic fixture page; never hits the network or requires a login.
    view.webContents.loadFile(
      path.join(__dirname, 'tests', 'e2e', 'fixtures', 'chat', `${service}.html`)
    );
  } else {
    view.webContents.loadURL(tab.url || CHAT_URLS[service]);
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

  // Track in-page navigations to conversation URLs for the tab + history.
  view.webContents.on('did-navigate', (_e, url) => recordTabNavigation(tab, url));
  view.webContents.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (isMainFrame === false) return;
    recordTabNavigation(tab, url);
  });
  view.webContents.on('page-title-updated', (_e, title) => {
    try {
      refreshTabTitle(tab, view.webContents.getURL(), title);
    } catch {}
  });

  tab.view = view;
  tab.hibernated = false;

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.contentView.addChildView(view);
    // Re-raise the terminal overlay: addChildView puts the newest view on top.
    raiseTerminalView();
  }
  return view;
}

function broadcastIndexUpdate(count) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('index-updated', count);
  }
}

function layoutChatViews({ nudge = false } = {}) {
  if (!mainWindow) return;

  const { width, height } = mainWindow.getContentBounds();
  const reserved = sidePanelVisible ? sidePanelWidthFor(settings.sidePanelWidth, width) : 0;
  const activeBounds = {
    x: 0,
    y: TOOLBAR_HEIGHT,
    width: Math.max(0, width - reserved),
    height: Math.max(0, height - TOOLBAR_HEIGHT),
  };

  const at = activeTab();
  const showActive = chatVisible && at && at.kind === 'chat';

  for (const tab of tabs) {
    const view = tab.view;
    if (!view || view.webContents.isDestroyed()) continue;

    if (showActive && tab.id === at.id) {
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
// "terminal" pill near the bottom-right; expanded it spans the chat area at the
// bottom with an opaque top bar holding the "terminal ▾" toggle. It overlays
// chat without ever resizing it.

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
    // Opaque: transparent WebContentsViews fail to composite on some Linux
    // compositors, which made the launcher vanish. Keep it solid.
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

// Some Linux compositors (e.g. Sway) don't repaint a WebContentsView after it
// is resized, so the expanded panel stays blank. A 1px size change forces the
// embedded renderer to recompute layout and paint (same trick as layoutChatViews).
function nudgeTerminalView() {
  if (!terminalView || terminalView.webContents.isDestroyed()) return;
  if (typeof terminalView.getBounds !== 'function' || typeof terminalView.setBounds !== 'function') {
    return;
  }
  const b = terminalView.getBounds();
  if (b.width < 2 || b.height < 2) return;
  terminalView.setBounds({ ...b, width: b.width + 1, height: b.height + 1 });
  setTimeout(() => {
    if (terminalView && !terminalView.webContents.isDestroyed()) {
      terminalView.setBounds(b);
    }
  }, 24);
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
      x: Math.max(
        0,
        availWidth - TERMINAL_TAB_WIDTH - TERMINAL_TAB_MARGIN - TERMINAL_TAB_SHIFT_X
      ),
      y: Math.max(0, height - TERMINAL_TAB_HEIGHT - TERMINAL_TAB_MARGIN),
      width: TERMINAL_TAB_WIDTH,
      height: TERMINAL_TAB_HEIGHT,
    });
    return;
  }

  // The bar sits above the output and holds the "terminal ▾" toggle.
  const panelHeight = terminalHeightFor(settings.terminalHeight, height);
  const totalHeight = panelHeight + TERMINAL_BAR_HEIGHT;
  terminalView.setBounds({
    x: 0,
    y: Math.max(0, height - totalHeight),
    width: availWidth,
    height: totalHeight,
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

// Tell the main renderer so its toolbar Terminal button can reflect open state.
function broadcastTerminalOpen() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('terminal-open-changed', { open: terminalOpen });
  }
}

function setTerminalOpen(open) {
  terminalOpen = Boolean(open);
  if (!terminalView) createTerminalView();
  layoutTerminalView();
  raiseTerminalView();
  nudgeTerminalView();
  pushTerminalState();
  broadcastTerminalOpen();
  if (terminalOpen && terminalView && !terminalView.webContents.isDestroyed()) {
    // Focus the overlay so typing works even when it was opened from the
    // toolbar rather than by clicking the floating pill.
    terminalView.webContents.focus();
  }
  return terminalOpen;
}

function toggleTerminal() {
  return setTerminalOpen(!terminalOpen);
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
  // Origin gate: a chat view can be navigated off-site via links in untrusted
  // model output, so the saved password is only pushed to pages that actually
  // belong to the service's own hosts. Hermetic fixture pages are file:// and
  // rely on autofill in TEST_MODE only.
  try {
    const url = wc.getURL();
    if (url.startsWith('file://')) {
      if (!TEST_MODE) return;
    } else if (getActiveService(url) !== service) {
      return;
    }
  } catch {
    return;
  }
  try {
    wc.send('libreide-autofill', { email: c.email, password: c.password });
  } catch {}
}

async function tryAutofill(service, wc) {
  pushCredentials(service, wc);
}

const fileIndexer = new FileIndexer();

// Background semantic index (opt-in). Created lazily; it never starts a worker
// until semantic search is enabled, so disabled installs pay nothing.
let semanticIndexer = null;
let semanticIndexerBoot = null;

function semanticStorePath() {
  return path.join(app.getPath('userData'), 'vector-index.bin');
}

function semanticEmbedderKind() {
  // Tests use the deterministic stub; never load a native model in tests.
  if (process.env.LIBREIDE_EMBEDDER === 'stub' || TEST_MODE) return 'stub';
  return 'real';
}

async function ensureSemanticIndexer() {
  if (semanticIndexer) {
    if (semanticIndexer.status().ready) return semanticIndexer;
    // A crashed, wedged or failed-init worker never becomes ready again (its
    // pending calls are rejected and `init()` short-circuits on the stale
    // handle). Dispose and rebuild so the feature can recover without an
    // app restart.
    const stale = semanticIndexer;
    semanticIndexer = null;
    stale.dispose().catch(() => {});
  }
  if (semanticIndexerBoot) return semanticIndexerBoot;
  const kind = semanticEmbedderKind();
  const userData = app.getPath('userData');
  let modelPath = null;
  let tokenizerPath = null;
  if (kind === 'real') {
    try {
      const { resolveEffectiveModelPath, resolveEffectiveTokenizerPath } = require('./main/embed/model');
      modelPath = resolveEffectiveModelPath(userData);
      tokenizerPath = resolveEffectiveTokenizerPath(userData);
    } catch { /* model module unavailable */ }
  }
  // Optional Tree-sitter symbol tier. Resolves to null dirs when no grammar
  // bundle is present, in which case the worker uses ctags/heuristics.
  let treeSitter = null;
  try {
    const { resolveDefaultDirs } = require('./main/embed/treeSitter');
    treeSitter = resolveDefaultDirs(userData);
  } catch { /* tree-sitter tier unavailable */ }
  semanticIndexer = new SemanticIndexer({
    workerKind: process.env.LIBREIDE_WORKER === 'thread' ? 'thread' : 'auto',
    storePath: semanticStorePath(),
    embedderKind: kind,
    modelPath,
    tokenizerPath,
    treeSitter,
  });
  semanticIndexer.on('error', (err) => console.error('[main] semantic worker error:', err));
  // Guard concurrent callers: while one init is in flight, reuse it instead of
  // creating (and possibly tearing down) a second worker.
  semanticIndexerBoot = semanticIndexer.init().finally(() => {
    semanticIndexerBoot = null;
  });
  try {
    await semanticIndexerBoot;
  } finally {
    semanticIndexerBoot = null;
  }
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

// ---------- Detached code editor ----------
// A real OS window that hosts the code editor when popped out. The chat views
// live in the main window, so freeing the side-panel strip on detach is all it
// takes for them to expand.

function focusEditorWindow() {
  if (!editorWindow || editorWindow.isDestroyed()) return false;
  try {
    if (typeof editorWindow.isMinimized === 'function' && editorWindow.isMinimized()) {
      editorWindow.restore();
    }
    editorWindow.show();
    editorWindow.focus();
  } catch {}
  return true;
}

function editorWindowBoundsOrNull() {
  if (!editorWindow || editorWindow.isDestroyed()) return settings.editorWindowBounds || null;
  try {
    return clampEditorWindowBounds(editorWindow.getBounds());
  } catch {
    return settings.editorWindowBounds || null;
  }
}

function requestEditorWindowClose() {
  if (!editorWindow || editorWindow.isDestroyed()) return;
  try {
    editorWindow.webContents.send('editor-window-request-close');
  } catch {}
}

function createEditorWindow() {
  if (editorWindow && !editorWindow.isDestroyed()) return editorWindow;

  editorWindowAllowClose = false;
  editorSuppressClosedEvent = false;
  const bounds = clampEditorWindowBounds(settings.editorWindowBounds) || {};

  editorWindow = new BrowserWindow({
    ...(bounds.x != null ? { x: bounds.x } : {}),
    ...(bounds.y != null ? { y: bounds.y } : {}),
    width: bounds.width || 760,
    height: bounds.height || 800,
    minWidth: 360,
    minHeight: 320,
    title: 'LibreIDE — Editor',
    backgroundColor: '#1c1c1e',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'editor-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  editorWindow.loadFile(path.join(__dirname, 'ui', 'editor-window.html'));

  const persistBounds = () => {
    if (!editorWindow || editorWindow.isDestroyed()) return;
    clearTimeout(editorWindowBoundsTimer);
    editorWindowBoundsTimer = setTimeout(() => {
      settings.editorWindowBounds = editorWindowBoundsOrNull();
      saveSettings();
    }, 300);
  };
  editorWindow.on('resize', persistBounds);
  editorWindow.on('move', persistBounds);

  // OS close / Cmd-W / the window's ✕: ask the renderer to confirm discarding
  // unsaved changes before tearing the window down.
  editorWindow.on('close', (event) => {
    if (editorWindowAllowClose) return;
    event.preventDefault();
    requestEditorWindowClose();
  });

  editorWindow.on('closed', () => {
    const suppress = editorSuppressClosedEvent;
    editorSuppressClosedEvent = false;
    editorWindow = null;
    editorDetached = false;
    editorWindowDirty = false;
    pendingEditorHandoff = null;
    if (!suppress && mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.webContents.send('editor-closed'); } catch {}
    }
    if (mainClosePending) {
      mainClosePending = false;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    }
  });

  return editorWindow;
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
    title: 'LibreIDE',
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    
  });

  mainWindow.loadFile(path.join(__dirname, 'ui', 'index.html'));

  // Open a fresh Home tab (the new-tab page). Chat tabs are created on demand
  // from the toolbar's service dropdown / + button, or by submitting a prompt.
  openHomeTab();

  // Layer the terminal overlay above the (already-added) chat views.
  createTerminalView();

  mainWindow.on('resize', updateViewBounds);
  mainWindow.on('maximize', updateViewBounds);
  mainWindow.on('unmaximize', updateViewBounds);
  mainWindow.on('show', updateViewBounds);

  // Quitting with a dirty detached buffer must not silently discard it. Hold the
  // main window open, surface the editor window, and let its discard prompt
  // resolve; once the editor window closes, mainWindow.close() runs again.
  mainWindow.on('close', (event) => {
    if (mainClosePending) return;
    if (editorDetached && editorWindowDirty && editorWindow && !editorWindow.isDestroyed()) {
      event.preventDefault();
      mainClosePending = true;
      focusEditorWindow();
      requestEditorWindowClose();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    // Re-add the terminal overlay now that the window is mapped so it gets a
    // fresh input region (Wayland applies a view's input region on next frame).
    raiseTerminalView();
    // Delay slightly to ensure window DPI scaling has stabilized
    [0, 40, 150, 400, 800].forEach((ms) => setTimeout(updateViewBounds, ms));
  });

  mainWindow.on('closed', () => {
    terminalRunner.killAll();
    for (const tab of tabs) {
      try {
        if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.webContents.close();
      } catch {}
    }
    tabs = [];
    activeTabId = null;
    try {
      if (terminalView && !terminalView.webContents.isDestroyed()) {
        terminalView.webContents.close();
      }
    } catch {}
    terminalView = null;
    // Tear the detached editor down with the main window (never block quit here;
    // the dirty-buffer guard above already ran).
    mainClosePending = false;
    if (editorWindow && !editorWindow.isDestroyed()) {
      editorWindowAllowClose = true;
      editorSuppressClosedEvent = true;
      try { editorWindow.destroy(); } catch {}
    }
    editorWindow = null;
    editorDetached = false;
    editorWindowDirty = false;
    mainWindow = null;
  });
}

function installCredentialHandlers(service, wc) {
  pushCredentials(service, wc);
}

// Chat sites (and popup pages) must not be able to elicit powerful browser
// permissions. Default-deny everything except clipboard read/write, which is
// the only interactive feature the embedded chat services need locally.
const ALLOWED_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write']);

function hardenSessionPermissions(session) {
  if (!session || typeof session.setPermissionRequestHandler !== 'function') return;
  try {
    session.setPermissionRequestHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
    if (typeof session.setPermissionCheckHandler === 'function') {
      session.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
    }
  } catch { /* sessions in stubbed test envs may not support this */ }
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
  // Editing .gitignore/.ignore/.ideignore changes what is indexable; rebuild
  // (debounced, since editors write these in bursts).
  let ignoreRebuildTimer = null;
  fileIndexer.on('ignore-rules-changed', () => {
    clearTimeout(ignoreRebuildTimer);
    ignoreRebuildTimer = setTimeout(() => {
      rebuildAndBroadcast().catch(() => {});
    }, 300);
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
    // An explicit `expand.semantic` flag wins when supplied (the Home composer
    // and the pack overlay both send one); otherwise fall back to the persisted
    // toggle. `false` always suppresses semantic for this request.
    const semanticFlag = opts.expand ? opts.expand.semantic : undefined;
    const wantSemantic = semanticFlag === undefined
      ? settings.semanticEnabled === true
      : semanticFlag === true;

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

// ---------- IPC: Home auto-submit toggle ----------

ipcMain.handle('get-auto-submit', () => settings.autoSubmit === true);

ipcMain.handle('set-auto-submit', (_e, on) => {
  settings.autoSubmit = Boolean(on);
  saveSettings();
  return settings.autoSubmit;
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
    // A store rejected as stale (schema/model change) leaves nothing on disk to
    // skip against, so re-embed everything even without an explicit force.
    const forceAll = Boolean(force) || idx.status().loaded === false;
    const res = await idx.indexFiles(fileIndexer.index, { force: forceAll });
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
    const resolved = resolveModelDownload({
      ...opts,
      // The renderer may start a download but never choose the artifact: URL
      // and checksum always come from the bundled manifest or a shell-level
      // env override, never from an untrusted renderer payload (which could
      // otherwise pair an arbitrary URL with its own checksum).
      url: undefined,
      sha256: undefined,
      tokenizerUrl: undefined,
      tokenizerSha256: undefined,
      manifestPaths,
    });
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

    // The real tokenizer is a separate artifact. It is optional — the embedder
    // falls back to a coarser hashing tokenizer — so a failure here must not
    // fail the model install.
    let tokenizer = null;
    if (resolved.tokenizerUrl) {
      try {
        tokenizer = await downloadModel({
          url: resolved.tokenizerUrl,
          dest: paths.tokenizer,
          sha256: resolved.tokenizerSha256 || null,
          expectedBytes: opts.tokenizerExpectedBytes || resolved.tokenizerBytes,
          onProgress: (received, total) => {
            broadcastSemanticStatus({
              enabled: settings.semanticEnabled === true,
              downloading: true,
              received,
              total,
            });
          },
        });
      } catch (err) {
        console.warn('[main] tokenizer download failed:', err.message);
      }
    }

    // A fresh model invalidates the old vectors.
    if (semanticIndexer) {
      try { await semanticIndexer.dispose(); } catch {}
      semanticIndexer = null;
    }
    return { ok: true, ...result, tokenizer };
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
    const wc = activeView();
    if (!wc) {
      return { ok: false, error: 'Chat view not available' };
    }
    const raw = await wc.executeJavaScript(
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
    const results = applyEdits(validated.edits, allSourcePaths());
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
  const want = scope === 'pack' || scope === 'edit' || scope === 'general' ? scope : null;
  const builtins = BUILTIN_PROMPTS
    .filter((p) => !want || p.scope === want)
    .map((p) => ({ ...p }));
  const users = (settings.promptLibrary || [])
    .filter((p) => !want || p.scope === want)
    .map((p) => ({ ...p }));
  return { ok: true, prompts: [...builtins, ...users] };
});

ipcMain.handle('save-prompt', (_e, payload = {}) => {
  const scope = payload.scope === 'pack' || payload.scope === 'general' ? payload.scope : 'edit';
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

// ---------- IPC: Opt-in response watcher ----------

// When enabled, each chat preload watches the newest assistant message for a
// quiet period and sends a content-free `chat-response-complete`. Main forwards
// a notice to the UI so the user can review it — nothing is scraped or applied
// until they explicitly pull it. The manual "Pull from chat" path always works.
function broadcastWatchResponses() {
  const on = settings.watchResponses === true;
  for (const tab of tabs) {
    const wc = viewForTab(tab);
    if (wc && typeof wc.send === 'function') {
      try { wc.send('libreide-watch-responses', on); } catch {}
    }
  }
}

ipcMain.handle('get-watch-responses', () => settings.watchResponses === true);

ipcMain.handle('set-watch-responses', (_e, on) => {
  settings.watchResponses = Boolean(on);
  saveSettings();
  broadcastWatchResponses();
  return settings.watchResponses;
});

// Only accept the signal from a live chat tab's WebContents; a stray renderer
// cannot spoof a detection.
ipcMain.on('chat-response-complete', (event, payload = {}) => {
  if (settings.watchResponses !== true) return;
  const tab = tabs.find((t) => t.kind === 'chat' && viewForTab(t) === event.sender);
  if (!tab) return;
  const service = payload && typeof payload.service === 'string' ? payload.service : tab.service;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('chat-response-detected', { service, tabId: tab.id });
  }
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
// others fail, and the response enumerates what happened per block. An optional
// `overrides` map (absPath -> final content) carries manual edits made in the
// merge review and is written instead of the block's own ops.
ipcMain.handle('apply-edits-from-text', async (_e, payload) => {
  try {
    const raw = typeof payload === 'string' ? payload : payload && payload.raw;
    const overrides = payload && typeof payload === 'object' && payload.overrides
      && typeof payload.overrides === 'object'
      ? payload.overrides
      : null;
    const parsed = parseValidateFromText(raw);
    if (parsed.error) return { ok: false, error: parsed.error };

    const workspaces = allSourcePaths();
    const validated = parsed.validated.edits;
    const results = [];
    for (const e of validated) {
      if (!e.ok) {
        results.push({ file: e.file, ok: false, error: e.error, action: e.action });
        continue;
      }
      const override = overrides && e.absPath
        && Object.prototype.hasOwnProperty.call(overrides, e.absPath)
        ? overrides[e.absPath]
        : undefined;
      results.push(typeof override === 'string'
        ? applyContentOverride(e, override, workspaces)
        : applyOne(e, workspaces));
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
//
// Two paths: (1) a native `webContents.insertText` after focusing the composer
// in-page, which feeds the page a real input event without per-character
// keypress synthesis or touching the system clipboard; (2) the JS `execCommand`
// fallback, which is also what keeps the test stub (no `insertText`) working.
const COMPOSER_CANDIDATES =
  'textarea, input[type="text"], [contenteditable="true"], [role="textbox"], .ql-editor';

// Injected verbatim into every composer script below. `__deepQueryAll` walks
// light DOM *and* shadow roots: several services (notably Gemini's
// <rich-textarea> web component) keep the real editable inside a shadow root,
// where a plain `document.querySelectorAll` cannot see it. `__composerCandidates`
// applies the same editability/visibility filter every caller needs.
const DEEP_QUERY_HELPERS = `
  const __isEditable = (el) => {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT' && el.type === 'text') return true;
    return el.isContentEditable === true;
  };
  const __isVisible = (el) => !!el && (el.offsetParent !== null || el.getClientRects().length > 0);
  const __deepQueryAll = (selector) => {
    const out = [];
    const roots = [document];
    const seen = new Set();
    while (roots.length) {
      const root = roots.pop();
      if (!root || seen.has(root)) continue;
      seen.add(root);
      try {
        for (const el of root.querySelectorAll(selector)) out.push(el);
      } catch {}
      let all = [];
      try { all = root.querySelectorAll('*'); } catch {}
      for (const el of all) {
        if (el.shadowRoot && !seen.has(el.shadowRoot)) roots.push(el.shadowRoot);
      }
    }
    return out;
  };
  const __composerCandidates = () => __deepQueryAll(${JSON.stringify(COMPOSER_CANDIDATES)})
    .filter((el) => __isEditable(el) && __isVisible(el));
`;

function buildInsertIntoChatScript(text) {
  const serialized = JSON.stringify(text);
  return `(() => {
    const text = ${serialized};
    ${DEEP_QUERY_HELPERS}
    const candidates = __composerCandidates();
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

// Focus the composer and park the caret at the end. Returns true only when a
// visible, editable composer was found and focused, so the caller knows the
// subsequent native insert has a target. Focus can lag by a microtask in some
// SPAs, so we yield once before letting the caller type.
const FOCUS_COMPOSER_JS = `(() => {
  ${DEEP_QUERY_HELPERS}
  const candidates = __composerCandidates();
  if (candidates.length === 0) return false;
  const el = candidates[candidates.length - 1];
  el.focus();
  if (typeof el.setSelectionRange === 'function') {
    const n = (el.value || '').length;
    try { el.setSelectionRange(n, n); } catch {}
  } else {
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    if (sel) { sel.removeAllRanges(); sel.addRange(range); }
  }
  // A shadow-DOM editable reports the *host* via document.activeElement;
  // compare against the element's own root so focus is detected correctly.
  const root = el.getRootNode();
  const active = (root && root.activeElement) ? root.activeElement : document.activeElement;
  return active === el;
})()`;

// Collapse whitespace/zero-widths so an editor that rewrites newlines or
// inserts soft breaks still matches the text we asked it to hold.
function normalizeForMatch(text) {
  return String(text == null ? '' : text)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Whether the newest visible composer already holds `text`. Returns true/false
// when the page can be inspected, or null when it cannot (test stub / no frame
// yet). Used to confirm an insertion survived an SPA re-render before we stop.
async function composerContainsText(wc, text) {
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return false;
  const needle = normalizeForMatch(text);
  if (!needle) return false;
  const js = `(() => {
    const norm = (s) => String(s == null ? '' : s)
      .replace(/[\\u200B-\\u200D\\uFEFF]/g, '')
      .replace(/\\s+/g, ' ')
      .trim();
    ${DEEP_QUERY_HELPERS}
    const candidates = __composerCandidates();
    if (candidates.length === 0) return false;
    const el = candidates[candidates.length - 1];
    const raw = (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')
      ? el.value
      : (el.innerText || el.textContent || '');
    return norm(raw).includes(${JSON.stringify(needle)});
  })()`;
  try {
    const r = await wc.executeJavaScript(js, true);
    if (r == null) return null;
    return r === true;
  } catch {
    // Frame mid-swap: not ready to tell; report "not present" so the caller
    // re-enters the wait/insert loop rather than declaring success early.
    return false;
  }
}

async function insertIntoWc(wc, text, { skipIfPresent = false } = {}) {
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) {
    return { ok: false, error: 'Chat view not available' };
  }

  // Retry guard: when a caller may insert more than once (the from-Home settle
  // loop), don't duplicate text that is already sitting in the composer.
  if (skipIfPresent && (await composerContainsText(wc, text)) === true) {
    return { ok: true, method: 'already', already: true };
  }

  // Preferred: native insert. This avoids `execCommand` (which some editors
  // ignore) and the system clipboard. Bounded so a slow page can't hang us.
  if (typeof wc.insertText === 'function') {
    try {
      if (typeof wc.focus === 'function') wc.focus();
      const focused = await Promise.race([
        wc.executeJavaScript(FOCUS_COMPOSER_JS, true),
        new Promise((resolve) => setTimeout(() => resolve(undefined), 1000)),
      ]);
      if (focused === true) {
        // One microtask/tick so Chromium commits the focus change.
        await new Promise((resolve) => setTimeout(resolve, 0));
        wc.insertText(text);
        return { ok: true, method: 'insertText' };
      }
    } catch {
      // Fall through to the JS path.
    }
  }

  try {
    const res = await wc.executeJavaScript(buildInsertIntoChatScript(text), true);
    return res && typeof res === 'object' ? res : { ok: true, method: 'script' };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

// True once a visible, editable composer exists in the page. Mirrors the input
// detection used by the insertion script.
const COMPOSER_READY_JS = `(() => {
  ${DEEP_QUERY_HELPERS}
  return __composerCandidates().length > 0;
})()`;

// Poll until the freshly-opened tab has a usable composer, then (for services
// that need it) fire the new-chat shortcut. Bounded so it can never hang.
const newChatShortcutFired = new WeakSet();
async function waitForComposer(wc, service, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  const shortcut = newChatShortcut(service);
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const r = await wc.executeJavaScript(COMPOSER_READY_JS, true);
      // `null`/`undefined` means readiness cannot be verified (e.g. test stub).
      if (r === true || r == null) { ready = true; break; }
    } catch {
      // A freshly created view may not have a frame yet (or is swapping it mid
      // navigation). That is *not* readiness — keep polling until the deadline.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (ready && shortcut && typeof wc.sendInputEvent === 'function' &&
      !newChatShortcutFired.has(wc)) {
    newChatShortcutFired.add(wc);
    try {
      if (typeof wc.focus === 'function') wc.focus();
      const key = { keyCode: shortcut.keyCode, modifiers: shortcut.modifiers };
      wc.sendInputEvent({ type: 'keyDown', ...key });
      wc.sendInputEvent({ type: 'keyUp', ...key });
      await new Promise((r) => setTimeout(r, 250));
    } catch {}
  }
  return ready;
}

// Insert `text` and keep at it until the composer has held it for a short settle
// window. Freshly opened SPAs often render a skeleton composer that is replaced
// (wiping anything typed into it) once the app hydrates; a one-shot insert lands
// in the skeleton and the real chat ends up empty. Waiting for stability makes
// the insert survive that re-render.
async function submitPromptInsert(wc, service, text, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  const SETTLE_MS = 700;
  let stableSince = 0;
  let inserted = { ok: false };

  while (Date.now() < deadline) {
    const present = await composerContainsText(wc, text);
    if (present == null) {
      // Unverifiable (test stub): fall back to a single insert and trust it.
      return inserted.ok ? inserted : insertIntoWc(wc, text);
    }
    if (!present) {
      stableSince = 0;
      await waitForComposer(wc, service, 3000);
      inserted = await insertIntoWc(wc, text, { skipIfPresent: true });
      await new Promise((r) => setTimeout(r, 200));
      continue;
    }
    if (!stableSince) stableSince = Date.now();
    if (Date.now() - stableSince >= SETTLE_MS) {
      return { ok: true, method: inserted.method };
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (inserted.ok) return { ok: true, method: inserted.method };
  return { ok: false, error: 'Prompt did not stick in the chat composer' };
}

// Confirm a synthetic send landed by watching for the composer to stop holding
// `text`. Returns true when the text is gone (or the page cannot be inspected,
// e.g. the test stub), false on timeout so the caller can fall back to prefill.
async function waitForComposerCleared(wc, text, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const present = await composerContainsText(wc, text);
    if (present !== true) return true; // gone, or unverifiable
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

// Fire the service composer's send action after a successful insert. Ordered:
// (1) an adapter's explicit submit hook; (2) a per-service shortcut override;
// (3) the default Return key. Then confirm the composer cleared; if it did not,
// report failure so the caller leaves the text in place for a manual send.
async function autoSubmitComposer(wc, service, text) {
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) {
    return { ok: false, error: 'Chat view not available' };
  }
  // Let the SPA commit the injected text into its own state first.
  await new Promise((r) => setTimeout(r, 150));

  const adapter = getAdapter(service);
  if (adapter && typeof adapter.submit === 'function') {
    try {
      const r = await adapter.submit(wc);
      if (r && r.ok) {
        const cleared = await waitForComposerCleared(wc, text);
        return cleared
          ? { ok: true }
          : { ok: false, error: 'Composer still holds the prompt' };
      }
      if (r && r.error) return { ok: false, error: r.error };
    } catch {
      // Fall through to the generic key path.
    }
  }

  if (typeof wc.sendInputEvent !== 'function') {
    return { ok: false, error: 'auto-submit unsupported' };
  }
  if (typeof wc.focus === 'function') {
    try { wc.focus(); } catch {}
  }
  const key = submitShortcut(service) || { keyCode: 'Return' };
  try {
    wc.sendInputEvent({ type: 'keyDown', ...key });
    wc.sendInputEvent({ type: 'keyUp', ...key });
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
  const cleared = await waitForComposerCleared(wc, text);
  return cleared
    ? { ok: true }
    : { ok: false, error: 'Composer still holds the prompt' };
}

ipcMain.handle('insert-into-chat', async (_e, payload) => {
  // Back-compat: a bare string inserts verbatim. An object may request
  // sanitization (redact + summarize) for app-generated payloads.
  const text = typeof payload === 'string' ? payload : payload && payload.text;
  const sanitize = Boolean(payload && typeof payload === 'object' && payload.sanitize);
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, error: 'Nothing to insert' };
  }
  const finalText = sanitize ? formatForChat(text).text : text;
  return insertIntoWc(activeView(), finalText);
});

// Preview the sanitized payload without sending it anywhere.
ipcMain.handle('format-for-chat', (_e, payload) => {
  const text = typeof payload === 'string' ? payload : payload && payload.text;
  if (typeof text !== 'string') return { ok: false, error: 'Nothing to format' };
  const res = formatForChat(text, typeof payload === 'object' && payload ? payload : {});
  return { ok: true, ...res };
});

// ---------- IPC: CDP File Attachment (driver + adapter registry) ----------

ipcMain.handle('attach-file', async (_event, payload) => {
  // Backwards-compatible: callers may pass a bare path string or { filePath }.
  const filePath = typeof payload === 'string' ? payload : payload && payload.filePath;

  if (!filePath) return { success: false, error: 'No file path supplied' };

  // Attachment uploads leave the machine for the chat service, so they get the
  // same workspace containment as every other file-path IPC (symlinks resolved
  // via realpath inside isInsideWorkspace).
  const absPath = path.resolve(filePath);
  if (!isInsideWorkspace(absPath, allSourcePaths())) {
    return { success: false, error: 'Path outside workspaces' };
  }

  const tab = activeTab();
  const service = tab && tab.kind === 'chat' ? tab.service : settings.activeService;
  const wc = wcForService(service);
  if (!wc) {
    return { success: false, error: 'Chat view not available' };
  }

  return attachFileToService(wc, service, filePath);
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

// ---------- IPC: Service Switching (legacy shim over tabs) ----------

ipcMain.handle('switch-service', async (_e, service) => {
  if (!CHAT_URLS[service]) {
    return { success: false, error: `Unknown service: ${service}` };
  }
  const at = activeTab();
  if (at && at.kind === 'chat' && at.service === service) {
    return { success: true, activeService: service };
  }
  switchToService(service);
  return { success: true, activeService: service };
});

ipcMain.handle('get-active-service-setting', () => settings.activeService);

// ---------- IPC: Tabs (Home + browser-style strip) ----------

ipcMain.handle('tabs-list', () => ({ tabs: tabsPayload() }));

ipcMain.handle('tab-create', (_e, payload = {}) => {
  const service = typeof payload === 'string' ? payload : payload.service;
  if (!service || service === 'home') {
    const tab = openHomeTab();
    return { success: true, tab: { id: tab.id, kind: 'home' }, tabs: tabsPayload() };
  }
  if (!CHAT_URLS[service]) {
    return { success: false, error: `Unknown service: ${service}`, tabs: tabsPayload() };
  }
  const tab = createChatTab(service, { activate: true });
  return { success: true, tab: { id: tab.id, service }, tabs: tabsPayload() };
});

ipcMain.handle('open-home', () => {
  const tab = openHomeTab();
  return { success: true, tab: { id: tab.id }, tabs: tabsPayload() };
});

ipcMain.handle('tab-activate', (_e, id) => {
  const ok = activateTab(id);
  return { success: ok, tabs: tabsPayload() };
});

ipcMain.handle('tab-close', (_e, id) => {
  const ok = closeTabById(id);
  return { success: ok, tabs: tabsPayload() };
});

ipcMain.handle('get-tab-history', () => ({ items: tabHistoryPayload() }));

ipcMain.handle('route-prompt', (_e, payload = {}) => {
  const prompt = typeof payload === 'string' ? payload : payload.prompt;
  const fallback = (payload && payload.fallback) || settings.activeService;
  return { ok: true, ...routePrompt(prompt || '', { available: SERVICE_ORDER, fallback }) };
});

// Resolve the service, turn the active Home tab (or a new tab) into a chat,
// wait for its composer, then insert the combined pack + prompt (insert-only).
ipcMain.handle('submit-prompt', async (_e, payload = {}) => {
  const prompt = typeof payload.prompt === 'string' ? payload.prompt : '';
  const packText = typeof payload.packText === 'string' ? payload.packText : '';
  const combined = [packText, prompt].filter((s) => s && s.trim()).join('\n\n').trim();
  if (!combined) return { ok: false, error: 'Nothing to send', tabs: tabsPayload() };

  const requested = payload.service && payload.service !== 'auto' ? payload.service : null;
  let service = requested;
  let reason = requested ? 'chosen service' : '';
  if (!service) {
    const r = routePrompt(prompt || packText, { available: SERVICE_ORDER, fallback: settings.activeService });
    service = r.service;
    reason = r.reason;
  }
  if (!CHAT_URLS[service]) {
    return { ok: false, error: `Unknown service: ${service}`, tabs: tabsPayload() };
  }

  let tab = activeTab();
  if (!tab || tab.kind !== 'home') {
    tab = createChatTab(service, { activate: true });
  } else {
    // The Home tab navigates into the chat in place.
    tab.kind = 'chat';
    tab.service = service;
    tab.url = '';
    tab.hibernated = false;
    activeTabId = tab.id;
    ensureTabView(tab);
    settings.activeService = service;
    saveSettings();
    enforceHibernate();
    layoutChatViews();
    broadcastRecents();
    broadcastTabs();
  }
  if (!tab) return { ok: false, error: 'Could not open a chat tab', tabs: tabsPayload() };

  const wc = viewForTab(tab);
  if (!wc) return { ok: false, error: 'Chat view unavailable', tabs: tabsPayload() };

  const res = await submitPromptInsert(wc, service, combined);
  if (!res || !res.ok) {
    return {
      ok: false,
      service,
      reason,
      error: (res && res.error) || 'Insert failed',
      tabs: tabsPayload(),
    };
  }

  // Opt-in: also fire the service's send action. A failed auto-submit is not a
  // hard error — the prompt is already sitting in the composer, so the user can
  // send it manually.
  let submitted = false;
  let submitError = null;
  if (settings.autoSubmit === true) {
    const sub = await autoSubmitComposer(wc, service, combined);
    submitted = Boolean(sub && sub.ok);
    submitError = (sub && sub.error) || null;
  }

  return {
    ok: true,
    service,
    reason,
    submitted,
    submitError,
    error: submitted || !settings.autoSubmit ? undefined : submitError,
    tabs: tabsPayload(),
  };
});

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

  // Reuse an already-open tab on this URL, else open a new tab.
  let tab = tabs.find((t) => t.kind === 'chat' && t.service === service && t.url === url);
  if (tab) {
    activateTab(tab.id);
  } else {
    tab = createChatTab(service, { activate: true, url });
    if (tab) tab.url = url;
  }

  const wc = tab ? viewForTab(tab) : null;
  if (!wc) {
    return { success: false, error: 'Chat view unavailable' };
  }
  try {
    if (!wc.getURL || wc.getURL() !== url) await wc.loadURL(url);
  } catch {}
  return { success: true, service, url };
});

ipcMain.handle('new-chat', async (_e, serviceArg) => {
  const service = CHAT_URLS[serviceArg] ? serviceArg : settings.activeService;
  const active = activeTab();
  let tab = active && active.kind === 'chat' && active.service === service
    ? active
    : chatTabsFor(service)[0];
  if (!tab) tab = createChatTab(service, { activate: true });
  else activateTab(tab.id);

  const wc = viewForTab(tab);
  if (!wc) {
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
  tab.url = url;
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

// ---------- IPC: Detached code editor ----------

// Phase 1 of a pop-out: stash the buffer and open the window. The window calls
// editor-window-ready once its CodeMirror view is mounted, and main then acks
// the main renderer so it can safely unmount the inline editor (phase 2).
ipcMain.handle('editor-popout', (_e, state = {}) => {
  try {
    pendingEditorHandoff = serializeEditorState(state);
    pendingEditorHandoffRead = false;
    createEditorWindow();
    focusEditorWindow();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// The inline editor stays live until the popout acks. If the user typed there
// in the meantime, this reconciles the newest buffer: before the window has
// consumed the handoff, replace it; afterwards, load it into the mounted view.
ipcMain.handle('editor-popout-sync', (_e, state = {}) => {
  const hasWindow = editorWindow && !editorWindow.isDestroyed();
  if (!pendingEditorHandoff && !hasWindow) return { ok: false, error: 'No editor window' };
  const serialized = serializeEditorState(state);
  if (!pendingEditorHandoffRead) {
    pendingEditorHandoff = serialized;
    return { ok: true };
  }
  if (editorWindow && !editorWindow.isDestroyed()) {
    editorWindow.webContents.send('editor-window-load', {
      path: serialized.path,
      content: serialized.content,
      dirty: serialized.dirty,
      cursor: serialized.cursor || { line: 1, col: 1 },
    });
    editorWindowDirty = serialized.dirty === true;
    return { ok: true };
  }
  return { ok: false, error: 'No editor window' };
});

ipcMain.handle('editor-window-initial-state', () => {
  pendingEditorHandoffRead = true;
  return pendingEditorHandoff
    || { path: null, content: '', dirty: false, cursor: { line: 1, col: 1 }, scroll: { top: 0, left: 0 } };
});

ipcMain.handle('editor-window-ready', () => {
  editorDetached = true;
  const initial = pendingEditorHandoff || {};
  editorWindowDirty = initial.dirty === true;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('editor-popout-ack', { path: initial.path || null });
    } catch {}
  }
  return { ok: true };
});

ipcMain.handle('editor-window-state', (_e, state = {}) => {
  editorWindowDirty = Boolean(state && state.dirty);
  return true;
});

// Route an "open in editor" request to the detached window (used while popped
// out). Main reads the file so the window does not need its own read bridge.
ipcMain.handle('editor-open-file', async (_e, filePath, line) => {
  if (!editorWindow || editorWindow.isDestroyed()) return { ok: false, error: 'No editor window' };
  try {
    const abs = path.resolve(filePath);
    if (!isInsideWorkspace(abs, allSourcePaths())) {
      return { ok: false, error: 'Path outside workspace' };
    }
    const stat = await fs.promises.stat(abs);
    if (stat.size > MAX_SAVE_FILE_BYTES) {
      return { ok: false, error: 'File too large to open (>10 MB)' };
    }
    const content = await fs.promises.readFile(abs, 'utf-8');
    // `line` is 1-based; the window clamps it. No `scroll`, so the window
    // centers the requested line instead of restoring a stale viewport.
    editorWindow.webContents.send('editor-window-load', {
      path: abs,
      content,
      dirty: false,
      cursor: { line: Math.max(1, Number(line) || 1), col: 1 },
    });
    focusEditorWindow();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('editor-save', async (_e, payload = {}) => {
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
    if (!stat || !stat.isFile()) return { ok: false, error: 'Target is not a file' };
    await fs.promises.writeFile(abs, content, 'utf-8');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Phase 1 of a dock: hand the buffer back to the main renderer. The window is
// not closed until the renderer acks (editor-dock-ack) that its inline editor
// is mounted, so a stalled IPC never loses the buffer.
ipcMain.handle('editor-dock', (_e, state = {}) => {
  const serialized = serializeEditorState(state);
  editorWindowDirty = serialized.dirty;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send('editor-reattach', serialized); } catch {}
  }
  return { ok: true };
});

ipcMain.handle('editor-dock-ack', () => {
  editorDetached = false;
  editorWindowDirty = false;
  editorSuppressClosedEvent = true;
  if (editorWindow && !editorWindow.isDestroyed()) {
    editorWindowAllowClose = true;
    editorWindow.close();
  }
  return { ok: true };
});

ipcMain.handle('editor-window-confirm-close', () => {
  editorWindowAllowClose = true;
  editorWindowDirty = false;
  if (editorWindow && !editorWindow.isDestroyed()) editorWindow.close();
  return true;
});

// The user dismissed the discard prompt during a quit; cancel the pending
// main-window close so it does not fire when the editor is closed later.
ipcMain.handle('editor-window-cancel-close', () => {
  mainClosePending = false;
  return true;
});

ipcMain.handle('editor-focus', () => focusEditorWindow());

ipcMain.handle('editor-state', () => ({
  detached: editorDetached,
  open: Boolean(editorWindow && !editorWindow.isDestroyed()),
}));

// ---------- IPC: Terminal ----------

function sendToTerminal(channel, payload) {
  if (!terminalView || terminalView.webContents.isDestroyed()) return;
  terminalView.webContents.send(channel, payload);
}

ipcMain.handle('terminal-get-state', () => terminalState());

ipcMain.handle('terminal-set-open', (_e, open) => setTerminalOpen(open));

ipcMain.handle('terminal-toggle', () => toggleTerminal());

ipcMain.handle('terminal-set-height', (_e, height, persist = true) => {
  const { height: winHeight } = mainWindow
    ? mainWindow.getContentBounds()
    : { height: 860 };
  settings.terminalHeight = clampTerminalHeight(height, winHeight);
  if (persist) saveSettings();
  layoutTerminalView();
  nudgeTerminalView();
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
      'LibreIDE will store it encrypted on this computer and fill it in next time.',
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
  const at = activeTab();
  const service = at && at.kind === 'chat' ? at.service : settings.activeService;
  const wc = wcForService(service);
  if (!wc) return { ok: false, error: 'No active view' };
  await tryAutofill(service, wc);
  return { ok: true };
});

// ---------- App Lifecycle ----------

// Read/write observation surface used only by the Playwright E2E suite. Gated
// behind LIBREIDE_TEST so it never exists in a normal run.
if (TEST_MODE) {
  global.__libreideTestHooks = {
    recents: (service) => recentConversationsFor(service || settings.activeService),
    recordNavigation: (service, url) => {
      recordConversation(service, url);
      pushTabHistory(service, url);
      return recentConversationsFor(service);
    },
    // Open/activate a service tab the way the toolbar's dropdown + button would.
    openService: (service) => switchToService(service),
    openHome: () => openHomeTab().id,
    state: () => ({
      chatVisible,
      sidePanelVisible,
      activeService: settings.activeService,
      activeTabId,
      activeTabKind: activeTab() ? activeTab().kind : null,
      tabs: tabsPayload(),
      chatServices: [...new Set(
        tabs.filter((t) => t.kind === 'chat').map((t) => t.service)
      )],
      // Service-keyed bounds for the active tab (back-compat for older specs).
      bounds: (() => {
        const at = activeTab();
        if (!at || at.kind !== 'chat' || !at.view || at.view.webContents.isDestroyed()) return {};
        return { [at.service]: at.view.getBounds() };
      })(),
      terminalOpen,
      terminalBounds:
        terminalView &&
        !terminalView.webContents.isDestroyed() &&
        typeof terminalView.getBounds === 'function'
          ? terminalView.getBounds()
          : null,
      editorDetached,
      editorWindowOpen: Boolean(editorWindow && !editorWindow.isDestroyed()),
      editorWindowDirty,
    }),
    fixtures: () => CHAT_URLS,
    resize: (width, height) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      mainWindow.setContentSize(width, height);
      return true;
    },
    attach: (service, filePath) => {
      const wc = wcForService(service);
      if (!wc) {
        return Promise.resolve({ success: false, error: 'Chat view not available' });
      }
      return attachFileToService(wc, service, filePath);
    },
    evalChat: (service, expression) => {
      const wc = wcForService(service);
      if (!wc) return Promise.resolve(null);
      return wc.executeJavaScript(expression, true).catch(() => null);
    },
  };
}

// LibreIDE provides its own in-window controls, so the default
// File/Edit/View/Window/Help menu bar is just clutter. Remove it. On macOS an
// empty menu would also disable the standard editing/quit accelerators
// (Cmd+C/V/X/A/Z/Q), so install a minimal role-only menu there instead.
function installApplicationMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
    ])
  );
}

app.whenReady().then(() => {
  if (process.platform === 'linux') {
    try {
      const backend = safeStorage.getSelectedStorageBackend?.();
      if (backend === 'basic_text') {
        // No Secret Service/KWallet on this host (or the requested store was
        // unavailable). Electron reports isEncryptionAvailable() === false for
        // basic_text unless we explicitly opt into the v10 plain-text scheme,
        // so without this call credential saving would be silently refused.
        // We accept the weaker hardcoded-key encryption rather than dropping
        // persistence entirely.
        safeStorage.setUsePlainTextEncryption(true);
        console.warn(
          '[creds] No OS keyring detected; credentials will be saved with ' +
            'only weak (hardcoded-key) encryption.'
        );
      }
    } catch {}
  }

  installApplicationMenu();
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