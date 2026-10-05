(() => {
  const api = window.terminal;

  const fab = document.getElementById('fab');
  const resizer = document.getElementById('resizer');
  const cwdEl = document.getElementById('cwd');
  const statusEl = document.getElementById('status');
  const outputEl = document.getElementById('output');
  const inputRow = document.getElementById('inputRow');
  const inputEl = document.getElementById('input');
  const runBtn = document.getElementById('runBtn');
  const killBtn = document.getElementById('killBtn');
  const clearBtn = document.getElementById('clearBtn');

  let running = false;
  let currentCwd = '';
  const history = [];
  let historyIndex = -1;
  let draft = '';

  // ---------- Rendering ----------

  function appendLine(text, kind) {
    const line = document.createElement('div');
    if (kind) line.className = `term-line-${kind}`;
    line.textContent = text;
    outputEl.appendChild(line);
    outputEl.scrollTop = outputEl.scrollHeight;
  }

  // Output chunks are appended as text nodes (never innerHTML) so arbitrary
  // command output can't inject markup.
  function appendChunk(text, kind) {
    if (!text) return;
    const node = document.createElement('span');
    if (kind) node.className = `term-line-${kind}`;
    node.textContent = text;
    outputEl.appendChild(node);
    outputEl.scrollTop = outputEl.scrollHeight;
  }

  function setStatus(text, kind = '') {
    statusEl.textContent = text || '';
    statusEl.classList.toggle('running', kind === 'running');
    statusEl.classList.toggle('ok', kind === 'ok');
    statusEl.classList.toggle('error', kind === 'error');
  }

  function setRunning(value) {
    running = value;
    killBtn.classList.toggle('hidden', !value);
    runBtn.disabled = value;
  }

  function applyState(state) {
    if (!state) return;
    const open = Boolean(state.open);
    document.body.classList.toggle('collapsed', !open);
    fab.title = open ? 'Minimize terminal' : 'Open terminal';
    fab.setAttribute('aria-label', fab.title);
    if (typeof state.cwd === 'string') {
      currentCwd = state.cwd;
      cwdEl.textContent = state.cwd;
      cwdEl.title = state.cwd;
    }
    if (state.running && !running) {
      setRunning(true);
      setStatus('running…', 'running');
    }
    if (open) focusInput();
  }

  // ---------- Commands ----------

  async function runCommand(command) {
    const cmd = String(command || '').trim();
    if (!cmd || running) return;

    appendLine(`$ ${cmd}`, 'cmd');
    history.push(cmd);
    historyIndex = -1;
    draft = '';

    setRunning(true);
    setStatus('running…', 'running');

    let res;
    try {
      res = await api.run(cmd);
    } catch (err) {
      res = { ok: false, error: err && err.message ? err.message : String(err) };
    }

    if (!res || !res.ok) {
      appendLine(res && res.error ? res.error : 'Failed to start command', 'stderr');
      setRunning(false);
      setStatus('', '');
      inputEl.focus();
    }
  }

  function focusInput() {
    setTimeout(() => inputEl.focus(), 0);
  }

  // ---------- Events ----------

  if (api.onOutput) {
    api.onOutput((payload) => {
      if (!payload) return;
      appendChunk(payload.data, payload.stream === 'stderr' ? 'stderr' : null);
    });
  }

  if (api.onExit) {
    api.onExit((info) => {
      setRunning(false);
      if (!info) {
        setStatus('', '');
      } else if (info.error) {
        appendLine(info.error, 'stderr');
        setStatus('error', 'error');
      } else if (info.signal) {
        appendLine(`[terminated by ${info.signal}]`, 'meta');
        setStatus('stopped', 'error');
      } else {
        appendLine(`[exit ${info.code}]`, 'meta');
        setStatus(`exit ${info.code}`, info.code === 0 ? 'ok' : 'error');
      }
      inputEl.focus();
    });
  }

  if (api.onState) {
    api.onState((state) => applyState(state));
  }

  inputRow.addEventListener('submit', (e) => {
    e.preventDefault();
    if (running) return;
    const value = inputEl.value;
    inputEl.value = '';
    runCommand(value);
  });

  // Ctrl+C stops the running command even if the input isn't focused.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'c' && e.ctrlKey && running) {
      e.preventDefault();
      api.kill();
    }
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      if (history.length === 0) return;
      e.preventDefault();
      if (historyIndex === -1) {
        draft = inputEl.value;
        historyIndex = history.length - 1;
      } else if (historyIndex > 0) {
        historyIndex -= 1;
      }
      inputEl.value = history[historyIndex];
    } else if (e.key === 'ArrowDown') {
      if (historyIndex === -1) return;
      e.preventDefault();
      if (historyIndex < history.length - 1) {
        historyIndex += 1;
        inputEl.value = history[historyIndex];
      } else {
        historyIndex = -1;
        inputEl.value = draft;
      }
    }
  });

  clearBtn.addEventListener('click', () => {
    outputEl.replaceChildren();
    setStatus(running ? 'running…' : '', running ? 'running' : '');
  });

  if (killBtn) {
    killBtn.addEventListener('click', () => api.kill());
  }

  // Toggle through main so the native view is resized *before* the renderer
  // switches layout; otherwise the pill is clipped by the still-small view.
  async function setOpen(open) {
    let next = Boolean(open);
    try {
      next = Boolean(await api.setOpen(next));
    } catch {}
    applyState({ open: next });
    if (next) focusInput();
  }

  fab.addEventListener('click', () => {
    setOpen(document.body.classList.contains('collapsed'));
  });

  // ---------- Vertical resize ----------

  let dragHeight = 240;
  resizer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add('dragging');

    const onMove = (ev) => {
      const next = Math.max(120, window.innerHeight - ev.clientY);
      dragHeight = next;
      api.setHeight(next, false);
    };
    const onUp = () => {
      resizer.removeEventListener('pointermove', onMove);
      resizer.removeEventListener('pointerup', onUp);
      try { resizer.releasePointerCapture(e.pointerId); } catch {}
      resizer.classList.remove('dragging');
      api.setHeight(dragHeight, true);
    };
    resizer.addEventListener('pointermove', onMove);
    resizer.addEventListener('pointerup', onUp);
  });

  // ---------- Init ----------

  (async () => {
    try {
      applyState(await api.getState());
    } catch {}
    if (!document.body.classList.contains('collapsed')) focusInput();
  })();
})();
