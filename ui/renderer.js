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
  const homeServices = document.getElementById('homeServices');
  const homeContextBtn = document.getElementById('homeContextBtn');
  const homeSearchBtn = document.getElementById('homeSearchBtn');
  const homeIdeBtn = document.getElementById('homeIdeBtn');
  const homeTerminalBtn = document.getElementById('homeTerminalBtn');
  const homeRecents = document.getElementById('homeRecents');
  const homeRecentsList = document.getElementById('homeRecentsList');
  const homeRecentsToggle = document.getElementById('homeRecentsToggle');
  const homeRecentsExpand = document.getElementById('homeRecentsExpand');
  const homeIndexBtn = document.getElementById('homeIndexBtn');
  const homePinnedBtn = document.getElementById('homePinnedBtn');
  const homeIndexCount = document.getElementById('homeIndexCount');
  const homePinnedCountEl = document.getElementById('homePinnedCount');
  const homeSemanticDot = document.getElementById('homeSemanticDot');
  const homeSemanticText = document.getElementById('homeSemanticText');
  let homeRecentsCollapsed = false;
  let homeRecentsShowAll = false;
  let homeServiceOrder = null;   // persisted grid order; seeded from serviceOrder
  let homeIndexedCount = 0;
  let homePinnedCount = 0;
  let semanticStatus = null;     // latest semantic-status payload (Home strip)
  const HOME_RECENTS_SHOWN = 6;

  // ---------- Sources tree / indexed files state ----------
  const indexFileList = document.getElementById('indexFileList');
  let indexFiles = [];
  const sourceFiles = new Map();   // sourcePath -> file records from list-source-files
  const expandedSources = new Set();
  const expandedDirs = new Set();  // `${sourcePath}\0${relDir}`

  // ---------- IDE (Files & editor) state ----------
  // Persisted to localStorage so leaving the view (or the app) and returning
  // restores the explorer expansion, the open file, the cursor/scroll position,
  // the splitter width, and the quick-open query. Unsaved buffers are kept in
  // memory while the view stays mounted and (within a size cap) drafted to
  // localStorage so an in-progress edit survives a restart too.
  const IDE_STATE_KEY = 'libreide.ide.state.v1';
  const IDE_DRAFT_KEY = 'libreide.ide.draft.v1';
  const IDE_DRAFT_MAX = 512 * 1024;   // chars; larger buffers are session-only
  const ideExpandedSources = new Set();
  const ideExpandedDirs = new Set();  // `${sourcePath}\0${relDir}`
  const ideFilesCache = new Map();
  let ideOpen = false;
  let ideTabs = [];              // [{ path, container, view, dirty, cursor }]
  let ideActivePath = null;      // path of the active tab
  let idePath = null;            // active tab path (mirror for find/save/routing)
  let ideCursor = { line: 1, col: 1 };
  let ideDirtyFlag = false;      // active tab dirty (mirror)
  let ideRestoreTabs = [];       // [{ path, cursor, scroll }] restored from storage
  let ideRestoreActive = null;
  let ideTreeScroll = 0;
  let ideSplitW = 320;
  let ideMessage = '';
  let ideMessageError = false;
  let ideMessageTimer = null;
  let idePersistTimer = null;
  let ideTreeRefreshTimer = null;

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
  const closeEditorBtn = document.getElementById('closeEditorBtn');
  const editorStatus   = document.getElementById('editorStatus');
  const editorContainer = document.getElementById('editor-container');
  let editorView = null;
  let editorPath = null;
  let editorDirtyFlag = false;

  // ---------- IDE (Files & editor) refs ----------
  const ideBtn          = document.getElementById('ideBtn');
  const idePanel        = document.getElementById('idePanel');
  const closeIdeBtn     = document.getElementById('closeIdeBtn');
  const ideMain         = document.getElementById('ideMain');
  const ideTree         = document.getElementById('ideTree');
  const ideSplit        = document.getElementById('ideSplit');
  const ideQuickOpen    = document.getElementById('ideQuickOpen');
  const ideQuickResults = document.getElementById('ideQuickResults');
  const ideFileName     = document.getElementById('ideFileName');
  const ideDirty        = document.getElementById('ideDirty');
  const ideSearchBtn    = document.getElementById('ideSearchBtn');
  const ideSaveBtn      = document.getElementById('ideSaveBtn');
  const ideEditorContainer = document.getElementById('ideEditorContainer');
  const ideStatus       = document.getElementById('ideStatus');
  const ideTabsEl       = document.getElementById('ideTabs');
  let ideView           = null;   // active tab's view (kept for find/save/routing)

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
  const optSemantic     = document.getElementById('optSemantic');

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
  const packMain            = document.getElementById('packMain');
  const packSplit           = document.getElementById('packSplit');
  const packBody            = document.getElementById('packBody');
  const packTabBadge        = document.getElementById('packTabBadge');
  const packBudgetUsed      = document.getElementById('packBudgetUsed');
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
  homeServiceOrder = serviceOrder.slice();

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
      tabHistoryMenu.appendChild(
        createHistoryButton(item, 'tab-history-item')
      );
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
    if (shouldShow) refreshHomeRecents();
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
      renderHomeServices();
    });
  }
  if (api.onTabHistoryUpdated) {
    api.onTabHistoryUpdated((payload) => {
      tabHistoryItems = (payload && payload.items) || [];
      renderTabHistoryMenu();
      renderHomeRecents();
    });
  }

  // ---------- Home launcher (service grid + recents) ----------

  function homeTabForService(service) {
    return (tabsState || []).find(
      (t) => t && t.kind === 'chat' && t.service === service
    ) || null;
  }

  // Focus an already-open chat for this service, else open a fresh tab.
  function homeOpenService(service) {
    const tab = homeTabForService(service);
    if (tab) {
      Promise.resolve(api.activateTab(tab.id)).then(refreshTabs).catch(() => {});
      return;
    }
    openServiceTab(service);
  }

  async function persistHomeServiceOrder() {
    if (typeof api.setHomeServiceOrder !== 'function') return;
    try {
      const saved = await api.setHomeServiceOrder(homeServiceOrder);
      if (Array.isArray(saved) && saved.length) homeServiceOrder = saved;
    } catch {}
  }

  // A grid: one item per configured service, drag-to-reorderable. Clicking the
  // button focuses an open tab (else opens one); the ＋ always opens a new one.
  function renderHomeServices() {
    if (!homeServices) return;
    const order =
      homeServiceOrder && homeServiceOrder.length ? homeServiceOrder : serviceOrder;
    homeServices.replaceChildren();
    for (const service of order) {
      const label = SERVICE_LABELS[service] || service;
      const openTab = homeTabForService(service);

      const item = document.createElement('div');
      item.className = 'home-service' + (openTab ? ' open' : '');
      item.dataset.service = service;
      item.draggable = true;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'home-service-btn';
      btn.title = openTab ? `Focus ${label}` : `Open ${label}`;
      const dot = document.createElement('span');
      dot.className = 'home-service-dot';
      dot.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.className = 'home-service-label';
      text.textContent = label;
      btn.appendChild(dot);
      btn.appendChild(text);
      btn.addEventListener('click', () => homeOpenService(service));
      item.appendChild(btn);

      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'home-service-new';
      add.textContent = '＋';
      add.title = `New ${label} chat`;
      add.setAttribute('aria-label', `New ${label} chat`);
      add.addEventListener('click', (e) => {
        e.stopPropagation();
        openServiceTab(service);
      });
      item.appendChild(add);

      item.addEventListener('dragstart', (e) => {
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', service); } catch {}
      });
      item.addEventListener('dragend', () => item.classList.remove('dragging'));
      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });
      item.addEventListener('drop', (e) => {
        e.preventDefault();
        let from = '';
        try { from = e.dataTransfer.getData('text/plain'); } catch {}
        if (!from || from === service) return;
        const list = order.slice();
        const fi = list.indexOf(from);
        const ti = list.indexOf(service);
        if (fi < 0 || ti < 0) return;
        list.splice(fi, 1);
        list.splice(ti, 0, from);
        homeServiceOrder = list;
        renderHomeServices();
        persistHomeServiceOrder();
      });

      homeServices.appendChild(item);
    }
  }

  // Relative timestamp for recents, e.g. "5m ago", "3h ago", "2d ago".
  function formatRelativeTime(ts) {
    const t = Number(ts);
    if (!Number.isFinite(t) || t <= 0) return '';
    const min = Math.round((Date.now() - t) / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min}m ago`;
    const hr = Math.round(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.round(hr / 24);
    if (day < 7) return `${day}d ago`;
    const wk = Math.round(day / 7);
    if (wk < 5) return `${wk}w ago`;
    return new Date(t).toLocaleDateString();
  }

  // Shared history activation so Home and the toolbar reopen menu behave alike.
  async function openHistoryItem(item) {
    hideTabHistory();
    await api.openConversation({ service: item.service, url: item.url });
    await refreshTabs();
  }

  function createHistoryButton(item, className) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = item.label || item.url;
    btn.title = item.url;
    btn.addEventListener('click', () => openHistoryItem(item));
    return btn;
  }

  // Recent conversations, sourced from the shared tab history (the same list the
  // toolbar's "reopen" menu uses). Lets Home be a resume hub, not an empty box.
  function renderHomeRecents() {
    if (!homeRecents || !homeRecentsList) return;
    const all = tabHistoryItems || [];
    const items = all.slice(0, homeRecentsShowAll ? all.length : HOME_RECENTS_SHOWN);
    homeRecents.classList.toggle('hidden', items.length === 0);
    if (homeRecentsExpand) {
      homeRecentsExpand.classList.toggle('hidden', all.length <= HOME_RECENTS_SHOWN);
      homeRecentsExpand.textContent = homeRecentsShowAll ? 'Show less' : 'Show all';
    }
    if (homeRecentsToggle) {
      homeRecentsToggle.textContent = homeRecentsCollapsed ? 'Show' : 'Hide';
    }
    homeRecentsList.replaceChildren();
    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'home-recent-row';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'home-recent-item';
      btn.title = item.url;
      const svc = document.createElement('span');
      svc.className = 'home-recent-service';
      svc.textContent = SERVICE_LABELS[item.service] || item.service || '';
      const label = document.createElement('span');
      label.className = 'home-recent-label';
      label.textContent = item.label || item.url;
      btn.appendChild(svc);
      btn.appendChild(label);
      btn.addEventListener('click', () => openHistoryItem(item));
      li.appendChild(btn);

      const time = formatRelativeTime(item.ts);
      if (time) {
        const timeEl = document.createElement('span');
        timeEl.className = 'home-recent-time';
        timeEl.textContent = time;
        li.appendChild(timeEl);
      }

      const serviceLabel = SERVICE_LABELS[item.service] || item.service || '';
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'home-recent-action';
      add.textContent = '＋';
      add.title = `New ${serviceLabel} chat`;
      add.setAttribute('aria-label', `New ${serviceLabel} chat`);
      add.addEventListener('click', (e) => {
        e.stopPropagation();
        if (item.service) openServiceTab(item.service);
      });
      li.appendChild(add);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'home-recent-action home-recent-remove';
      remove.textContent = '✕';
      remove.title = 'Remove from history';
      remove.setAttribute('aria-label', 'Remove from history');
      remove.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (typeof api.removeTabHistory === 'function') {
          try {
            const res = await api.removeTabHistory(item.url);
            if (res && Array.isArray(res.items)) tabHistoryItems = res.items;
          } catch {}
        }
        renderHomeRecents();
      });
      li.appendChild(remove);

      homeRecentsList.appendChild(li);
    }
    homeRecentsList.classList.toggle('hidden', homeRecentsCollapsed);
  }

  async function refreshHomeRecents() {
    try {
      const res = await api.getTabHistory();
      tabHistoryItems = (res && res.items) || [];
    } catch {
      // Keep whatever is already rendered rather than flashing empty.
    }
    renderHomeRecents();
  }

  async function refreshHomeServiceOrder() {
    if (typeof api.getHomeServiceOrder === 'function') {
      try {
        const order = await api.getHomeServiceOrder();
        if (Array.isArray(order) && order.length) homeServiceOrder = order;
      } catch {}
    }
    renderHomeServices();
  }

  async function refreshHomePinned() {
    try {
      const list = typeof api.getPinnedFiles === 'function' ? await api.getPinnedFiles() : [];
      homePinnedCount = Array.isArray(list) ? list.length : 0;
    } catch {
      homePinnedCount = 0;
    }
    renderHomeStatus();
  }

  // Compact status line: indexed files, pinned files, semantic-search state.
  function renderHomeStatus() {
    if (homeIndexCount) homeIndexCount.textContent = String(homeIndexedCount);
    if (homePinnedCountEl) homePinnedCountEl.textContent = String(homePinnedCount);
    if (homePinnedBtn) homePinnedBtn.classList.toggle('hidden', homePinnedCount === 0);
    if (!homeSemanticText) return;
    const st = semanticStatus || {};
    let text = 'Semantic: off';
    let state = 'off';
    if (st.error) { text = 'Semantic: unavailable'; state = 'error'; }
    else if (st.downloading) { text = 'Semantic: downloading…'; state = 'busy'; }
    else if (st.indexing) { text = 'Semantic: indexing…'; state = 'busy'; }
    else if (st.enabled && st.ready) { text = 'Semantic: ready'; state = 'ready'; }
    else if (st.enabled) { text = 'Semantic: starting…'; state = 'busy'; }
    homeSemanticText.textContent = text;
    if (homeSemanticDot) homeSemanticDot.dataset.state = state;
  }

  if (homeContextBtn) {
    // One source of truth for context: the toolbar's pack overlay.
    homeContextBtn.addEventListener('click', () => openPackOverlay(''));
  }
  if (homeSearchBtn) {
    // Reuse the toolbar's search action so there is one implementation.
    homeSearchBtn.addEventListener('click', () => {
      if (searchBtn) searchBtn.click();
    });
  }
  if (homeIdeBtn) {
    // Reuse the toolbar's IDE toggle so there is one implementation.
    homeIdeBtn.addEventListener('click', () => {
      if (ideBtn) ideBtn.click();
    });
  }
  if (homeTerminalBtn) {
    // Reuse the toolbar's terminal toggle so there is one implementation.
    homeTerminalBtn.addEventListener('click', () => api.toggleTerminal());
  }
  if (homeRecentsToggle) {
    homeRecentsToggle.addEventListener('click', () => {
      homeRecentsCollapsed = !homeRecentsCollapsed;
      renderHomeRecents();
    });
  }
  if (homeRecentsExpand) {
    homeRecentsExpand.addEventListener('click', () => {
      homeRecentsShowAll = !homeRecentsShowAll;
      renderHomeRecents();
    });
  }
  if (homeIndexBtn) homeIndexBtn.addEventListener('click', () => openSources());
  if (homePinnedBtn) homePinnedBtn.addEventListener('click', () => openSources());

  // ---------- Sources & files panel ----------

  async function openSources() {
    if (!sourcesPanel) return;
    if (packOverlayOpen) await closePackOverlay();
    if (editOverlayOpen) await closeEditOverlay();
    if (openPanel) await deactivatePanel(openPanel);
    if (ideOpen) await closeIde();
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
    if (ideOpen) await closeIde();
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

  function filterQuery(el) {
    const node = el || sourcesFilter;
    return (node && node.value ? node.value : '').trim().toLowerCase();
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

  // ---------- Tree context menu (right-click a folder to create) ----------
  //
  // One floating menu shared by the Sources overlay and the IDE explorer. It is
  // re-created on each open and torn down on any outside interaction, so no
  // persistent state has to be reconciled when the tree re-renders.

  let treeContextMenu = null;

  function hideTreeContextMenu() {
    if (treeContextMenu) {
      treeContextMenu.remove();
      treeContextMenu = null;
    }
  }

  function showTreeContextMenu(x, y, items) {
    hideTreeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'tree-context-menu';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tree-context-item';
      btn.textContent = item.label;
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        hideTreeContextMenu();
        await item.onSelect();
      });
      menu.appendChild(btn);
    }
    // Render off-screen first so the size is known, then clamp inside the window.
    menu.style.left = '0px';
    menu.style.top = '0px';
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`;
    treeContextMenu = menu;
  }

  // Electron does not implement window.prompt(), so this is a minimal in-app
  // single-line text dialog resolved by OK/Enter or Cancel/Escape.
  function promptText(message, defaultValue = '') {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'tree-prompt-overlay';
      const box = document.createElement('div');
      box.className = 'tree-prompt-box';

      const label = document.createElement('div');
      label.className = 'tree-prompt-message';
      label.textContent = message;

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'tree-prompt-input';
      input.value = defaultValue;
      input.spellcheck = false;

      const actions = document.createElement('div');
      actions.className = 'tree-prompt-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'tree-prompt-cancel';
      cancel.textContent = 'Cancel';
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'tree-prompt-ok primary-btn small';
      ok.textContent = 'Create';

      actions.append(cancel, ok);
      box.append(label, input, actions);
      overlay.appendChild(box);
      document.body.appendChild(overlay);

      const finish = (value) => {
        overlay.remove();
        document.removeEventListener('keydown', onKey, true);
        overlay.removeEventListener('mousedown', onBackdrop);
        resolve(value);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); finish(null); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(input.value); }
      };
      const onBackdrop = (e) => { if (e.target === overlay) finish(null); };

      cancel.addEventListener('click', () => finish(null));
      ok.addEventListener('click', () => finish(input.value));
      document.addEventListener('keydown', onKey, true);
      overlay.addEventListener('mousedown', onBackdrop);
      setTimeout(() => { input.focus(); input.select(); }, 0);
    });
  }

  // Right-click on a folder row offers "New file" / "New folder"; `dir` is the
  // absolute directory the new entry lands in and `expand` (optional) reveals it.
  function attachCreateContextMenu(row, dir, expand) {
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showTreeContextMenu(e.clientX, e.clientY, [
        { label: 'New file…', onSelect: () => createEntryInDir(dir, 'file', expand) },
        { label: 'New folder…', onSelect: () => createEntryInDir(dir, 'folder', expand) },
      ]);
    });
  }

  async function createEntryInDir(dir, kind, expand) {
    const isFolder = kind === 'folder';
    const entered = await promptText(
      `${isFolder ? 'New folder' : 'New file'} name (relative to this folder):`,
    );
    if (entered == null) return;
    const name = entered.trim();
    if (!name) return;

    const target = joinPath(dir, name);
    const res = isFolder
      ? await api.createFolder({ folderPath: target })
      : await api.createFile({ filePath: target });
    if (!res || !res.ok) {
      window.alert((res && res.error) || `Could not create ${isFolder ? 'folder' : 'file'}`);
      return;
    }

    // The on-disk listing changed: expand the target folder, drop both panels'
    // cached scans, and redraw so the new entry appears without waiting for the
    // file watcher.
    if (typeof expand === 'function') expand();
    sourceFiles.clear();
    ideFilesCache.clear();
    try { await refreshSources(); } catch { /* overlay may be closed */ }
    if (ideOpen) {
      try { await refreshIdeTree(); } catch { /* ignore */ }
      if (!isFolder) await openFileInIde(res.path);
    }
  }

  document.addEventListener('click', hideTreeContextMenu);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideTreeContextMenu();
  });
  window.addEventListener('resize', hideTreeContextMenu);
  window.addEventListener('blur', hideTreeContextMenu);
  document.addEventListener('scroll', hideTreeContextMenu, true);

  // Render a multi-root file tree into `container`, shared by the Sources modal
  // (with per-file scope controls) and the IDE view (click-to-open only). `ctx`:
  //   expandedSources / expandedDirs  Sets of source paths and `${src}\0${rel}`
  //   filesCache                      Map sourcePath -> file records
  //   filter                          lowercased query string
  //   showScopeControls               render enable checkboxes / pin / remove
  //   onOpenFile(path)                activate a file row
  //   onToggleExpand()                re-render after expand/collapse
  //   onScopeChange()                 re-render after enable/pin/remove
  //   emptyText                       message when no sources are configured
  async function renderSourceTree(container, sources, ctx) {
    if (!container) return;
    const scrollTop = container.scrollTop;
    container.replaceChildren();
    if (!sources || sources.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'tree-empty';
      empty.textContent = ctx.emptyText || 'No folders yet.';
      container.appendChild(empty);
      container.scrollTop = scrollTop;
      return;
    }
    for (const source of sources) {
      container.appendChild(await renderSourceNode(source, ctx));
    }
    container.scrollTop = scrollTop;
  }

  async function refreshSources() {
    if (!sourceTree) return;
    let sources = [];
    try {
      sources = await api.getSources();
    } catch {
      sources = [];
    }
    await renderSourceTree(sourceTree, sources, {
      expandedSources,
      expandedDirs,
      filesCache: sourceFiles,
      filter: filterQuery(sourcesFilter),
      showScopeControls: true,
      onOpenFile: (p) => openFileFromSources(p),
      onOpenInEditor: (p) => openFileFromSources(p),
      onToggleExpand: () => refreshSources(),
      onScopeChange: async () => {
        await refreshSources();
        await refreshIndexedFiles();
        await refreshIndexStatus();
      },
      emptyText: 'No folders yet. Add one to index its files.',
    });
  }

  async function renderSourceNode(source, ctx) {
    const li = document.createElement('li');
    li.className = 'source-tree-source';

    const row = document.createElement('div');
    row.className = 'source-row source-row-source';
    if (source.enabled === false) row.classList.add('is-disabled');

    const expanded = ctx.expandedSources.has(source.path);
    const toggle = async () => {
      if (ctx.expandedSources.has(source.path)) ctx.expandedSources.delete(source.path);
      else ctx.expandedSources.add(source.path);
      await ctx.onToggleExpand();
    };
    row.appendChild(makeExpander(toggle, expanded));

    if (ctx.showScopeControls) {
      row.appendChild(makeCheckbox(source.enabled !== false, async (checked) => {
        await api.setSourceEnabled(source.path, checked);
        ctx.filesCache.delete(source.path);
        await ctx.onScopeChange();
      }));
    }

    const name = document.createElement('span');
    name.className = 'source-name';
    name.textContent = source.label || sourceLabel(source.path);
    name.title = source.path;
    row.appendChild(name);

    if (ctx.showScopeControls && source.enabled === false) {
      const off = document.createElement('span');
      off.className = 'source-path';
      off.textContent = source.path;
      row.appendChild(off);
    }

    row.appendChild(makeSpacer());
    row.appendChild(makeCount(String(source.fileCount || 0)));

    if (ctx.showScopeControls) {
      const remove = document.createElement('button');
      remove.className = 'source-btn source-remove';
      remove.title = 'Remove folder';
      remove.textContent = '✕';
      remove.addEventListener('click', async (e) => {
        e.stopPropagation();
        await api.removeSource(source.path);
        ctx.filesCache.delete(source.path);
        ctx.expandedSources.delete(source.path);
        await ctx.onScopeChange();
      });
      row.appendChild(remove);
    }

    // Clicking anywhere on the folder line toggles it; the expander, scope
    // checkbox, and remove button stop propagation so they never double-toggle.
    row.addEventListener('click', toggle);
    attachCreateContextMenu(row, source.path, () => ctx.expandedSources.add(source.path));

    li.appendChild(row);

    const children = document.createElement('ul');
    children.className = 'source-tree-children';
    li.appendChild(children);

    if (expanded) await renderSourceChildren(source, children, ctx);
    return li;
  }

  async function renderSourceChildren(source, container, ctx) {
    let files = ctx.filesCache.get(source.path);
    if (!files) {
      try {
        files = await api.listSourceFiles(source.path);
      } catch {
        files = [];
      }
      ctx.filesCache.set(source.path, files);
    }
    const q = ctx.filter;
    const visible = q
      ? files.filter((f) => normalizeRel(f.relPath).toLowerCase().includes(q))
      : files;
    const entries = [];
    flattenTree(buildTree(visible), '', 0, entries, source.path, ctx.expandedDirs);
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
        ? renderDirEntry(source, entry, files, ctx)
        : renderFileEntry(source, entry, ctx));
    }
  }

  function buildTree(files) {
    const root = { dirs: new Map(), files: [] };
    for (const f of files) {
      const rel = normalizeRel(f.relPath);
      const parts = rel.split('/').filter(Boolean);
      if (f.isDir) {
        // A directory record (possibly empty) just materializes its node(s).
        let node = root;
        for (const part of parts) {
          if (!node.dirs.has(part)) {
            node.dirs.set(part, { name: part, dirs: new Map(), files: [] });
          }
          node = node.dirs.get(part);
        }
        continue;
      }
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

  function flattenTree(node, relPrefix, depth, out, sourcePath, expandedSet) {
    const dirs = Array.from(node.dirs.values()).sort((a, b) => a.name.localeCompare(b.name));
    for (const dir of dirs) {
      const rel = relPrefix ? `${relPrefix}/${dir.name}` : dir.name;
      out.push({ type: 'dir', name: dir.name, rel, depth, sourcePath });
      const key = `${sourcePath}\0${rel}`;
      if (expandedSet.has(key)) flattenTree(dir, rel, depth + 1, out, sourcePath, expandedSet);
    }
    const files = node.files.slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const f of files) {
      out.push({ type: 'file', name: f.name, rel: normalizeRel(f.relPath), depth, data: f });
    }
  }

  function renderDirEntry(source, entry, allFiles, ctx) {
    const row = document.createElement('div');
    row.className = 'source-row source-row-dir';
    if (source.enabled === false) row.classList.add('is-disabled');
    row.style.paddingLeft = `${8 + entry.depth * 14}px`;

    const key = `${source.path}\0${entry.rel}`;
    const expanded = ctx.expandedDirs.has(key);
    const toggle = async () => {
      if (ctx.expandedDirs.has(key)) ctx.expandedDirs.delete(key);
      else ctx.expandedDirs.add(key);
      await ctx.onToggleExpand();
    };
    row.appendChild(makeExpander(toggle, expanded));

    const prefix = entry.rel + '/';
    let total = 0;
    let enabled = 0;
    for (const f of allFiles) {
      if (f.isDir) continue;
      if (normalizeRel(f.relPath).startsWith(prefix)) {
        total++;
        if (f.enabled) enabled++;
      }
    }

    if (ctx.showScopeControls) {
      const cb = makeCheckbox(total > 0 && enabled === total, async (checked) => {
        await api.setPathEnabled(joinPath(source.path, entry.rel), checked);
        ctx.filesCache.delete(source.path);
        await ctx.onScopeChange();
      });
      cb.indeterminate = enabled > 0 && enabled < total;
      row.appendChild(cb);
    }

    const name = document.createElement('span');
    name.className = 'source-name';
    name.textContent = entry.name;
    row.appendChild(name);
    // Clicking anywhere on the folder line toggles it; the expander and the
    // scope checkbox stop propagation so they never double-toggle.
    row.addEventListener('click', toggle);
    attachCreateContextMenu(row, joinPath(source.path, entry.rel), () => ctx.expandedDirs.add(key));
    if (ctx.showScopeControls) {
      row.appendChild(makeSpacer());
      row.appendChild(makeCount(`${enabled}/${total}`));
    }
    return row;
  }

  function renderFileEntry(source, entry, ctx) {
    const f = entry.data;
    const row = document.createElement('div');
    row.className = 'source-row source-row-file';
    if (source.enabled === false || f.enabled === false) row.classList.add('is-disabled');
    row.style.paddingLeft = `${8 + entry.depth * 14}px`;
    row.title = f.path;

    const expander = document.createElement('button');
    expander.className = 'source-expander placeholder';
    row.appendChild(expander);

    if (ctx.showScopeControls) {
      row.appendChild(makeCheckbox(f.enabled !== false, async (checked) => {
        await api.setPathEnabled(f.path, checked);
        ctx.filesCache.delete(source.path);
        await ctx.onScopeChange();
      }));
    }

    const name = document.createElement('span');
    name.className = 'source-name';
    name.textContent = entry.name;
    name.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.onOpenFile(f.path);
    });
    row.appendChild(name);

    if (ctx.showScopeControls) {
      row.appendChild(makeSpacer());
      row.appendChild(makeCount(f.isText ? 'text' : 'file'));

      const pin = document.createElement('button');
      pin.className = 'source-btn source-star' + (f.pinned ? ' pinned' : '');
      pin.title = f.pinned ? 'Unpin' : 'Pin';
      pin.textContent = f.pinned ? '★' : '☆';
      pin.addEventListener('click', async (e) => {
        e.stopPropagation();
        await api.setFilePinned(f.path, !f.pinned);
        ctx.filesCache.delete(source.path);
        await ctx.onScopeChange();
      });
      row.appendChild(pin);
    } else {
      row.appendChild(makeSpacer());
    }

    // Every file gets an explicit "open in the side-panel code editor" action,
    // matching the ⌨ button used by search results and the context-pack tree.
    const open = document.createElement('button');
    open.className = 'source-btn';
    open.title = 'Open in code editor';
    open.textContent = '⌨';
    open.addEventListener('click', (e) => {
      e.stopPropagation();
      (ctx.onOpenInEditor || ctx.onOpenFile)(f.path);
    });
    row.appendChild(open);

    if (!ctx.showScopeControls) {
      // IDE mode: clicking anywhere else on the row opens the file too.
      row.addEventListener('click', () => ctx.onOpenFile(f.path));
    }

    // Right-click a file to create a sibling: target its containing directory.
    const relDir = normalizeRel(entry.rel).replace(/[\\/][^\\/]*$/, '');
    attachCreateContextMenu(row, relDir ? joinPath(source.path, relDir) : source.path);
    return row;
  }

  async function openFileFromSources(filePath) {
    await closeSources();
    openFileInEditor(filePath);
  }

  // Open a file in the side-panel code editor. The IDE view owns the editor
  // surface while it is up, so step out of it first (its tabs/drafts persist).
  async function openFileInSideEditor(filePath, line = 1) {
    if (ideOpen) await closeIde();
    await openFileInEditor(filePath, line);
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
    homeIndexedCount = count;
    renderHomeStatus();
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
      await refreshHomePinned();
      if (sourcesPanel && !sourcesPanel.classList.contains('hidden')) {
        await refreshIndexedFiles();
        await refreshSources();
      }
      if (ideOpen) scheduleIdeTreeRefresh();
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
    // Let the Home page shrink to sit left of the docked panel instead of
    // being covered by it.
    if (document.body) {
      document.body.style.setProperty('--side-panel-width', panelWidth + 'px');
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
    if (document.body) document.body.classList.add('side-panel-open');
    await api.setSidePanelVisible(true);
  }

  async function deactivatePanel(name) {
    if (openPanel !== name) return;
    openPanel = null;
    setPanelVisibleDom(name, false);
    if (searchBtn) searchBtn.classList.remove('active');
    if (editorBtn) editorBtn.classList.remove('active');
    if (document.body) document.body.classList.remove('side-panel-open');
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
    if (ideOpen) await closeIde();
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
        if (hit.origin === 'semantic') {
          const semBadge = document.createElement('span');
          semBadge.className = 'result-semantic-badge';
          semBadge.textContent = '✦';
          semBadge.title = hit.semanticSymbol
            ? `Semantic match · ${hit.semanticSymbol}`
            : 'Semantic match';
          summary.appendChild(semBadge);
        }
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
      semantic:      !!(optSemantic && optSemantic.checked),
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
      const sem = res.semantic;
      const semNote = sem
        ? (sem.used
            ? ` · ${sem.semanticCandidates} semantic`
            : ' · semantic unavailable')
        : '';
      if (searchStatus) {
        searchStatus.textContent =
          `${n} match${n === 1 ? '' : 'es'} in ${fileCount} file${fileCount === 1 ? '' : 's'}` +
          (nameN ? ` · ${nameN} file name${nameN === 1 ? '' : 's'}` : '') +
          semNote +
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
  let packSignature = new Set();   // ids shown "signature only" (display only)
  let packBudgetTokens = 8000;     // user-facing budget, in tokens
  let packSeq = 0;
  let packPreviewSeq = 0;  // refreshPackPreview (formatContextPack) staleness
  let packFocusId = null;  // item shown in the Evaluate viewer / keyboard cursor
  let packView = 'evaluate';  // 'evaluate' | 'pack'
  let packPeekBack = null;    // view to restore after a peek-to-Pack
  let packPeekTimer = null;
  let packLastPeek = 0;
  let packLastQuery = '';     // query the restored pack was built from ('' = no session)
  let packTreeScroll = 0;     // tree/list scroll restored when reopening the composer
  let packBodyScroll = 0;     // right-pane scroll restored when reopening the composer
  const packNeighborCache = new Map();  // path -> string[] (full file lines)
  const packOpenFiles = new Set();      // group keys currently expanded in the tree/list
  const packExpand = { references: true, imports: true };

  // Keep in step with BYTES_PER_TOKEN in main/contextPack.js.
  const PACK_BYTES_PER_TOKEN = 3.5;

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
  let optSemanticInitialized = false;

  // Render the onboarding banner from a semantic-status payload.
  // States: intro -> downloading -> indexing -> ready, or error.
  function renderSemanticBanner(status) {
    if (!semanticBanner) return;
    const st = status || {};
    semanticStatus = st;
    renderHomeStatus();
    const enabled = Boolean(st.enabled);
    const downloading = Boolean(st.downloading);
    const indexing = Boolean(st.indexing);
    const busy = downloading || indexing;

    // Keep the checkbox in sync with the persisted state at all times.
    if (packSemantic) packSemantic.checked = enabled;
    // Seed the search-panel toggle once from the persisted state; afterwards it
    // is a per-search filter the user controls freely.
    if (optSemantic && !optSemanticInitialized) {
      optSemantic.checked = enabled;
      optSemanticInitialized = true;
    }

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

  // Estimated prompt cost of a single item, matching the backend's byte estimate.
  function packItemTokens(it) {
    const bytes = Number(it && it.bytes) || 0;
    return Math.max(1, Math.round(bytes / PACK_BYTES_PER_TOKEN));
  }

  function formatTokens(n) {
    const t = Number(n) || 0;
    if (t >= 1000 && t % 1000 === 0) return `${t / 1000}k t`;
    if (t >= 1000) return `${(t / 1000).toFixed(1)}k t`;
    return `${t} t`;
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
    meta.textContent = `${packRangeLabel(it)} · ${packItemTokens(it)}t`;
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

  function makePackDeclRow(it, ctx, opts = {}) {
    const li = document.createElement('li');
    li.className = 'pack-candidate';
    if (it.id === packFocusId) li.classList.add('focused');
    const setExcluded = (off) => li.classList.toggle('excluded', off);
    setExcluded(!ctx.included(it.id));

    const row = document.createElement('div');
    row.className = 'pack-candidate-row';

    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = ctx.included(it.id);
    // Keep a checkbox tick from also selecting the row's hit.
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => {
      ctx.setIncluded(it.id, cb.checked);
      setExcluded(!cb.checked);
      ctx.onSelectionChange();
    });
    label.appendChild(cb);
    label.appendChild(makePackKindBadge(it.kind));
    label.appendChild(makePackChildLabel(it));
    label.appendChild(makePackRangeMeta(it));
    // Clicking a row (not its checkbox or actions) evaluates it in the right pane.
    if (typeof ctx.onFocus === 'function') {
      label.addEventListener('click', (e) => {
        if (e.target.closest('input,button')) return;
        ctx.onFocus(it);
      });
    }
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

    // The compact tree omits source entirely; the right panes render it.
    let buildCode = () => {};
    if (!opts.compact) {
      const wrap = document.createElement('div');
      wrap.className = 'pack-code-wrap';
      li.appendChild(wrap);

      let built = false;
      buildCode = () => {
        if (built) return;
        built = true;
        const code = document.createElement('div');
        code.className = 'snippet-code pack-code';
        appendCodeRows(code, String(it.body || '').replace(/\s+$/, ''), it.lang || 'text', {
          startLine: it.startLine || 1,
        });
        wrap.appendChild(code);
      };
    }

    return { li, id: it.id, checkbox: cb, setExcluded, buildCode };
  }

  // A collapsible file section. All declaration rows are built eagerly (cheap
  // metadata) so selection state is always correct; their code is filled on the
  // first open so a large pack never builds every highlighted block up front.
  function makePackFileSection(group, ctx, open, opts = {}) {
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
      if (!opts.compact && !importsRow && it.imports && it.imports.trim()) {
        importsRow = makePackImportsRow(it);
        children.appendChild(importsRow.li);
      }
      const row = makePackDeclRow(it, ctx, opts);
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

    const setOpen = (isOpen, persist) => {
      li.classList.toggle('open', isOpen);
      disc.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      if (isOpen) buildCodes();
      if (persist && typeof ctx.onFileToggle === 'function') ctx.onFileToggle(group, isOpen);
    };

    disc.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setOpen(!li.classList.contains('open'), true);
    });

    // Clicking anywhere on the file row (name, badge, …) toggles the section.
    // The disclosure button and open button stop propagation; the include
    // checkbox is ignored so ticking it never collapses the file.
    header.addEventListener('click', (e) => {
      if (e.target.closest('input, button')) return;
      setOpen(!li.classList.contains('open'), true);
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
    setOpen(open, false);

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
      sections.push(makePackFileSection(groups[gi], localCtx, packOpenFiles.has(groups[gi].key)));
    }
    const root = makePackRootRow(items, sections, localCtx);
    rootRef.sync = root.sync;
    container.appendChild(root.li);
  }

  // The left candidate tree: file groups + rows, metadata only (no code).
  function renderPackTree(container, items, ctx) {
    if (!container) return;
    container.replaceChildren();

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
      sections.push(makePackFileSection(groups[gi], localCtx, packOpenFiles.has(groups[gi].key), { compact: true }));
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

  function packBudgetBytes() {
    return Math.max(
      4 * 1024,
      Math.min(512 * 1024, Math.round(packBudgetTokens * PACK_BYTES_PER_TOKEN))
    );
  }

  function updatePackMeter() {
    const usedBytes = includedPackItems().reduce((n, it) => n + (Number(it.bytes) || 0), 0);
    const usedTokens = Math.round(usedBytes / PACK_BYTES_PER_TOKEN);
    const budgetBytes = packBudgetBytes();
    const pct = budgetBytes > 0 ? Math.min(100, (usedBytes / budgetBytes) * 100) : 0;
    const over = usedBytes > budgetBytes;
    if (packMeterFill) {
      packMeterFill.style.width = pct + '%';
      packMeterFill.classList.toggle('over', over);
    }
    if (packBudgetUsed) {
      packBudgetUsed.textContent = `${usedTokens} / ${packBudgetTokens}t`;
      packBudgetUsed.classList.toggle('over', over);
    }
    if (packTabBadge) packTabBadge.textContent = `${packIncluded.size} · ${usedTokens}t`;
  }

  function renderPackBudgetUI() {
    if (packBudgetSlider) packBudgetSlider.value = String(packBudgetTokens);
    if (packBudgetValue) packBudgetValue.textContent = formatTokens(packBudgetTokens);
    document.querySelectorAll('.pack-preset').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.tokens) === packBudgetTokens);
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

  function getPackItem(id) {
    if (id == null) return null;
    return packItemsById.get(id) || null;
  }

  // Selection callbacks shared by the tree and the Pack pane. Any change
  // re-renders both panes (the list is capped) and refreshes the payload.
  function packSelectionContext(extra) {
    return Object.assign({
      included: (id) => packIncluded.has(id),
      setIncluded: (id, on) => {
        if (on) packIncluded.add(id);
        else packIncluded.delete(id);
      },
      onSelectionChange: () => { onPackSelectionChanged(); },
      onFileToggle: (group, open) => {
        if (open) packOpenFiles.add(group.key);
        else packOpenFiles.delete(group.key);
      },
      onOpenFile: (group) => openPackFileInEditor(group),
      onOpenItem: (it) => openPackItemInEditor(it),
      onWholeFile: (it) => toggleWholeFile(it),
      onRemove: (it) => {
        packItemsById.delete(it.id);
        packIncluded.delete(it.id);
        packSignature.delete(it.id);
        if (packFocusId === it.id) {
          const next = sortedPackItems().find((x) => x.id !== it.id);
          packFocusId = next ? next.id : null;
        }
        onPackSelectionChanged();
      },
    }, extra || {});
  }

  function packTreeContext() {
    return packSelectionContext({ onFocus: (it) => focusPackHit(it.id) });
  }

  // An include / remove / whole-file change touches both panes, the meter, and
  // the payload. Scroll positions survive the rebuild so the action does not jump.
  function onPackSelectionChanged() {
    const treeScroll = packCandidates ? packCandidates.scrollTop : 0;
    const bodyScroll = packBody ? packBody.scrollTop : 0;
    renderPackTree(packCandidates, sortedPackItems(), packTreeContext());
    renderPackBody();
    if (packCandidates) packCandidates.scrollTop = treeScroll;
    if (packBody) packBody.scrollTop = bodyScroll;
    refreshPackPreview();
  }

  function renderPackCandidates() {
    renderPackTree(packCandidates, sortedPackItems(), packTreeContext());
    renderPackBody();
    paintPackMode();
  }

  // ---------- Right-pane tabs + Evaluate / Pack ----------

  function updatePackTabs() {
    document.querySelectorAll('.pack-tab').forEach((t) => {
      const on = t.dataset.view === packView;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function renderPackBody() {
    if (!packBody) return;
    if (packView === 'pack') renderPackChosen(packBody);
    else renderPackEvaluate(packBody);
    updatePackTabs();
    updatePackMeter();
  }

  function focusPackHit(id) {
    const it = getPackItem(id);
    if (!it) return;
    cancelPackPeek();
    packFocusId = it.id;
    packView = 'evaluate';
    // Expand the focused row's file so the cursor never lands inside a collapsed
    // section (row clicks, prev/next buttons, and keyboard nav all route here).
    packOpenFiles.add(it.relPath || it.path);
    renderPackBody();
    // Keep the focused row visible + flagged in the tree.
    const treeScroll = packCandidates ? packCandidates.scrollTop : 0;
    renderPackTree(packCandidates, sortedPackItems(), packTreeContext());
    if (packCandidates) {
      packCandidates.scrollTop = treeScroll;
      const row = packCandidates.querySelector('.pack-candidate.focused');
      if (row) row.scrollIntoView({ block: 'nearest' });
    }
  }

  function movePackSibling(dir) {
    const it = getPackItem(packFocusId);
    if (!it) return;
    const sibs = sortedPackItems()
      .filter((x) => x.relPath === it.relPath)
      .sort((a, b) => a.startLine - b.startLine);
    const k = sibs.findIndex((x) => x.id === it.id);
    const nk = Math.max(0, Math.min(sibs.length - 1, k + dir));
    if (sibs[nk]) focusPackHit(sibs[nk].id);
  }

  // Keyboard cursor: walk the same order the tree renders (path, then line).
  function movePackKb(dir) {
    const flat = sortedPackItems();
    if (!flat.length) return;
    let idx = flat.findIndex((x) => x.id === packFocusId);
    if (idx === -1) idx = dir > 0 ? -1 : flat.length;
    idx = Math.max(0, Math.min(flat.length - 1, idx + dir));
    focusPackHit(flat[idx].id);
  }

  function setPackView(view) {
    if (view !== 'evaluate' && view !== 'pack') return;
    cancelPackPeek();
    packView = view;
    renderPackBody();
  }

  // Peek-to-Pack: briefly show the Pack pane when a hit is ticked so the user
  // sees it land, then return. Rate-limited so rapid ticking never yanks focus.
  function peekPack() {
    if (packViewMode === 'raw' || packView === 'pack') return;
    const now = Date.now();
    if (now - packLastPeek < 2500) return;
    packLastPeek = now;
    clearTimeout(packPeekTimer);
    packPeekBack = packView;
    packView = 'pack';
    renderPackBody();
    packPeekTimer = setTimeout(() => {
      packPeekTimer = null;
      if (packPeekBack) {
        packView = packPeekBack;
        packPeekBack = null;
        renderPackBody();
      }
    }, 900);
  }

  function cancelPackPeek() {
    clearTimeout(packPeekTimer);
    packPeekTimer = null;
    packPeekBack = null;
  }

  // Ranges of included items that overlap in the same file (same lines twice).
  function packOverlaps(list) {
    const out = [];
    for (const g of packFileGroups(list)) {
      const s = g.items.slice().sort((a, b) => a.startLine - b.startLine);
      for (let i = 1; i < s.length; i++) {
        if (s[i].startLine <= s[i - 1].endLine) out.push([g.relPath, s[i - 1], s[i]]);
      }
    }
    return out;
  }

  function makePackChips(items, ctx) {
    const wrap = document.createElement('div');
    wrap.className = 'pack-chips';
    for (const it of items) {
      const chip = document.createElement('span');
      chip.className = 'pack-chip';
      chip.title = `${it.path || it.relPath} · ${packRangeLabel(it)}`;
      const label = document.createElement('span');
      label.textContent = `${it.relPath} › ${it.symbol || packRangeLabel(it)}`;
      chip.appendChild(label);
      const t = document.createElement('span');
      t.className = 'm';
      t.textContent = `${packItemTokens(it)}t`;
      chip.appendChild(t);
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'pack-chip-rm';
      rm.textContent = '×';
      rm.title = 'Remove from pack';
      rm.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.onRemove(it);
      });
      chip.appendChild(rm);
      chip.addEventListener('click', () => focusPackHit(it.id));
      wrap.appendChild(chip);
    }
    return wrap;
  }

  function renderPackChosen(container) {
    container.replaceChildren();
    const items = includedPackItems();
    const ctx = packSelectionContext();

    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'pack-empty';
      empty.textContent = 'Nothing selected yet. Tick results in the tree — they land here, grouped by file and sized against your budget.';
      container.appendChild(empty);
      return;
    }

    const overlaps = packOverlaps(items);
    if (overlaps.length) {
      const warn = document.createElement('div');
      warn.className = 'pack-overlap';
      const key = document.createElement('span');
      key.className = 'pack-overlap-key';
      key.textContent = 'Overlap';
      warn.appendChild(key);
      const txt = document.createElement('span');
      txt.textContent = overlaps
        .map(([f, x, y]) => `${f} L${x.startLine}–${x.endLine} overlaps L${y.startLine}–${y.endLine}`)
        .join(' · ') + ' — same lines sent twice';
      warn.appendChild(txt);
      container.appendChild(warn);
    }

    const list = document.createElement('ul');
    list.className = 'pack-list pack-chosen';
    list.id = 'packChosen';
    container.appendChild(list);
    renderPackList(list, items, ctx);

    container.appendChild(makePackChips(items, ctx));
  }

  const EVAL_CONTEXT_LINES = 4;

  function appendEvalLine(code, ln, text, hit) {
    const row = document.createElement('span');
    row.className = 'pack-eval-line' + (hit ? ' hit' : '');
    const num = document.createElement('span');
    num.className = 'ln';
    num.textContent = ln == null ? '' : String(ln);
    row.appendChild(num);
    row.appendChild(document.createTextNode(text));
    code.appendChild(row);
  }

  function paintPackEvalCode(it) {
    const code = document.getElementById('packEvalCode');
    if (!code) return;
    code.replaceChildren();

    // Signature-only display: first snippet line plus an ellipsis. The payload
    // is intentionally unchanged (this is a viewing aid only).
    if (packSignature.has(it.id)) {
      const first = String(it.body || '').split('\n')[0] || '';
      appendEvalLine(code, it.startLine || 1, first, true);
      appendEvalLine(code, null, '    ...', true);
      return;
    }

    const cached = packNeighborCache.get(it.path);
    const lines = Array.isArray(cached) && cached.length ? cached : null;
    const startLine = it.startLine || 1;
    const endLine = it.endLine || startLine;

    if (lines) {
      const from = Math.max(1, startLine - EVAL_CONTEXT_LINES);
      const to = Math.min(lines.length, endLine + EVAL_CONTEXT_LINES);
      for (let ln = from; ln <= to; ln++) {
        appendEvalLine(code, ln, lines[ln - 1] || '', ln >= startLine && ln <= endLine);
      }
      return;
    }

    // No neighbours yet: show the snippet, then load the surrounding lines.
    String(it.body || '').split('\n').forEach((l, n) => {
      appendEvalLine(code, startLine + n, l, true);
    });
    loadPackNeighbors(it);
  }

  async function loadPackNeighbors(it) {
    const p = it && it.path;
    if (!p || packNeighborCache.has(p)) return;
    packNeighborCache.set(p, null);   // in-flight marker
    try {
      const res = await api.readFile(p);
      packNeighborCache.set(
        p,
        res && typeof res.content === 'string' ? res.content.split(/\r?\n/) : []
      );
    } catch {
      packNeighborCache.set(p, []);
    }
    if (packFocusId === it.id && packView === 'evaluate') paintPackEvalCode(it);
  }

  function renderPackEvaluate(container) {
    container.replaceChildren();
    const it = getPackItem(packFocusId);
    if (!it) {
      const empty = document.createElement('p');
      empty.className = 'pack-empty';
      empty.textContent = 'Click a hit in the tree to evaluate it here — you get the hit, its neighbours, and the other hits in the same file.';
      container.appendChild(empty);
      return;
    }

    const header = document.createElement('div');
    header.className = 'pack-eval-head';
    const fileEl = document.createElement('span');
    fileEl.className = 'pack-eval-file';
    fileEl.textContent = it.relPath;
    header.appendChild(fileEl);
    const arrow = document.createElement('span');
    arrow.className = 'm';
    arrow.textContent = '›';
    header.appendChild(arrow);
    const symEl = document.createElement('span');
    symEl.className = 'pack-eval-sym';
    symEl.textContent = it.symbol || packRangeLabel(it);
    header.appendChild(symEl);
    header.appendChild(makePackKindBadge(it.kind));
    const rangeEl = document.createElement('span');
    rangeEl.className = 'pack-eval-range';
    rangeEl.textContent = `${packRangeLabel(it)} · ${packItemTokens(it)}t`;
    header.appendChild(rangeEl);
    container.appendChild(header);

    const sibs = sortedPackItems()
      .filter((x) => x.relPath === it.relPath)
      .sort((a, b) => a.startLine - b.startLine);
    const k = sibs.findIndex((x) => x.id === it.id);

    const ctl = document.createElement('div');
    ctl.className = 'pack-eval-ctl';

    const incLabel = document.createElement('label');
    incLabel.className = 'opt';
    const incCb = document.createElement('input');
    incCb.type = 'checkbox';
    incCb.checked = packIncluded.has(it.id);
    incCb.addEventListener('change', () => {
      if (incCb.checked) packIncluded.add(it.id);
      else packIncluded.delete(it.id);
      onPackSelectionChanged();
      if (incCb.checked) peekPack();
    });
    incLabel.appendChild(incCb);
    incLabel.appendChild(document.createTextNode('include in pack'));
    ctl.appendChild(incLabel);

    const sigLabel = document.createElement('label');
    sigLabel.className = 'opt';
    sigLabel.title = 'Display only — the assembled payload is unchanged';
    const sigCb = document.createElement('input');
    sigCb.type = 'checkbox';
    sigCb.checked = packSignature.has(it.id);
    sigCb.addEventListener('change', () => {
      if (sigCb.checked) packSignature.add(it.id);
      else packSignature.delete(it.id);
      renderPackBody();
    });
    sigLabel.appendChild(sigCb);
    sigLabel.appendChild(document.createTextNode('signature only'));
    ctl.appendChild(sigLabel);

    const wholeBtn = document.createElement('button');
    wholeBtn.type = 'button';
    wholeBtn.className = 'pack-whole' + (it.wholeFile ? ' active' : '');
    wholeBtn.textContent = '{} whole file';
    wholeBtn.title = it.wholeFile
      ? 'Whole file included — click for snippet only'
      : 'Include the whole file';
    wholeBtn.addEventListener('click', () => toggleWholeFile(it));
    ctl.appendChild(wholeBtn);

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'pack-open';
    openBtn.textContent = '⌨ open';
    openBtn.title = 'Open in code editor at this line';
    openBtn.addEventListener('click', () => openPackItemInEditor(it));
    ctl.appendChild(openBtn);

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'ghost-btn small';
    prev.textContent = '◀ prev';
    prev.disabled = k <= 0;
    prev.addEventListener('click', () => movePackSibling(-1));
    ctl.appendChild(prev);

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'ghost-btn small';
    next.textContent = 'next ▶';
    next.disabled = k < 0 || k >= sibs.length - 1;
    next.addEventListener('click', () => movePackSibling(1));
    ctl.appendChild(next);

    const count = document.createElement('span');
    count.className = 'pack-eval-range';
    count.textContent = sibs.length ? `hit ${k + 1} of ${sibs.length} in this file` : '';
    ctl.appendChild(count);
    container.appendChild(ctl);

    const code = document.createElement('div');
    code.className = 'pack-eval-code';
    code.id = 'packEvalCode';
    container.appendChild(code);
    paintPackEvalCode(it);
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

  // Toggle the overlay between the interactive two-pane workspace (Rendered)
  // and the flat payload (Raw). The payload always reflects the included subset.
  function paintPackMode() {
    const raw = packViewMode === 'raw';
    if (packPreview) {
      packPreview.textContent = packRawText;
      packPreview.classList.toggle('hidden', !raw);
    }
    if (packMain) packMain.classList.toggle('hidden', raw);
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
        ? `${items.length}/${total} included · ${tokens}t of ${packBudgetTokens}t`
        : '';
    }
  }

  function clearPack() {
    packSeq++;
    packItemsById = new Map();
    packIncluded = new Set();
    packSignature = new Set();
    packOpenFiles.clear();
    packFocusId = null;
    packView = 'evaluate';
    packLastQuery = '';
    cancelPackPeek();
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
        budgetBytes: packBudgetBytes(),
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
    packSignature = new Set();
    packOpenFiles.clear();
    packNeighborCache.clear();
    packLastQuery = q;
    packTreeScroll = 0;
    packBodyScroll = 0;

    const returned = res.items || [];
    for (const it of returned) {
      packItemsById.set(it.id, it);
      if (it.included) packIncluded.add(it.id);
    }

    // Preserve the default of starting with the first file (render order) open.
    const firstGroupKey = sortedPackItems().map((it) => it.relPath || it.path).find(Boolean);
    if (firstGroupKey) packOpenFiles.add(firstGroupKey);

    // Open on the top hit so Evaluate has something to show.
    const first = returned.find((it) => it.included) || returned[0] || null;
    packFocusId = first ? first.id : null;
    packView = 'evaluate';
    cancelPackPeek();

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

  async function setPackBudgetTokens(tokens, { persist = true, rerun = true } = {}) {
    const t = Number(tokens);
    if (!Number.isFinite(t) || t <= 0) return;
    packBudgetTokens = Math.max(1000, Math.min(150000, Math.round(t)));
    renderPackBudgetUI();
    if (persist) {
      try { await api.setPackBudget(packBudgetBytes()); } catch {}
    }
    if (!rerun) return;
    // Rebuild the surface the user is looking at, if it already has a pack.
    if (packOverlayOpen && packItemsById.size > 0) await runPack();
  }

  async function openPackOverlay(query) {
    if (!packOverlay) return;
    if (editOverlayOpen) {
      await closeEditOverlay();
      if (editOverlayOpen) return;   // discard declined
    }
    await closeSources();
    if (ideOpen) await closeIde();

    packOverlayOpen = true;
    packOverlay.classList.remove('hidden');
    await api.setChatVisible(false);

    const incoming = query != null ? String(query).trim() : '';
    const hasSession = packItemsById.size > 0 || Boolean(packLastQuery);
    // A different query (e.g. from the Search panel) starts a new pack; otherwise
    // reopening restores the last search, selection, and view.
    const isNewSearch = Boolean(incoming) && incoming !== packLastQuery;

    if (isNewSearch) {
      packItemsById = new Map();
      packIncluded = new Set();
      packSignature = new Set();
      packOpenFiles.clear();
      packNeighborCache.clear();
      packFocusId = null;
      packView = 'evaluate';
      cancelPackPeek();
    }

    // Keep the Rendered/Raw buttons in step with the retained preview mode.
    if (packPreviewModes) {
      packPreviewModes.querySelectorAll('.preview-mode-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === packViewMode);
      });
    }

    try {
      const bytes = await api.getPackBudget();
      if (Number.isFinite(bytes) && bytes > 0) {
        packBudgetTokens = Math.max(
          1000,
          Math.min(150000, Math.round(bytes / PACK_BYTES_PER_TOKEN))
        );
      }
    } catch {}
    renderPackBudgetUI();

    if (packRefine) {
      try { packRefine.checked = await api.getRefinePrompts(); } catch {}
    }

    if (packQuery) {
      packQuery.value = isNewSearch ? incoming : (hasSession ? packLastQuery : '');
    }
    try {
      const savedPrompt = await api.getPackPrompt();
      if (packPrompt) packPrompt.value = savedPrompt || '';
      await packPromptLibrary.reload({ matchText: savedPrompt || '' });
    } catch {
      if (packPrompt) packPrompt.value = '';
    }
    setPackStatus('');
    await refreshSemanticBanner();

    if (isNewSearch) {
      await runPack();
    } else if (hasSession) {
      // Restore the pack that was open when the composer was last closed.
      renderPackCandidates();
      await refreshPackPreview();
      if (packCandidates) packCandidates.scrollTop = packTreeScroll;
      if (packBody) packBody.scrollTop = packBodyScroll;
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
    // Remember where the user was so reopening restores the same view.
    packTreeScroll = packCandidates ? packCandidates.scrollTop : 0;
    packBodyScroll = packBody ? packBody.scrollTop : 0;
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
    b.addEventListener('click', () => setPackBudgetTokens(Number(b.dataset.tokens)));
  });
  if (packBudgetSlider) {
    packBudgetSlider.addEventListener('input', () => {
      if (packBudgetValue) packBudgetValue.textContent = formatTokens(Number(packBudgetSlider.value));
    });
    packBudgetSlider.addEventListener('change', () => {
      setPackBudgetTokens(Number(packBudgetSlider.value));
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

  // Evaluate / Pack tabs.
  document.querySelectorAll('.pack-tab').forEach((t) => {
    t.addEventListener('click', () => setPackView(t.dataset.view));
  });

  // Draggable splitter between the candidate tree and the right panes.
  (function () {
    if (!packSplit || !packMain) return;
    let dragging = false;
    packSplit.addEventListener('mousedown', (e) => {
      dragging = true;
      packSplit.classList.add('on');
      document.body.style.userSelect = 'none';
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const rect = packMain.getBoundingClientRect();
      const w = Math.max(200, Math.min(rect.width - 320, e.clientX - rect.left));
      packMain.style.setProperty('--pack-tree-w', w + 'px');
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      packSplit.classList.remove('on');
      document.body.style.userSelect = '';
    });
  })();

  // Keyboard navigation while the composer is open and focus is not in a field.
  document.addEventListener('keydown', (e) => {
    if (!packOverlayOpen || packViewMode === 'raw') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.key === ' ' || e.key === 'Enter') && tag === 'BUTTON') return;

    if (e.key === 'ArrowDown' || e.key === 'j') {
      movePackKb(1);
      e.preventDefault();
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      movePackKb(-1);
      e.preventDefault();
    } else if (e.key === '[') {
      movePackSibling(-1);
      e.preventDefault();
    } else if (e.key === ']') {
      movePackSibling(1);
      e.preventDefault();
    } else if (e.key === ' ') {
      const it = getPackItem(packFocusId);
      if (it) {
        const adding = !packIncluded.has(it.id);
        if (adding) packIncluded.add(it.id);
        else packIncluded.delete(it.id);
        onPackSelectionChanged();
        if (adding) peekPack();
        e.preventDefault();
      }
    } else if (e.key === 'Enter') {
      if (packFocusId != null) {
        focusPackHit(packFocusId);
        e.preventDefault();
      }
    }
  });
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
        (editorPanel && !editorPanel.classList.contains('hidden') &&
         editorContainer && editorContainer.querySelector('.cm-panels')) ||
        (idePanel && !idePanel.classList.contains('hidden') &&
         ideEditorContainer && ideEditorContainer.querySelector('.cm-panels'))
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
      else if (ideOpen) closeIde();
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
      } else if (
        ideOpen && ideView && ideEditorContainer && !ideEditorContainer.contains(e.target)
      ) {
        e.preventDefault();
        toggleIdeSearch();
      }
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
      if (editorPanel && !editorPanel.classList.contains('hidden') && editorPath) {
        e.preventDefault();
        saveEditorFile();
      } else if (ideOpen && idePath) {
        e.preventDefault();
        saveIdeFile();
      }
    }
  });

  // Close the side panel when the sources modal opens so they never fight over
  // the chat view's visibility/width.
  if (sourcesBtn) {
    sourcesBtn.addEventListener('click', () => {
      if (searchPanel && !searchPanel.classList.contains('hidden')) closeSearch();
      if (editorPanel && !editorPanel.classList.contains('hidden')) closeEditor();
      if (ideOpen) closeIde();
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

  // Restore the cursor and viewport on the inline editor.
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

    // While the IDE view is open it owns the editor surface: route there.
    if (ideOpen) {
      await openFileInIde(filePath, line);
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
      if (ideOpen) closeIde();
      if (editorPanel && editorPanel.classList.contains('hidden')) {
        activatePanel('editor');
      } else {
        deactivatePanel('editor');
      }
    });
  }

  // Toolbar Terminal button: the only way to open/close the terminal panel,
  // which overlays the bottom of the window as a native WebContentsView.
  if (terminalBtn) {
    terminalBtn.addEventListener('click', () => api.toggleTerminal());
  }
  if (api.onTerminalOpenChanged) {
    api.onTerminalOpenChanged((state) => {
      const open = Boolean(state && state.open);
      if (terminalBtn) terminalBtn.classList.toggle('active', open);
      if (homeTerminalBtn) homeTerminalBtn.classList.toggle('active', open);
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

  // ---------- IDE view (Files & editor) ----------
  //
  // A full-window explorer + editor that opens over the chat, for when you want
  // to browse and edit without the AI. Everything it shows is reused: the shared
  // tree renderer for the explorer, the CodeMirror bundle for the editor, and the
  // get-file-content / save-file IPC. The value-add here is *resume*: expanding
  // folders, opening a file, the cursor/scroll position, the splitter width and
  // the quick-open query are all persisted, and (within a size cap) so is an
  // unsaved buffer, so leaving and returning lands you exactly where you left.

  function loadIdeState() {
    try {
      const raw = localStorage.getItem(IDE_STATE_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      if (Array.isArray(s.expandedSources)) {
        for (const p of s.expandedSources) if (typeof p === 'string') ideExpandedSources.add(p);
      }
      if (Array.isArray(s.expandedDirs)) {
        for (const k of s.expandedDirs) if (typeof k === 'string') ideExpandedDirs.add(k);
      }
      const normCursor = (c) => (c && Number.isFinite(Number(c.line))
        ? { line: Math.max(1, Math.round(Number(c.line))), col: Math.max(1, Math.round(Number(c.col) || 1)) }
        : { line: 1, col: 1 });
      const normScroll = (sc) => (sc && Number.isFinite(Number(sc.top))
        ? { top: Math.max(0, Number(sc.top) || 0), left: Math.max(0, Number(sc.left) || 0) }
        : null);

      if (Array.isArray(s.tabs)) {
        ideRestoreTabs = s.tabs
          .filter((t) => t && typeof t.path === 'string')
          .map((t) => ({ path: t.path, cursor: normCursor(t.cursor), scroll: normScroll(t.scroll) }));
      } else if (typeof s.openPath === 'string' && s.openPath) {
        // Back-compat with the single-buffer state shape.
        ideRestoreTabs = [{ path: s.openPath, cursor: normCursor(s.cursor), scroll: normScroll(s.scroll) }];
      }
      if (typeof s.activeTab === 'string') ideRestoreActive = s.activeTab;
      else if (ideRestoreTabs.length) ideRestoreActive = ideRestoreTabs[0].path;

      if (Number.isFinite(Number(s.treeScroll))) {
        ideTreeScroll = Math.max(0, Math.round(Number(s.treeScroll)));
      }
      if (Number.isFinite(Number(s.splitW))) {
        ideSplitW = Math.max(200, Math.round(Number(s.splitW)));
      }
      if (typeof s.query === 'string' && ideQuickOpen) ideQuickOpen.value = s.query;
    } catch { /* corrupt state: start fresh */ }
  }

  function persistIde() {
    const tabs = ideTabs.map((t) => ({
      path: t.path,
      cursor: t.cursor || { line: 1, col: 1 },
      scroll: t.view ? { top: t.view.scrollDOM.scrollTop, left: t.view.scrollDOM.scrollLeft } : null,
    }));
    try {
      localStorage.setItem(IDE_STATE_KEY, JSON.stringify({
        expandedSources: Array.from(ideExpandedSources),
        expandedDirs: Array.from(ideExpandedDirs),
        tabs,
        activeTab: ideActivePath || null,
        treeScroll: ideTree ? ideTree.scrollTop : ideTreeScroll,
        splitW: ideSplitW,
        query: ideQuickOpen ? ideQuickOpen.value : '',
      }));
    } catch { /* quota/disabled storage: resume degrades, editing still works */ }
    persistIdeDraft();
  }

  function scheduleIdePersist() {
    clearTimeout(idePersistTimer);
    idePersistTimer = setTimeout(persistIde, 400);
  }

  // Unsaved edits are kept in memory while the view stays mounted; drafting them
  // (bounded, one entry per dirty tab) lets in-progress edits survive an app
  // restart. When the total would exceed the cap, later tabs are skipped so at
  // least the earliest drafts are preserved.
  function persistIdeDraft() {
    const drafts = {};
    let total = 0;
    for (const tab of ideTabs) {
      if (!tab.dirty || !tab.view) continue;
      const content = tab.view.state.doc.toString();
      if (total + content.length > IDE_DRAFT_MAX) continue;
      drafts[tab.path] = content;
      total += content.length;
    }
    try {
      if (Object.keys(drafts).length) localStorage.setItem(IDE_DRAFT_KEY, JSON.stringify(drafts));
      else localStorage.removeItem(IDE_DRAFT_KEY);
    } catch { /* ignore */ }
  }

  function readIdeDrafts() {
    try {
      const raw = localStorage.getItem(IDE_DRAFT_KEY);
      if (!raw) return {};
      const d = JSON.parse(raw);
      return d && typeof d === 'object' ? d : {};
    } catch { return {}; }
  }

  async function refreshIdeTree() {
    if (!ideTree) return;
    let sources = [];
    try {
      sources = await api.getSources();
    } catch {
      sources = [];
    }
    // Mirror the folders selected for indexing; re-enable one in Sources & files
    // to bring it back into the explorer.
    const visible = sources.filter((s) => s.enabled !== false);
    await renderSourceTree(ideTree, visible, {
      expandedSources: ideExpandedSources,
      expandedDirs: ideExpandedDirs,
      filesCache: ideFilesCache,
      filter: '',
      showScopeControls: false,
      onOpenFile: (p) => openFileInIde(p),
      onOpenInEditor: (p) => openFileInSideEditor(p),
      onToggleExpand: () => {
        scheduleIdePersist();
        return refreshIdeTree();
      },
      onScopeChange: () => refreshIdeTree(),
      emptyText: 'No folders selected. Add one in Sources & files.',
    });
  }

  function scheduleIdeTreeRefresh() {
    clearTimeout(ideTreeRefreshTimer);
    ideTreeRefreshTimer = setTimeout(() => {
      if (ideOpen) refreshIdeTree().catch(() => {});
    }, 800);
  }

  function applyIdeSplitWidth() {
    if (!ideMain) return;
    const max = Math.max(220, Math.round(ideMain.getBoundingClientRect().width * 0.5));
    ideSplitW = Math.min(Math.max(200, ideSplitW), max);
    ideMain.style.setProperty('--ide-tree-w', ideSplitW + 'px');
  }

  (function initIdeSplit() {
    if (!ideSplit || !ideMain) return;
    let dragging = false;
    ideSplit.addEventListener('mousedown', (e) => {
      dragging = true;
      ideSplit.classList.add('on');
      document.body.style.userSelect = 'none';
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const rect = ideMain.getBoundingClientRect();
      const max = Math.max(220, Math.round(rect.width * 0.5));
      ideSplitW = Math.min(Math.max(200, e.clientX - rect.left), max);
      ideMain.style.setProperty('--ide-tree-w', ideSplitW + 'px');
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      ideSplit.classList.remove('on');
      document.body.style.userSelect = '';
      scheduleIdePersist();
    });
  })();

  function hideIdeQuickResults() {
    if (!ideQuickResults) return;
    ideQuickResults.classList.add('hidden');
    ideQuickResults.replaceChildren();
  }

  function renderIdeQuickResults(results) {
    if (!ideQuickResults) return;
    ideQuickResults.replaceChildren();
    if (!results || results.length === 0) {
      const li = document.createElement('li');
      li.className = 'ide-quick-empty';
      li.textContent = 'No matching files';
      ideQuickResults.appendChild(li);
      ideQuickResults.classList.remove('hidden');
      return;
    }
    for (const f of results) {
      const li = document.createElement('li');
      li.title = f.path;
      const rel = normalizeRel(f.relPath || f.path);
      const slash = rel.lastIndexOf('/');
      if (slash > 0) {
        const dir = document.createElement('span');
        dir.className = 'ide-quick-dir';
        dir.textContent = rel.slice(0, slash + 1);
        li.appendChild(dir);
      }
      const name = document.createElement('span');
      name.className = 'ide-quick-name';
      name.textContent = slash >= 0 ? rel.slice(slash + 1) : rel;
      li.appendChild(name);
      li.addEventListener('click', () => {
        hideIdeQuickResults();
        openFileInIde(f.path, 1);
      });
      ideQuickResults.appendChild(li);
    }
    ideQuickResults.classList.remove('hidden');
  }

  async function runIdeQuickOpen() {
    const q = ideQuickOpen ? ideQuickOpen.value.trim() : '';
    if (!q) { hideIdeQuickResults(); return; }
    let results = [];
    try { results = await api.searchFiles(q); } catch { results = []; }
    renderIdeQuickResults(results.slice(0, 50));
  }

  // ---- Open-file tabs ----

  function ideBaseName(p) {
    return p ? (p.split(/[\\/]/).pop() || p) : 'No file open';
  }

  function ideTabFor(filePath) {
    return ideTabs.find((t) => t.path === filePath) || null;
  }

  // The active tab's dirty state is mirrored into the header (dot + Save button).
  function syncActiveIdeDirty() {
    const tab = ideTabFor(idePath);
    ideDirtyFlag = Boolean(tab && tab.dirty);
    if (ideDirty) ideDirty.classList.toggle('hidden', !ideDirtyFlag);
    if (ideSaveBtn) ideSaveBtn.disabled = !ideDirtyFlag;
  }

  function updateIdeTabstrip() {
    if (!ideTabsEl) return;
    ideTabsEl.replaceChildren();
    for (const tab of ideTabs) {
      const el = document.createElement('div');
      el.className = 'ide-tab' + (tab.path === ideActivePath ? ' active' : '');
      el.title = tab.path;
      el.addEventListener('click', () => activateIdeTab(tab.path));

      const name = document.createElement('span');
      name.className = 'ide-tab-name';
      name.textContent = ideBaseName(tab.path);
      el.appendChild(name);

      if (tab.dirty) {
        const dot = document.createElement('span');
        dot.className = 'ide-tab-dirty';
        dot.textContent = '●';
        dot.title = 'Unsaved changes';
        el.appendChild(dot);
      }

      const close = document.createElement('button');
      close.className = 'ide-tab-close';
      close.title = 'Close file';
      close.textContent = '✕';
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        closeIdeTab(tab.path);
      });
      el.appendChild(close);

      ideTabsEl.appendChild(el);
    }
  }

  function activateIdeTab(filePath, opts = {}) {
    const tab = ideTabFor(filePath);
    if (!tab) return;
    ideActivePath = filePath;
    idePath = tab.path;
    ideView = tab.view;
    ideCursor = tab.cursor || { line: 1, col: 1 };
    for (const t of ideTabs) t.container.classList.toggle('active', t.path === filePath);

    if (ideFileName) {
      ideFileName.textContent = ideBaseName(filePath);
      ideFileName.title = filePath;
    }
    syncActiveIdeDirty();
    renderIdeStatus();
    updateIdeTabstrip();

    if (!opts.noFocus) {
      setTimeout(() => {
        if (!tab.view) return;
        try { tab.view.requestMeasure(); } catch {}
        tab.view.focus();
      }, 0);
    }
    scheduleIdePersist();
  }

  // Each tab owns its own CodeMirror view (kept mounted, shown by CSS class), so
  // switching preserves each file's undo history and viewport.
  function createIdeTab(filePath, content, opts = {}) {
    if (!window.LibreIDEEditor) {
      setIdeMessage('Editor bundle missing — run `npm start` to build it.', true);
      return null;
    }
    const container = document.createElement('div');
    container.className = 'ide-editor-tab';
    const tab = {
      path: filePath,
      container,
      view: null,
      dirty: Boolean(opts.dirty),
      cursor: opts.cursor || { line: 1, col: 1 },
    };

    tab.view = window.LibreIDEEditor.createEditor(container, content, {
      fileName: ideBaseName(filePath),
      onChange: () => {
        if (tab.dirty) return;
        tab.dirty = true;
        if (tab.path === ideActivePath) syncActiveIdeDirty();
        updateIdeTabstrip();
        persistIdeDraft();
        scheduleIdePersist();
      },
      onCursor: ({ line, col }) => {
        tab.cursor = { line, col };
        if (tab.path === ideActivePath) {
          ideCursor = tab.cursor;
          renderIdeStatus();
        }
        scheduleIdePersist();
      },
    });

    // Place the cursor and viewport: a restored tab carries an exact scroll
    // offset; a freshly opened file is centered on the requested line.
    try {
      const doc = tab.view.state.doc;
      const lineNo = Math.min(Math.max(1, tab.cursor.line), doc.lines);
      const info = doc.line(lineNo);
      const col = Math.max(1, tab.cursor.col);
      tab.view.dispatch({ selection: { anchor: Math.min(info.from + (col - 1), info.to) } });
      if (opts.scroll && Number.isFinite(opts.scroll.top)) {
        tab.view.scrollDOM.scrollTop = opts.scroll.top || 0;
        tab.view.scrollDOM.scrollLeft = opts.scroll.left || 0;
      } else if (window.LibreIDEEditor && typeof window.LibreIDEEditor.scrollEditorToLine === 'function') {
        window.LibreIDEEditor.scrollEditorToLine(tab.view, lineNo, col);
      }
    } catch {}

    ideEditorContainer.appendChild(container);
    ideTabs.push(tab);
    return tab;
  }

  async function closeIdeTab(filePath) {
    const idx = ideTabs.findIndex((t) => t.path === filePath);
    if (idx < 0) return;
    const tab = ideTabs[idx];
    if (tab.dirty && !window.confirm('Discard unsaved changes to this file?')) return;

    try { tab.view.destroy(); } catch {}
    tab.container.remove();
    ideTabs.splice(idx, 1);

    if (ideActivePath === filePath) {
      const next = ideTabs[idx] || ideTabs[idx - 1] || null;
      if (next) {
        activateIdeTab(next.path, { noFocus: true });
      } else {
        ideActivePath = null;
        idePath = null;
        ideView = null;
        ideDirtyFlag = false;
        if (ideFileName) { ideFileName.textContent = 'No file open'; ideFileName.title = 'No file open'; }
        if (ideDirty) ideDirty.classList.add('hidden');
        if (ideSaveBtn) ideSaveBtn.disabled = true;
        renderIdeStatus();
      }
    }
    updateIdeTabstrip();
    persistIde();
  }

  function renderIdeStatus() {
    if (!ideStatus) return;
    const parts = [];
    if (ideMessage) parts.push(ideMessage);
    parts.push(`Ln ${ideCursor.line}, Col ${ideCursor.col}`);
    const lang = idePath ? languageLabelFor(idePath) : '';
    if (lang && lang !== 'text') parts.push(lang);
    ideStatus.textContent = parts.join('  ·  ');
    ideStatus.classList.toggle('error', ideMessageError);
  }

  function setIdeMessage(message, isError = false) {
    ideMessage = message || '';
    ideMessageError = Boolean(message) && Boolean(isError);
    clearTimeout(ideMessageTimer);
    renderIdeStatus();
    if (ideMessage && !isError) {
      ideMessageTimer = setTimeout(() => { ideMessage = ''; renderIdeStatus(); }, 1600);
    }
  }

  async function openFileInIde(filePath, line = 1, opts = {}) {
    if (!filePath) return;

    // Already open: bring the tab forward. Never reload over unsaved edits.
    const existing = ideTabFor(filePath);
    if (existing) {
      if (!opts.silent && Number(line) > 1) {
        if (window.LibreIDEEditor && typeof window.LibreIDEEditor.scrollEditorToLine === 'function') {
          window.LibreIDEEditor.scrollEditorToLine(existing.view, line, 1);
        }
        existing.cursor = { line, col: 1 };
        if (existing.path === ideActivePath) { ideCursor = existing.cursor; renderIdeStatus(); }
      }
      activateIdeTab(filePath);
      return;
    }

    const res = await api.readFile(filePath);
    if (!res || res.error || typeof res.content !== 'string') {
      setIdeMessage((res && res.error) || 'Failed to read file', true);
      return;
    }

    // Binary content decodes to garbage and cannot round-trip through a text
    // save; refuse rather than open an editor that would corrupt it.
    if (res.content.indexOf('\u0000') !== -1) {
      setIdeMessage('Binary file — not editable here', true);
      return;
    }

    let content = res.content;
    let dirty = false;
    if (opts.draft != null && opts.draft !== res.content) {
      content = opts.draft;
      dirty = true;
    }

    const targetLine = Math.max(1, Math.min(Number(line) || 1, content.split('\n').length));
    createIdeTab(filePath, content, {
      dirty,
      cursor: { line: targetLine, col: 1 },
      scroll: opts.restoreScroll || null,
    });
    activateIdeTab(filePath, { noFocus: Boolean(opts.silent) });
    persistIde();
  }

  async function restoreIdeTabs() {
    if (ideTabs.length > 0 || ideRestoreTabs.length === 0) return;
    const drafts = readIdeDrafts();
    for (const spec of ideRestoreTabs) {
      const res = await api.readFile(spec.path);
      if (!res || res.error || typeof res.content !== 'string') continue;
      if (res.content.indexOf('\u0000') !== -1) continue;
      let content = res.content;
      let dirty = false;
      if (drafts[spec.path] != null && drafts[spec.path] !== res.content) {
        content = drafts[spec.path];
        dirty = true;
      }
      createIdeTab(spec.path, content, { dirty, cursor: spec.cursor, scroll: spec.scroll });
    }
    const active = ideTabFor(ideRestoreActive)
      ? ideRestoreActive
      : (ideTabs[0] ? ideTabs[0].path : null);
    if (active) activateIdeTab(active, { noFocus: true });
  }

  async function saveIdeFile() {
    const tab = ideTabFor(idePath);
    if (!tab || !tab.view) return;

    let content = tab.view.state.doc.toString();
    let formatSkipped = false;
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.formatEditor === 'function') {
      const fmt = await window.LibreIDEEditor.formatEditor(tab.view, tab.path);
      if (fmt && fmt.ok && typeof fmt.formatted === 'string') content = fmt.formatted;
      else if (fmt && !fmt.skipped) formatSkipped = true;
    }

    const res = await api.saveFile({ filePath: tab.path, content });
    if (res && res.ok) {
      tab.dirty = false;
      syncActiveIdeDirty();
      updateIdeTabstrip();
      setIdeMessage(formatSkipped ? 'Saved (format skipped)' : 'Saved');
      persistIde();
    } else {
      setIdeMessage((res && res.error) || 'Save failed', true);
    }
  }

  function toggleIdeSearch() {
    if (!ideView) return false;
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.toggleEditorSearch === 'function') {
      const open = window.LibreIDEEditor.toggleEditorSearch(ideView);
      if (ideSearchBtn) ideSearchBtn.classList.toggle('active', Boolean(open));
      return open;
    }
    ideView.focus();
    return false;
  }

  async function openIde() {
    if (!idePanel) return;
    if (packOverlayOpen) await closePackOverlay();
    if (editOverlayOpen) await closeEditOverlay();
    if (openPanel) await deactivatePanel(openPanel);
    await closeSources();

    ideOpen = true;
    idePanel.classList.remove('hidden');
    await api.setChatVisible(false);

    await refreshIdeTree();
    applyIdeSplitWidth();
    if (ideTree) ideTree.scrollTop = ideTreeScroll;

    await restoreIdeTabs();
    if (ideView) { try { ideView.requestMeasure(); } catch {} }
    updateIdeTabstrip();
    persistIde();

    setTimeout(() => {
      if (ideView) {
        try { ideView.requestMeasure(); } catch {}
        ideView.focus();
      }
    }, 0);
  }

  async function closeIde() {
    if (!ideOpen) return;
    persistIde();
    ideOpen = false;
    if (idePanel) idePanel.classList.add('hidden');
    hideIdeQuickResults();
    await api.setChatVisible(true);
  }

  if (ideBtn) {
    ideBtn.addEventListener('click', () => { if (ideOpen) closeIde(); else openIde(); });
  }
  if (closeIdeBtn) closeIdeBtn.addEventListener('click', closeIde);
  if (idePanel) {
    idePanel.addEventListener('click', (e) => { if (e.target === idePanel) closeIde(); });
  }
  if (ideSaveBtn) ideSaveBtn.addEventListener('click', saveIdeFile);
  if (ideSearchBtn) ideSearchBtn.addEventListener('click', toggleIdeSearch);

  if (ideQuickOpen) {
    let quickTimer = null;
    ideQuickOpen.addEventListener('input', () => {
      clearTimeout(quickTimer);
      quickTimer = setTimeout(runIdeQuickOpen, 120);
      scheduleIdePersist();
    });
    ideQuickOpen.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = ideQuickResults && ideQuickResults.querySelector('li:not(.ide-quick-empty)');
        if (first) first.click();
        else runIdeQuickOpen();
      } else if (e.key === 'Escape') {
        if (ideQuickResults && !ideQuickResults.classList.contains('hidden')) {
          e.stopPropagation();
          hideIdeQuickResults();
        }
      }
    });
    ideQuickOpen.addEventListener('blur', () => setTimeout(hideIdeQuickResults, 150));
  }

  if (ideTree) {
    ideTree.addEventListener('scroll', () => {
      ideTreeScroll = ideTree.scrollTop;
      scheduleIdePersist();
    });
  }

  // Keep the find button lit while the in-file search panel is open.
  if (ideEditorContainer && ideSearchBtn && window.MutationObserver) {
    const ideSearchObserver = new MutationObserver(() => {
      const activeTab = ideTabFor(ideActivePath);
      ideSearchBtn.classList.toggle('active', Boolean(activeTab && activeTab.container.querySelector('.cm-panels')));
    });
    ideSearchObserver.observe(ideEditorContainer, { childList: true, subtree: true });
  }

  loadIdeState();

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
    // Paint the launcher up front. The startup calls below are best-effort and
    // some can be slow (e.g. a semantic-index rebuild on a cold start), so
    // render the service grid immediately and run them concurrently: no single
    // call should be able to leave Home empty or block the others.
    renderHomeServices();

    await Promise.allSettled([
      refreshIndexStatus(),
      syncPanelWidth(),
      refreshTabs(),
      refreshTabHistory(),
      refreshSemanticBanner(),
      refreshHomeServiceOrder(),
      refreshHomePinned(),
    ]);
  })();
})();