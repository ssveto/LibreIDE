(() => {
  const api = window.api;

  // ---------- Refs ----------
  const homeBtn = document.getElementById('homeBtn');
  const newTabBtn = document.getElementById('newTabBtn');
  const tabStrip = document.getElementById('tabStrip');
  const tabHistoryBtn = document.getElementById('tabHistoryBtn');
  const tabHistoryMenu = document.getElementById('tabHistoryMenu');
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

  // ---------- Tab strip / Home state ----------
  let tabsState = [];
  let tabHistoryItems = [];
  let activeTabId = null;
  let activeTabKind = null;
  let homeVisible = false;

  // ---------- Home page refs ----------
  const homePage = document.getElementById('homePage');
  const homePackQuery = document.getElementById('homePackQuery');
  const homePackSearchBtn = document.getElementById('homePackSearchBtn');
  const homePackSummary = document.getElementById('homePackSummary');
  const homePackCandidates = document.getElementById('homePackCandidates');
  const homePackPreview = document.getElementById('homePackPreview');
  const homePackPreviewModes = document.getElementById('homePackPreviewModes');
  const homePackRefs = document.getElementById('homePackRefs');
  const homePackImports = document.getElementById('homePackImports');
  const homePackSemantic = document.getElementById('homePackSemantic');
  const homePackRefine = document.getElementById('homePackRefine');
  const homeBudgetSlider = document.getElementById('homeBudgetSlider');
  const homeBudgetValue = document.getElementById('homeBudgetValue');
  const homeMeterFill = document.getElementById('homeMeterFill');
  const homePrompt = document.getElementById('homePrompt');
  const homeModel = document.getElementById('homeModel');
  const homeRouteReason = document.getElementById('homeRouteReason');
  const homePromptSelect = document.getElementById('homePromptSelect');
  const homeStatus = document.getElementById('homeStatus');
  const homeSubmitBtn = document.getElementById('homeSubmitBtn');
  let homePackItemsById = new Map();
  let homePackIncluded = new Set();
  let homePackText = '';
  let homePackViewMode = 'rendered';   // 'rendered' | 'raw'
  // Staleness tokens: pack builds and preview formats are async; the latest
  // invocation wins, and earlier in-flight results must not clobber new state.
  let homePackSeq = 0;       // runHomePack (buildContextPack)
  let homePackPreviewSeq = 0; // refreshHomePackText (formatContextPack)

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
  const editWatchResponses = document.getElementById('editWatchResponses');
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
  const editPreviewMerge  = document.getElementById('editPreviewMerge');
  const editPreviewNotice = document.getElementById('editPreviewNotice');
  const editPreviewCancelBtn = document.getElementById('editPreviewCancelBtn');
  let editOverlayOpen = false;
  let editPreviewValid = false;
  // Live CodeMirror merge views + their preview entries, plus the overrides to
  // send when the reviewer hand-edits a proposed document.
  let editMergeViews = [];

  // ---------- Code editor refs ----------
  const editorBtn      = document.getElementById('editorBtn');
  const terminalBtn    = document.getElementById('terminalBtn');
  const editorPanel    = document.getElementById('editorPanel');
  const editorFileName = document.getElementById('editorFileName');
  const editorDirty    = document.getElementById('editorDirty');
  const editorSaveBtn  = document.getElementById('editorSaveBtn');
  const editorSearchBtn = document.getElementById('editorSearchBtn');
  const editorPopoutBtn = document.getElementById('editorPopoutBtn');
  const closeEditorBtn = document.getElementById('closeEditorBtn');
  const editorStatus   = document.getElementById('editorStatus');
  const editorContainer = document.getElementById('editor-container');
  let editorView = null;
  let editorPath = null;
  let editorDirtyFlag = false;
  let editorDetached = false;
  // Buffer pushed to the popout at capture time; lets the ack handler detect
  // (and reconcile) edits typed while the popout window was mounting.
  let popoutSentState = null;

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
  const packPreviewModes    = document.getElementById('packPreviewModes');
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
  let packRawText = '';                // exact payload Copy/Insert/Send use
  let packViewMode = 'rendered';       // 'rendered' | 'raw'

  // ---------- Service dropdown + browser-style tab strip ----------

  const serviceSelect = document.getElementById('serviceSelect');
  const serviceOrder = [
    'deepseek', 'gemini', 'glm', 'kimi', 'claude', 'chatgpt',
    'qwen', 'mistral', 'minimax',
  ];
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

  async function refreshTabs() {
    try {
      const res = await api.listTabs();
      tabsState = (res && res.tabs) || [];
    } catch {
      tabsState = [];
    }
    renderTabStrip();
    syncHomeVisibility();
  }

  function shortTabLabel(text, max = 22) {
    const s = String(text || '').trim();
    return s.length <= max ? s : s.slice(0, max - 1) + '…';
  }

  function renderTabStrip() {
    if (!tabStrip) return;
    tabStrip.replaceChildren();
    for (const tab of tabsState) {
      const el = document.createElement('div');
      el.className = 'tab' + (tab.active ? ' active' : '');
      el.dataset.tabId = tab.id;

      const dot = document.createElement('span');
      dot.className = 'tab-dot tab-dot-' + (tab.kind === 'home' ? 'home' : (tab.service || 'chat'));
      dot.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.className = 'tab-label';
      const full = tab.title || (tab.kind === 'home' ? 'Home' : SERVICE_LABELS[tab.service] || tab.service || 'Chat');
      label.textContent = shortTabLabel(full);
      label.title = full;

      const close = document.createElement('button');
      close.className = 'tab-close';
      close.type = 'button';
      close.title = 'Close tab';
      close.textContent = '×';
      close.addEventListener('click', async (e) => {
        e.stopPropagation();
        await api.closeTab(tab.id);
        await refreshTabs();
      });

      el.addEventListener('click', async () => {
        if (tab.active) return;
        await api.activateTab(tab.id);
        await refreshTabs();
      });

      el.appendChild(dot);
      el.appendChild(label);
      el.appendChild(close);
      tabStrip.appendChild(el);
    }
    const active = tabStrip.querySelector('.tab.active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function renderTabHistoryMenu() {
    if (!tabHistoryMenu) return;
    tabHistoryMenu.replaceChildren();
    if (tabHistoryItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tab-history-empty';
      empty.textContent = 'No recent tabs yet';
      tabHistoryMenu.appendChild(empty);
      return;
    }
    for (const item of tabHistoryItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tab-history-item';
      btn.textContent = item.label || item.url;
      btn.title = item.url;
      btn.addEventListener('click', async () => {
        hideTabHistory();
        await api.openConversation({ service: item.service, url: item.url });
        await refreshTabs();
      });
      tabHistoryMenu.appendChild(btn);
    }
  }

  async function refreshTabHistory() {
    try {
      const res = await api.getTabHistory();
      tabHistoryItems = (res && res.items) || [];
    } catch {
      tabHistoryItems = [];
    }
    renderTabHistoryMenu();
  }

  function hideTabHistory() {
    if (tabHistoryMenu) tabHistoryMenu.classList.add('hidden');
  }

  // Show the Home composer only while the active tab is a Home tab; chat tabs
  // are real WebContentsViews layered above this renderer.
  function syncHomeVisibility() {
    const active = tabsState.find((t) => t.active);
    const prevActiveId = activeTabId;
    activeTabId = active ? active.id : null;
    activeTabKind = active ? active.kind : null;
    // Only mirror the active service into the dropdown when the active tab
    // actually changes — never on a late title update, which would clobber a
    // selection the user is making.
    if (
      activeTabId !== prevActiveId &&
      serviceSelect && active && active.kind === 'chat' && active.service
    ) {
      serviceSelect.value = active.service;
    }
    const shouldShow = activeTabKind === 'home';
    if (shouldShow === homeVisible) return;
    homeVisible = shouldShow;
    if (homePage) homePage.classList.toggle('hidden', !shouldShow);
    if (shouldShow) {
      refreshHomePrompts();
      loadPackBudget();
      setTimeout(() => {
        if (homePrompt) homePrompt.focus();
        growHomePrompt();
      }, 0);
    }
  }

  async function loadPackBudget() {
    try { packBudget = await api.getPackBudget(); } catch {}
    renderPackBudgetUI();
  }

  async function openHome() {
    await api.openHome();
    await refreshTabs();
  }

  async function openServiceTab(service) {
    if (!service) return;
    await api.createTab(service);
    await refreshTabs();
  }

  if (homeBtn) homeBtn.addEventListener('click', openHome);

  if (serviceSelect) {
    for (const service of serviceOrder) {
      const opt = document.createElement('option');
      opt.value = service;
      opt.textContent = SERVICE_LABELS[service] || service;
      serviceSelect.appendChild(opt);
    }
    serviceSelect.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        openServiceTab(serviceSelect.value);
      }
    });
  }

  if (newTabBtn) {
    newTabBtn.addEventListener('click', () => {
      openServiceTab(serviceSelect ? serviceSelect.value : 'deepseek');
    });
  }

  if (tabHistoryBtn) {
    tabHistoryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!tabHistoryMenu) return;
      const willShow = tabHistoryMenu.classList.contains('hidden');
      tabHistoryMenu.classList.toggle('hidden');
      if (willShow) refreshTabHistory();
    });
  }
  document.addEventListener('click', (e) => {
    if (tabHistoryMenu && !tabHistoryMenu.classList.contains('hidden') &&
        e.target !== tabHistoryBtn && !tabHistoryMenu.contains(e.target)) {
      hideTabHistory();
    }
  });

  if (api.onTabsUpdated) {
    api.onTabsUpdated((payload) => {
      tabsState = (payload && payload.tabs) || [];
      renderTabStrip();
      syncHomeVisibility();
    });
  }
  if (api.onTabHistoryUpdated) {
    api.onTabHistoryUpdated((payload) => {
      tabHistoryItems = (payload && payload.items) || [];
      renderTabHistoryMenu();
    });
  }

  // ---------- Home composer (context pack + prompt + model chooser) ----------

  function setHomeStatus(message, kind = '') {
    if (!homeStatus) return;
    homeStatus.textContent = message || '';
    homeStatus.className = 'home-status' + (kind ? ' ' + kind : '');
  }

  // Auto-grow the Home prompt like web chat UIs: grow with content up to a cap,
  // then scroll. Height must be reset first so it can shrink again.
  function growHomePrompt() {
    if (!homePrompt) return;
    homePrompt.style.height = 'auto';
    homePrompt.style.height = Math.min(homePrompt.scrollHeight, 160) + 'px';
  }

  function initHomeModelOptions() {
    if (!homeModel) return;
    homeModel.replaceChildren();
    const auto = document.createElement('option');
    auto.value = 'auto';
    auto.textContent = 'Auto — route for me';
    homeModel.appendChild(auto);
    for (const service of serviceOrder) {
      const opt = document.createElement('option');
      opt.value = service;
      opt.textContent = SERVICE_LABELS[service] || service;
      homeModel.appendChild(opt);
    }
    homeModel.value = 'auto';
  }

  async function updateHomeRouteReason() {
    if (!homeRouteReason) return;
    if (!homeModel || homeModel.value !== 'auto') {
      homeRouteReason.textContent = '';
      return;
    }
    const prompt = homePrompt ? homePrompt.value.trim() : '';
    try {
      const res = await api.routePrompt({ prompt });
      if (res && res.ok) {
        homeRouteReason.textContent =
          `→ ${SERVICE_LABELS[res.service] || res.service} · ${res.reason}`;
      }
    } catch {}
  }

  function homePackList() {
    return Array.from(homePackItemsById.values()).sort(
      (a, b) => a.relPath.localeCompare(b.relPath) || a.startLine - b.startLine
    );
  }

  // Context supplied to the unified list for the Home composer. Home keeps the
  // lighter action set (no whole-file/remove); it is a quick, ephemeral picker.
  function homePackListContext() {
    return {
      included: (id) => homePackIncluded.has(id),
      setIncluded: (id, on) => {
        if (on) homePackIncluded.add(id);
        else homePackIncluded.delete(id);
      },
      onSelectionChange: () => { refreshHomePackText(); },
      onOpenFile: (group) => openPackFileInEditor(group),
      onOpenItem: (it) => openPackItemInEditor(it),
    };
  }

  function renderHomePackCandidates() {
    if (!homePackCandidates) return;
    renderPackList(homePackCandidates, homePackList(), homePackListContext());
    paintHomePackMode();
  }

  function paintHomePackMode() {
    const raw = homePackViewMode === 'raw';
    if (homePackPreview) {
      homePackPreview.textContent = homePackText;
      homePackPreview.classList.toggle('hidden', !raw);
    }
    if (homePackCandidates) homePackCandidates.classList.toggle('hidden', raw);
  }

  function updateHomePackMeter() {
    if (!homeMeterFill) return;
    const used = Array.from(homePackItemsById.values())
      .filter((it) => homePackIncluded.has(it.id))
      .reduce((n, it) => n + (Number(it.bytes) || 0), 0);
    const pct = packBudget > 0 ? Math.min(100, (used / packBudget) * 100) : 0;
    homeMeterFill.style.width = pct + '%';
    homeMeterFill.classList.toggle('over', used > packBudget);
  }

  async function refreshHomePackText() {
    const items = Array.from(homePackItemsById.values()).filter((it) => homePackIncluded.has(it.id));
    const token = ++homePackPreviewSeq;
    let bytes = 0;
    try {
      const res = await api.formatContextPack({
        query: homePackQuery ? homePackQuery.value.trim() : '',
        items,
      });
      // A newer run/toggle has happened while formatting was in flight; drop
      // this response so `homePackText` (Copy / Insert payloads) stays current.
      if (token !== homePackPreviewSeq) return;
      homePackText = (res && res.text) || '';
      bytes = (res && res.bytes) || 0;
    } catch {
      if (token !== homePackPreviewSeq) return;
      homePackText = '';
    }
    paintHomePackMode();
    updateHomePackMeter();
    if (homePackSummary) {
      homePackSummary.textContent = items.length
        ? `${items.length} item${items.length === 1 ? '' : 's'} included · ${formatBytes(bytes)} of ${formatBytes(packBudget)}`
        : '';
    }
  }

  async function runHomePack() {
    const q = homePackQuery ? homePackQuery.value.trim() : '';
    const prompt = homePrompt ? homePrompt.value.trim() : '';
    if (!q && !prompt) {
      setHomeStatus('Type a query first', 'error');
      return;
    }
    setHomeStatus('Searching…');
    const token = ++homePackSeq;
    let res = null;
    try {
      res = await api.buildContextPack({
        query: q,
        semanticQuery: q || prompt,
        budgetBytes: packBudget,
        expand: {
          references: homePackRefs ? homePackRefs.checked : true,
          imports: homePackImports ? homePackImports.checked : true,
          semantic: homePackSemantic ? homePackSemantic.checked : false,
        },
      });
    } catch (err) {
      if (token === homePackSeq) {
        setHomeStatus('Pack build failed: ' + (err.message || 'unknown'), 'error');
      }
      return;
    }
    // A newer run has superseded this one; do not repaint stale candidates.
    if (token !== homePackSeq) return;
    if (!res || !res.ok) {
      setHomeStatus((res && res.error) || 'Pack build failed', 'error');
      return;
    }
    homePackItemsById = new Map();
    homePackIncluded = new Set();
    for (const it of res.items || []) {
      homePackItemsById.set(it.id, it);
      if (it.included) homePackIncluded.add(it.id);
    }
    renderHomePackCandidates();
    await refreshHomePackText();
    if (token !== homePackSeq) return; // superseded while the preview formatted
    const added = (res.items || []).filter((it) => homePackIncluded.has(it.id)).length;
    setHomeStatus(`${(res.items || []).length} candidate(s) · ${added} included`);
  }

  async function refreshHomePrompts() {
    if (!homePromptSelect) return;
    let general = [];
    let pack = [];
    try {
      const [g, p] = await Promise.all([
        api.listPrompts('general'),
        api.listPrompts('pack'),
      ]);
      general = (g && g.prompts) || [];
      pack = (p && p.prompts) || [];
    } catch {}
    homePromptSelect.replaceChildren();
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = 'Prompt presets…';
    homePromptSelect.appendChild(ph);
    const addGroup = (label, prompts) => {
      if (!prompts.length) return;
      const group = document.createElement('optgroup');
      group.label = label;
      for (const p of prompts) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name;
        opt.dataset.text = p.text || '';
        group.appendChild(opt);
      }
      homePromptSelect.appendChild(group);
    };
    addGroup('General', general);
    addGroup('Context pack', pack);
    homePromptSelect.selectedIndex = 0;
  }

  async function submitHome() {
    const prompt = homePrompt ? homePrompt.value.trim() : '';
    const packText = homePackText.trim();
    if (!prompt && !packText) {
      setHomeStatus('Type a prompt first', 'error');
      return;
    }
    const service = homeModel ? homeModel.value : 'auto';
    setHomeStatus('Opening…');
    if (homeSubmitBtn) homeSubmitBtn.disabled = true;
    try {
      const res = await api.submitPrompt({ service, prompt, packText });
      if (!res || !res.ok) {
        setHomeStatus((res && res.error) || 'Send failed', 'error');
        return;
      }
      const label = SERVICE_LABELS[res.service] || res.service;
      const why = res.reason ? ` (${res.reason})` : '';
      // Keep the draft so it can be sent to another model without retyping.
      setHomeStatus(`Sent to ${label}${why} — pick another model to send again`);
      await refreshTabs();
    } catch (err) {
      setHomeStatus('Send failed: ' + (err.message || 'unknown'), 'error');
    } finally {
      if (homeSubmitBtn) homeSubmitBtn.disabled = false;
    }
  }

  if (homeSubmitBtn) homeSubmitBtn.addEventListener('click', submitHome);
  if (homePackSearchBtn) homePackSearchBtn.addEventListener('click', runHomePack);
  if (homePackQuery) {
    homePackQuery.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runHomePack(); }
    });
  }
  if (homePackSemantic) {
    homePackSemantic.addEventListener('change', async () => {
      if (homePackSemantic.checked) {
        setHomeStatus('Enabling semantic search…');
        const ok = await enableSemantic();
        if (homePackQuery && homePackQuery.value.trim()) {
          await runHomePack();
        } else {
          setHomeStatus(ok ? 'Semantic search ready' : 'Semantic search unavailable', ok ? '' : 'error');
        }
      } else {
        semanticEnabled = false;
        semanticBannerDismissed = false;
        try { await api.setSemanticEnabled(false); } catch {}
        await refreshSemanticBanner();
        setHomeStatus('');
      }
    });
  }
  if (homePrompt) {
    homePrompt.addEventListener('input', () => {
      updateHomeRouteReason();
      growHomePrompt();
    });
    homePrompt.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        submitHome();
      }
    });
  }
  if (homeModel) homeModel.addEventListener('change', updateHomeRouteReason);
  if (homePromptSelect) {
    homePromptSelect.addEventListener('change', () => {
      const opt = homePromptSelect.selectedOptions[0];
      const text = opt && opt.dataset ? opt.dataset.text : '';
      if (text && homePrompt) {
        homePrompt.value = text;
        homePrompt.focus();
        growHomePrompt();
        updateHomeRouteReason();
      }
      homePromptSelect.selectedIndex = 0;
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
    clearResponseNotice();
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
      if (editWatchResponses) editWatchResponses.checked = Boolean(await api.getWatchResponses());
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

  // ---------- Response watcher notice ----------
  function clearResponseNotice() {
    if (editPanelBtn) editPanelBtn.classList.remove('has-notice');
  }

  if (editWatchResponses) {
    editWatchResponses.addEventListener('change', async () => {
      try {
        await api.setWatchResponses(editWatchResponses.checked);
      } catch {}
    });
  }

  if (api.onChatResponseDetected) {
    api.onChatResponseDetected(() => {
      if (editPanelBtn) editPanelBtn.classList.add('has-notice');
      if (editOverlayOpen) {
        setEditResult('A reply just finished — click “Pull from chat” to review it.', '');
      }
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
        clearResponseNotice();
        setEditResult(res.ok ? 'Pulled from chat' : 'Pulled from chat (no blocks parsed yet)', res.ok ? 'ok' : '');
      } else {
        setEditResult((res && res.error) || 'Nothing found in chat', 'error');
      }
    });
  }

  function destroyMergeViews() {
    for (const entry of editMergeViews) {
      if (window.LibreIDEEditor && window.LibreIDEEditor.destroyMergeView) {
        window.LibreIDEEditor.destroyMergeView(entry.view);
      }
    }
    editMergeViews = [];
    if (editPreviewMerge) {
      editPreviewMerge.replaceChildren();
      editPreviewMerge.classList.add('hidden');
    }
  }

  function resetPreview() {
    editPreviewValid = false;
    destroyMergeViews();
    if (editPreviewWrap) editPreviewWrap.classList.add('hidden');
    if (editPreviewDiff) {
      editPreviewDiff.textContent = '';
      editPreviewDiff.classList.remove('hidden');
    }
    if (editPreviewNotice) {
      editPreviewNotice.textContent = '';
      editPreviewNotice.classList.add('hidden');
    }
    if (editPreviewSummary) editPreviewSummary.textContent = '';
    if (editApplyBtn) editApplyBtn.disabled = true;
  }

  function renderEditPreview(preview) {
    if (!editPreviewWrap || !editPreviewDiff) return;
    editPreviewWrap.classList.remove('hidden');
    destroyMergeViews();

    const valid = preview.valid || 0;
    const invalid = preview.invalid || 0;
    if (editPreviewSummary) {
      editPreviewSummary.textContent =
        `${valid} ready` + (invalid ? `, ${invalid} with problems` : '') +
        (preview.total ? ` (${preview.total} block${preview.total === 1 ? '' : 's'})` : '');
    }

    // Text diff stays populated as the fallback (and for invalid blocks) even
    // when merge views are shown, so the summary is always readable.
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

    const editorApi = window.LibreIDEEditor;
    const mergeables = (preview.previews || []).filter(
      (p) => p.ok && typeof p.original === 'string' && typeof p.updated === 'string'
    );
    const disabledCount = (preview.previews || []).filter((p) => p.mergeDisabled).length;

    if (mergeables.length > 0 && editorApi && editorApi.createMergeView && editPreviewMerge) {
      editPreviewMerge.replaceChildren();
      editPreviewMerge.classList.remove('hidden');
      editPreviewDiff.classList.add('hidden');
      for (const p of mergeables) {
        const host = document.createElement('div');
        host.className = 'merge-host';
        const label = document.createElement('div');
        label.className = 'merge-label';
        label.textContent = `${p.action || 'replace'} ${p.file}`;
        host.appendChild(label);
        const mount = document.createElement('div');
        host.appendChild(mount);
        editPreviewMerge.appendChild(host);
        try {
          const view = editorApi.createMergeView(mount, p.original, p.updated, { fileName: p.file });
          editMergeViews.push({ preview: p, view });
        } catch (err) {
          // A merge failure must not hide the text diff.
          host.remove();
        }
      }
      if (editMergeViews.length === 0) {
        editPreviewMerge.classList.add('hidden');
        editPreviewDiff.classList.remove('hidden');
      }
    } else {
      editPreviewDiff.classList.remove('hidden');
    }

    if (editPreviewNotice) {
      if (disabledCount > 0) {
        editPreviewNotice.textContent =
          `Interactive merge disabled for ${disabledCount} file` +
          `${disabledCount === 1 ? '' : 's'} larger than 256 KB — showing the text diff.`;
        editPreviewNotice.classList.remove('hidden');
      } else {
        editPreviewNotice.textContent = '';
        editPreviewNotice.classList.add('hidden');
      }
    }

    editPreviewValid = valid > 0;
    if (editApplyBtn) editApplyBtn.disabled = !editPreviewValid;
  }

  // Collect hand-edited proposed documents. Only files whose merge doc differs
  // from the model's proposal are sent as overrides, so untouched edits still
  // use the exact validated SEARCH/REPLACE ops (including delete-file).
  function collectOverrides() {
    const overrides = {};
    const editorApi = window.LibreIDEEditor;
    if (!editorApi || !editorApi.getMergeDoc) return overrides;
    for (const entry of editMergeViews) {
      const doc = editorApi.getMergeDoc(entry.view);
      const abs = entry.preview && entry.preview.absPath;
      if (typeof doc === 'string' && abs && doc !== entry.preview.updated) {
        overrides[abs] = doc;
      }
    }
    return overrides;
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
      const res = await api.applyEditsFromText({ raw, overrides: collectOverrides() });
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
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.highlightLines === 'function') {
      try {
        const runs = window.LibreIDEEditor.highlightLines(text, langId);
        if (Array.isArray(runs) && runs.length === lines.length) return { lines, runs };
      } catch {}
    }
    return { lines, runs: lines.map((t) => [{ text: t, cls: null }]) };
  }

  // Append syntax-highlighted, line-numbered code rows to `container`. Shared by
  // the search snippets and the context-pack preview. `startLine` is the file
  // line number of the first line; `matchLine` (optional) flags one row.
  function appendCodeRows(container, text, langId, opts = {}) {
    const startLine = opts.startLine || 1;
    const regex = opts.regex || null;
    const matchLine = opts.matchLine || 0;
    const showLineNumbers = opts.lineNumbers !== false;
    const hl = highlightOrPlain(text, langId);
    for (let i = 0; i < hl.lines.length; i++) {
      const fileLine = startLine + i;
      const row = document.createElement('div');
      row.className = 'snippet-line' + (fileLine === matchLine ? ' match-line' : '');
      const ln = document.createElement('span');
      ln.className = 'snippet-ln';
      if (showLineNumbers) ln.textContent = String(fileLine);
      const src = document.createElement('span');
      src.className = 'snippet-src';
      appendRuns(src, hl.lines[i], hl.runs[i], findMatches(hl.lines[i], regex));
      row.appendChild(ln);
      row.appendChild(src);
      container.appendChild(row);
    }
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
      appendCodeRows(imp, sn.imports, langId, { lineNumbers: false });
      wrap.appendChild(imp);
    }

    const body = String((sn && sn.body) || hit.text || '');
    const startLine = (sn && sn.startLine) || hit.line || 1;
    appendCodeRows(wrap, body, langId, { startLine, regex, matchLine: hit.line });

    return wrap;
  }

  // A filename match with no content hits: a compact, openable row shown above
  // the content results so searching "index.html" surfaces the file itself.
  function renderFileMatchRow(f) {
    const li = document.createElement('li');
    li.className = 'result-file result-file-match';

    const header = document.createElement('div');
    header.className = 'result-file-header openable';
    header.title = 'Open in code editor';
    header.addEventListener('click', () => openFileInEditor(f.path));

    const nameEl = document.createElement('span');
    nameEl.className = 'result-file-name';
    nameEl.textContent = f.relPath || f.path;
    nameEl.title = f.path;

    const badge = document.createElement('span');
    badge.className = 'result-name-badge';
    badge.textContent = 'name';

    const openBtn = document.createElement('button');
    openBtn.className = 'copy-btn';
    openBtn.textContent = '⌨';
    openBtn.title = 'Open in code editor';
    openBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFileInEditor(f.path);
    });

    header.appendChild(nameEl);
    header.appendChild(badge);
    header.appendChild(openBtn);
    header.appendChild(makeCopyButton('⧉', 'Copy file path', () => f.path));
    li.appendChild(header);
    return li;
  }

  // Line to jump to when a whole search-result file is opened: its first hit.
  function firstHitLine(hits) {
    const h = hits && hits[0];
    if (!h) return 1;
    return h.line || (h.snippet && h.snippet.startLine) || 1;
  }

  function renderSearchResults(res, fileMatches = []) {
    if (!searchResults) return;
    searchResults.replaceChildren();

    const results = (res && res.results) || [];
    const nameMatches = Array.isArray(fileMatches) ? fileMatches : [];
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

    if (results.length === 0 && nameMatches.length === 0) {
      renderEmpty((res && res.error) ? res.error : 'No matches');
      return;
    }

    // Filename matches first: the file itself, not just its contents.
    for (const f of nameMatches) searchResults.appendChild(renderFileMatchRow(f));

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
      fileHeader.addEventListener('click', () => openFileInEditor(filePath, firstHitLine(hits)));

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
        openFileInEditor(filePath, firstHitLine(hits));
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

        const hitOpenBtn = document.createElement('button');
        hitOpenBtn.type = 'button';
        hitOpenBtn.className = 'result-open';
        hitOpenBtn.textContent = '⌨';
        hitOpenBtn.title = 'Open in code editor at this line';
        hitOpenBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openFileInEditor(filePath, hit.line || firstHitLine(hits));
        });

        summary.appendChild(lineEl);
        summary.appendChild(textEl);
        summary.appendChild(hitOpenBtn);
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

    // Name search runs alongside the content search so a query like "index.html"
    // surfaces the file even when the string never appears inside a file.
    const fileHitsPromise = (typeof api.searchFiles === 'function')
      ? api.searchFiles(query).catch(() => [])
      : Promise.resolve([]);

    try {
      const res = await api.searchContents(opts);
      const fileHits = await fileHitsPromise;
      if (token !== searchToken) return; // stale

      if (!res || !res.ok) {
        if (searchStatus) searchStatus.textContent = (res && res.error) || 'Search failed';
        renderSearchResults({ results: [], command: res && res.command }, fileHits);
        return;
      }

      renderSearchResults(res, fileHits);

      const results = res.results || [];
      const n = results.length;
      const fileCount = new Set(results.map((r) => r.path)).size;
      const nameN = Array.isArray(fileHits) ? fileHits.length : 0;
      if (searchStatus) {
        searchStatus.textContent =
          `${n} match${n === 1 ? '' : 'es'} in ${fileCount} file${fileCount === 1 ? '' : 's'}` +
          (nameN ? ` · ${nameN} file name${nameN === 1 ? '' : 's'}` : '') +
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
  let packPreviewSeq = 0;  // refreshPackPreview (formatContextPack) staleness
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

    // Keep the checkboxes in sync with the persisted state at all times.
    if (packSemantic) packSemantic.checked = enabled;
    if (homePackSemantic) homePackSemantic.checked = enabled;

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
    if (typeof api.setSemanticEnabled !== 'function') return false;
    semanticEnabled = true;
    if (packSemantic) packSemantic.checked = true;
    if (homePackSemantic) homePackSemantic.checked = true;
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
          return false;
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
        return false;
      }
      await refreshSemanticBanner();
      return true;
    } catch {
      renderSemanticBanner({ enabled: true, error: true });
      return false;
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

  // ---------- Candidate tree (file -> instances) ----------

  // Group a sorted item list by file so the candidates render as a tree: one
  // file node with its matches nested beneath it.
  function packFileGroups(list) {
    const groups = [];
    const byKey = new Map();
    for (const it of list) {
      const key = it.relPath || it.path || '';
      let g = byKey.get(key);
      if (!g) {
        g = { key, relPath: it.relPath || it.path || key, path: it.path, items: [] };
        byKey.set(key, g);
        groups.push(g);
      }
      g.items.push(it);
    }
    return groups;
  }

  function packRangeLabel(it) {
    return it.startLine === it.endLine ? `L${it.startLine}` : `L${it.startLine}–${it.endLine}`;
  }

  function makePackKindBadge(kind) {
    const el = document.createElement('span');
    el.className = 'pack-kind kind-' + kind;
    el.textContent = PACK_BADGE[kind] || 'ctx';
    return el;
  }

  function makePackChildLabel(it) {
    const p = document.createElement('span');
    p.className = 'pack-cand-path pack-child-name';
    p.textContent = it.symbol || packRangeLabel(it);
    p.title = it.symbol
      ? `${it.path || it.relPath} · ${it.symbol}`
      : (it.path || it.relPath);
    return p;
  }

  function makePackRangeMeta(it) {
    const meta = document.createElement('span');
    meta.className = 'pack-cand-meta';
    meta.textContent = `${packRangeLabel(it)} · ${formatBytes(it.bytes)}`;
    return meta;
  }

  // Absolute path for a file group (the first item carries it).
  function packGroupPath(group) {
    return group.path || (group.items[0] && group.items[0].path) || null;
  }

  // Open a candidate file in the code editor. The pack overlay is modal, so it
  // has to close first (respecting a declined discard prompt). Without an
  // explicit line, target the file's first declaration.
  async function openPackFileInEditor(group, line) {
    const p = packGroupPath(group);
    if (!p) return;
    const target = line || (group.items[0] && group.items[0].startLine) || 1;
    if (packOverlayOpen) {
      await closePackOverlay();
      if (packOverlayOpen) return;
    }
    openFileInEditor(p, target);
  }

  // Open a single declaration at its start line.
  async function openPackItemInEditor(it) {
    if (!it || !it.path) return;
    if (packOverlayOpen) {
      await closePackOverlay();
      if (packOverlayOpen) return;
    }
    openFileInEditor(it.path, it.startLine || 1);
  }

  // ---------- Unified pack list (selection + rendered code in one) ----------
  //
  // One scrollable list where each file section is collapsible and every
  // declaration carries its own include checkbox, actions, and highlighted code.
  // `ctx` supplies the include state and callbacks:
  //   { included(id), setIncluded(id, on), onSelectionChange(),
  //     onRemove?(it), onWholeFile?(it), onOpenFile?(group), onOpenItem?(it) }
  // File bodies render their (expensive) highlighted code lazily on first open.

  function makePackImportsRow(it) {
    const li = document.createElement('li');
    li.className = 'pack-imports';

    const head = document.createElement('div');
    head.className = 'pack-imports-head';
    const label = document.createElement('span');
    label.className = 'pack-imports-label';
    label.textContent = 'imports';
    head.appendChild(label);
    li.appendChild(head);

    const wrap = document.createElement('div');
    wrap.className = 'pack-code-wrap';
    li.appendChild(wrap);

    let built = false;
    const buildCode = () => {
      if (built) return;
      built = true;
      const code = document.createElement('div');
      code.className = 'snippet-code pack-code';
      appendCodeRows(code, String(it.imports || '').replace(/\s+$/, ''), it.lang || 'text', {
        lineNumbers: false,
      });
      wrap.appendChild(code);
    };

    return { li, buildCode };
  }

  function makePackDeclRow(it, ctx) {
    const li = document.createElement('li');
    li.className = 'pack-candidate';
    const setExcluded = (off) => li.classList.toggle('excluded', off);
    setExcluded(!ctx.included(it.id));

    const row = document.createElement('div');
    row.className = 'pack-candidate-row';

    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = ctx.included(it.id);
    cb.addEventListener('change', () => {
      ctx.setIncluded(it.id, cb.checked);
      setExcluded(!cb.checked);
      ctx.onSelectionChange();
    });
    label.appendChild(cb);
    label.appendChild(makePackKindBadge(it.kind));
    label.appendChild(makePackChildLabel(it));
    label.appendChild(makePackRangeMeta(it));
    row.appendChild(label);

    if (typeof ctx.onOpenItem === 'function') {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'pack-open pack-open-line';
      openBtn.textContent = '⌨';
      openBtn.title = 'Open in code editor at this line';
      openBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.onOpenItem(it);
      });
      row.appendChild(openBtn);
    }

    if (typeof ctx.onWholeFile === 'function') {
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
        ctx.onWholeFile(it);
      });
      row.appendChild(whole);
    }

    if (typeof ctx.onRemove === 'function') {
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'pack-remove';
      rm.textContent = '×';
      rm.title = 'Remove from pack';
      rm.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.onRemove(it);
      });
      row.appendChild(rm);
    }

    li.appendChild(row);

    const wrap = document.createElement('div');
    wrap.className = 'pack-code-wrap';
    li.appendChild(wrap);

    let built = false;
    const buildCode = () => {
      if (built) return;
      built = true;
      const code = document.createElement('div');
      code.className = 'snippet-code pack-code';
      appendCodeRows(code, String(it.body || '').replace(/\s+$/, ''), it.lang || 'text', {
        startLine: it.startLine || 1,
      });
      wrap.appendChild(code);
    };

    return { li, id: it.id, checkbox: cb, setExcluded, buildCode };
  }

  // A collapsible file section. All declaration rows are built eagerly (cheap
  // metadata) so selection state is always correct; their code is filled on the
  // first open so a large pack never builds every highlighted block up front.
  function makePackFileSection(group, ctx, defaultOpen) {
    const li = document.createElement('li');
    li.className = 'pack-file pack-file-sec';

    const header = document.createElement('div');
    header.className = 'pack-file-header pack-file-summary';

    const disc = document.createElement('button');
    disc.type = 'button';
    disc.className = 'pack-disclosure';
    disc.title = 'Collapse / expand';
    disc.setAttribute('aria-label', 'Collapse or expand file');
    header.appendChild(disc);

    const fileCb = document.createElement('input');
    fileCb.type = 'checkbox';
    fileCb.className = 'pack-file-check';
    fileCb.title = 'Include / exclude every match in this file';
    header.appendChild(fileCb);

    const name = document.createElement('span');
    name.className = 'pack-file-name pack-file-path';
    name.textContent = group.relPath;
    name.title = group.path || group.relPath;
    header.appendChild(name);

    const count = document.createElement('span');
    count.className = 'pack-file-count';
    count.textContent = String(group.items.length);
    header.appendChild(count);

    const ranges = document.createElement('span');
    ranges.className = 'pack-file-ranges';
    ranges.textContent = group.items.map((it) => packRangeLabel(it)).join(', ');
    header.appendChild(ranges);

    if (typeof ctx.onOpenFile === 'function') {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'pack-open';
      openBtn.textContent = '⌨';
      openBtn.title = 'Open in code editor';
      openBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.onOpenFile(group);
      });
      header.appendChild(openBtn);
    }

    li.appendChild(header);

    const children = document.createElement('ul');
    children.className = 'pack-children';
    li.appendChild(children);

    const rows = [];
    let importsRow = null;
    for (const it of group.items) {
      if (!importsRow && it.imports && it.imports.trim()) {
        importsRow = makePackImportsRow(it);
        children.appendChild(importsRow.li);
      }
      const row = makePackDeclRow(it, ctx);
      children.appendChild(row.li);
      rows.push(row);
    }

    let codesBuilt = false;
    const buildCodes = () => {
      if (codesBuilt) return;
      codesBuilt = true;
      for (const row of rows) row.buildCode();
      if (importsRow) importsRow.buildCode();
    };

    const setOpen = (open) => {
      li.classList.toggle('open', open);
      disc.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) buildCodes();
    };

    disc.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setOpen(!li.classList.contains('open'));
    });

    const sync = () => {
      const n = group.items.filter((it) => ctx.included(it.id)).length;
      fileCb.checked = n > 0 && n === group.items.length;
      fileCb.indeterminate = n > 0 && n < group.items.length;
      li.classList.toggle('excluded', n === 0);
    };

    const setGroupIncluded = (on) => {
      for (const it of group.items) ctx.setIncluded(it.id, on);
      for (const row of rows) {
        row.checkbox.checked = on;
        row.setExcluded(!on);
      }
    };

    fileCb.addEventListener('change', () => {
      setGroupIncluded(fileCb.checked);
      sync();
      ctx.onSelectionChange();
    });

    sync();
    setOpen(defaultOpen);

    return { li, items: group.items, sync, setGroupIncluded };
  }

  function makePackRootRow(items, sections, ctx) {
    const rootLi = document.createElement('li');
    rootLi.className = 'pack-root';

    const header = document.createElement('div');
    header.className = 'pack-file-header';

    const rootCb = document.createElement('input');
    rootCb.type = 'checkbox';
    rootCb.className = 'pack-file-check';
    rootCb.title = 'Include / exclude every result';

    const name = document.createElement('span');
    name.className = 'pack-file-name';
    name.textContent = 'All results';
    name.title = `${sections.length} file${sections.length === 1 ? '' : 's'} · ${items.length} match${items.length === 1 ? '' : 'es'}`;

    const count = document.createElement('span');
    count.className = 'pack-file-count';
    count.textContent = String(items.length);

    header.appendChild(rootCb);
    header.appendChild(name);
    header.appendChild(count);
    rootLi.appendChild(header);

    const sync = () => {
      const n = items.filter((it) => ctx.included(it.id)).length;
      rootCb.checked = n > 0 && n === items.length;
      rootCb.indeterminate = n > 0 && n < items.length;
      rootLi.classList.toggle('excluded', n === 0);
    };

    rootCb.addEventListener('change', () => {
      const on = rootCb.checked;
      for (const sec of sections) sec.setGroupIncluded(on);
      for (const sec of sections) sec.sync();
      sync();
      ctx.onSelectionChange();
    });

    const children = document.createElement('ul');
    children.className = 'pack-children';
    for (const sec of sections) children.appendChild(sec.li);
    rootLi.appendChild(children);

    sync();
    return { li: rootLi, sync };
  }

  // Render the whole list into `container`. `items` is every candidate (included
  // and excluded); the payload itself only uses the included subset.
  function renderPackList(container, items, ctx) {
    if (!container) return;
    container.replaceChildren();
    container.classList.remove('raw');

    if (!items.length) {
      const empty = document.createElement('li');
      empty.className = 'result-empty';
      empty.textContent = 'No candidates';
      container.appendChild(empty);
      return;
    }

    const groups = packFileGroups(items);
    // Any include change re-syncs every tri-state checkbox (file + root) before
    // notifying the caller, so the hierarchy always reflects the item state.
    const localCtx = Object.assign({}, ctx);
    const sections = [];
    const rootRef = { sync: null };
    localCtx.onSelectionChange = () => {
      for (const sec of sections) sec.sync();
      if (rootRef.sync) rootRef.sync();
      ctx.onSelectionChange();
    };

    for (let gi = 0; gi < groups.length; gi++) {
      sections.push(makePackFileSection(groups[gi], localCtx, gi === 0));
    }
    const root = makePackRootRow(items, sections, localCtx);
    rootRef.sync = root.sync;
    container.appendChild(root.li);
  }

  // The message that Copy/Insert produce: the instruction (if any) followed by
  // the assembled context pack. When the "Refine" toggle is on, the instruction
  // runs through the deterministic refiner first; the context is never rewritten.
  async function refinedPackMessage() {
    const prompt = packPrompt ? packPrompt.value.trim() : '';
    const context = packRawText.trim();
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
    if (homeBudgetSlider) homeBudgetSlider.value = String(kb);
    if (homeBudgetValue) homeBudgetValue.textContent = `${kb} KB`;
    document.querySelectorAll('.pack-preset').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.bytes) === packBudget);
    });
    updatePackMeter();
    updateHomePackMeter();
  }

  const PACK_BADGE = {
    definition: 'def',
    declaration: 'decl',
    reference: 'ref',
    import: 'imp',
    window: 'ctx',
  };

  // Context supplied to the unified list for the pack overlay.
  function packListContext() {
    return {
      included: (id) => packIncluded.has(id),
      setIncluded: (id, on) => {
        if (on) packIncluded.add(id);
        else packIncluded.delete(id);
      },
      onSelectionChange: () => { refreshPackPreview(); },
      onOpenFile: (group) => openPackFileInEditor(group),
      onOpenItem: (it) => openPackItemInEditor(it),
      onWholeFile: (it) => toggleWholeFile(it),
      onRemove: (it) => {
        packItemsById.delete(it.id);
        packIncluded.delete(it.id);
        renderPackCandidates();
        refreshPackPreview();
      },
    };
  }

  function renderPackCandidates() {
    if (!packCandidates) return;
    renderPackList(packCandidates, sortedPackItems(), packListContext());
    paintPackMode();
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

  // Toggle the overlay between the interactive list (Rendered) and the flat
  // payload (Raw). The payload always reflects the included subset.
  function paintPackMode() {
    const raw = packViewMode === 'raw';
    if (packPreview) {
      packPreview.textContent = packRawText;
      packPreview.classList.toggle('hidden', !raw);
    }
    if (packCandidates) packCandidates.classList.toggle('hidden', raw);
  }

  // Wire a Rendered/Raw toggle group. `onChange` re-paints the surface.
  function wirePreviewModes(group, getMode, setMode, onChange) {
    if (!group) return;
    const btns = Array.from(group.querySelectorAll('.preview-mode-btn'));
    const sync = () => {
      for (const b of btns) b.classList.toggle('active', b.dataset.mode === getMode());
    };
    for (const b of btns) {
      b.addEventListener('click', () => {
        if (b.dataset.mode === getMode()) return;
        setMode(b.dataset.mode);
        sync();
        onChange();
      });
    }
    sync();
  }

  async function refreshPackPreview() {
    updatePackMeter();
    const items = includedPackItems();
    const q = packQuery ? packQuery.value.trim() : '';
    const token = ++packPreviewSeq;

    let res = null;
    try {
      res = await api.formatContextPack({ query: q, items });
    } catch (err) {
      if (token === packPreviewSeq) {
        setPackStatus('Preview failed: ' + (err.message || 'unknown'), 'error');
      }
      return;
    }
    // Out-of-order format responses must not leave a superseded pack in
    // `packRawText` (Copy / Insert into chat would send stale contents).
    if (token !== packPreviewSeq) return;

    const bytes = (res && res.bytes) || 0;
    const tokens = (res && res.tokens) || 0;
    packRawText = (res && res.text) || '';
    paintPackMode();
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
    if (token !== packSeq) return; // superseded while the preview formatted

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
    if (!rerun) return;
    // Rebuild the surface the user is looking at, if it already has a pack.
    if (packOverlayOpen && packItemsById.size > 0) await runPack();
    else if (homeVisible && homePackItemsById.size > 0) await runHomePack();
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
  if (homeBudgetSlider) {
    homeBudgetSlider.addEventListener('input', () => {
      const kb = Number(homeBudgetSlider.value);
      if (homeBudgetValue) homeBudgetValue.textContent = `${kb} KB`;
    });
    homeBudgetSlider.addEventListener('change', () => {
      setPackBudget(Number(homeBudgetSlider.value) * 1024);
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
  // Rendered (structured, collapsible) vs Raw (exact payload) preview modes.
  wirePreviewModes(
    packPreviewModes,
    () => packViewMode,
    (m) => { packViewMode = m; },
    () => { paintPackMode(); }
  );
  wirePreviewModes(
    homePackPreviewModes,
    () => homePackViewMode,
    (m) => { homePackViewMode = m; },
    () => { paintHomePackMode(); }
  );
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

  // Record — before CodeMirror handles it — whether this Escape targets the
  // in-file find bar. Runs in the capture phase so the bar is still in the DOM
  // even though CodeMirror removes it synchronously during this same dispatch.
  let escapeFromFind = false;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      escapeFromFind = Boolean(
        editorPanel && !editorPanel.classList.contains('hidden') &&
        editorContainer && editorContainer.querySelector('.cm-panels')
      );
    }
  }, true);

  // Escape closes the sources modal / open side panel; Ctrl/Cmd+Shift+F toggles Search.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      // Let CodeMirror close just its own find bar; keep the editor panel open.
      if (escapeFromFind) { escapeFromFind = false; return; }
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
        if (window.LibreIDEEditor && typeof window.LibreIDEEditor.toggleEditorSearch === 'function') {
          window.LibreIDEEditor.toggleEditorSearch(editorView);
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
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.languageIdForFilename === 'function') {
      try {
        const id = window.LibreIDEEditor.languageIdForFilename(filePath);
        return id && id !== 'text' ? id : '';
      } catch {}
    }
    return '';
  }

  // Current buffer + viewport, used to hand the editor between the docked panel
  // and the detached window without losing unsaved edits.
  function captureEditorState() {
    return {
      path: editorPath,
      content: getEditorValue(),
      dirty: editorDirtyFlag,
      cursor: { ...editorCursor },
      scroll: editorView
        ? { top: editorView.scrollDOM.scrollTop, left: editorView.scrollDOM.scrollLeft }
        : { top: 0, left: 0 },
    };
  }

  function applyEditorCursorAndScroll(state) {
    if (!editorView) return;
    try {
      const doc = editorView.state.doc;
      const lineNo = Math.min(Math.max(1, state.cursor.line), doc.lines);
      const info = doc.line(lineNo);
      const col = Math.max(1, state.cursor.col);
      const anchor = Math.min(info.from + (col - 1), info.to);
      editorView.dispatch({ selection: { anchor } });
      if (state.scroll) {
        // Restoring a captured viewport (dock/reattach): honor it exactly.
        editorView.scrollDOM.scrollTop = state.scroll.top || 0;
        editorView.scrollDOM.scrollLeft = state.scroll.left || 0;
      } else {
        revealEditorLine(lineNo, col);
      }
    } catch {}
  }

  // Center the given line in the editor, if the shared bundle offers the helper.
  function revealEditorLine(line, col = 1) {
    if (!editorView) return;
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.scrollEditorToLine === 'function') {
      window.LibreIDEEditor.scrollEditorToLine(editorView, line, col);
    }
  }

  // Create/replace the inline CodeMirror view from a handoff payload. Shared by
  // "open file" (content read from disk) and "dock" (content handed back).
  async function mountEditor(state) {
    if (!window.LibreIDEEditor) {
      await activatePanel('editor');
      setEditorMessage('Editor bundle missing — run `npm start` to build it.', true);
      return;
    }

    if (editorView) { editorView.destroy(); editorView = null; }

    editorPath = state.path || null;
    const baseName = editorPath ? (editorPath.split(/[\\/]/).pop() || editorPath) : 'No file open';
    if (editorFileName) {
      editorFileName.textContent = baseName;
      editorFileName.title = editorPath || 'No file open';
    }

    editorLang = editorPath ? languageLabelFor(editorPath) : '';
    editorCursor = state.cursor ? { ...state.cursor } : { line: 1, col: 1 };
    editorMessage = '';
    editorMessageError = false;

    editorView = window.LibreIDEEditor.createEditor(editorContainer, state.content || '', {
      fileName: editorPath ? baseName : '',
      onChange: () => { if (!editorDirtyFlag) setEditorDirty(true); },
      onCursor: ({ line, col }) => {
        editorCursor = { line, col };
        renderEditorStatus();
      },
    });
    applyEditorCursorAndScroll(state);
    setEditorDirty(Boolean(state.dirty));
    renderEditorStatus();
    if (editorSearchBtn) editorSearchBtn.classList.remove('active');

    if (editorPanel && editorPanel.classList.contains('hidden')) {
      await activatePanel('editor');
    }
    setTimeout(() => {
      if (!editorView) return;
      // The panel may have been hidden at mount time (zero-height layout), so
      // re-center the target line now that it is on screen.
      if (!state.scroll && state.cursor) {
        revealEditorLine(state.cursor.line, state.cursor.col);
      }
      editorView.focus();
    }, 0);
  }

  async function openFileInEditor(filePath, line = 1) {
    if (!filePath) return;

    // While popped out, the detached window owns the editor: route there.
    if (editorDetached) {
      await api.editorOpenFile(filePath, line);
      return;
    }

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

    const targetLine = Math.max(1, Math.min(Number(line) || 1, res.content.split('\n').length));
    await mountEditor({
      path: filePath,
      content: res.content,
      dirty: false,
      cursor: { line: targetLine, col: 1 },
    });
  }

  // Pop the editor into its own OS window. The inline view is only unmounted
  // after the window acks that it has mounted the buffer (two-phase handoff).
  async function detachEditor() {
    if (editorDetached) {
      await api.focusEditorWindow();
      return;
    }
    const sent = captureEditorState();
    try {
      const res = await api.editorPopout(sent);
      if (!res || res.ok === false) {
        setEditorMessage((res && res.error) || 'Could not open editor window', true);
        return;
      }
      popoutSentState = sent;
    } catch (err) {
      setEditorMessage((err && err.message) || 'Could not open editor window', true);
    }
  }

  async function saveEditorFile() {
    if (!editorPath || !editorView) return;

    // Fix indentation/formatting before writing, preserving the file's style.
    let content = getEditorValue();
    let formatSkipped = false;
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.formatEditor === 'function') {
      const fmt = await window.LibreIDEEditor.formatEditor(editorView, editorPath);
      if (fmt && fmt.ok && typeof fmt.formatted === 'string') content = fmt.formatted;
      else if (fmt && !fmt.skipped) formatSkipped = true;
    }

    const res = await api.saveFile({ filePath: editorPath, content });
    if (res && res.ok) {
      setEditorDirty(false);
      setEditorMessage(formatSkipped ? 'Saved (format skipped)' : 'Saved');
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
      if (editorDetached) {
        api.focusEditorWindow();
        return;
      }
      if (editorPanel && editorPanel.classList.contains('hidden')) {
        activatePanel('editor');
      } else {
        deactivatePanel('editor');
      }
    });
  }

  // Toolbar Terminal button. The floating pill lives inside the terminal's own
  // native overlay view, which on some Wayland compositors doesn't receive
  // clicks; the toolbar button lives in the base renderer and always does.
  if (terminalBtn) {
    terminalBtn.addEventListener('click', () => api.toggleTerminal());
  }
  if (api.onTerminalOpenChanged) {
    api.onTerminalOpenChanged((state) => {
      if (terminalBtn) terminalBtn.classList.toggle('active', Boolean(state && state.open));
    });
  }
  if (editorPopoutBtn) {
    editorPopoutBtn.addEventListener('click', () => {
      if (editorDetached) api.focusEditorWindow();
      else detachEditor();
    });
  }
  if (closeEditorBtn) closeEditorBtn.addEventListener('click', closeEditor);
  if (editorSaveBtn) editorSaveBtn.addEventListener('click', saveEditorFile);
  if (editorSearchBtn) {
    editorSearchBtn.addEventListener('click', () => {
      if (!editorView) return;
      if (window.LibreIDEEditor && typeof window.LibreIDEEditor.toggleEditorSearch === 'function') {
        const open = window.LibreIDEEditor.toggleEditorSearch(editorView);
        editorSearchBtn.classList.toggle('active', Boolean(open));
      } else {
        editorView.focus();
      }
    });
  }

  // Detach handoff, phase 2: the window mounted the buffer, so it is now safe
  // to drop the inline view and release the side-panel strip.
  if (api.onEditorPopoutAck) {
    api.onEditorPopoutAck(async () => {
      if (editorDetached) return;
      // Keystrokes typed between the capture and this ack must not die with
      // the inline view: push the live buffer to the popout first.
      const live = captureEditorState();
      if (
        popoutSentState &&
        live.path === popoutSentState.path &&
        live.content !== popoutSentState.content
      ) {
        try { await api.editorPopoutSync(live); } catch { /* popout gone */ }
      }
      popoutSentState = null;
      if (editorView) { editorView.destroy(); editorView = null; }
      editorDetached = true;
      await deactivatePanel('editor');
    });
  }

  // Reattach handoff: rebuild the inline editor from the returned buffer, then
  // ack so main can close the window.
  if (api.onEditorReattach) {
    api.onEditorReattach(async (state) => {
      editorDetached = false;
      await mountEditor(state);
      try { await api.editorDockAck(); } catch {}
    });
  }

  // The window was closed (discard): reset the inline editor to its empty state.
  if (api.onEditorClosed) {
    api.onEditorClosed(() => {
      editorDetached = false;
      popoutSentState = null;
      if (editorView) { editorView.destroy(); editorView = null; }
      editorPath = null;
      if (editorFileName) {
        editorFileName.textContent = 'No file open';
        editorFileName.title = 'No file open';
      }
      setEditorDirty(false);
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
    initHomeModelOptions();
    await refreshIndexStatus();
    await syncPanelWidth();
    await refreshTabs();
    await refreshTabHistory();
    await refreshHomePrompts();
    await updateHomeRouteReason();
    await refreshSemanticBanner();
    // If the renderer reloaded while the editor was popped out, keep routing
    // file opens to that window.
    try {
      const es = await api.getEditorState();
      if (es && es.detached) editorDetached = true;
    } catch {}
  })();
})();