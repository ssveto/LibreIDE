// Renderer for the detached code-editor window. It owns the buffer while
// detached and talks to the main process through `window.editorHost`. The
// CodeMirror instance comes from the shared editor.bundle.js global.
(() => {
  const byId = (id) => document.getElementById(id);
  const fileNameEl = byId('editorFileName');
  const dirtyEl = byId('editorDirty');
  const saveBtn = byId('editorSaveBtn');
  const searchBtn = byId('editorSearchBtn');
  const dockBtn = byId('dockEditorBtn');
  const closeBtn = byId('closeEditorBtn');
  const container = byId('editor-container');
  const statusEl = byId('editorStatus');
  const bridge = window.editorHost;

  let view = null;
  let path = null;
  let dirty = false;
  let lang = '';
  let cursor = { line: 1, col: 1 };
  let message = '';
  let messageError = false;
  let messageTimer = null;

  const baseName = (p) => String(p || '').split(/[\\/]/).pop() || String(p || '');

  function languageLabel(p) {
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.languageIdForFilename === 'function') {
      try {
        const id = window.LibreIDEEditor.languageIdForFilename(p);
        return id && id !== 'text' ? id : '';
      } catch {}
    }
    return '';
  }

  function renderStatus() {
    if (!statusEl) return;
    const parts = [];
    if (message) parts.push(message);
    parts.push(`Ln ${cursor.line}, Col ${cursor.col}`);
    if (lang && lang !== 'text') parts.push(lang);
    statusEl.textContent = parts.join('  ·  ');
    statusEl.classList.toggle('error', messageError);
  }

  function setMessage(text, isError = false) {
    message = text || '';
    messageError = Boolean(message) && Boolean(isError);
    clearTimeout(messageTimer);
    renderStatus();
    if (message && !isError) {
      messageTimer = setTimeout(() => {
        message = '';
        renderStatus();
      }, 1600);
    }
  }

  function setDirty(next) {
    dirty = Boolean(next);
    if (dirtyEl) dirtyEl.classList.toggle('hidden', !dirty);
    if (saveBtn) saveBtn.disabled = !dirty;
    if (bridge) bridge.setState({ path, dirty });
  }

  function applyCursorAndScroll(state) {
    if (!view) return;
    try {
      const doc = view.state.doc;
      const lineNo = Math.min(Math.max(1, state.cursor.line), doc.lines);
      const info = doc.line(lineNo);
      const col = Math.max(1, state.cursor.col);
      const anchor = Math.min(info.from + (col - 1), info.to);
      view.dispatch({ selection: { anchor } });
      if (state.scroll) {
        // Restoring a captured viewport (initial pop-out): honor it exactly.
        view.scrollDOM.scrollTop = state.scroll.top || 0;
        view.scrollDOM.scrollLeft = state.scroll.left || 0;
      } else {
        revealLine(lineNo, col);
      }
    } catch {}
  }

  // Center the given line, if the shared bundle offers the helper.
  function revealLine(line, col = 1) {
    if (!view) return;
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.scrollEditorToLine === 'function') {
      window.LibreIDEEditor.scrollEditorToLine(view, line, col);
    }
  }

  function mount(state) {
    if (!window.LibreIDEEditor) {
      setMessage('Editor bundle missing — run `npm start` to build it.', true);
      return;
    }
    if (view) {
      view.destroy();
      view = null;
    }
    path = state.path || null;
    cursor = state.cursor ? { ...state.cursor } : { line: 1, col: 1 };
    lang = languageLabel(path);
    message = '';
    messageError = false;

    if (fileNameEl) {
      fileNameEl.textContent = path ? baseName(path) : 'No file open';
      fileNameEl.title = path || 'No file open';
    }

    view = window.LibreIDEEditor.createEditor(container, state.content || '', {
      fileName: path ? baseName(path) : '',
      onChange: () => { if (!dirty) setDirty(true); },
      onCursor: ({ line, col }) => {
        cursor = { line, col };
        renderStatus();
      },
    });
    applyCursorAndScroll(state);
    setDirty(Boolean(state.dirty));
    renderStatus();
    if (searchBtn) searchBtn.classList.remove('active');
    setTimeout(() => {
      if (!view) return;
      // The window may have just been laid out, so re-center a targeted line.
      if (!state.scroll && state.cursor) revealLine(state.cursor.line, state.cursor.col);
      view.focus();
    }, 0);
  }

  function capture() {
    return {
      path,
      content: view ? view.state.doc.toString() : '',
      dirty,
      cursor,
      scroll: view
        ? { top: view.scrollDOM.scrollTop, left: view.scrollDOM.scrollLeft }
        : { top: 0, left: 0 },
    };
  }

  async function save() {
    if (!path || !view || !bridge) return;

    // Fix indentation/formatting before writing, preserving the file's style.
    let formatSkipped = false;
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.formatEditor === 'function') {
      const fmt = await window.LibreIDEEditor.formatEditor(view, path);
      if (fmt && fmt.ok && typeof fmt.formatted === 'string') { /* applied */ }
      else if (fmt && !fmt.skipped) formatSkipped = true;
    }
    // The doc can change while formatting resolves (typing, remote reload);
    // always save what is in the editor now, not the pre-format snapshot.
    let content = view.state.doc.toString();

    const res = await bridge.saveFile({ filePath: path, content });
    if (res && res.ok) {
      setDirty(false);
      setMessage(formatSkipped ? 'Saved (format skipped)' : 'Saved');
    } else {
      setMessage((res && res.error) || 'Save failed', true);
    }
  }

  function toggleSearch() {
    if (!view) return;
    if (window.LibreIDEEditor && typeof window.LibreIDEEditor.toggleEditorSearch === 'function') {
      const open = window.LibreIDEEditor.toggleEditorSearch(view);
      if (searchBtn) searchBtn.classList.toggle('active', Boolean(open));
    } else {
      view.focus();
    }
  }

  function confirmAndClose() {
    if (dirty && !window.confirm('Discard unsaved changes?')) {
      // Keep the app open too: the close may have been triggered by the main
      // window's quit path, which is now pending on this decision.
      if (bridge) bridge.cancelClose();
      return;
    }
    if (bridge) bridge.confirmClose();
  }

  if (saveBtn) saveBtn.addEventListener('click', save);
  if (searchBtn) searchBtn.addEventListener('click', toggleSearch);
  if (dockBtn) dockBtn.addEventListener('click', () => { if (bridge) bridge.dock(capture()); });
  if (closeBtn) closeBtn.addEventListener('click', confirmAndClose);

  // Keep the find button lit while the in-file search panel is open, whether it
  // was opened from the button or CodeMirror's own Mod-f binding.
  if (container && searchBtn && window.MutationObserver) {
    const searchObserver = new MutationObserver(() => {
      searchBtn.classList.toggle('active', Boolean(container.querySelector('.cm-panels')));
    });
    searchObserver.observe(container, { childList: true, subtree: true });
  }

  // Secondary BrowserWindows do not inherit the main window's menu
  // accelerators, so bind the editor shortcuts locally.
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const key = (e.key || '').toLowerCase();
    if (key === 's') { e.preventDefault(); save(); }
    else if (key === 'f') {
      // When the editor is focused its own Mod-f binding owns this; handling it
      // here too would toggle the search panel twice.
      if (view && view.dom.contains(e.target)) return;
      e.preventDefault();
      toggleSearch();
    }
    else if (key === 'w') { e.preventDefault(); confirmAndClose(); }
  });

  if (bridge) {
    bridge.onLoad((state) => {
      if (dirty && state.path && state.path !== path) {
        if (!window.confirm('Discard unsaved changes to this file?')) return;
      }
      mount(state);
    });
    bridge.onRequestClose(() => confirmAndClose());

    bridge.getInitialState().then((state) => {
      if (state) mount(state);
      // Tell the source context it can safely unmount its inline editor now
      // (two-phase handoff: target is ready before the source tears down).
      return bridge.ready();
    });
  }
})();
