const { app, BrowserWindow, WebContentsView, ipcMain, dialog } = require('electron');
//app.disableHardwareAcceleration();
const path = require('path');
const fs = require('fs');
const { FileIndexer } = require('./main/fileIndexer');
const {
  parseEdits,
  validateEdits,
  applyEdits,
  isInsideWorkspace,
  relativeToAnyWorkspace,
  buildEditPrompt,
} = require('./main/codeEditor');

const TOOLBAR_HEIGHT = 52;
const DEEPSEEK_URL = 'https://chat.deepseek.com';
const GEMINI_URL = 'https://gemini.google.com/app';

// Use a standard Chrome User-Agent to avoid DeepSeek's bot detection
const chromeVersion = process.versions.chrome;
const standardUA = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
app.userAgentFallback = standardUA;

// Remove the automation flag that marks this as a controlled browser
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

try {
  require('electron-reloader')(module);
} catch {}

let mainWindow = null;
let chatView = null;
let chatVisible = true;
const chatViews = new Map();   // service -> WebContentsView
const CHAT_URLS = { deepseek: DEEPSEEK_URL, gemini: GEMINI_URL };

// ---------- Single-instance lock ----------
// A second copy of the app would try to open the same persist:deepseek and
// persist:gemini partitions, hitting the IndexedDB LOCK and logging the user
// out of the chat services. Refuse to start a second copy; instead focus the
// window that's already running.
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
  workspaces: [],
  activeService: 'deepseek',
};

try {
  const raw = fs.readFileSync(settingsPath, 'utf-8');
  settings = { ...settings, ...JSON.parse(raw) };
  if (!Array.isArray(settings.workspaces)) {
    settings.workspaces = [];
  } else {
    settings.workspaces = settings.workspaces.map((w) => path.resolve(w));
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

// ---------- Chat View Management ----------

function createChatView(service) {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'chat-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      partition: `persist:${service}`,
      backgroundThrottling: false,
    },
  });
  
  view.webContents.loadURL(CHAT_URLS[service]);

  // SPAs (DeepSeek, Gemini) finalize their layout a tick or two after
  // did-finish-load. Re-apply bounds at 0 / 120 / 400 ms to cover that.
  view.webContents.on('did-finish-load', () => {
    layoutChatViews();
    setTimeout(layoutChatViews, 120);
    setTimeout(layoutChatViews, 400);
  });

  // Also covers the very-first-paint case where the bounds set at attach
  // time were applied to a not-yet-laid-out document.
  view.webContents.on('did-frame-finish-load', () => layoutChatViews());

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
  }
  return view;
}

function layoutChatViews({ nudge = false } = {}) {
  if (!mainWindow) return;

  const { width, height } = mainWindow.getContentBounds();
  const activeBounds = chatVisible
    ? {
        x: 0,
        y: TOOLBAR_HEIGHT,
        width: Math.max(0, width),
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
}

function updateViewBounds() {
  layoutChatViews({ nudge: true });
}

function setChatViewVisible(visible) { 
  chatVisible = Boolean(visible); 
  layoutChatViews(); 
}

function getActiveService(wc) {
  try {
    const host = new URL(wc.getURL()).hostname;
    if (host.includes('gemini.google.com')) return 'gemini';
    if (host.includes('deepseek.com')) return 'deepseek';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

const fileIndexer = new FileIndexer();

// ---------- Chat mode state ----------
let currentChatMode = 'flash';
// ---------- Edit-mode state ----------
let editMode = false;
const editSet = new Set();                       
const MAX_EDIT_FILE_BYTES = 100 * 1024;          
const EDIT_PROMPT_PATH = path.join(app.getPath('userData'), 'edit-prompt.md');

// ---------- Window Creation ----------

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 800,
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

  // Pre-initialize and attach BOTH chat views to contentView
  for (const service of ['deepseek', 'gemini']) {
    getOrCreateChatView(service);
  }

  chatView = chatViews.get(settings.activeService);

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
    for (const v of chatViews.values()) {
      try { if (!v.webContents.isDestroyed()) v.webContents.close(); } catch {}
    }
    chatViews.clear();
    mainWindow = null;
    chatView = null;
  });
}

// ---------- File Indexer Initialization ----------

function initIndexer() {
  fileIndexer.setWorkspaces(settings.workspaces || []);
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

ipcMain.handle('read-file', async (_, filePath) => {
  return await fs.readFile(filePath, 'utf-8');
});

ipcMain.handle('save-file', async (_, { filePath, content }) => {
  await fs.writeFile(filePath, content, 'utf-8');
  return true;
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

ipcMain.handle('search-file-contents', async (_e, opts = {}) => {
  const {
    query = '',
    caseSensitive = false,
    regex = false,
    wholeWord = false,
  } = opts || {};

  const trimmed = String(query);
  if (!trimmed) return { ok: true, results: [], engine: 'js', truncated: false };

  let pattern;
  try {
    if (regex) {
      pattern = new RegExp(trimmed, caseSensitive ? 'g' : 'gi');
    } else {
      let esc = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (wholeWord) esc = `\\b${esc}\\b`;
      pattern = new RegExp(esc, caseSensitive ? 'g' : 'gi');
    }
  } catch (err) {
    return { ok: false, error: 'Invalid pattern: ' + err.message };
  }

  const MAX_RESULTS   = 200;
  const MAX_FILE_SIZE = 2 * 1024 * 1024; // skip >2MB files

  const results = [];
  const files = (fileIndexer.index || []).filter((f) => f.isText);

  for (const file of files) {
    if (results.length >= MAX_RESULTS) break;
    try {
      const stat = await fs.promises.stat(file.path);
      if (stat.size > MAX_FILE_SIZE) continue;

      const content = await fs.promises.readFile(file.path, 'utf-8');
      const lines = content.split(/\r?\n/);

      for (let i = 0; i < lines.length; i++) {
        pattern.lastIndex = 0;
        const m = pattern.exec(lines[i]);
        if (m) {
          results.push({
            path: file.path,
            relPath: file.relPath,
            line: i + 1,
            column: m.index + 1,
            text: lines[i].slice(0, 400),
          });
          if (results.length >= MAX_RESULTS) break;
        }
      }
    } catch {
      // unreadable / binary — skip
    }
  }

  return {
    ok: true,
    results,
    engine: 'js',
    truncated: results.length >= MAX_RESULTS,
  };
});

ipcMain.handle('get-file-content', async (event, filePath) => {
  try {
    const abs = path.resolve(filePath);
    const isPrompt = abs === path.resolve(EDIT_PROMPT_PATH);
    if (!isPrompt && !isInsideWorkspace(abs, settings.workspaces)) {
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

ipcMain.handle('set-chat-mode', async (event, mode) => {
  const normalized = mode === 'extended' ? 'extended' : 'flash';
  const view = chatViews.get(settings.activeService);
  if (!view || view.webContents.isDestroyed()) {
    return { success: false, error: 'Chat view not available' };
  }

  try {
    const result = await view.webContents.executeJavaScript(`
      (async () => {
        const host = window.location.hostname;
        const targetMode = ${JSON.stringify(mode)};

        if (host.includes('deepseek.com')) {
          const deepThinkBtn = Array.from(document.querySelectorAll('button, div[role="button"]'))
            .find(el => el.innerText && el.innerText.includes('DeepThink'));

          if (!deepThinkBtn) return { success: false, error: 'DeepThink button not found' };

          const isActive = deepThinkBtn.classList.contains('active') || 
                           deepThinkBtn.getAttribute('aria-checked') === 'true' ||
                           deepThinkBtn.dataset.state === 'on';

          if ((targetMode === 'extended' && !isActive) || (targetMode === 'flash' && isActive)) {
            deepThinkBtn.click();
            return { success: true, mode: targetMode };
          }
          return { success: true, mode: targetMode, note: 'Already in target mode' };
        }

        if (host.includes('gemini.google.com')) {
          const pickerBtn = document.querySelector('button[aria-label*="model" i], button[aria-label*="Gemini" i], .model-picker-button');
          if (pickerBtn) pickerBtn.click();

          await new Promise(r => setTimeout(r, 150));

          const menuItems = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"], button'));
          const targetPattern = targetMode === 'extended' 
            ? /extended|pro|thinking|advanced/i 
            : /flash|fast/i;

          const match = menuItems.find(el => targetPattern.test(el.innerText || ''));
          if (match) {
            match.click();
            return { success: true, mode: targetMode };
          }
          return { success: false, error: 'Target model option not found in dropdown' };
        }

        return { success: false, error: 'Unsupported service' };
      })();
    `);
    if (result && result.success) currentChatMode = normalized;
    return result;
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('get-chat-mode', () => currentChatMode); // whatever variable stores it



// ---------- IPC: Edit Mode & Tag Set ----------

ipcMain.handle('set-edit-mode', (_e, on) => {
  editMode = Boolean(on);
  return editMode;
});

ipcMain.handle('get-edit-mode', () => editMode);

ipcMain.on('tag-file', (_e, filePath) => {
  if (!editMode || !filePath) return;
  const abs = path.resolve(filePath);
  if (!isInsideWorkspace(abs, settings.workspaces)) return;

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
    if (!isInsideWorkspace(abs, settings.workspaces)) {
      throw new Error(`File outside workspace: ${abs}`);
    }
    const stat = await fs.promises.stat(abs);
    if (stat.size > MAX_EDIT_FILE_BYTES) {
      throw new Error(`File too large to edit (${stat.size} bytes):${abs}`);
    }
    const content = await fs.promises.readFile(abs, 'utf8');
    loaded.push({
      path: abs,
      relPath: relativeToAnyWorkspace(abs, settings.workspaces),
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
      return { ok: false, error: 'No files tagged. Turn on Edit mode, then @-mention files.' };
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
    const result = validateEdits(edits, settings.workspaces);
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
    const validated = validateEdits(edits, settings.workspaces);
    if (!validated.ok) {
      return { ok: false, edits: validated.edits, error: 'Validation failed at apply time' };
    }
    const results = applyEdits(validated.edits);
    for (const r of results) if (r.ok) editSet.delete(r.file);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edit-set-changed', Array.from(editSet));
    }
    return { ok: results.every((r) => r.ok), results };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// ---------- IPC: CDP File Attachment Helpers ----------

async function dispatchTrustedClick(wc, nodeId) {
  const { model } = await wc.debugger.sendCommand('DOM.getBoxModel', { nodeId });
  if (!model || !model.content || model.content.length < 8) {
    throw new Error(`Could not get clickable box model for node ${nodeId}`);
  }
  const [x1, y1, , , x3, y3] = model.content;
  const cx = (x1 + x3) / 2;
  const cy = (y1 + y3) / 2;

  await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: cx, y: cy,
  });
  await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1,
  });
  await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1,
  });
}

async function findClickableNodeId(wc, { selectors = [], textPattern, excludePattern }) {
  const doc = await wc.debugger.sendCommand('DOM.getDocument', { depth: -1, pierce: true });

  for (const sel of selectors) {
    const { nodeIds } = await wc.debugger.sendCommand('DOM.querySelectorAll', {
      nodeId: doc.root.nodeId,
      selector: sel,
    });
    for (const nodeId of nodeIds || []) {
      if (!(await isNodeVisible(wc, nodeId))) continue;
      if (textPattern) {
        const text = await getNodeText(wc, nodeId);
        if (!text || !textPattern.test(text)) continue;
        if (excludePattern && excludePattern.test(text)) continue;
      }
      return { nodeId, matched: sel };
    }
  }

  if (!textPattern) return { nodeId: null, matched: null };

  const { nodeIds } = await wc.debugger.sendCommand('DOM.querySelectorAll', {
    nodeId: doc.root.nodeId,
    selector: '[role="menuitem"], [role="option"], [role="button"], button, [tabindex="0"], [tabindex="-1"]',
  });

  for (const nodeId of nodeIds || []) {
    if (!(await isNodeVisible(wc, nodeId))) continue;
    const text = await getNodeText(wc, nodeId);
    if (text && textPattern.test(text) && !(excludePattern && excludePattern.test(text))) {
      return { nodeId, matched: text.slice(0, 100) };
    }
  }

  return { nodeId: null, matched: null };
}

async function describeNode(wc, nodeId) {
  try {
    const { node } = await wc.debugger.sendCommand('DOM.describeNode', { nodeId });
    const attrs = {};
    const raw = node.attributes || [];
    for (let i = 0; i < raw.length; i += 2) attrs[raw[i]] = raw[i + 1];
    return { nodeName: node.nodeName, backendNodeId: node.backendNodeId, attrs };
  } catch (err) {
    return { error: err.message };
  }
}

async function isNodeVisible(wc, nodeId) {
  try {
    const { object } = await wc.debugger.sendCommand('DOM.resolveNode', { nodeId });
    if (!object || !object.objectId) return false;
    const { result } = await wc.debugger.sendCommand('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: `
        function() {
          const style = getComputedStyle(this);
          const rect = this.getBoundingClientRect();
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            parseFloat(style.opacity || '1') > 0 &&
            rect.width > 0 &&
            rect.height > 0
          );
        }
      `,
      returnByValue: true,
    });
    return Boolean(result.value);
  } catch {
    return false;
  }
}

async function confirmAndDispatchInputEvents(wc, { backendNodeId, nodeId }, label = '') {
  const resolveArgs = backendNodeId != null ? { backendNodeId } : { nodeId };
  let objectId = null;
  try {
    const { object } = await wc.debugger.sendCommand('DOM.resolveNode', resolveArgs);
    objectId = object && object.objectId;
  } catch (err) {
    return { resolved: false };
  }
  if (!objectId) return { resolved: false };

  try {
    const { result } = await wc.debugger.sendCommand('Runtime.callFunctionOn', {
      objectId,
      returnByValue: true,
      functionDeclaration: `
        function() {
          const count = this.files ? this.files.length : 0;
          const names = this.files ? Array.from(this.files).map(f => f.name) : [];
          const tag = this.tagName;
          const type = this.type || '';
          const disabled = !!this.disabled;

          let dispatched = false;
          if (count > 0 && !disabled) {
            try {
              this.dispatchEvent(new Event('input', { bubbles: true }));
              this.dispatchEvent(new Event('change', { bubbles: true }));
              dispatched = true;
            } catch (e) {
              return { error: e.message, count, names, tag, type, disabled };
            }
          }
          return { count, names, tag, type, disabled, dispatched };
        }
      `,
    });
    const info = (result && result.value) || {};
    if (info.disabled) return { resolved: true, filesAttached: false, ...info };
    return { resolved: true, filesAttached: true, ...info };
  } catch (err) {
    return { resolved: true, error: err.message };
  }
}

async function getNodeText(wc, nodeId) {
  try {
    const { object } = await wc.debugger.sendCommand('DOM.resolveNode', { nodeId });
    if (!object || !object.objectId) return '';
    const { result } = await wc.debugger.sendCommand('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration:
        'function() { return ((this.innerText || this.textContent || "") + " " + (this.getAttribute("aria-label") || "")).toLowerCase(); }',
      returnByValue: true,
    });
    return result.value || '';
  } catch {
    return '';
  }
}

function waitForFileChooser(wc, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timeout);
      try { wc.debugger.removeListener('message', onMessage); } catch {}
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onMessage = (_event, method, params) => {
      if (method !== 'Page.fileChooserOpened') return;
      finish(resolve, params);
    };
    const timeout = setTimeout(() => {
      finish(reject, new Error(`File chooser did not open within ${timeoutMs} ms`));
    }, timeoutMs);

    wc.debugger.on('message', onMessage);
  });
}

ipcMain.handle('attach-file', async (event, filePath) => {
  if (!filePath) return { success: false, error: 'No file path supplied' };

  // Target the ACTIVE CHAT VIEW, not the UI renderer that sent the IPC
  const view = chatViews.get(settings.activeService);
  const wc = view && view.webContents;
  if (!wc || wc.isDestroyed()) {
    return { success: false, error: 'Chat view not available' };
  }

  const service = settings.activeService; // 'deepseek' | 'gemini'

  try {
    await fs.promises.access(filePath, fs.constants.R_OK);
  } catch (err) {
    return { success: false, error: `File is not readable: ${filePath} (${err.message})` };
  }

  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  } catch (err) {
    return { success: false, error: `Debugger attach failed: ${err.message}` };
  }

  try {
    await wc.debugger.sendCommand('DOM.enable');
    await wc.debugger.sendCommand('Runtime.enable');
    await wc.debugger.sendCommand('Page.enable');

    if (service === 'deepseek') {
      const doc = await wc.debugger.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
      if (!doc || !doc.root) return { success: false, error: 'DOM.getDocument returned no root' };

      const { nodeIds } = await wc.debugger.sendCommand('DOM.querySelectorAll', {
        nodeId: doc.root.nodeId,
        selector: 'input[type="file"]',
      });

      if (!nodeIds || nodeIds.length === 0) {
        return { success: false, error: 'DeepSeek file input was not found' };
      }

      for (const nodeId of nodeIds) {
        const desc = await describeNode(wc, nodeId);
        let backendNodeId = desc.backendNodeId;
        if (!backendNodeId) continue;

        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            await wc.debugger.sendCommand('DOM.setFileInputFiles', { files: [filePath], backendNodeId });
            await new Promise((r) => setTimeout(r, 120));
            const confirm = await confirmAndDispatchInputEvents(wc, { backendNodeId }, ` deepseek#${attempt}`);

            if (confirm.resolved && confirm.filesAttached) {
              return { success: true, method: 'deepseek-direct', files: confirm.names };
            }
            break;
          } catch (err) {
            if (attempt === 1) {
              const doc2 = await wc.debugger.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
              const { nodeIds: fresh } = await wc.debugger.sendCommand('DOM.querySelectorAll', {
                nodeId: doc2.root.nodeId, selector: 'input[type="file"]',
              });
              if (fresh && fresh.length > 0) {
                const freshDesc = await describeNode(wc, fresh[0]);
                if (freshDesc.backendNodeId) {
                  backendNodeId = freshDesc.backendNodeId;
                  continue;
                }
              }
            }
          }
        }
      }

      return { success: false, error: 'DeepSeek file input was found, but file could not be attached' };
    }

    if (service === 'gemini') {
      await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true });
      const chooserPromise = waitForFileChooser(wc, 8000);
      chooserPromise.catch(() => {});

      const { nodeId: attachNodeId } = await findClickableNodeId(wc, {
        selectors: [
          'button[aria-label*="add" i]', 'button[aria-label*="attach" i]',
          'button[aria-label*="upload" i]', 'button[aria-label*="insert" i]',
          '[role="button"][aria-label*="add" i]', '[role="button"][aria-label*="attach" i]',
        ],
        textPattern: /^(?:\+|\s*(?:add|attach|upload|insert)\b[\s\S]*)$/i,
      });

      if (!attachNodeId) {
        await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
        return { success: false, error: 'Gemini attachment (+) button was not found' };
      }

      await dispatchTrustedClick(wc, attachNodeId);

      const menuStart = Date.now();
      let menuNodeId = null;
      let menuMatched = null;

      while (Date.now() - menuStart < 3000) {
        const result = await findClickableNodeId(wc, {
          selectors: [],
          textPattern: /upload\s+files?|upload\s+from\s+(?:computer|device)|from\s+(?:computer|device)|choose\s+files?/i,
          excludePattern: /drive|google\s+photos|photo|image|camera/i,
        });

        if (result.nodeId) {
          menuNodeId = result.nodeId;
          menuMatched = result.matched;
          break;
        }
        await new Promise((r) => setTimeout(r, 75));
      }

      if (!menuNodeId) {
        await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
        return { success: false, error: 'Gemini attachment menu opened, but "Upload files" was not found' };
      }

      await dispatchTrustedClick(wc, menuNodeId);
      let chooserParams;
      try {
        chooserParams = await chooserPromise;
      } catch (err) {
        return { success: false, error: 'Gemini "Upload files" was clicked, but no file chooser opened' };
      }

      if (!chooserParams || !chooserParams.backendNodeId) {
        return { success: false, error: 'Gemini opened a file chooser, but no target input was provided' };
      }

      await wc.debugger.sendCommand('DOM.setFileInputFiles', {
        files: [filePath],
        backendNodeId: chooserParams.backendNodeId,
      });

      await new Promise((r) => setTimeout(r, 50));
      const confirm = await confirmAndDispatchInputEvents(wc, { backendNodeId: chooserParams.backendNodeId }, ' gemini');

      if (!confirm.resolved || confirm.filesAttached === false) {
        return { success: false, error: 'File attachment verification failed on Gemini input' };
      }

      await new Promise((r) => setTimeout(r, 400));
      return { success: true, method: 'gemini-menu', menu: menuMatched, files: confirm.names };
    }

    return { success: false, error: `Unsupported chat service: ${service}` };
  } catch (err) {
    return { success: false, error: err.message || String(err) };
  } finally {
    await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
  }
});

// ---------- IPC: Workspace Management ----------

ipcMain.handle('get-workspaces', () => settings.workspaces || []);

ipcMain.handle('add-workspace', async () => {
  if (!mainWindow) return settings.workspaces;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    title: 'Select a workspace folder',
  });

  if (result.canceled || result.filePaths.length === 0) {
    return settings.workspaces;
  }

  const newPath = path.resolve(result.filePaths[0]);
  if (!settings.workspaces.includes(newPath)) {
    settings.workspaces.push(newPath);
    saveSettings();
    fileIndexer.setWorkspaces(settings.workspaces);
    await fileIndexer.buildIndex();
    fileIndexer.startWatching();
    broadcastIndexUpdate(fileIndexer.index.length); 
  }
  return settings.workspaces;
});

ipcMain.handle('remove-workspace', async (event, workspacePath) => {
  const targetPath = path.resolve(workspacePath);
  settings.workspaces = settings.workspaces.filter((p) => p !== targetPath);
  saveSettings();
  fileIndexer.setWorkspaces(settings.workspaces);
  await fileIndexer.buildIndex();
  fileIndexer.startWatching();
  broadcastIndexUpdate(fileIndexer.index.length);
  return settings.workspaces;
});

ipcMain.handle('get-index-size', () => fileIndexer.index.length);

// ---------- IPC: Service Switching ----------

ipcMain.handle('switch-service', async (_e, service) => {
  const target = service === 'gemini' ? 'gemini' : 'deepseek';
  if (target === settings.activeService) return { success: true, activeService: target };

  settings.activeService = target;
  saveSettings();

  getOrCreateChatView(target);
  chatView = chatViews.get(target);
  layoutChatViews();

  return { success: true, activeService: target };
});

ipcMain.handle('get-active-service-setting', () => settings.activeService);


ipcMain.handle('get-active-service', (event) => getActiveService(event.sender));

ipcMain.handle('set-chat-visible', (event, visible) => {
  setChatViewVisible(Boolean(visible));
  return true;
});

// ---------- App Lifecycle ----------

app.whenReady().then(() => {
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