import { createEditor } from './editor.js';

(() => {
  const api = window.api;

  // ---------- Refs ----------
  const btnDeepseek = document.getElementById('btnDeepseek');
  const btnGemini = document.getElementById('btnGemini');
  const settingsBtn = document.getElementById('settingsBtn');
  const closeSettingsBtn = document.getElementById('closeSettingsBtn');
  const settingsPanel = document.getElementById('settingsPanel');
  const addWorkspaceBtn = document.getElementById('addWorkspaceBtn');
  const workspaceList = document.getElementById('workspaceList');
  const indexStatus = document.getElementById('indexStatus');
  const settingsIndexStatus = document.getElementById('settingsIndexStatus');
  const modeButtons = document.querySelectorAll('.mode-btn');
  const container = document.getElementById('editor-container');
  let editorView;
    // ---------- Search refs ----------
  const searchBtn       = document.getElementById('searchBtn');
  const searchPanel     = document.getElementById('searchPanel');
  const searchInput     = document.getElementById('searchInput');
  const searchRunBtn    = document.getElementById('searchRunBtn');
  const closeSearchBtn  = document.getElementById('closeSearchBtn');
  const searchResults   = document.getElementById('searchResults');
  const searchStatus    = document.getElementById('searchStatus');
  const searchEngine    = document.getElementById('searchEngine');
  const optCase         = document.getElementById('optCase');
  const optRegex        = document.getElementById('optRegex');
  const optWord         = document.getElementById('optWord');

  // ---------- Service Switching & Active Button State ----------

  async function refreshServiceButtons() {
    const activeService = await api.getActiveServiceSetting();
    if (btnDeepseek) btnDeepseek.classList.toggle('active', activeService === 'deepseek');
    if (btnGemini) btnGemini.classList.toggle('active', activeService === 'gemini');
  }

  if (btnDeepseek) {
    btnDeepseek.addEventListener('click', async () => {
      const res = await api.switchService('deepseek');
      if (res && res.success) {
        refreshServiceButtons();
      }
    });
  }

  if (btnGemini) {
    btnGemini.addEventListener('click', async () => {
      const res = await api.switchService('gemini');
      if (res && res.success) {
        refreshServiceButtons();
      }
    });
  }

  // ---------- Chat Mode Toggle (Flash / Extended) ----------

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const selectedMode = btn.dataset.mode;

      modeButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');

      if (api && api.setChatMode) {
        const result = await api.setChatMode(selectedMode);
        console.log('Mode update result:', result);
      }
    });
  });

  async function refreshModeButtons() {
    if (!api.getChatMode) return;
    const mode = await api.getChatMode();
    modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  }

  // ---------- Settings Panel ----------

  async function openSettings() {
    settingsPanel.classList.remove('hidden');
    await api.setChatVisible(false);
    await refreshWorkspaces();
    await refreshIndexStatus();
  }

  async function closeSettings() {
    settingsPanel.classList.add('hidden');
    await api.setChatVisible(true);
  }

  if (settingsBtn) settingsBtn.addEventListener('click', openSettings);
  if (closeSettingsBtn) closeSettingsBtn.addEventListener('click', closeSettings);

  if (settingsPanel) {
    settingsPanel.addEventListener('click', (e) => {
      if (e.target === settingsPanel) closeSettings();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && settingsPanel && !settingsPanel.classList.contains('hidden')) {
      closeSettings();
    }
  });

  // ---------- Workspaces ----------

  async function refreshWorkspaces() {
    const workspaces = await api.getWorkspaces();
    if (!workspaceList) return;
    workspaceList.innerHTML = '';

    workspaces.forEach((ws) => {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.textContent = ws;
      span.style.flex = '1';
      span.style.minWidth = '0';
      span.style.overflow = 'hidden';
      span.style.textOverflow = 'ellipsis';
      span.style.whiteSpace = 'nowrap';

      const removeBtn = document.createElement('button');
      removeBtn.textContent = '✕';
      removeBtn.title = 'Remove workspace';
      removeBtn.addEventListener('click', async () => {
        await api.removeWorkspace(ws);
        await refreshWorkspaces();
        await refreshIndexStatus();
      });

      li.appendChild(span);
      li.appendChild(removeBtn);
      workspaceList.appendChild(li);
    });
  }

  if (addWorkspaceBtn) {
    addWorkspaceBtn.addEventListener('click', async () => {
      await api.addWorkspace();
      await refreshWorkspaces();
      await refreshIndexStatus();
    });
  }

  // ---------- Index Status ----------

  async function refreshIndexStatus() {
    const count = await api.getIndexSize();
    const text = `${count} file${count === 1 ? '' : 's'} indexed`;
    if (indexStatus) indexStatus.textContent = text;
    if (settingsIndexStatus) settingsIndexStatus.textContent = text;
  }

  setInterval(refreshIndexStatus, 3000);

    // ---------- Search Overlay ----------

  async function openSearch() {
    if (!searchPanel) return;
    searchPanel.classList.remove('hidden');
    // The chat is a WebContentsView layered above this DOM, so it must be
    // hidden while any HTML overlay (search / settings) is on screen.
    if (settingsPanel && !settingsPanel.classList.contains('hidden')) {
      settingsPanel.classList.add('hidden');
    }
    await api.setChatVisible(false);
    setTimeout(() => { if (searchInput) searchInput.focus(); }, 0);
  }

  async function closeSearch() {
    if (!searchPanel) return;
    searchPanel.classList.add('hidden');
    // Only restore the chat if no other overlay needs it hidden.
    if (!settingsPanel || settingsPanel.classList.contains('hidden')) {
      await api.setChatVisible(true);
    }
  }

  function renderSearchResults(results) {
    if (!searchResults) return;
    searchResults.replaceChildren();

    if (!results || results.length === 0) {
      const empty = document.createElement('li');
      empty.textContent = 'No matches';
      empty.style.padding = '14px 12px';
      empty.style.opacity = '0.6';
      empty.style.fontSize = '13px';
      searchResults.appendChild(empty);
      return;
    }

    for (const r of results) {
      const li = document.createElement('li');
      li.style.padding = '8px 12px';
      li.style.cursor = 'pointer';
      li.style.borderBottom = '1px solid rgba(128,128,128,0.15)';

      const header = document.createElement('div');
      header.style.display = 'flex';
      header.style.justifyContent = 'space-between';
      header.style.gap = '8px';
      header.style.fontSize = '12px';
      header.style.marginBottom = '3px';

      const pathEl = document.createElement('span');
      pathEl.textContent = r.relPath;
      pathEl.style.fontWeight = '600';
      pathEl.style.overflow = 'hidden';
      pathEl.style.textOverflow = 'ellipsis';
      pathEl.style.whiteSpace = 'nowrap';

      const lineEl = document.createElement('span');
      lineEl.textContent = `:${r.line}`;
      lineEl.style.opacity = '0.6';
      lineEl.style.flexShrink = '0';

      header.appendChild(pathEl);
      header.appendChild(lineEl);

      const textEl = document.createElement('div');
      textEl.textContent = r.text;
      textEl.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
      textEl.style.fontSize = '12px';
      textEl.style.opacity = '0.85';
      textEl.style.whiteSpace = 'pre';
      textEl.style.overflow = 'hidden';
      textEl.style.textOverflow = 'ellipsis';

      li.appendChild(header);
      li.appendChild(textEl);

      li.addEventListener('click', () => {
        navigator.clipboard.writeText(r.path).catch(() => {});
      });

      searchResults.appendChild(li);
    }
  }

  let searchToken = 0;

  async function runSearch() {
    if (!searchInput) return;
    const query = searchInput.value.trim();
    if (!query) return;

    const token = ++searchToken;
    if (searchStatus) searchStatus.textContent = 'Searching…';
    if (searchEngine) searchEngine.textContent = '';

    const opts = {
      query,
      caseSensitive: !!(optCase && optCase.checked),
      regex:         !!(optRegex && optRegex.checked),
      wholeWord:     !!(optWord && optWord.checked),
    };

    try {
      const res = await api.searchFileContents(opts);
      if (token !== searchToken) return; // stale

      if (!res || !res.ok) {
        if (searchStatus) searchStatus.textContent = (res && res.error) || 'Search failed';
        renderSearchResults([]);
        return;
      }

      renderSearchResults(res.results || []);
      const n = (res.results || []).length;
      if (searchStatus) {
        searchStatus.textContent = `${n} match${n === 1 ? '' : 'es'}${res.truncated ? ' (truncated)' : ''}`;
      }
      if (searchEngine && res.engine) searchEngine.textContent = res.engine;
    } catch (err) {
      if (token !== searchToken) return;
      if (searchStatus) searchStatus.textContent = 'Error: ' + (err.message || 'unknown');
      renderSearchResults([]);
    }
  }

  if (searchBtn)      searchBtn.addEventListener('click', openSearch);
  if (closeSearchBtn) closeSearchBtn.addEventListener('click', closeSearch);
  if (searchRunBtn)   searchRunBtn.addEventListener('click', runSearch);

  if (searchPanel) {
    searchPanel.addEventListener('click', (e) => {
      if (e.target === searchPanel) closeSearch();
    });
  }

  if (searchInput) {
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runSearch(); }
    });
  }

  // Escape closes search; Ctrl/Cmd+Shift+F opens it from anywhere.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && searchPanel && !searchPanel.classList.contains('hidden')) {
      closeSearch();
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      if (searchPanel && searchPanel.classList.contains('hidden')) openSearch();
    }
  });

  // Keep the Settings toggle from fighting with Search over chat visibility.
  if (settingsBtn) {
    settingsBtn.addEventListener('click', () => {
      if (searchPanel && !searchPanel.classList.contains('hidden')) {
        searchPanel.classList.add('hidden');
      }
    }, true);
  };

  // Load File into Editor
async function loadFile(filePath) {
  const content = await window.electronAPI.readFile(filePath);
  if (editorView) editorView.destroy();
  editorView = createEditor(container, content);
}

// Save Content back to File
async function saveFile(filePath) {
  const currentContent = editorView.state.doc.toString();
  await window.electronAPI.saveFile({ filePath, content: currentContent });
}

  // ---------- Initialization ----------

  (async function init() {
    await refreshServiceButtons();
    await refreshIndexStatus();
  })();
})();