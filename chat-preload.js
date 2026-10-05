const { ipcRenderer, webFrame } = require('electron');

// Command-line flags the main process passes via `additionalArguments`.
const argv = process.argv;
function arg(prefix) {
  const a = argv.find((s) => s.startsWith(prefix));
  return a ? a.slice(prefix.length) : null;
}

// ---------- Identity parity (JS layer) ----------
// The network-layer User-Agent / Client Hints are set by the main process.
// This repairs the JS-side `navigator.userAgentData` so the two cannot
// disagree. It is injected into the page's main world before any page script
// runs and leaves no globals behind — it only redefines a prototype accessor.
// The script is base64-encoded in `--libreide-ua-data` because a sandboxed preload
// cannot `require` local modules.
(function installIdentity() {
  const encoded = arg('--libreide-ua-data=');
  if (!encoded) return;
  try {
    const code = typeof atob === 'function'
      ? atob(encoded)
      : Buffer.from(encoded, 'base64').toString('utf8');
    webFrame.executeJavaScriptInIsolatedWorld(0, [{ code }]);
  } catch (err) {
    // A fingerprint shim must never be able to break the chat view.
  }
})();

// ---------- Credential autofill + capture (isolated world) ----------
// All of this runs in the isolated preload world. The page cannot read these
// values or reach ipcRenderer, so there is no window.postMessage/nonce bridge
// and no `window.__libreide*` globals for a site to fingerprint.
(function credentialBridge() {
  const SERVICE = arg('--libreide-service=');
  if (!SERVICE) return;

  const EMAIL_SEL =
    'input[type="email"], input[name="email"], input[name="login"], ' +
    'input[name="username"], input[autocomplete="username"], ' +
    'input[autocomplete="email"], input[placeholder*="mail" i]';
  const PASS_SEL = 'input[type="password"]';

  // Hermetic fixture pages are file:// with no service hostname; treat them as
  // the service so E2E exercises the real capture path.
  const FIXTURE = location.protocol === 'file:';

  let creds = null;
  let pending = null;
  let saved = false;
  let loggedInSince = 0;
  let poller = null;
  let tries = 0;
  let autofillTimer = null;

  function setNativeValue(el, value) {
    const proto = Object.getPrototypeOf(el);
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const findEmail = () => document.querySelector(EMAIL_SEL);
  const findPassword = () => document.querySelector(PASS_SEL);

  function fillNow() {
    if (!creds || !creds.email) return false;
    let did = false;
    const e = findEmail();
    const p = findPassword();
    if (e && !e.value) { setNativeValue(e, creds.email); did = true; }
    if (p && !p.value) { setNativeValue(p, creds.password); did = true; }
    const rm = document.querySelector(
      'input[type="checkbox"][name*="remember" i], ' +
      'input[type="checkbox"][id*="remember" i]'
    );
    if (rm && !rm.checked) rm.click();
    return did;
  }

  function remember() {
    const e = findEmail();
    const p = findPassword();
    if (e && p && e.value && p.value) {
      pending = { email: e.value.trim(), password: p.value };
    }
  }

  function looksLoggedIn() {
    const noPassword = !findPassword();
    if (FIXTURE) return noPassword;
    if (SERVICE === 'deepseek') {
      return location.hostname.includes('deepseek.com')
        && !location.pathname.startsWith('/sign_in')
        && !location.pathname.startsWith('/sign-up')
        && noPassword;
    }
    if (SERVICE === 'gemini') {
      return location.hostname.includes('gemini.google.com') && noPassword;
    }
    if (SERVICE === 'glm') {
      return location.hostname.includes('z.ai') && noPassword;
    }
    if (SERVICE === 'kimi') {
      return (location.hostname.includes('kimi.com')
        || location.hostname.includes('moonshot.cn')) && noPassword;
    }
    if (SERVICE === 'chatgpt') {
      return (location.hostname.includes('chatgpt.com')
        || location.hostname.includes('chat.openai.com')) && noPassword;
    }
    if (SERVICE === 'claude') {
      return location.hostname.includes('claude.ai') && noPassword;
    }
    return false;
  }

  function startPolling() {
    if (poller) return;
    tries = 0;
    poller = setInterval(() => {
      tries++;
      if (pending && !saved && looksLoggedIn()) {
        // Require ~1.5s of stable "logged in" state so a transient render
        // cannot trigger a false save prompt.
        if (!loggedInSince) { loggedInSince = Date.now(); return; }
        if (Date.now() - loggedInSince < 1500) return;

        saved = true;
        try {
          ipcRenderer.send('chat-credentials-captured', { service: SERVICE, ...pending });
        } catch (err) {}
        pending = null;
        clearInterval(poller); poller = null;
      } else {
        if (!looksLoggedIn()) loggedInSince = 0;
        if (tries > 120) { clearInterval(poller); poller = null; }
      }
    }, 500);
  }

  function arm() {
    document.addEventListener('focusin', (ev) => {
      const t = ev.target;
      if (!t || !t.matches) return;
      if (t.matches(EMAIL_SEL) || t.matches(PASS_SEL)) fillNow();
    }, true);

    const onActivity = () => { remember(); startPolling(); };
    document.addEventListener('input', onActivity, true);
    document.addEventListener('change', onActivity, true);
    document.addEventListener('submit', onActivity, true);
    document.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest &&
        ev.target.closest('button, [role="button"], input[type="submit"]');
      if (btn) {
        const label = (btn.innerText || btn.value || '').toLowerCase();
        if (/sign\s*in|log\s*in|continue|next|submit/.test(label)) remember();
      }
      startPolling();
    }, true);
  }

  ipcRenderer.on('libreide-autofill', (_e, next) => {
    creds = next || null;
    if (autofillTimer) clearInterval(autofillTimer);
    fillNow();
    // Retry while a late-rendered form settles; bounded, so no long-lived timer.
    let n = 0;
    autofillTimer = setInterval(() => {
      if (fillNow() || ++n > 120) { clearInterval(autofillTimer); autofillTimer = null; }
    }, 250);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', arm, { once: true });
  } else {
    arm();
  }
})();

// ---------- State ----------
let dropdownEl = null;
let activeInput = null;
let currentQuery = '';
let currentResults = [];
let selectedIndex = 0;
let searchDebounce = null;
let searchGeneration = 0;
let dropdownItems = [];
let lastResultsSig = '';

if (arg('--libreide-debug=')) console.log('[LC] chat-preload loaded, url =', location.href);

// ---------- Theme detection ----------

const THEMES = {
  light: {
    bg: '#ffffff', border: '#d0d0d0', text: '#1a1a1a', subtext: '#888',
    divider: '#f4f4f4', hover: '#f5f5f7', selected: '#e8f0fe', selectedText: '#1a1a1a',
    badgeTextBg: '#e6f4ea', badgeTextFg: '#137333', badgeFileBg: '#fce8e6', badgeFileFg: '#c5221f',
  },
  dark: {
    bg: '#1f1f1f', border: '#3a3a3a', text: '#e8e8e8', subtext: '#8a8a8a',
    divider: '#2c2c2c', hover: '#2a2a2a', selected: '#1e3a5f', selectedText: '#e8e8e8',
    badgeTextBg: '#1e3a2a', badgeTextFg: '#7fd49a', badgeFileBg: '#3a1e1e', badgeFileFg: '#ff8a80',
  },
};

let currentTheme = 'light';

function detectTheme() {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  if (prefersDark) return 'dark';
  try {
    const bg = getComputedStyle(document.body).backgroundColor;
    const rgb = bg.match(/\d+/g);
    if (rgb && rgb.length >= 3) {
      const [r, g, b] = rgb.map(Number);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum < 0.5) return 'dark';
    }
  } catch {}
  return 'light';
}

function applyTheme() {
  const next = detectTheme();
  if (next !== currentTheme) {
    currentTheme = next;
    if (dropdownEl && dropdownEl.style.display === 'block') renderDropdown();
  }
  return THEMES[currentTheme];
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

// Sites can flip their own theme (a class/attribute on <html>/<body>) without a
// media-query change. Watch for that instead of polling every 2s, which kept
// hidden views artificially busy and looked nothing like a real background tab.
(function watchThemeChanges() {
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; applyTheme(); });
  };

  const observer = new MutationObserver(schedule);
  const start = () => {
    for (const el of [document.documentElement, document.body]) {
      if (el) observer.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    }
  };

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();

function ensureDropdown() {
  if (dropdownEl && document.body.contains(dropdownEl)) return dropdownEl;
  const t = THEMES[currentTheme];
  dropdownEl = document.createElement('div');
  dropdownEl.id = 'lc-dropdown';
  dropdownEl.style.cssText = `
    position: fixed; z-index: 2147483647; background: ${t.bg}; color:${t.text};
    border: 1px solid ${t.border}; border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0,0,0,${currentTheme === 'dark' ? '0.5' : '0.18'});
    max-height: 320px; overflow-y: auto; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 13px; min-width: 320px; display: none; padding: 4px 0; transition: background 0.15s, color 0.15s;
  `;
  document.body.appendChild(dropdownEl);
  return dropdownEl;
}

function resultsSignature(results) {
  return results.map((f) => f.path).join('\u0000');
}

function updateSelectionStyles() {
  const t = THEMES[currentTheme];
  for (let i = 0; i < dropdownItems.length; i++) {
    const item = dropdownItems[i];
    const isSelected = i === selectedIndex;
    item.style.background = isSelected ? t.selected : 'transparent';
    const nameEl = item.firstElementChild && item.firstElementChild.firstElementChild;
    if (nameEl) nameEl.style.color = isSelected ? t.selectedText : t.text;
  }
}

function scrollSelectedIntoView() {
  const item = dropdownItems[selectedIndex];
  if (!item || !dropdownEl) return;
  const itemTop = item.offsetTop;
  const itemBottom = itemTop + item.offsetHeight;
  const viewTop = dropdownEl.scrollTop;
  const viewBottom = viewTop + dropdownEl.clientHeight;
  if (itemTop < viewTop) dropdownEl.scrollTop = itemTop;
  else if (itemBottom > viewBottom) dropdownEl.scrollTop = itemBottom - dropdownEl.clientHeight;
}

function hideDropdown() {
  // Cancel any queued/in-flight search — otherwise a debounced 'search-files'
  // result can land after hideDropdown() and re-render/re-open the dropdown.
  clearTimeout(searchDebounce);
  searchDebounce = null;
  searchGeneration++;

  if (dropdownEl) dropdownEl.style.display = 'none';
  currentResults = [];
  dropdownItems = [];
  lastResultsSig = '';
  selectedIndex = 0;
}

function buildItem(file, index, t) {
  const item = document.createElement('div');
  item.style.cssText = `
    display: flex; justify-content: space-between; align-items: center;
    padding: 8px 12px; cursor: pointer; background: transparent; border-bottom: 1px solid ${t.divider};
  `;

  item.addEventListener('mousemove', () => {
    if (selectedIndex === index) return;
    selectedIndex = index;
    updateSelectionStyles();
  });

  const left = document.createElement('div');
  left.style.cssText = 'flex:1; overflow:hidden; min-width:0;';

  const nameEl = document.createElement('div');
  nameEl.textContent = file.relPath.split('/').pop();
  nameEl.style.cssText = 'font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';

  const pathEl = document.createElement('div');
  pathEl.textContent = file.relPath;
  pathEl.style.cssText = `font-size:11px; color:${t.subtext}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-top:2px;`;

  left.appendChild(nameEl);
  left.appendChild(pathEl);

  const badge = document.createElement('span');
  badge.textContent = file.isText ? 'text' : 'file';
  badge.style.cssText = `
    font-size:10px; padding:2px 6px; border-radius:4px;
    background:${file.isText ? t.badgeTextBg : t.badgeFileBg};
    color:${file.isText ? t.badgeTextFg : t.badgeFileFg};
    margin-left:8px; flex-shrink:0; font-weight:500; text-transform:uppercase; letter-spacing:0.3px;
  `;

  item.appendChild(left);
  item.appendChild(badge);
  return item;
}

function renderDropdown() {
  const t = THEMES[currentTheme];
  const dd = ensureDropdown();

  dd.style.background = t.bg;
  dd.style.color = t.text;
  dd.style.border = `1px solid ${t.border}`;
  dd.style.boxShadow = `0 8px 24px rgba(0,0,0,${currentTheme === 'dark' ? '0.5' : '0.18'})`;

  if (currentResults.length === 0) {
    dropdownItems = [];
    lastResultsSig = '';
    dd.replaceChildren();
    dd.style.display = 'none';
    return;
  }

  const sig = resultsSignature(currentResults);
  if (sig !== lastResultsSig) {
    dd.replaceChildren();
    dropdownItems = [];
    currentResults.forEach((file, i) => {
      const item = buildItem(file, i, t);
      dropdownItems.push(item);
      dd.appendChild(item);
    });
    lastResultsSig = sig;
  }

  updateSelectionStyles();
  positionDropdown();
  dd.style.display = 'block';
  scrollSelectedIntoView();
}

function positionDropdown() {
  if (!activeInput || !dropdownEl) return;
  const rect = activeInput.getBoundingClientRect();
  const ddHeight = Math.min(dropdownEl.scrollHeight || 320, 320);

  const OFFSET = 23;

  const spaceAbove = rect.top;
  const spaceBelow = window.innerHeight - rect.bottom;

  let top;
  if (spaceAbove > ddHeight + OFFSET + 2) {
    top = rect.top - ddHeight - OFFSET;
  } else if (spaceBelow > ddHeight + OFFSET + 2) {
    top = rect.bottom + 8;
  } else {
    top = Math.max(10, rect.top - ddHeight - OFFSET);
  }

  const width = Math.min(Math.max(rect.width, 320), 600);
  dropdownEl.style.left = `${Math.max(10, Math.min(rect.left, window.innerWidth - width - 10))}px`;
  dropdownEl.style.top = `${Math.max(10, top)}px`;
  dropdownEl.style.width = `${width}px`;
}

// ---------- / Detection ----------

function isEditable(el) {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT' && el.type === 'text') return true;
  return el.isContentEditable;
}

function getQueryFromText(text) {
const match = text.match(/(?:^|\s)\/([\w\.\-\/]*)$/);
  return match ? match[1] : null;
}

function getTextBeforeCaret(el) {
  if (!el) return '';
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
    const pos = el.selectionStart;
    if (typeof pos !== 'number') return el.value || '';
    return (el.value || '').slice(0, pos);
  }

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return el.innerText || '';

  const range = sel.getRangeAt(0);
  const preRange = document.createRange();
  preRange.selectNodeContents(el);
  try {
    preRange.setEnd(range.endContainer, range.endOffset);
  } catch {
    return el.innerText || '';
  }
  return preRange.toString();
}

function normalizeText(s) {
  return (s || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
}

document.addEventListener('input', (e) => {
  applyTheme();
  const el = e.target;
  if (!isEditable(el)) return;

  const textBeforeCaret = normalizeText(getTextBeforeCaret(el));
  const query = getQueryFromText(textBeforeCaret);

  if (query === null) {
    hideDropdown();
    return;
  }

  activeInput = el;
  currentQuery = query;

  clearTimeout(searchDebounce);
  const generation = ++searchGeneration;
  searchDebounce = setTimeout(async () => {
    try {
      const results = await ipcRenderer.invoke('search-files', currentQuery);
      // Bail if the dropdown was hidden (or a newer query started) while the
      // search was in flight.
      if (generation !== searchGeneration) return;
      currentResults = results;
      selectedIndex = 0;
      renderDropdown();
    } catch (err) {
      console.error('[LC] search-files failed:', err);
    }
  }, 120);
}, true);

// ---------- Keyboard navigation ----------

document.addEventListener('keydown', (e) => {
  if (!dropdownEl || dropdownEl.style.display !== 'block') return;

  if (e.key === 'ArrowDown') {
    e.preventDefault(); e.stopPropagation();
    selectedIndex = Math.min(selectedIndex + 1, currentResults.length - 1);
    updateSelectionStyles();
    scrollSelectedIntoView();
    return;
  }

  if (e.key === 'ArrowUp') {
    e.preventDefault(); e.stopPropagation();
    selectedIndex = Math.max(selectedIndex - 1, 0);
    updateSelectionStyles();
    scrollSelectedIntoView();
    return;
  }

  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault(); e.stopPropagation();
    if (currentResults[selectedIndex]) selectFile(currentResults[selectedIndex]);
    return;
  }

  if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    hideDropdown();
    return;
  }
}, true);

// ---------- Click handling ----------

document.addEventListener('mousedown', (e) => {
  if (!dropdownEl || dropdownEl.style.display !== 'block') return;

  if (!dropdownEl.contains(e.target)) {
    hideDropdown();
    return;
  }

  e.preventDefault(); e.stopPropagation();
  if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

  let node = e.target;
  while (node && node.parentNode !== dropdownEl) node = node.parentNode;
  if (!node || node.parentNode !== dropdownEl) return;

  const idx = Array.prototype.indexOf.call(dropdownEl.children, node);
  const file = currentResults[idx];
  if (!file) return;

  selectFile(file);
}, true);

document.addEventListener('mouseup', (e) => {
  if (!dropdownEl || dropdownEl.style.display !== 'block') return;
  if (dropdownEl.contains(e.target)) {
    e.preventDefault(); e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
  }
}, true);

document.addEventListener('click', (e) => {
  if (!dropdownEl || dropdownEl.style.display !== 'block') return;
  if (dropdownEl.contains(e.target)) {
    e.preventDefault(); e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
  }
}, true);

window.addEventListener('blur', hideDropdown);
window.addEventListener('scroll', hideDropdown, true);

// ---------- File Selection & Injection ----------

const INLINE_MAX_BYTES = 32 * 1024;   // ~300–500 lines

async function selectFile(file) {
  hideDropdown();

  // Main filters on editMode + workspace; safe to send unconditionally.
  ipcRenderer.send('tag-file', file.path);

  const inputEl = activeInput;

  if (!inputEl) {
    console.warn('[LC][selectFile] No active input — aborting');
    return;
  }

  // Files flagged inline (e.g. edit-prompt.md) skip the CDP upload path
  // entirely and get pasted as text into the chat input.
  if (file.inline && file.isText) {
    try {
      await injectTextFile(file, inputEl);
    } catch (err) {
      console.error('[LC][selectFile] inline injection failed:', err);
      showToast('Inline injection failed: ' + (err?.message || 'unknown'));
    }
    return;
  }

  const tryInlineFirst = file.isText && (file.size ?? 0) < INLINE_MAX_BYTES;

  try {
    const result = await ipcRenderer.invoke('attach-file', file.path);
    if (result && result.success) {
      console.debug('[attach] succeeded via', result.method);
      if (inputEl.isConnected) removeQueryFromInput(inputEl);
      return;
    }

    const errorMsg = (result && result.error) || 'unknown error';
    if (tryInlineFirst && inputEl.isConnected) {
      await injectTextFile(file, inputEl);
      return;
    }

    // Large file that failed to attach — do NOT truncate inline.
    // Silently dropping content produces confidently-wrong edits.
    showToast('Attach failed: ' + errorMsg);
  } catch (err) {
    console.error('[LC][selectFile] threw:', err);
    if (tryInlineFirst && inputEl.isConnected) {
      await injectTextFile(file, inputEl);
      return;
    }
    showToast('Attach failed: ' + (err?.message || 'unknown error'));
  }
}

async function injectTextFile(file, inputEl) {
  const result = await ipcRenderer.invoke('get-file-content', file.path);
  if (!result || result.error) {
    showToast('Could not read file: ' + (result?.error || 'unknown error'));
    return;
  }

  const fileName = file.relPath.split('/').pop();
  const safeContent = result.content.replace(/```/g, '``\u200b`');
  const formatted = `\n\n\`\`\`${fileName}\n${safeContent}\n\`\`\`\n`;

  replaceQueryWithText(inputEl, formatted);
}

function showToast(message) {
  const toast = document.createElement('div');
  toast.textContent = message;
  toast.style.cssText = `
    position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
    background: #323232; color: #fff; padding: 10px 18px; border-radius: 8px;
    font-size: 13px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    z-index: 2147483647; box-shadow: 0 4px 16px rgba(0,0,0,0.3); opacity: 0; transition: opacity 0.2s;
  `;
  document.body.appendChild(toast);
  requestAnimationFrame(() => { toast.style.opacity = '1'; });
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 250);
  }, 3000);
}

function replaceQueryWithText(inputEl, replacement) {
  if (!inputEl) return;
  inputEl.focus();

  if (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') {
    const pos = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : (inputEl.value || '').length;
    const before = (inputEl.value || '').slice(0, pos);
const match = before.match(/(?:^|\s)\/([\w\.\-\/]*)$/);
    if (!match) return;

    const matchedFull = match[0];
    const leading = matchedFull.startsWith(' ') ? ' ' : '';
    const startOfMatch = pos - matchedFull.length;

    inputEl.setSelectionRange(startOfMatch, pos);
    const ok = document.execCommand('insertText', false, leading + replacement);
    if (!ok) {
      const value = inputEl.value || '';
      const newValue = value.slice(0, startOfMatch) + leading + replacement + value.slice(pos);
      const setter = Object.getOwnPropertyDescriptor(inputEl.constructor.prototype, 'value')?.set;
      if (setter) setter.call(inputEl, newValue);
      else inputEl.value = newValue;
      const newCaret = startOfMatch + leading.length + replacement.length;
      inputEl.setSelectionRange(newCaret, newCaret);
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
  } else {
    const before = normalizeText(getTextBeforeCaret(inputEl));
const match = before.match(/(?:^|\s)\/([\w\.\-\/]*)$/);
    if (!match) return;

    const charsToDelete = match[1].length + 1;
    for (let i = 0; i < charsToDelete; i++) {
      document.execCommand('delete', false, null);
    }
    document.execCommand('insertText', false, replacement);
  }

  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  inputEl.dispatchEvent(new Event('change', { bubbles: true }));
}

function removeQueryFromInput(inputEl) {
  if (!inputEl) return;

  if (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') {
    const pos = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : (inputEl.value || '').length;
    const before = (inputEl.value || '').slice(0, pos);
    const match = before.match(/(?:^|\s)\/([\w\.\-\/]*)$/);
    if (!match) return;

    const matchedFull = match[0];
    const leading = matchedFull.startsWith(' ') ? ' ' : '';
    const startOfMatch = pos - matchedFull.length;

    inputEl.focus();
    inputEl.setSelectionRange(startOfMatch, pos);
    const ok = document.execCommand('insertText', false, leading);
    if (!ok) {
      const value = inputEl.value || '';
      const newValue = value.slice(0, startOfMatch) + leading + value.slice(pos);
      const setter = Object.getOwnPropertyDescriptor(inputEl.constructor.prototype, 'value')?.set;
      if (setter) setter.call(inputEl, newValue);
      else inputEl.value = newValue;
      const newCaret = startOfMatch + leading.length;
      inputEl.setSelectionRange(newCaret, newCaret);
    }
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    inputEl.focus();
    const before = getTextBeforeCaret(inputEl);
    const match = normalizeText(before).match(/(?:^|\s)\/([\w\.\-\/]*)$/);
    if (!match) return;

    const charsToDelete = match[1].length + 1;
    for (let i = 0; i < charsToDelete; i++) {
      document.execCommand('delete', false, null);
    }
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

// ---------- Opt-in response watcher (isolated world) ----------
// When enabled, watch the newest assistant message for a quiet period (streaming
// stopped) and tell main to scrape it once. No content is sent and no global is
// exposed; the actual scrape stays behind the existing manual/preview action and
// remains a single executeJavaScript call per completed reply.
//
// The debounce uses a single timer handle that is cleared on every mutation, so
// a fast stream never piles up scheduled callbacks. The whole watcher is
// visibility-gated: a background tab stops observing and cancels its timer.
(function responseWatcher() {
  const SERVICE = arg('--libreide-service=');
  if (!SERVICE) return;

  const QUIET_MS = 700;
  const MIN_CHARS = 12;
  const ASSISTANT_SELECTORS = [
    '[data-message-author-role="assistant"]',
    '[data-role="assistant"]',
    '[class*="assistant"] [class*="markdown"]',
  ];
  const FALLBACK_SELECTORS = [
    '[class*="ds-markdown"]',
    'message-content',
    '[class*="message-content"]',
    '.prose',
  ];

  let enabled = arg('--libreide-watch-responses=') === '1';
  let observer = null;
  let bootObserver = null;
  let quietTimer = null;
  let watching = null;
  const signaled = new WeakSet();

  function newestAssistantNode() {
    for (const sel of ASSISTANT_SELECTORS) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length) return nodes[nodes.length - 1];
    }
    for (const sel of FALLBACK_SELECTORS) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length) return nodes[nodes.length - 1];
    }
    return null;
  }

  function onQuiet() {
    quietTimer = null;
    if (!enabled || document.visibilityState !== 'visible') return;
    const node = newestAssistantNode();
    if (!node || signaled.has(node)) return;
    const text = (node.innerText || node.textContent || '').trim();
    if (text.length < MIN_CHARS) return;
    signaled.add(node);
    try {
      ipcRenderer.send('chat-response-complete', { service: SERVICE });
    } catch {}
  }

  function onMutation() {
    if (!enabled || document.visibilityState !== 'visible') return;
    // The site may replace or re-wrap the streaming node mid-stream; re-check
    // that we are still observing the newest one before considering it done.
    const current = newestAssistantNode();
    if (current && current !== watching) arm(current);
    if (quietTimer) clearTimeout(quietTimer);
    quietTimer = setTimeout(onQuiet, QUIET_MS);
  }

  function arm(node) {
    if (!node) return;
    if (observer) observer.disconnect();
    watching = node;
    observer = new MutationObserver(onMutation);
    observer.observe(node, { childList: true, subtree: true, characterData: true });
    // The node may already hold text when we start watching it (enabling the
    // watcher mid-conversation, or a reply created in one synchronous write).
    // Treat arming as activity so a quiet check still runs.
    if (enabled) {
      if (quietTimer) clearTimeout(quietTimer);
      quietTimer = setTimeout(onQuiet, QUIET_MS);
    }
  }

  function start() {
    if (!enabled || document.visibilityState !== 'visible') return;
    const node = newestAssistantNode();
    if (node) {
      arm(node);
      return;
    }
    // No message yet: wait (once) for the first one to be inserted.
    if (!bootObserver && document.body) {
      bootObserver = new MutationObserver(() => {
        const found = newestAssistantNode();
        if (!found) return;
        bootObserver.disconnect();
        bootObserver = null;
        if (enabled && document.visibilityState === 'visible') arm(found);
      });
      bootObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  function stop() {
    if (observer) { observer.disconnect(); observer = null; }
    if (bootObserver) { bootObserver.disconnect(); bootObserver = null; }
    if (quietTimer) { clearTimeout(quietTimer); quietTimer = null; }
    watching = null;
  }

  ipcRenderer.on('libreide-watch-responses', (_e, on) => {
    enabled = Boolean(on);
    if (enabled) start();
    else stop();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (enabled) start();
    } else {
      stop();
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
