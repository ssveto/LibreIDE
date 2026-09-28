(() => {
  const api = window.api;

  // ---------- Refs ----------
  const serviceButtons = {
    deepseek: document.getElementById('btnDeepseek'),
    gemini: document.getElementById('btnGemini'),
    glm: document.getElementById('btnGlm'),
    kimi: document.getElementById('btnKimi'),
    claude: document.getElementById('btnClaude'),
    chatgpt: document.getElementById('btnChatgpt'),
  };
  const sourcesBtn = document.getElementById('sourcesBtn');
  const sourcesPanel = document.getElementById('sourcesPanel');
  const closeSourcesBtn = document.getElementById('closeSourcesBtn');
  const addSourceBtn = document.getElementById('addSourceBtn');
  const sourceTree = document.getElementById('sourceTree');
  const sourcesFilter = document.getElementById('sourcesFilter');
  const sourcesStatus = document.getElementById('sourcesStatus');
  const sourcesIndexCount = document.getElementById('sourcesIndexCount');
  const pinnedWrap = document.getElementById('pinnedWrap');
  const pinnedList = document.getElementById('pinnedList');
  const indexCount = document.getElementById('indexCount');

  // ---------- Quick bar refs ----------
  const newChatBtn = document.getElementById('newChatBtn');
  const recentButtons = [
    document.getElementById('recentBtn0'),
    document.getElementById('recentBtn1'),
    document.getElementById('recentBtn2'),
  ];
  let recentItems = [];

  // ---------- Sources tree / indexed files state ----------
  const indexFileList = document.getElementById('indexFileList');
  let indexFiles = [];
  const sourceFiles = new Map();   // sourcePath -> file records from list-source-files
  const expandedSources = new Set();
  const expandedDirs = new Set();  // `${sourcePath}\0${relDir}`

  // ---------- Edit workspace refs ----------
  const editPanelBtn      = document.getElementById('editPanelBtn');
  const editOverlay       = document.getElementById('editOverlay');
  const closeEditOverlayBtn = document.getElementById('closeEditOverlayBtn');
  const editModeToggle    = document.getElementById('editModeToggle');
  const editPromptText    = document.getElementById('editPromptText');
  const editOutputText    = document.getElementById('editOutputText');
  const editTaggedList    = document.getElementById('editTaggedList');
  const editResultStatus  = document.getElementById('editResultStatus');
  const editCopyPromptBtn = document.getElementById('editCopyPromptBtn');
  const editSavePromptBtn = document.getElementById('editSavePromptBtn');
  const editResetPromptBtn = document.getElementById('editResetPromptBtn');
  const editInsertChatBtn = document.getElementById('editInsertChatBtn');
  const editPullFromChatBtn = document.getElementById('editPullFromChatBtn');
  const editClearOutputBtn = document.getElementById('editClearOutputBtn');
  const editPreviewBtn    = document.getElementById('editPreviewBtn');
  const editApplyBtn      = document.getElementById('editApplyBtn');
  const editPreviewWrap   = document.getElementById('editPreviewWrap');
  const editPreviewSummary = document.getElementById('editPreviewSummary');
  const editPreviewDiff   = document.getElementById('editPreviewDiff');
  const editPreviewCancelBtn = document.getElementById('editPreviewCancelBtn');
  let editOverlayOpen = false;
  let editPreviewValid = false;

  // ---------- Code editor refs ----------
  const editorBtn      = document.getElementById('editorBtn');
  const editorPanel    = document.getElementById('editorPanel');
  const editorFileName = document.getElementById('editorFileName');
  const editorDirty    = document.getElementById('editorDirty');
  const editorSaveBtn  = document.getElementById('editorSaveBtn');
  const editorSearchBtn = document.getElementById('editorSearchBtn');
  const closeEditorBtn = document.getElementById('closeEditorBtn');
  const editorStatus   = document.getElementById('editorStatus');
  const editorContainer = document.getElementById('editor-container');
  let editorView = null;
  let editorPath = null;
  let editorDirtyFlag = false;

  // ---------- Side panel (Search / Editor) ----------
  const SIDE_PANEL_MIN = 280;
  const SIDE_PANEL_MAX = 480;            // absolute floor for small windows
  const SIDE_PANEL_MAX_FRACTION = 0.5;   // never less than half the window
  const panelEls = {
    search: document.getElementById('searchPanel'),
    editor: document.getElementById('editorPanel'),
  };
  let openPanel = null;   // 'search' | 'editor' | null
  let panelWidth = 320;

    // ---------- Search refs ----------
  const searchBtn       = document.getElementById('searchBtn');
  const searchPanel     = document.getElementById('searchPanel');
  const searchInput     = document.getElementById('searchInput');
  const searchRunBtn    = document.getElementById('searchRunBtn');
  const closeSearchBtn  = document.getElementById('closeSearchBtn');
  const searchResults   = document.getElementById('searchResults');
  const searchStatus    = document.getElementById('searchStatus');
  const searchEngine    = document.getElementById('searchEngine');
  const searchCommand   = document.getElementById('searchCommand');
  const searchCommandText = document.getElementById('searchCommandText');
  const copySearchCommandBtn = document.getElementById('copySearchCommandBtn');
  const optCase         = document.getElementById('optCase');
  const optRegex        = document.getElementById('optRegex');
  const optWord         = document.getElementById('optWord');

  // ---------- Service Switching & Active Button State ----------

  const serviceSwitcher = document.getElementById('serviceSwitcher');
  const serviceSelect = document.getElementById('serviceSelect');
  const recentSelect = document.getElementById('recentSelect');
  const serviceOrder = [
    'deepseek', 'gemini', 'glm', 'kimi', 'claude', 'chatgpt',
  ];
  const NARROW_BREAKPOINT = 980;
  const SERVICE_LABELS = {
    deepseek: 'DeepSeek',
    gemini: 'Gemini',
    glm: 'GLM',
    kimi: 'Kimi',
    claude: 'Claude',
    chatgpt: 'ChatGPT',
  };

  async function refreshServiceButtons() {
    const activeService = await api.getActiveServiceSetting();
    for (const [service, btn] of Object.entries(serviceButtons)) {
      if (btn) btn.classList.toggle('active', activeService === service);
    }
    if (serviceSelect && serviceSelect.value !== activeService) {
      serviceSelect.value = activeService;
    }
  }

  // Too narrow for the button rows: swap both clusters for native dropdowns.
  function applyResponsiveToolbar() {
    const narrow = window.innerWidth <= NARROW_BREAKPOINT;
    const toolbar = document.getElementById('toolbar');
    if (toolbar) toolbar.classList.toggle('toolbar-narrow', narrow);
    if (serviceSelect) serviceSelect.classList.toggle('hidden', !narrow);
    if (recentSelect) {
      recentSelect.classList.toggle('hidden', !narrow || recentItems.length === 0);
    }
  }

  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      applyResponsiveToolbar();
    });
  });

  function renderRecentButtons(items) {
    recentItems = Array.isArray(items) ? items : [];
    recentButtons.forEach((btn, i) => {
      if (!btn) return;
      const item = recentItems[i];
      if (!item) {
        btn.classList.add('hidden');
        btn.textContent = '';
        btn.title = '';
        return;
      }
      btn.classList.remove('hidden');
      const full = item.label || item.id || item.url;
      btn.textContent = shortenLabel(full, 3);
      btn.title = full;
    });
    renderRecentSelect();
    applyResponsiveToolbar();
  }

  // Mirror the (up to three) recents into the narrow-mode dropdown.
  function renderRecentSelect() {
    if (!recentSelect) return;
    recentSelect.replaceChildren();
    for (const item of recentItems.slice(0, 3)) {
      const opt = document.createElement('option');
      const full = item.label || item.id || item.url;
      opt.value = item.url;
      opt.textContent = shortenLabel(full, 3);
      opt.title = full;
      recentSelect.appendChild(opt);
    }
    recentSelect.selectedIndex = -1;
  }

  function shortenLabel(text, maxWords) {
    const words = String(text || '').trim().split(/\s+/);
    if (words.length <= maxWords) return text;
    return words.slice(0, maxWords).join(' ') + '…';
  }

  async function refreshRecentButtons() {
    let items = [];
    try {
      const activeService = await api.getActiveServiceSetting();
      items = await api.getRecentConversations(activeService);
    } catch {}
    renderRecentButtons(items);
  }

  for (const [service, btn] of Object.entries(serviceButtons)) {
    if (!btn) continue;
    btn.addEventListener('click', async () => {
      const res = await api.switchService(service);
      if (res && res.success) {
        await refreshServiceButtons();
        await refreshRecentButtons();
      }
    });
  }

  // Populate the narrow-mode service dropdown from the button row.
  if (serviceSelect) {
    for (const service of serviceOrder) {
      const opt = document.createElement('option');
      opt.value = service;
      opt.textContent = SERVICE_LABELS[service] || service;
      serviceSelect.appendChild(opt);
    }
    serviceSelect.addEventListener('change', async () => {
      const res = await api.switchService(serviceSelect.value);
      if (res && res.success) {
        await refreshServiceButtons();
        await refreshRecentButtons();
      }
    });
  }

  if (recentSelect) {
    recentSelect.addEventListener('change', () => {
      const url = recentSelect.value;
      recentSelect.selectedIndex = -1;
      if (url) api.openConversation({ url });
    });
  }

  if (newChatBtn) {
    newChatBtn.addEventListener('click', () => {
      api.newChat();
    });
  }

  recentButtons.forEach((btn, i) => {
    if (!btn) return;
    btn.addEventListener('click', () => {
      const item = recentItems[i];
      if (!item) return;
      api.openConversation({ url: item.url });
    });
  });

  if (api.onRecentsUpdated) {
    api.onRecentsUpdated((payload) => {
      api.getActiveServiceSetting().then((active) => {
        if (!payload || payload.service === active) {
          renderRecentButtons(payload && payload.items);
        }
      });
    });
  }

  // ---------- Sources & files panel ----------

  async function openSources() {
    if (!sourcesPanel) return;
    if (editOverlayOpen) await closeEditOverlay();
    if (openPanel) await deactivatePanel(openPanel);
    sourcesPanel.classList.remove('hidden');
    await api.setChatVisible(false);
    if (sourcesFilter) sourcesFilter.value = '';
    await refreshSources();
    await refreshIndexedFiles();
    await refreshIndexStatus();
    setTimeout(() => { if (sourcesFilter) sourcesFilter.focus(); }, 0);
  }

  async function closeSources() {
    if (!sourcesPanel || sourcesPanel.classList.contains('hidden')) return;
    sourcesPanel.classList.add('hidden');
    await api.setChatVisible(true);
  }

  if (sourcesBtn) sourcesBtn.addEventListener('click', openSources);
  if (closeSourcesBtn) closeSourcesBtn.addEventListener('click', closeSources);

  if (sourcesPanel) {
    sourcesPanel.addEventListener('click', (e) => {
      if (e.target === sourcesPanel) closeSources();
    });
  }

  // ---------- Edit workspace (floating two-card modal) ----------

  function setEditResult(message, kind = '') {
    if (!editResultStatus) return;
    editResultStatus.textContent = message || '';
    editResultStatus.classList.toggle('error', kind === 'error');
    editResultStatus.classList.toggle('ok', kind === 'ok');
  }

  function renderEditTags(list) {
    if (!editTaggedList) return;
    editTaggedList.replaceChildren();
    if (!list || list.length === 0) {
      const li = document.createElement('li');
      li.className = 'edit-tagged-empty';
      li.textContent = 'None — turn on Edit mode, then type / in the chat to tag files.';
      editTaggedList.appendChild(li);
      return;
    }
    for (const p of list) {
      const li = document.createElement('li');
      li.textContent = p;
      li.title = p;
      editTaggedList.appendChild(li);
    }
  }

  async function openEditOverlay() {
    if (!editOverlay) return;
    editOverlayOpen = true;
    editOverlay.classList.remove('hidden');
    // Native chat view sits above this HTML; hide it so the modal is visible.
    await api.setChatVisible(false);
    setEditResult('');
    resetPreview();
    try {
      const prompt = await api.getEditPrompt();
      if (editPromptText) editPromptText.value = prompt || '';
    } catch {}
    try {
      if (editModeToggle) editModeToggle.checked = Boolean(await api.getEditMode());
    } catch {}
    try {
      renderEditTags(await api.getEditSet());
    } catch {}
  }

  async function closeEditOverlay() {
    if (!editOverlay || !editOverlayOpen) return;
    editOverlayOpen = false;
    editOverlay.classList.add('hidden');
    await api.setChatVisible(true);
  }

  if (editPanelBtn) editPanelBtn.addEventListener('click', openEditOverlay);
  if (closeEditOverlayBtn) closeEditOverlayBtn.addEventListener('click', closeEditOverlay);
  if (editOverlay) {
    editOverlay.addEventListener('click', (e) => {
      if (e.target === editOverlay) closeEditOverlay();
    });
  }

  if (editModeToggle) {
    editModeToggle.addEventListener('change', async () => {
      await api.setEditMode(editModeToggle.checked);
    });
  }

  if (api.onEditSetChanged) {
    api.onEditSetChanged((list) => {
      if (editOverlayOpen) renderEditTags(list);
    });
  }

  if (editSavePromptBtn) {
    editSavePromptBtn.addEventListener('click', async () => {
      const saved = await api.setEditPrompt(editPromptText ? editPromptText.value : '');
      if (editPromptText) editPromptText.value = saved;
      setEditResult('Prompt saved', 'ok');
    });
  }

  if (editResetPromptBtn) {
    editResetPromptBtn.addEventListener('click', async () => {
      const reset = await api.resetEditPrompt();
      if (editPromptText) editPromptText.value = reset;
      setEditResult('Prompt reset to default', 'ok');
    });
  }

  if (editCopyPromptBtn) {
    editCopyPromptBtn.addEventListener('click', () => {
      const text = editPromptText ? editPromptText.value : '';
      if (text) navigator.clipboard.writeText(text).catch(() => {});
      const prev = editCopyPromptBtn.textContent;
      editCopyPromptBtn.textContent = 'Copied';
      setTimeout(() => { editCopyPromptBtn.textContent = prev; }, 900);
    });
  }

  if (editInsertChatBtn) {
    editInsertChatBtn.addEventListener('click', async () => {
      const text = editPromptText ? editPromptText.value : '';
      if (!text.trim()) {
        setEditResult('Prompt is empty', 'error');
        return;
      }
      const res = await api.insertIntoChat(text);
      if (res && res.ok) setEditResult('Inserted into chat', 'ok');
      else setEditResult((res && res.error) || 'Insert failed', 'error');
    });
  }

  if (editPullFromChatBtn) {
    editPullFromChatBtn.addEventListener('click', async () => {
      const res = await api.readEditsFromChat();
      if (res && res.raw) {
        if (editOutputText) editOutputText.value = res.raw;
        resetPreview();
        setEditResult(res.ok ? 'Pulled from chat' : 'Pulled from chat (no blocks parsed yet)', res.ok ? 'ok' : '');
      } else {
        setEditResult((res && res.error) || 'Nothing found in chat', 'error');
      }
    });
  }

  function resetPreview() {
    editPreviewValid = false;
    if (editPreviewWrap) editPreviewWrap.classList.add('hidden');
    if (editPreviewDiff) editPreviewDiff.textContent = '';
    if (editPreviewSummary) editPreviewSummary.textContent = '';
    if (editApplyBtn) editApplyBtn.disabled = true;
  }

  function renderEditPreview(preview) {
    if (!editPreviewWrap || !editPreviewDiff) return;
    editPreviewWrap.classList.remove('hidden');
    const valid = preview.valid || 0;
    const invalid = preview.invalid || 0;
    if (editPreviewSummary) {
      editPreviewSummary.textContent =
        `${valid} ready` + (invalid ? `, ${invalid} with problems` : '') +
        (preview.total ? ` (${preview.total} block${preview.total === 1 ? '' : 's'})` : '');
    }
    const parts = [];
    for (const p of preview.previews || []) {
      const label = `${p.ok ? '✓' : '✗'} ${p.action || 'replace'} ${p.file}` +
        (p.tier && p.tier !== 'exact' ? ` [${p.tier}]` : '');
      parts.push(label);
      if (p.error) parts.push('    ' + p.error);
      else if (p.diff) parts.push(p.diff.split('\n').map((l) => '    ' + l).join('\n'));
      parts.push('');
    }
    editPreviewDiff.textContent = parts.join('\n');
    editPreviewValid = valid > 0;
    if (editApplyBtn) editApplyBtn.disabled = !editPreviewValid;
  }

  if (editPreviewBtn) {
    editPreviewBtn.addEventListener('click', async () => {
      const raw = editOutputText ? editOutputText.value : '';
      if (!raw.trim()) {
        setEditResult('Paste the model output first', 'error');
        resetPreview();
        return;
      }
      const res = await api.previewEdits(raw);
      if (!res || res.error) {
        resetPreview();
        setEditResult((res && res.error) || 'Nothing to preview', 'error');
        return;
      }
      setEditResult('');
      renderEditPreview(res);
    });
  }

  if (editPreviewCancelBtn) {
    editPreviewCancelBtn.addEventListener('click', () => {
      resetPreview();
      setEditResult('');
    });
  }

  if (editClearOutputBtn) {
    editClearOutputBtn.addEventListener('click', () => {
      if (editOutputText) editOutputText.value = '';
      resetPreview();
      setEditResult('');
    });
  }

  if (editApplyBtn) {
    editApplyBtn.addEventListener('click', async () => {
      const raw = editOutputText ? editOutputText.value : '';
      if (!raw.trim()) {
        setEditResult('Paste the model output first', 'error');
        return;
      }
      const res = await api.applyEditsFromText(raw);
      const results = (res && res.results) || [];
      if (res && res.ok) {
        const n = res.applied != null ? res.applied : results.filter((r) => r.ok).length;
        setEditResult(`Applied ${n} edit${n === 1 ? '' : 's'}`, 'ok');
        if (editOutputText) editOutputText.value = '';
        resetPreview();
      } else {
        if (results.length) {
          const summary = results
            .map((r) => `${r.ok ? '✓' : '✗'} ${r.file}${r.error ? ': ' + r.error : ''}`)
            .join('\n');
          setEditResult(summary, 'error');
        } else {
          setEditResult((res && res.error) || 'Apply failed', 'error');
        }
        resetPreview();
      }
    });
  }

  // ---------- Sources tree ----------

  function sourceLabel(sourcePath) {
    const parts = String(sourcePath || '').split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || sourcePath;
  }

  const normalizeRel = (rel) => String(rel || '').split(/[\\/]/).join('/');
  const joinPath = (base, rel) =>
    String(base || '').replace(/[\\/]+$/, '') + '/' + normalizeRel(rel);

  function filterQuery() {
    return (sourcesFilter ? sourcesFilter.value : '').trim().toLowerCase();
  }

  function makeSpacer() {
    const s = document.createElement('span');
    s.className = 'source-spacer';
    return s;
  }

  function makeCount(text) {
    const s = document.createElement('span');
    s.className = 'source-count';
    s.textContent = text;
    return s;
  }

  function makeCheckbox(checked, onChange) {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'source-check';
    cb.checked = Boolean(checked);
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => onChange(cb.checked));
    return cb;
  }

  function makeExpander(onToggle, expanded) {
    const btn = document.createElement('button');
    btn.className = 'source-expander' + (expanded ? ' expanded' : '');
    btn.title = 'Expand';
    const chev = document.createElement('span');
    chev.className = 'chevron';
    chev.textContent = '▶';
    btn.appendChild(chev);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onToggle();
    });
    return btn;
  }

  async function refreshSources() {
    if (!sourceTree) return;
    let sources = [];
    try {
      sources = await api.getSources();
    } catch {
      sources = [];
    }
    sourceTree.replaceChildren();
    if (sources.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'tree-empty';
      empty.textContent = 'No folders yet. Add one to index its files.';
      sourceTree.appendChild(empty);
      return;
    }
    for (const source of sources) {
      sourceTree.appendChild(renderSourceNode(source));
    }
  }

  function renderSourceNode(source) {
    const li = document.createElement('li');
    li.className = 'source-tree-source';

    const row = document.createElement('div');
    row.className = 'source-row source-row-source';
    if (source.enabled === false) row.classList.add('is-disabled');

    const expanded = expandedSources.has(source.path);
    const toggle = async () => {
      if (expandedSources.has(source.path)) expandedSources.delete(source.path);
      else expandedSources.add(source.path);
      await refreshSources();
    };
    row.appendChild(makeExpander(toggle, expanded));

    row.appendChild(makeCheckbox(source.enabled !== false, async (checked) => {
      await api.setSourceEnabled(source.path, checked);
      sourceFiles.delete(source.path);
      await refreshSources();
      await refreshIndexedFiles();
      await refreshIndexStatus();
    }));

    const name = document.createElement('span');
    name.className = 'source-name';
    name.textContent = source.label || sourceLabel(source.path);
    name.title = source.path;
    name.addEventListener('click', toggle);
    row.appendChild(name);

    if (source.enabled === false) {
      const off = document.createElement('span');
      off.className = 'source-path';
      off.textContent = source.path;
      row.appendChild(off);
    }

    row.appendChild(makeSpacer());
    row.appendChild(makeCount(String(source.fileCount || 0)));

    const remove = document.createElement('button');
    remove.className = 'source-btn source-remove';
    remove.title = 'Remove folder';
    remove.textContent = '✕';
    remove.addEventListener('click', async (e) => {
      e.stopPropagation();
      await api.removeSource(source.path);
      sourceFiles.delete(source.path);
      expandedSources.delete(source.path);
      await refreshSources();
      await refreshIndexedFiles();
      await refreshIndexStatus();
    });
    row.appendChild(remove);

    li.appendChild(row);

    const children = document.createElement('ul');
    children.className = 'source-tree-children';
    li.appendChild(children);

    if (expanded) renderSourceChildren(source, children);
    return li;
  }

  async function renderSourceChildren(source, container) {
    let files = sourceFiles.get(source.path);
    if (!files) {
      try {
        files = await api.listSourceFiles(source.path);
      } catch {
        files = [];
      }
      sourceFiles.set(source.path, files);
    }
    const q = filterQuery();
    const visible = q
      ? files.filter((f) => normalizeRel(f.relPath).toLowerCase().includes(q))
      : files;
    const entries = [];
    flattenTree(buildTree(visible), '', 0, entries, source.path);
    container.replaceChildren();
    if (entries.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'tree-empty';
      empty.textContent = files.length === 0 ? 'Empty folder' : 'No matches';
      container.appendChild(empty);
      return;
    }
    for (const entry of entries) {
      container.appendChild(entry.type === 'dir'
        ? renderDirEntry(source, entry, files)
        : renderFileEntry(source, entry));
    }
  }

  function buildTree(files) {
    const root = { dirs: new Map(), files: [] };
    for (const f of files) {
      const rel = normalizeRel(f.relPath);
      const parts = rel.split('/');
      const name = parts.pop();
      let node = root;
      for (const part of parts) {
        if (!node.dirs.has(part)) {
          node.dirs.set(part, { name: part, dirs: new Map(), files: [] });
        }
        node = node.dirs.get(part);
      }
      node.files.push({ ...f, name });
    }
    return root;
  }

  function flattenTree(node, relPrefix, depth, out, sourcePath) {
    const dirs = Array.from(node.dirs.values()).sort((a, b) => a.name.localeCompare(b.name));
    for (const dir of dirs) {
      const rel = relPrefix ? `${relPrefix}/${dir.name}` : dir.name;
      out.push({ type: 'dir', name: dir.name, rel, depth, sourcePath });
      const key = `${sourcePath}\0${rel}`;
      if (expandedDirs.has(key)) flattenTree(dir, rel, depth + 1, out, sourcePath);
    }
    const files = node.files.slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const f of files) {
      out.push({ type: 'file', name: f.name, rel: normalizeRel(f.relPath), depth, data: f });
    }
  }

  function renderDirEntry(source, entry, allFiles) {
    const row = document.createElement('div');
    row.className = 'source-row source-row-dir';
    if (source.enabled === false) row.classList.add('is-disabled');
    row.style.paddingLeft = `${8 + entry.depth * 14}px`;

    const key = `${source.path}\0${entry.rel}`;
    const expanded = expandedDirs.has(key);
    const toggle = async () => {
      if (expandedDirs.has(key)) expandedDirs.delete(key);
      else expandedDirs.add(key);
      await refreshSources();
    };
    row.appendChild(makeExpander(toggle, expanded));

    const prefix = entry.rel + '/';
    let total = 0;
    let enabled = 0;
    for (const f of allFiles) {
      if (normalizeRel(f.relPath).startsWith(prefix)) {
        total++;
        if (f.enabled) enabled++;
      }
    }
    const cb = makeCheckbox(total > 0 && enabled === total, async (checked) => {
      await api.setPathEnabled(joinPath(source.path, entry.rel), checked);
      sourceFiles.delete(source.path);
      await refreshSources();
      await refreshIndexedFiles();
      await refreshIndexStatus();
    });
    cb.indeterminate = enabled > 0 && enabled < total;
    row.appendChild(cb);

    const name = document.createElement('span');
    name.className = 'source-name';
    name.textContent = entry.name;
    name.addEventListener('click', toggle);
    row.appendChild(name);
    row.appendChild(makeSpacer());
    row.appendChild(makeCount(`${enabled}/${total}`));
    return row;
  }

  function renderFileEntry(source, entry) {
    const f = entry.data;
    const row = document.createElement('div');
    row.className = 'source-row source-row-file';
    if (source.enabled === false || f.enabled === false) row.classList.add('is-disabled');
    row.style.paddingLeft = `${8 + entry.depth * 14}px`;
    row.title = f.path;

    const expander = document.createElement('button');
    expander.className = 'source-expander placeholder';
    row.appendChild(expander);

    row.appendChild(makeCheckbox(f.enabled !== false, async (checked) => {
      await api.setPathEnabled(f.path, checked);
      sourceFiles.delete(source.path);
      await refreshSources();
      await refreshIndexedFiles();
      await refreshIndexStatus();
    }));

    const name = document.createElement('span');
    name.className = 'source-name';
    name.textContent = entry.name;
    name.addEventListener('click', () => openFileFromSources(f.path));
    row.appendChild(name);
    row.appendChild(makeSpacer());
    row.appendChild(makeCount(f.isText ? 'text' : 'file'));

    const pin = document.createElement('button');
    pin.className = 'source-btn source-star' + (f.pinned ? ' pinned' : '');
    pin.title = f.pinned ? 'Unpin' : 'Pin';
    pin.textContent = f.pinned ? '★' : '☆';
    pin.addEventListener('click', async (e) => {
      e.stopPropagation();
      await api.setFilePinned(f.path, !f.pinned);
      sourceFiles.delete(source.path);
      await refreshSources();
      await refreshIndexedFiles();
    });
    row.appendChild(pin);

    const open = document.createElement('button');
    open.className = 'source-btn';
    open.title = 'Open in editor';
    open.textContent = '↗';
    open.addEventListener('click', (e) => {
      e.stopPropagation();
      openFileFromSources(f.path);
    });
    row.appendChild(open);
    return row;
  }

  async function openFileFromSources(filePath) {
    await closeSources();
    openFileInEditor(filePath);
  }

  // ---------- Index status ----------

  async function refreshIndexStatus() {
    let count = 0;
    try {
      count = await api.getIndexSize();
    } catch {
      count = 0;
    }
    const text = `${count} file${count === 1 ? '' : 's'} indexed`;
    if (indexCount) indexCount.textContent = String(count);
    if (sourcesStatus) sourcesStatus.textContent = text;
    if (sourcesIndexCount) sourcesIndexCount.textContent = String(count);
  }

  // ---------- Indexed files list ----------

  function renderIndexListInto(listEl, files, emptyText) {
    const q = filterQuery();
    const matches = q
      ? files.filter((f) => normalizeRel(f.relPath).toLowerCase().includes(q))
      : files;
    const limit = 500;
    const shown = matches.slice(0, limit);
    listEl.replaceChildren();
    if (shown.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'index-empty';
      empty.textContent = files.length === 0 ? emptyText : 'No matches';
      listEl.appendChild(empty);
      return;
    }
    for (const f of shown) {
      const li = document.createElement('li');
      li.title = f.path;
      const rel = f.relPath || f.path;
      const slash = rel.search(/[\\/][^\\/]*$/);
      if (f.pinned) {
        const star = document.createElement('span');
        star.className = 'index-file-pin';
        star.textContent = '★';
        li.appendChild(star);
      }
      if (slash > 0) {
        const dir = document.createElement('span');
        dir.className = 'index-file-dir';
        dir.textContent = rel.slice(0, slash + 1);
        const name = document.createElement('span');
        name.className = 'index-file-name';
        name.textContent = rel.slice(slash + 1);
        li.appendChild(dir);
        li.appendChild(name);
      } else {
        const name = document.createElement('span');
        name.className = 'index-file-name';
        name.textContent = rel;
        li.appendChild(name);
      }
      li.addEventListener('click', () => openFileFromSources(f.path));
      listEl.appendChild(li);
    }
  }

  async function refreshIndexedFiles() {
    try {
      indexFiles = await api.listIndexedFiles();
    } catch {
      indexFiles = [];
    }
    renderIndexedFiles();
    renderPinnedFiles();
  }

  function renderIndexedFiles() {
    if (!indexFileList) return;
    renderIndexListInto(indexFileList, indexFiles, 'No files indexed');
  }

  function renderPinnedFiles() {
    if (!pinnedList || !pinnedWrap) return;
    const pinned = indexFiles.filter((f) => f.pinned);
    pinnedWrap.classList.toggle('hidden', pinned.length === 0);
    renderIndexListInto(pinnedList, pinned, 'No pinned files');
  }

  if (addSourceBtn) {
    addSourceBtn.addEventListener('click', async () => {
      await api.addSource();
      await refreshSources();
      await refreshIndexedFiles();
      await refreshIndexStatus();
    });
  }

  if (sourcesFilter) {
    sourcesFilter.addEventListener('input', () => {
      renderIndexedFiles();
      renderPinnedFiles();
      refreshSources();
    });
    sourcesFilter.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = indexFileList ? indexFileList.querySelector('li:not(.index-empty)') : null;
        if (first) first.click();
      }
    });
  }

  if (api.onIndexUpdated) {
    api.onIndexUpdated(async () => {
      await refreshIndexStatus();
      if (sourcesPanel && !sourcesPanel.classList.contains('hidden')) {
        await refreshIndexedFiles();
        await refreshSources();
      }
    });
  }

  refreshIndexStatus();

  // ---------- Side panel (Search + Editor share one strip) ----------

  function applyPanelWidth(px) {
    const max = Math.max(
      SIDE_PANEL_MAX,
      Math.round(window.innerWidth * SIDE_PANEL_MAX_FRACTION)
    );
    panelWidth = Math.min(Math.max(Math.round(px), SIDE_PANEL_MIN), max);
    for (const el of Object.values(panelEls)) {
      if (!el) continue;
      el.style.width = panelWidth + 'px';
      el.style.maxWidth = max + 'px';
    }
  }

  async function syncPanelWidth() {
    try {
      const w = await api.getSidePanelWidth();
      if (typeof w === 'number' && w > 0) applyPanelWidth(w);
    } catch {}
  }

  function setPanelVisibleDom(name, visible) {
    const el = panelEls[name];
    if (el) el.classList.toggle('hidden', !visible);
  }

  async function activatePanel(name) {
    openPanel = name;
    for (const key of Object.keys(panelEls)) setPanelVisibleDom(key, key === name);
    if (searchBtn) searchBtn.classList.toggle('active', name === 'search');
    if (editorBtn) editorBtn.classList.toggle('active', name === 'editor');
    await syncPanelWidth();
    await api.setSidePanelVisible(true);
  }

  async function deactivatePanel(name) {
    if (openPanel !== name) return;
    openPanel = null;
    setPanelVisibleDom(name, false);
    if (searchBtn) searchBtn.classList.remove('active');
    if (editorBtn) editorBtn.classList.remove('active');
    await api.setSidePanelVisible(false);
  }

  let widthPersistTimer = null;
  function initResizer(resizer) {
    resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const panelEl = resizer.parentElement;
      try { resizer.setPointerCapture(e.pointerId); } catch {}
      resizer.classList.add('dragging');

      const onMove = (ev) => {
        const next = window.innerWidth - ev.clientX;
        applyPanelWidth(next);
        api.setSidePanelWidth(panelWidth, false);
      };
      const onUp = async () => {
        resizer.removeEventListener('pointermove', onMove);
        resizer.removeEventListener('pointerup', onUp);
        try { resizer.releasePointerCapture(e.pointerId); } catch {}
        resizer.classList.remove('dragging');
        clearTimeout(widthPersistTimer);
        await api.setSidePanelWidth(panelWidth, true);
      };

      resizer.addEventListener('pointermove', onMove);
      resizer.addEventListener('pointerup', onUp);
    });
  }
  document.querySelectorAll('.panel-resizer').forEach(initResizer);

  window.addEventListener('resize', () => { if (openPanel) syncPanelWidth(); });

  // ---------- Search Overlay ----------

  async function openSearch() {
    if (!searchPanel) return;
    if (editOverlayOpen) await closeEditOverlay();
    // Close the sources modal if it was open so the two never fight over layout.
    await closeSources();
    // Reserve the right-hand strip; the chat view shrinks to make room.
    await activatePanel('search');
    setTimeout(() => { if (searchInput) searchInput.focus(); }, 0);
  }

  async function closeSearch() {
    await deactivatePanel('search');
  }

  function toggleSearch() {
    if (!searchPanel) return;
    if (searchPanel.classList.contains('hidden')) openSearch();
    else closeSearch();
  }

  function renderEmpty(message) {
    const empty = document.createElement('li');
    empty.className = 'result-empty';
    empty.textContent = message;
    searchResults.appendChild(empty);
  }

  function makeCopyButton(label, title, getText, opts = {}) {
    const btn = document.createElement('button');
    btn.className = 'copy-btn';
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = getText();
      if (text) navigator.clipboard.writeText(text).catch(() => {});
      if (opts.flash !== false) {
        const prev = btn.textContent;
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = prev; }, 900);
      }
    });
    return btn;
  }

  function buildHighlightRegex(opts) {
    if (!opts || !opts.query) return null;
    try {
      if (opts.regex) return new RegExp(opts.query, opts.caseSensitive ? 'g' : 'gi');
      let esc = String(opts.query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (opts.wholeWord) esc = `\\b${esc}\\b`;
      return new RegExp(esc, opts.caseSensitive ? 'g' : 'gi');
    } catch {
      return null;
    }
  }

  function findMatches(text, regex) {
    if (!regex || !text) return [];
    const ranges = [];
    regex.lastIndex = 0;
    let m;
    let guard = 0;
    while ((m = regex.exec(text)) !== null && guard++ < 2000) {
      if (m[0] === '') { regex.lastIndex++; continue; }
      ranges.push([m.index, m.index + m[0].length]);
    }
    return ranges;
  }

  // Merge syntax-token runs and match ranges into spans/<mark> nodes.
  function appendRuns(container, lineText, runs, matchRanges) {
    const n = lineText.length;
    const clsAt = new Array(n).fill(null);
    let o = 0;
    for (const r of runs || []) {
      for (let i = 0; i < r.text.length && o < n; i++) clsAt[o++] = r.cls || null;
    }
    const markAt = new Array(n).fill(false);
    for (const [s, e] of matchRanges || []) {
      for (let i = s; i < Math.min(e, n); i++) markAt[i] = true;
    }

    let i = 0;
    while (i < n) {
      const cls = clsAt[i];
      const mark = markAt[i];
      let j = i + 1;
      while (j < n && clsAt[j] === cls && markAt[j] === mark) j++;
      const text = lineText.slice(i, j);
      if (mark) {
        const el = document.createElement('mark');
        el.className = 'search-mark' + (cls ? ' ' + cls : '');
        el.textContent = text;
        container.appendChild(el);
      } else if (cls) {
        const el = document.createElement('span');
        el.className = cls;
        el.textContent = text;
        container.appendChild(el);
      } else {
        container.appendChild(document.createTextNode(text));
      }
      i = j;
    }
  }

  function highlightOrPlain(text, langId) {
    const lines = String(text).split('\n');
    if (window.AideEditor && typeof window.AideEditor.highlightLines === 'function') {
      try {
        const runs = window.AideEditor.highlightLines(text, langId);
        if (Array.isArray(runs) && runs.length === lines.length) return { lines, runs };
      } catch {}
    }
    return { lines, runs: lines.map((t) => [{ text: t, cls: null }]) };
  }

  function renderSnippet(sn, hit, regex) {
    const wrap = document.createElement('div');
    wrap.className = 'snippet-code';
    const langId = (sn && sn.language) || 'text';

    if (sn && sn.imports) {
      const imp = document.createElement('div');
      imp.className = 'snippet-imports';
      const label = document.createElement('span');
      label.className = 'snippet-imports-label';
      label.textContent = 'imports';
      imp.appendChild(label);
      const hl = highlightOrPlain(sn.imports, langId);
      for (let i = 0; i < hl.lines.length; i++) {
        const row = document.createElement('div');
        row.className = 'snippet-line';
        const ln = document.createElement('span');
        ln.className = 'snippet-ln';
        const src = document.createElement('span');
        src.className = 'snippet-src';
        appendRuns(src, hl.lines[i], hl.runs[i], []);
        row.appendChild(ln);
        row.appendChild(src);
        imp.appendChild(row);
      }
      wrap.appendChild(imp);
    }

    const body = String((sn && sn.body) || hit.text || '');
    const hl = highlightOrPlain(body, langId);
    const startLine = (sn && sn.startLine) || hit.line || 1;
    for (let i = 0; i < hl.lines.length; i++) {
      const fileLine = startLine + i;
      const row = document.createElement('div');
      row.className = 'snippet-line' + (fileLine === hit.line ? ' match-line' : '');
      const ln = document.createElement('span');
      ln.className = 'snippet-ln';
      ln.textContent = String(fileLine);
      const src = document.createElement('span');
      src.className = 'snippet-src';
      appendRuns(src, hl.lines[i], hl.runs[i], findMatches(hl.lines[i], regex));
      row.appendChild(ln);
      row.appendChild(src);
      wrap.appendChild(row);
    }

    return wrap;
  }

  function renderSearchResults(res) {
    if (!searchResults) return;
    searchResults.replaceChildren();

    const results = (res && res.results) || [];
    const regex = buildHighlightRegex(lastSearchOpts);

    if (searchCommand && searchCommandText) {
      if (res && res.command) {
        searchCommandText.textContent = res.command;
        searchCommand.classList.remove('hidden');
        searchCommandText.title = res.command;
      } else {
        searchCommand.classList.add('hidden');
        searchCommandText.textContent = '';
      }
    }

    if (results.length === 0) {
      renderEmpty((res && res.error) ? res.error : 'No matches');
      return;
    }

    const groups = new Map();
    for (const r of results) {
      if (!groups.has(r.path)) groups.set(r.path, []);
      groups.get(r.path).push(r);
    }

    for (const [filePath, hits] of groups) {
      const fileEl = document.createElement('li');
      fileEl.className = 'result-file';

      const fileHeader = document.createElement('div');
      fileHeader.className = 'result-file-header openable';
      fileHeader.title = 'Open in code editor';
      fileHeader.addEventListener('click', () => openFileInEditor(filePath));

      const nameEl = document.createElement('span');
      nameEl.className = 'result-file-name';
      nameEl.textContent = hits[0].relPath || filePath;
      nameEl.title = filePath;

      const countEl = document.createElement('span');
      countEl.className = 'result-file-count';
      countEl.textContent = String(hits.length);

      const langId = hits[0] && hits[0].snippet && hits[0].snippet.language;
      const langEl = document.createElement('span');
      if (langId && langId !== 'text') {
        langEl.className = 'result-lang';
        langEl.textContent = langId;
      } else {
        langEl.className = 'hidden';
      }

      const openBtn = document.createElement('button');
      openBtn.className = 'copy-btn';
      openBtn.textContent = '⌨';
      openBtn.title = 'Open in code editor';
      openBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openFileInEditor(filePath);
      });

      fileHeader.appendChild(nameEl);
      fileHeader.appendChild(langEl);
      fileHeader.appendChild(countEl);
      fileHeader.appendChild(openBtn);
      fileHeader.appendChild(
        makeCopyButton('⧉', 'Copy file path', () => filePath)
      );
      fileEl.appendChild(fileHeader);

      for (const hit of hits) {
        const details = document.createElement('details');
        details.className = 'result-hit';

        const summary = document.createElement('summary');
        const lineEl = document.createElement('span');
        lineEl.className = 'result-line';
        lineEl.textContent = ':' + hit.line;
        const textEl = document.createElement('span');
        textEl.className = 'result-text';
        const plainText = String(hit.text || '').trim();
        appendRuns(textEl, plainText, [{ text: plainText, cls: null }], findMatches(plainText, regex));
        summary.appendChild(lineEl);
        summary.appendChild(textEl);
        details.appendChild(summary);

        const sn = hit.snippet || {};
        details.appendChild(renderSnippet(sn, hit, regex));

        const actions = document.createElement('div');
        actions.className = 'snippet-actions';
        let code = '';
        if (sn.imports) code += sn.imports + '\n\n';
        code += sn.body || hit.text || '';
        actions.appendChild(
          makeCopyButton('⧉ Copy snippet', 'Copy snippet to clipboard', () => code)
        );
        if (sn.startLine) {
          const range = document.createElement('span');
          range.className = 'snippet-range';
          range.textContent = `L${sn.startLine}–${sn.endLine}`;
          actions.appendChild(range);
        }
        details.appendChild(actions);

        fileEl.appendChild(details);
      }

      searchResults.appendChild(fileEl);
    }
  }

  let searchToken = 0;
  let lastSearchOpts = null;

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
    lastSearchOpts = opts;

    try {
      const res = await api.searchContents(opts);
      if (token !== searchToken) return; // stale

      if (!res || !res.ok) {
        if (searchStatus) searchStatus.textContent = (res && res.error) || 'Search failed';
        renderSearchResults({ results: [], command: res && res.command });
        return;
      }

      renderSearchResults(res);

      const results = res.results || [];
      const n = results.length;
      const fileCount = new Set(results.map((r) => r.path)).size;
      if (searchStatus) {
        searchStatus.textContent =
          `${n} match${n === 1 ? '' : 'es'} in ${fileCount} file${fileCount === 1 ? '' : 's'}` +
          (res.truncated ? ' (truncated)' : '') +
          (res.note ? ` — ${res.note}` : '');
      }
      if (searchEngine && res.engine) searchEngine.textContent = res.engine;
    } catch (err) {
      if (token !== searchToken) return;
      if (searchStatus) searchStatus.textContent = 'Error: ' + (err.message || 'unknown');
      renderSearchResults({ results: [] });
    }
  }

  if (searchBtn)      searchBtn.addEventListener('click', toggleSearch);
  if (closeSearchBtn) closeSearchBtn.addEventListener('click', closeSearch);
  if (searchRunBtn)   searchRunBtn.addEventListener('click', runSearch);
  if (copySearchCommandBtn) {
    copySearchCommandBtn.addEventListener('click', () => {
      const text = searchCommandText ? searchCommandText.textContent : '';
      if (text) navigator.clipboard.writeText(text).catch(() => {});
    });
  }

  if (searchInput) {
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runSearch(); }
    });
  }

  // Escape closes the sources modal / open side panel; Ctrl/Cmd+Shift+F toggles Search.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (editOverlayOpen) closeEditOverlay();
      else if (sourcesPanel && !sourcesPanel.classList.contains('hidden')) closeSources();
      else if (searchPanel && !searchPanel.classList.contains('hidden')) closeSearch();
      else if (editorPanel && !editorPanel.classList.contains('hidden')) closeEditor();
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleSearch();
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
      // Only when focus is outside the editor; CodeMirror handles Mod-f inside.
      if (
        editorPanel && !editorPanel.classList.contains('hidden') &&
        editorView && editorContainer && !editorContainer.contains(e.target)
      ) {
        e.preventDefault();
        if (window.AideEditor && typeof window.AideEditor.toggleEditorSearch === 'function') {
          window.AideEditor.toggleEditorSearch(editorView);
        }
      }
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
      if (editorPanel && !editorPanel.classList.contains('hidden') && editorPath) {
        e.preventDefault();
        saveEditorFile();
      }
    }
  });

  // Close the side panel when the sources modal opens so they never fight over
  // the chat view's visibility/width.
  if (sourcesBtn) {
    sourcesBtn.addEventListener('click', () => {
      if (searchPanel && !searchPanel.classList.contains('hidden')) closeSearch();
      if (editorPanel && !editorPanel.classList.contains('hidden')) closeEditor();
    }, true);
  };

  // ---------- Code editor ----------

  let editorCursor = { line: 1, col: 1 };
  let editorLang = '';
  let editorMessage = '';
  let editorMessageError = false;
  let editorMessageTimer = null;

  function setEditorDirty(dirty) {
    editorDirtyFlag = Boolean(dirty);
    if (editorDirty) editorDirty.classList.toggle('hidden', !editorDirtyFlag);
    if (editorSaveBtn) editorSaveBtn.disabled = !editorDirtyFlag;
  }

  function renderEditorStatus() {
    if (!editorStatus) return;
    const parts = [];
    if (editorMessage) parts.push(editorMessage);
    parts.push(`Ln ${editorCursor.line}, Col ${editorCursor.col}`);
    if (editorLang && editorLang !== 'text') parts.push(editorLang);
    editorStatus.textContent = parts.join('  ·  ');
    editorStatus.classList.toggle('error', editorMessageError);
  }

  function setEditorMessage(message, isError = false) {
    editorMessage = message || '';
    editorMessageError = Boolean(message) && Boolean(isError);
    clearTimeout(editorMessageTimer);
    renderEditorStatus();
    if (editorMessage && !isError) {
      editorMessageTimer = setTimeout(() => {
        editorMessage = '';
        renderEditorStatus();
      }, 1600);
    }
  }

  function getEditorValue() {
    return editorView ? editorView.state.doc.toString() : '';
  }

  function languageLabelFor(filePath) {
    if (window.AideEditor && typeof window.AideEditor.languageIdForFilename === 'function') {
      try {
        const id = window.AideEditor.languageIdForFilename(filePath);
        return id && id !== 'text' ? id : '';
      } catch {}
    }
    return '';
  }

  async function openFileInEditor(filePath) {
    if (!filePath) return;

    if (editorDirtyFlag && editorPath && filePath !== editorPath) {
      if (!window.confirm('Discard unsaved changes to this file?')) return;
      setEditorDirty(false);
    }

    const res = await api.readFile(filePath);
    if (!res || res.error || typeof res.content !== 'string') {
      await activatePanel('editor');
      setEditorMessage((res && res.error) || 'Failed to read file', true);
      return;
    }

    if (!window.AideEditor) {
      await activatePanel('editor');
      setEditorMessage('Editor bundle missing — run `npm start` to build it.', true);
      return;
    }

    if (editorView) { editorView.destroy(); editorView = null; }

    const baseName = filePath.split(/[\\/]/).pop() || filePath;
    if (editorFileName) {
      editorFileName.textContent = baseName;
      editorFileName.title = filePath;
    }

    editorLang = languageLabelFor(filePath);
    editorCursor = { line: 1, col: 1 };
    editorMessage = '';
    editorMessageError = false;

    editorView = window.AideEditor.createEditor(editorContainer, res.content, {
      fileName: baseName,
      onChange: () => { if (!editorDirtyFlag) setEditorDirty(true); },
      onCursor: ({ line, col }) => {
        editorCursor = { line, col };
        renderEditorStatus();
      },
    });
    editorPath = filePath;
    setEditorDirty(false);
    renderEditorStatus();
    if (editorSearchBtn) editorSearchBtn.classList.remove('active');

    if (editorPanel && editorPanel.classList.contains('hidden')) {
      await activatePanel('editor');
    }
    setTimeout(() => { if (editorView) editorView.focus(); }, 0);
  }

  async function saveEditorFile() {
    if (!editorPath || !editorView) return;
    const content = getEditorValue();
    const res = await api.saveFile({ filePath: editorPath, content });
    if (res && res.ok) {
      setEditorDirty(false);
      setEditorMessage('Saved');
    } else {
      setEditorMessage((res && res.error) || 'Save failed', true);
    }
  }

  async function closeEditor() {
    if (editorDirtyFlag && !window.confirm('Discard unsaved changes?')) return;
    setEditorDirty(false);
    if (editorSearchBtn) editorSearchBtn.classList.remove('active');
    await deactivatePanel('editor');
  }

  if (editorBtn) {
    editorBtn.addEventListener('click', () => {
      if (editorPanel && editorPanel.classList.contains('hidden')) {
        activatePanel('editor');
      } else {
        deactivatePanel('editor');
      }
    });
  }
  if (closeEditorBtn) closeEditorBtn.addEventListener('click', closeEditor);
  if (editorSaveBtn) editorSaveBtn.addEventListener('click', saveEditorFile);
  if (editorSearchBtn) {
    editorSearchBtn.addEventListener('click', () => {
      if (!editorView) return;
      if (window.AideEditor && typeof window.AideEditor.toggleEditorSearch === 'function') {
        const open = window.AideEditor.toggleEditorSearch(editorView);
        editorSearchBtn.classList.toggle('active', Boolean(open));
      } else {
        editorView.focus();
      }
    });
  }

  // Keep the header button lit while the in-file search panel is open,
  // whether it was opened from the button, Ctrl+F, or closed from the panel.
  if (editorContainer && editorSearchBtn && window.MutationObserver) {
    const searchObserver = new MutationObserver(() => {
      const open = Boolean(editorContainer.querySelector('.cm-panels'));
      editorSearchBtn.classList.toggle('active', open);
    });
    searchObserver.observe(editorContainer, { childList: true, subtree: true });
  }

  // ---------- Initialization ----------

  (async function init() {
    applyResponsiveToolbar();
    await refreshServiceButtons();
    await refreshIndexStatus();
    await syncPanelWidth();
    await refreshRecentButtons();
  })();
})();