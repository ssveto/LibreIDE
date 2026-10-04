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
    qwen: document.getElementById('btnQwen'),
    mistral: document.getElementById('btnMistral'),
    minimax: document.getElementById('btnMinimax'),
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
  const editPromptSelect  = document.getElementById('editPromptSelect');
  const editPromptUpdateBtn = document.getElementById('editPromptUpdateBtn');
  const editPromptSaveAsBtn = document.getElementById('editPromptSaveAsBtn');
  const editPromptRenameBtn = document.getElementById('editPromptRenameBtn');
  const editPromptDeleteBtn = document.getElementById('editPromptDeleteBtn');
  const editPromptNameRow = document.getElementById('editPromptNameRow');
  const editPromptName    = document.getElementById('editPromptName');
  const editPromptNameSaveBtn = document.getElementById('editPromptNameSaveBtn');
  const editPromptNameCancelBtn = document.getElementById('editPromptNameCancelBtn');
  const editPromptHint    = document.getElementById('editPromptHint');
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

  // ---------- Context pack composer refs ----------
  const packBtn             = document.getElementById('packBtn');
  const packOverlay         = document.getElementById('packOverlay');
  const closePackOverlayBtn = document.getElementById('closePackOverlayBtn');
  const packQuery           = document.getElementById('packQuery');
  const packBuildBtn        = document.getElementById('packBuildBtn');
  const packBudgetSlider    = document.getElementById('packBudgetSlider');
  const packBudgetValue     = document.getElementById('packBudgetValue');
  const packMeterFill       = document.getElementById('packMeterFill');
  const packSummary         = document.getElementById('packSummary');
  const packCandidates      = document.getElementById('packCandidates');
  const packPrompt          = document.getElementById('packPrompt');
  const packPreview         = document.getElementById('packPreview');
  const packPreviewMeta     = document.getElementById('packPreviewMeta');
  const packStatus          = document.getElementById('packStatus');
  const packCopyBtn         = document.getElementById('packCopyBtn');
  const packEditBtn         = document.getElementById('packEditBtn');
  const packSnippetsBtn     = document.getElementById('packSnippetsBtn');
  const packInsertBtn       = document.getElementById('packInsertBtn');
  const packPromptSelect    = document.getElementById('packPromptSelect');
  const packPromptUpdateBtn = document.getElementById('packPromptUpdateBtn');
  const packPromptSaveAsBtn = document.getElementById('packPromptSaveAsBtn');
  const packPromptRenameBtn = document.getElementById('packPromptRenameBtn');
  const packPromptDeleteBtn = document.getElementById('packPromptDeleteBtn');
  const packPromptNameRow   = document.getElementById('packPromptNameRow');
  const packPromptName      = document.getElementById('packPromptName');
  const packPromptNameSaveBtn = document.getElementById('packPromptNameSaveBtn');
  const packPromptNameCancelBtn = document.getElementById('packPromptNameCancelBtn');
  const packPromptHint      = document.getElementById('packPromptHint');
  const searchPackBtn       = document.getElementById('searchPackBtn');
  let packOverlayOpen = false;

  // ---------- Service Switching & Active Button State ----------

  const serviceSwitcher = document.getElementById('serviceSwitcher');
  const serviceSelect = document.getElementById('serviceSelect');
  const recentSelect = document.getElementById('recentSelect');
  const serviceOrder = [
    'deepseek', 'gemini', 'glm', 'kimi', 'claude', 'chatgpt',
    'qwen', 'mistral', 'minimax',
  ];
  const NARROW_BREAKPOINT = 980;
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
    if (packOverlayOpen) await closePackOverlay();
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

  // ---------- Saved prompt library (Edit + Context Pack) ----------

  // One controller per card. The textarea always holds the "current" prompt;
  // the dropdown loads/stores named copies. Built-in prompts are immutable:
  // they edit freely but can only be kept via Save as….
  function createPromptLibrary(cfg) {
    const {
      scope, select, textarea, updateBtn, saveAsBtn, renameBtn, deleteBtn,
      nameRow, nameInput, nameSaveBtn, nameCancelBtn, hint, apply, onInput,
    } = cfg;
    if (!select || !textarea) return null;

    let prompts = [];
    let selectedId = '';
    let baseline = null;      // text the selected prompt was loaded with
    let naming = null;        // 'new' | 'rename'
    let namingText = '';      // text captured when Save as… was clicked

    const selected = () => prompts.find((p) => p.id === selectedId) || null;
    const isDirty = () => {
      const p = selected();
      if (!p) return false;
      return textarea.value !== baseline;
    };

    function setHint(text) {
      if (!hint) return;
      hint.textContent = text || '';
      hint.classList.toggle('hidden', !text);
    }

    function refreshUI() {
      const p = selected();
      const userOwned = Boolean(p && !p.builtin);
      if (updateBtn) updateBtn.disabled = !userOwned;
      if (renameBtn) renameBtn.disabled = !userOwned;
      if (deleteBtn) deleteBtn.disabled = !userOwned;
      if (p && p.builtin) {
        setHint(isDirty()
          ? 'Built-in prompt — Save as… to keep your changes.'
          : 'Built-in prompt — Save as… to make an editable copy.');
      } else if (isDirty()) {
        setHint('Unsaved changes — Update to save.');
      } else {
        setHint('');
      }
    }

    function renderOptions() {
      select.replaceChildren();
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Saved prompts…';
      select.appendChild(placeholder);
      for (const p of prompts) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.builtin ? `${p.name} (built-in)` : p.name;
        select.appendChild(opt);
      }
    }

    // Re-fetch the library. Keeps the current selection when it still exists,
    // otherwise falls back to matching the textarea content to a prompt.
    async function reload({ matchText = null, preferId = '' } = {}) {
      let res = null;
      try { res = await api.listPrompts(scope); } catch {}
      prompts = (res && res.prompts) || [];

      if (preferId && prompts.some((p) => p.id === preferId)) selectedId = preferId;
      else if (!prompts.some((p) => p.id === selectedId)) selectedId = '';

      if (!selectedId) {
        const text = (matchText != null ? matchText : textarea.value || '').trim();
        if (text) {
          const hit = prompts.find((p) => (p.text || '').trim() === text);
          if (hit) selectedId = hit.id;
        }
      }

      const p = selected();
      baseline = p ? p.text : null;
      renderOptions();
      select.value = selectedId;
      refreshUI();
    }

    function selectOption(id) {
      selectedId = id || '';
      const p = selected();
      if (p) {
        textarea.value = p.text;
        baseline = p.text;
      } else {
        baseline = null;   // placeholder keeps the current draft
      }
      refreshUI();
    }

    function confirmDiscard() {
      if (!isDirty()) return true;
      return window.confirm('Discard unsaved changes to this prompt?');
    }

    function openName(mode, initial = '') {
      naming = mode;
      if (mode === 'new') namingText = textarea.value;
      if (nameRow) nameRow.classList.remove('hidden');
      if (nameInput) {
        nameInput.value = initial;
        nameInput.focus();
        nameInput.select();
      }
    }

    function closeName() {
      naming = null;
      namingText = '';
      if (nameRow) nameRow.classList.add('hidden');
      if (nameInput) nameInput.value = '';
    }

    async function commitName() {
      const name = nameInput ? nameInput.value.trim() : '';
      if (!name) { if (nameInput) nameInput.focus(); return; }

      if (naming === 'rename' && selected()) {
        const p = selected();
        const res = await api.savePrompt({ id: p.id, scope, name, text: p.text });
        if (res && res.ok) { closeName(); await reload({ preferId: p.id }); }
        else setHint((res && res.error) || 'Rename failed');
        return;
      }

      const text = namingText || textarea.value;
      if (!text.trim()) { setHint('Nothing to save — the prompt is empty'); return; }
      const res = await api.savePrompt({ scope, name, text });
      if (res && res.ok && res.prompt) {
        closeName();
        textarea.value = text;
        baseline = text;
        if (apply) await apply(text);
        await reload({ preferId: res.prompt.id });
      } else {
        setHint((res && res.error) || 'Could not save prompt');
      }
    }

    async function onSelectChange() {
      if (!confirmDiscard()) { select.value = selectedId; return; }
      selectOption(select.value);
      if (apply && selected()) await apply(textarea.value);
    }

    async function onUpdate() {
      const p = selected();
      if (!p || p.builtin) return;
      const res = await api.savePrompt({ id: p.id, scope, name: p.name, text: textarea.value });
      if (!res || !res.ok) { setHint((res && res.error) || 'Update failed'); return; }
      baseline = textarea.value;
      if (apply) await apply(textarea.value);
      refreshUI();
      setHint('Updated');
      setTimeout(() => { if (hint && hint.textContent === 'Updated') setHint(''); }, 1200);
    }

    function onRename() {
      const p = selected();
      if (p && !p.builtin) openName('rename', p.name);
    }

    function onSaveAs() { openName('new', ''); }

    async function onDelete() {
      const p = selected();
      if (!p || p.builtin) return;
      if (!window.confirm(`Delete prompt “${p.name}”?`)) return;
      const res = await api.deletePrompt(p.id);
      if (res && res.ok && res.deleted) {
        selectedId = '';
        await reload({ matchText: textarea.value });
      } else {
        setHint((res && res.error) || 'Delete failed');
      }
    }

    select.addEventListener('change', () => { onSelectChange(); });
    if (updateBtn) updateBtn.addEventListener('click', onUpdate);
    if (saveAsBtn) saveAsBtn.addEventListener('click', onSaveAs);
    if (renameBtn) renameBtn.addEventListener('click', onRename);
    if (deleteBtn) deleteBtn.addEventListener('click', onDelete);
    if (nameSaveBtn) nameSaveBtn.addEventListener('click', commitName);
    if (nameCancelBtn) nameCancelBtn.addEventListener('click', closeName);
    if (nameInput) {
      nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitName(); }
        else if (e.key === 'Escape') { e.preventDefault(); closeName(); }
      });
    }
    textarea.addEventListener('input', () => {
      refreshUI();
      if (typeof onInput === 'function') onInput();
    });

    return { reload, selectOption, confirmDiscard, closeName, isDirty };
  }

  let savePackPromptTimer = null;
  const editPromptLibrary = createPromptLibrary({
    scope: 'edit',
    select: editPromptSelect,
    textarea: editPromptText,
    updateBtn: editPromptUpdateBtn,
    saveAsBtn: editPromptSaveAsBtn,
    renameBtn: editPromptRenameBtn,
    deleteBtn: editPromptDeleteBtn,
    nameRow: editPromptNameRow,
    nameInput: editPromptName,
    nameSaveBtn: editPromptNameSaveBtn,
    nameCancelBtn: editPromptNameCancelBtn,
    hint: editPromptHint,
    apply: (text) => api.setEditPrompt(text).catch(() => {}),
  });

  const packPromptLibrary = createPromptLibrary({
    scope: 'pack',
    select: packPromptSelect,
    textarea: packPrompt,
    updateBtn: packPromptUpdateBtn,
    saveAsBtn: packPromptSaveAsBtn,
    renameBtn: packPromptRenameBtn,
    deleteBtn: packPromptDeleteBtn,
    nameRow: packPromptNameRow,
    nameInput: packPromptName,
    nameSaveBtn: packPromptNameSaveBtn,
    nameCancelBtn: packPromptNameCancelBtn,
    hint: packPromptHint,
    apply: (text) => api.setPackPrompt(text).catch(() => {}),
    onInput: () => {
      clearTimeout(savePackPromptTimer);
      savePackPromptTimer = setTimeout(() => {
        if (packPrompt) api.setPackPrompt(packPrompt.value).catch(() => {});
      }, 400);
    },
  });

  async function openEditOverlay() {
    if (!editOverlay) return;
    if (packOverlayOpen) {
      await closePackOverlay();
      if (packOverlayOpen) return;   // discard declined
    }
    editOverlayOpen = true;
    editOverlay.classList.remove('hidden');
    // Native chat view sits above this HTML; hide it so the modal is visible.
    await api.setChatVisible(false);
    setEditResult('');
    resetPreview();
    try {
      const prompt = await api.getEditPrompt();
      if (editPromptText) editPromptText.value = prompt || '';
      await editPromptLibrary.reload({ matchText: prompt || '' });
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
    if (editPromptLibrary && !editPromptLibrary.confirmDiscard()) return;
    if (editPromptLibrary) editPromptLibrary.closeName();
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
      if (editPromptLibrary) await editPromptLibrary.reload({ matchText: reset });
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
    if (packOverlayOpen) await closePackOverlay();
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

  // ---------- Context pack composer ----------

  let packItemsById = new Map();   // id -> item for the current search
  let packIncluded = new Set();
  let packBudget = 32 * 1024;
  let packSeq = 0;
  const packExpand = { references: true, imports: true };

  const packExpandRefs = document.getElementById('packExpandRefs');
  const packExpandImports = document.getElementById('packExpandImports');
  const packSemantic = document.getElementById('packSemantic');
  const packRefine = document.getElementById('packRefine');
  const packClearBtn = document.getElementById('packClearBtn');

  const semanticBanner = document.getElementById('semanticBanner');
  const semanticBannerTitle = document.getElementById('semanticBannerTitle');
  const semanticBannerMsg = document.getElementById('semanticBannerMsg');
  const semanticProgress = document.getElementById('semanticProgress');
  const semanticProgressFill = document.getElementById('semanticProgressFill');
  const semanticEnableBtn = document.getElementById('semanticEnableBtn');
  const semanticLaterBtn = document.getElementById('semanticLaterBtn');
  const semanticCancelBtn = document.getElementById('semanticCancelBtn');

  let semanticEnabled = false;
  let semanticBannerDismissed = false;
  let semanticIndexing = false;

  // Render the onboarding banner from a semantic-status payload.
  // States: intro -> downloading -> indexing -> ready, or error.
  function renderSemanticBanner(status) {
    if (!semanticBanner) return;
    const st = status || {};
    const enabled = Boolean(st.enabled);
    const downloading = Boolean(st.downloading);
    const indexing = Boolean(st.indexing);
    const busy = downloading || indexing;

    // Keep the checkbox in sync with the persisted state at all times.
    if (packSemantic) packSemantic.checked = enabled;

    // Ready + enabled: fold the banner away.
    if (enabled && st.ready && !busy) {
      semanticBanner.classList.add('hidden');
      semanticBanner.classList.remove('error');
      semanticProgress.classList.add('hidden');
      semanticIndexing = false;
      return;
    }

    if (semanticBannerDismissed && !busy) {
      semanticBanner.classList.add('hidden');
      return;
    }

    semanticBanner.classList.remove('hidden');

    const pct = downloading
      ? (st.total > 0 ? Math.min(100, Math.round((st.received / st.total) * 100)) : 0)
      : (indexing && st.total > 0 ? Math.min(100, Math.round((st.done / st.total) * 100)) : 0);

    semanticBanner.classList.toggle('error', Boolean(st.error));
    semanticProgress.classList.toggle('hidden', !busy);
    if (busy && semanticProgressFill) semanticProgressFill.style.width = `${pct}%`;

    semanticEnableBtn.classList.toggle('hidden', enabled && !st.error);
    semanticLaterBtn.classList.toggle('hidden', busy);
    semanticCancelBtn.classList.toggle('hidden', !busy);

    if (st.error) {
      semanticBannerTitle.textContent = 'Semantic search unavailable';
      semanticBannerMsg.textContent = 'Couldn\u2019t load the model \u2014 keyword search still works.';
      semanticEnableBtn.textContent = 'Retry';
      return;
    }

    if (downloading) {
      semanticBannerTitle.textContent = 'Downloading model';
      semanticBannerMsg.textContent = st.total > 0
        ? `${pct}% of ${(st.total / (1024 * 1024)).toFixed(1)} MB`
        : 'Starting\u2026';
      return;
    }

    if (indexing) {
      semanticIndexing = true;
      semanticBannerTitle.textContent = 'Indexing for semantic search';
      semanticBannerMsg.textContent = st.total > 0
        ? `${st.done} / ${st.total} files (${pct}%)`
        : 'Starting\u2026';
      return;
    }

    semanticIndexing = false;
    semanticEnableBtn.textContent = 'Enable';
    semanticBannerTitle.textContent = 'Semantic search (beta)';
    semanticBannerMsg.textContent = 'Find code by meaning, not just keywords. Runs locally.';
  }

  async function refreshSemanticBanner() {
    if (typeof api.getSemanticStatus !== 'function') return;
    try {
      const st = await api.getSemanticStatus();
      semanticEnabled = Boolean(st && st.enabled);
      renderSemanticBanner(st);
      // Enabled from a previous session but not yet loaded: rebuild quietly so
      // semantic search is actually available in this session.
      if (st && st.enabled && !st.ready && !st.indexing && typeof api.rebuildSemanticIndex === 'function') {
        const res = await api.rebuildSemanticIndex({});
        if (res && res.ok !== false) await refreshSemanticBanner();
      }
    } catch {
      /* status is best-effort */
    }
  }

  async function enableSemantic() {
    if (typeof api.setSemanticEnabled !== 'function') return;
    semanticEnabled = true;
    if (packSemantic) packSemantic.checked = true;
    try { await api.setSemanticEnabled(true); } catch {}

    // Auto-download the model first when it isn't installed yet. A missing
    // download source is not fatal: the indexer degrades to lexical-only.
    let modelStatus = null;
    try {
      if (typeof api.semanticModelStatus === 'function') {
        modelStatus = await api.semanticModelStatus();
      }
    } catch { /* treat as installed-unknown */ }

    if (modelStatus && modelStatus.ok && !modelStatus.installed) {
      renderSemanticBanner({ enabled: true, downloading: true, received: 0, total: 0 });
      try {
        const dl = await api.downloadSemanticModel({});
        if (dl && dl.ok === false && !/No model URL/.test(dl.error || '')) {
          renderSemanticBanner({ enabled: true, error: dl.error || true });
          return;
        }
      } catch {
        // Ignore: fell through to indexing with whatever model is available.
      }
    }

    renderSemanticBanner({ enabled: true, indexing: true, total: 0, done: 0 });
    try {
      const res = await api.rebuildSemanticIndex({});
      if (res && res.ok === false) {
        renderSemanticBanner({ enabled: true, error: res.error || true });
      } else {
        await refreshSemanticBanner();
      }
    } catch {
      renderSemanticBanner({ enabled: true, error: true });
    }
  }

  function setPackStatus(message, kind = '') {
    if (!packStatus) return;
    packStatus.textContent = message || '';
    packStatus.classList.toggle('error', kind === 'error');
    packStatus.classList.toggle('ok', kind === 'ok');
  }

  function formatBytes(n) {
    const v = Number(n) || 0;
    if (v < 1024) return `${v} B`;
    if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
    return `${(v / (1024 * 1024)).toFixed(1)} MB`;
  }

  function sortedPackItems() {
    return Array.from(packItemsById.values()).sort(
      (a, b) => a.relPath.localeCompare(b.relPath) || a.startLine - b.startLine
    );
  }

  function includedPackItems() {
    return sortedPackItems().filter((it) => packIncluded.has(it.id));
  }

  // The message that Copy/Insert produce: the instruction (if any) followed by
  // the assembled context pack. When the "Refine" toggle is on, the instruction
  // runs through the deterministic refiner first; the context is never rewritten.
  async function refinedPackMessage() {
    const prompt = packPrompt ? packPrompt.value.trim() : '';
    const context = packPreview ? packPreview.textContent.trim() : '';
    let effective = prompt;
    if (prompt && (!packRefine || packRefine.checked)) {
      try {
        const targets = includedPackItems().map((it) => it.relPath);
        const res = await api.refineInstruction({ instruction: prompt, mode: 'pack', targets });
        if (res && res.ok && typeof res.instruction === 'string') {
          effective = res.instruction;
        }
      } catch {
        // Refinement is best-effort; fall back to the raw instruction.
      }
    }
    return [effective, context].filter(Boolean).join('\n\n');
  }

  function updatePackMeter() {
    if (!packMeterFill) return;
    const used = includedPackItems().reduce((n, it) => n + (Number(it.bytes) || 0), 0);
    const pct = packBudget > 0 ? Math.min(100, (used / packBudget) * 100) : 0;
    packMeterFill.style.width = pct + '%';
    packMeterFill.classList.toggle('over', used > packBudget);
  }

  function renderPackBudgetUI() {
    const kb = Math.max(4, Math.min(512, Math.round(packBudget / 1024)));
    if (packBudgetSlider) packBudgetSlider.value = String(kb);
    if (packBudgetValue) packBudgetValue.textContent = `${kb} KB`;
    document.querySelectorAll('.pack-preset').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.bytes) === packBudget);
    });
    updatePackMeter();
  }

  const PACK_BADGE = {
    definition: 'def',
    declaration: 'decl',
    reference: 'ref',
    import: 'imp',
    window: 'ctx',
  };

  function renderPackCandidates() {
    if (!packCandidates) return;
    packCandidates.replaceChildren();
    const list = sortedPackItems();

    if (list.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'result-empty';
      empty.textContent = 'No candidates';
      packCandidates.appendChild(empty);
      return;
    }

    for (const it of list) {
      const included = packIncluded.has(it.id);
      const li = document.createElement('li');
      li.className = 'pack-candidate' + (included ? '' : ' excluded');
      const label = document.createElement('label');

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = included;
      cb.addEventListener('change', () => {
        if (cb.checked) packIncluded.add(it.id);
        else packIncluded.delete(it.id);
        li.classList.toggle('excluded', !cb.checked);
        refreshPackPreview();
      });

      const kind = document.createElement('span');
      kind.className = 'pack-kind kind-' + it.kind;
      kind.textContent = PACK_BADGE[it.kind] || 'ctx';

      const p = document.createElement('span');
      p.className = 'pack-cand-path';
      p.textContent = it.relPath;
      p.title = it.symbol ? `${it.path} · ${it.symbol}` : (it.path || it.relPath);

      const meta = document.createElement('span');
      meta.className = 'pack-cand-meta';
      const range = it.startLine === it.endLine
        ? `L${it.startLine}`
        : `L${it.startLine}–${it.endLine}`;
      meta.textContent = `${range} · ${formatBytes(it.bytes)}`;

      label.appendChild(cb);
      label.appendChild(kind);
      label.appendChild(p);
      label.appendChild(meta);

      const whole = document.createElement('button');
      whole.type = 'button';
      whole.className = 'pack-whole' + (it.wholeFile ? ' active' : '');
      whole.textContent = '{}';
      whole.title = it.wholeFile
        ? 'Whole file included — click for snippet only'
        : 'Include the whole file';
      whole.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleWholeFile(it);
      });

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'pack-remove';
      rm.textContent = '×';
      rm.title = 'Remove from pack';
      rm.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        packItemsById.delete(it.id);
        packIncluded.delete(it.id);
        renderPackCandidates();
        refreshPackPreview();
      });

      li.appendChild(label);
      li.appendChild(whole);
      li.appendChild(rm);
      packCandidates.appendChild(li);
    }
  }

  function byteLengthUtf8(s) {
    return new TextEncoder().encode(String(s || '')).length;
  }

  async function toggleWholeFile(it) {
    if (it.wholeFile) {
      if (it._orig) {
        it.body = it._orig.body;
        it.startLine = it._orig.startLine;
        it.endLine = it._orig.endLine;
        it.bytes = it._orig.bytes;
        delete it._orig;
      }
      it.wholeFile = false;
    } else {
      const res = await api.readFile(it.path);
      if (!res || res.error || typeof res.content !== 'string') {
        setPackStatus((res && res.error) || 'Could not read file', 'error');
        return;
      }
      it._orig = { body: it.body, startLine: it.startLine, endLine: it.endLine, bytes: it.bytes };
      it.body = res.content;
      it.startLine = 1;
      it.endLine = res.content.split('\n').length;
      it.bytes = byteLengthUtf8(it.body) + byteLengthUtf8(it.imports || '');
      it.wholeFile = true;
    }
    renderPackCandidates();
    refreshPackPreview();
  }

  async function refreshPackPreview() {
    updatePackMeter();
    const items = includedPackItems();
    const q = packQuery ? packQuery.value.trim() : '';

    let res = null;
    try {
      res = await api.formatContextPack({ query: q, items });
    } catch (err) {
      setPackStatus('Preview failed: ' + (err.message || 'unknown'), 'error');
      return;
    }

    const bytes = (res && res.bytes) || 0;
    const tokens = (res && res.tokens) || 0;
    if (packPreview) packPreview.textContent = (res && res.text) || '';
    if (packPreviewMeta) {
      packPreviewMeta.textContent = items.length
        ? `${items.length} item${items.length === 1 ? '' : 's'} · ${formatBytes(bytes)} · ~${tokens}t`
        : '';
    }
    if (packSummary) {
      const total = packItemsById.size;
      packSummary.textContent = total
        ? `${items.length}/${total} included · ${formatBytes(bytes)} of ${formatBytes(packBudget)}`
        : '';
    }
  }

  function clearPack() {
    packSeq++;
    packItemsById = new Map();
    packIncluded = new Set();
    renderPackCandidates();
    refreshPackPreview();
    setPackStatus('');
  }

  async function runPack() {
    const q = packQuery ? packQuery.value.trim() : '';
    const instruction = packPrompt ? packPrompt.value.trim() : '';
    // Stage 3 free win: when there is no keyword query, fall back to the
    // instruction as the semantic query so meaning-based retrieval still runs.
    const semanticQuery = q || instruction;
    if (!q && !instruction) { setPackStatus('Type a query first', 'error'); return; }

    const token = ++packSeq;
    setPackStatus('Searching…');

    let res = null;
    try {
      res = await api.buildContextPack({
        query: q,
        semanticQuery,
        budgetBytes: packBudget,
        expand: {
          references: packExpand.references,
          imports: packExpand.imports,
          semantic: Boolean(packSemantic && packSemantic.checked),
        },
      });
    } catch (err) {
      if (token === packSeq) setPackStatus('Pack build failed: ' + (err.message || 'unknown'), 'error');
      return;
    }
    if (token !== packSeq) return; // stale response

    if (!res || !res.ok) {
      setPackStatus((res && res.error) || 'Pack build failed', 'error');
      return;
    }

    // Each search replaces the previous pack: the query defines the pack's
    // scope, so a second search starts fresh instead of stacking unrelated
    // context (which would also blow past the per-search budget).
    packItemsById = new Map();
    packIncluded = new Set();

    const returned = res.items || [];
    for (const it of returned) {
      packItemsById.set(it.id, it);
      if (it.included) packIncluded.add(it.id);
    }

    renderPackCandidates();
    await refreshPackPreview();

    const added = returned.filter((it) => it.included).length;
    setPackStatus(
      `${returned.length} candidate${returned.length === 1 ? '' : 's'} · ${added} included` +
      (res.semantic && res.semantic.used ? ' · semantic' : '') +
      (res.truncated ? ' · truncated' : '') +
      (res.note ? ` · ${res.note}` : '')
    );
  }

  async function setPackBudget(bytes, { persist = true, rerun = true } = {}) {
    const b = Number(bytes);
    if (!Number.isFinite(b) || b <= 0) return;
    packBudget = Math.round(b);
    renderPackBudgetUI();
    if (persist) {
      try { await api.setPackBudget(packBudget); } catch {}
    }
    if (rerun && packOverlayOpen) await runPack();
  }

  async function openPackOverlay(query) {
    if (!packOverlay) return;
    if (editOverlayOpen) {
      await closeEditOverlay();
      if (editOverlayOpen) return;   // discard declined
    }
    await closeSources();

    packOverlayOpen = true;
    packOverlay.classList.remove('hidden');
    await api.setChatVisible(false);

    // Start each modal session with an empty pack.
    packItemsById = new Map();
    packIncluded = new Set();

    try { packBudget = await api.getPackBudget(); } catch {}
    renderPackBudgetUI();

    if (packRefine) {
      try { packRefine.checked = await api.getRefinePrompts(); } catch {}
    }

    if (packQuery) packQuery.value = query != null ? String(query) : '';
    try {
      const savedPrompt = await api.getPackPrompt();
      if (packPrompt) packPrompt.value = savedPrompt || '';
      await packPromptLibrary.reload({ matchText: savedPrompt || '' });
    } catch {
      if (packPrompt) packPrompt.value = '';
    }
    setPackStatus('');
    await refreshSemanticBanner();

    if (packQuery && packQuery.value.trim()) {
      await runPack();
    } else {
      renderPackCandidates();
      await refreshPackPreview();
      setTimeout(() => { if (packQuery) packQuery.focus(); }, 0);
    }
  }

  async function closePackOverlay() {
    if (!packOverlay || !packOverlayOpen) return;
    if (packPromptLibrary && !packPromptLibrary.confirmDiscard()) return;
    if (packPromptLibrary) packPromptLibrary.closeName();
    packOverlayOpen = false;
    packOverlay.classList.add('hidden');
    await api.setChatVisible(true);
  }

  if (packBtn) packBtn.addEventListener('click', () => openPackOverlay(''));
  if (closePackOverlayBtn) closePackOverlayBtn.addEventListener('click', closePackOverlay);
  if (packOverlay) {
    packOverlay.addEventListener('click', (e) => {
      if (e.target === packOverlay) closePackOverlay();
    });
  }
  if (packBuildBtn) packBuildBtn.addEventListener('click', runPack);
  if (packQuery) {
    packQuery.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runPack(); }
    });
  }
  if (packPrompt) {
    packPrompt.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (packInsertBtn) packInsertBtn.click();
      }
    });
  }
  if (searchPackBtn) {
    searchPackBtn.addEventListener('click', () =>
      openPackOverlay(searchInput ? searchInput.value.trim() : '')
    );
  }
  if (packClearBtn) packClearBtn.addEventListener('click', clearPack);
  if (packExpandRefs) {
    packExpandRefs.addEventListener('change', () => {
      packExpand.references = packExpandRefs.checked;
    });
  }
  if (packExpandImports) {
    packExpandImports.addEventListener('change', () => {
      packExpand.imports = packExpandImports.checked;
    });
  }
  if (packRefine) {
    packRefine.addEventListener('change', () => {
      api.setRefinePrompts(packRefine.checked).catch(() => {});
    });
  }
  if (packSemantic) {
    packSemantic.addEventListener('change', async () => {
      if (packSemantic.checked) {
        await enableSemantic();
        if (packQuery && packQuery.value.trim()) runPack();
      } else {
        semanticEnabled = false;
        semanticBannerDismissed = false;
        try { await api.setSemanticEnabled(false); } catch {}
        await refreshSemanticBanner();
      }
    });
  }
  if (semanticEnableBtn) {
    semanticEnableBtn.addEventListener('click', async () => {
      semanticBannerDismissed = false;
      await enableSemantic();
    });
  }
  if (semanticLaterBtn) {
    semanticLaterBtn.addEventListener('click', () => {
      semanticBannerDismissed = true;
      if (semanticBanner) semanticBanner.classList.add('hidden');
    });
  }
  if (semanticCancelBtn) {
    semanticCancelBtn.addEventListener('click', async () => {
      try { await api.cancelSemanticIndex(); } catch {}
      semanticIndexing = false;
      renderSemanticBanner({ enabled: true, ready: false, indexing: false });
    });
  }
  if (typeof api.onSemanticStatus === 'function') {
    api.onSemanticStatus((status) => {
      semanticEnabled = Boolean(status && status.enabled);
      if (packSemantic) packSemantic.checked = semanticEnabled;
      renderSemanticBanner(status);
    });
  }
  document.querySelectorAll('.pack-preset').forEach((b) => {
    b.addEventListener('click', () => setPackBudget(Number(b.dataset.bytes)));
  });
  if (packBudgetSlider) {
    packBudgetSlider.addEventListener('input', () => {
      const kb = Number(packBudgetSlider.value);
      if (packBudgetValue) packBudgetValue.textContent = `${kb} KB`;
    });
    packBudgetSlider.addEventListener('change', () => {
      setPackBudget(Number(packBudgetSlider.value) * 1024);
    });
  }
  if (packCopyBtn) {
    packCopyBtn.addEventListener('click', async () => {
      const text = await refinedPackMessage();
      if (!text) { setPackStatus('Nothing to copy', 'error'); return; }
      navigator.clipboard.writeText(text).catch(() => {});
      const prev = packCopyBtn.textContent;
      packCopyBtn.textContent = 'Copied';
      setTimeout(() => { packCopyBtn.textContent = prev; }, 900);
    });
  }
  // Shared by both "Send to Edit" buttons; `mode` selects whole files vs the
  // packed declaration snippets only.
  async function sendPackToEdit(mode) {
    const items = includedPackItems();
    if (items.length === 0) { setPackStatus('Nothing in pack', 'error'); return; }

    const instruction = packPrompt ? packPrompt.value.trim() : '';
    const payload = mode === 'snippets'
      ? { mode: 'snippets', items, instruction }
      : { mode: 'files', items: items.map((it) => ({ path: it.path })), instruction };
    const res = await api.packToEdit(payload);
    if (!res || !res.ok) {
      setPackStatus((res && res.error) || 'Send to Edit failed', 'error');
      return;
    }
    const what = mode === 'snippets'
      ? `${res.fileCount} file(s) as snippets`
      : `${res.fileCount} file(s)`;
    setPackStatus(`Sent ${what} to Edit`, 'ok');
    await closePackOverlay();
    await openEditOverlay();
    setEditResult(
      mode === 'snippets'
        ? `${res.fileCount} file(s) of snippets — mention /edit-prompt in chat`
        : `${res.fileCount} file(s) tagged — mention /edit-prompt in chat`,
      'ok'
    );
  }

  if (packEditBtn) {
    packEditBtn.addEventListener('click', () => sendPackToEdit('files'));
  }
  if (packSnippetsBtn) {
    packSnippetsBtn.addEventListener('click', () => sendPackToEdit('snippets'));
  }
  if (packInsertBtn) {
    packInsertBtn.addEventListener('click', async () => {
      const text = await refinedPackMessage();
      const items = includedPackItems();
      if (!text) {
        setPackStatus('Nothing to insert', 'error');
        return;
      }

      // Refuse to send code that changed on disk since the pack was built.
      if (items.length > 0) {
        let stale = null;
        try {
          stale = await api.checkPackStale({
            items: items.map((it) => ({ id: it.id, path: it.path, mtimeMs: it.mtimeMs })),
          });
        } catch {}
        const changed =
          ((stale && stale.stale && stale.stale.length) || 0) +
          ((stale && stale.missing && stale.missing.length) || 0);
        if (changed > 0) {
          setPackStatus(`${changed} file(s) changed since build — Clear or rebuild first`, 'error');
          return;
        }
      }

      const res = await api.insertIntoChat(text);
      if (res && res.ok) setPackStatus('Inserted into chat', 'ok');
      else setPackStatus((res && res.error) || 'Insert failed', 'error');
    });
  }

  // Escape closes the sources modal / open side panel; Ctrl/Cmd+Shift+F toggles Search.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (packOverlayOpen) closePackOverlay();
      else if (editOverlayOpen) closeEditOverlay();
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
    await refreshSemanticBanner();
  })();
})();