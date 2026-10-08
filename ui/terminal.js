import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';

// Terminal overlay renderer. xterm.js owns all escape-sequence rendering; the
// main process only pumps raw PTY bytes in and keystrokes out. This file is
// bundled to ui/terminal.bundle.js by `npm run build:terminal`.
(() => {
  const api = window.terminal;
  const host = document.getElementById('terminal');
  const cwdEl = document.getElementById('cwd');
  const statusEl = document.getElementById('status');
  const clearBtn = document.getElementById('clearBtn');
  const restartBtn = document.getElementById('restartBtn');
  const closeBtn = document.getElementById('closeBtn');
  const resizer = document.getElementById('resizer');

  const term = new Terminal({
    cursorBlink: true,
    cursorStyle: 'block',
    fontFamily: '"SFMono-Regular", "Menlo", "Consolas", "Liberation Mono", monospace',
    fontSize: 12.5,
    lineHeight: 1.2,
    scrollback: 5000,
    allowProposedApi: true,
    macOptionIsMeta: true,
    theme: {
      background: '#1c1c1e',
      foreground: '#e6e6e6',
      cursor: '#e6e6e6',
      cursorAccent: '#1c1c1e',
      selectionBackground: '#3a3a3e',
      black: '#1c1c1e',
      red: '#ff6b6b',
      green: '#5ddc7a',
      yellow: '#ffd479',
      blue: '#4c9aff',
      magenta: '#c792ea',
      cyan: '#7fdbca',
      white: '#e6e6e6',
      brightBlack: '#6b6b73',
      brightRed: '#ff8f8f',
      brightGreen: '#8ff0a4',
      brightYellow: '#ffe0a3',
      brightBlue: '#82b6ff',
      brightMagenta: '#ddb6ff',
      brightCyan: '#a3f0e0',
      brightWhite: '#ffffff',
    },
  });

  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);

  // WebGL is the fast path. If WebGL2 is unavailable (e.g. `--disable-gpu` in a
  // VM) the addon throws or loses its context; xterm then falls back to its
  // built-in DOM renderer.
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch {}

  function setStatus(text, kind = '') {
    statusEl.textContent = text || '';
    statusEl.classList.toggle('running', kind === 'running');
    statusEl.classList.toggle('error', kind === 'error');
  }

  let resizeRaf = 0;
  function doFit() {
    if (document.body.classList.contains('collapsed')) return;
    try {
      fit.fit();
    } catch {
      return;
    }
    api.sendResize(term.cols, term.rows);
  }
  function scheduleFit() {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(doFit);
  }

  function applyState(state) {
    if (!state) return;
    const open = Boolean(state.open);
    document.body.classList.toggle('collapsed', !open);
    if (typeof state.cwd === 'string') {
      cwdEl.textContent = state.cwd;
      cwdEl.title = state.cwd;
    }
    if (!open) return;
    if (state.running) setStatus('');
    scheduleFit();
    setTimeout(() => term.focus(), 0);
  }

  // ---------- PTY <-> xterm ----------

  term.onData((data) => api.sendInput(data));

  if (api.onData) {
    api.onData((payload) => {
      if (payload && payload.data) term.write(payload.data);
    });
  }

  if (api.onExit) {
    api.onExit((info) => {
      if (!info) return;
      if (info.error) {
        setStatus(info.error, 'error');
      } else if (info.signal) {
        setStatus(`stopped (${info.signal})`, 'error');
      } else {
        const code = info.exitCode != null ? info.exitCode : info.code;
        setStatus(`shell exited (${code == null ? 0 : code})`, 'error');
      }
    });
  }

  if (api.onState) api.onState(applyState);

  // ---------- Resize ----------

  const ro = new ResizeObserver(scheduleFit);
  ro.observe(host);
  window.addEventListener('resize', scheduleFit);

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

  // ---------- Controls ----------

  clearBtn.addEventListener('click', () => {
    term.clear();
    term.focus();
  });

  restartBtn.addEventListener('click', async () => {
    term.reset();
    setStatus('');
    try { await api.restart(); } catch {}
    scheduleFit();
    term.focus();
  });

  closeBtn.addEventListener('click', async () => {
    try { await api.setOpen(false); } catch {}
  });

  // Read-only hook so the E2E suite can assert on the rendered buffer without
  // depending on which renderer xterm chose.
  window.__libreideTerminalText = () => {
    const buf = term.buffer.active;
    let out = '';
    for (let i = 0; i < buf.length; i += 1) {
      const line = buf.getLine(i);
      out += (line ? line.translateToString(true) : '') + '\n';
    }
    return out;
  };

  // ---------- Init ----------

  (async () => {
    try { applyState(await api.getState()); } catch {}
    scheduleFit();
  })();
})();
