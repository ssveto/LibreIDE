'use strict';

// PTY-backed terminal for the bottom panel. Unlike the old line-oriented
// command runner, this spawns a real pseudo-terminal via `node-pty`, so the
// shell is interactive, keeps state (cwd/env/aliases), and full-screen programs
// (vim, htop, ssh, git rebase -i) work. Raw bytes flow straight to the xterm.js
// view in the renderer, which owns all escape-sequence rendering.
//
// `node-pty` is a native module, so it is required lazily (only when a session
// actually starts) and can be swapped for a stub via `LIBREIDE_PTY` (an absolute
// module path) so the IPC/unit tests never load the Electron-ABI binary under
// plain Node.

const os = require('os');
const path = require('path');

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;

// The primary working directory is the first *enabled* source, mirroring how
// `enabledSourcePaths()` drives the index. Falls back to the home directory
// when nothing is configured.
function resolveTerminalCwd(sources, fallback) {
  const fb = fallback || os.homedir();
  if (!Array.isArray(sources)) return fb;
  const enabled = sources.find(
    (s) => s && typeof s.path === 'string' && s.enabled !== false
  );
  return enabled ? path.resolve(enabled.path) : fb;
}

// The shell to launch. Honors LIBREIDE_SHELL (used by tests to pin a
// deterministic shell), then the platform default: `$SHELL` on POSIX,
// `%COMSPEC%` (or PowerShell) on Windows.
function defaultShell(platform = process.platform, env = process.env) {
  if (env.LIBREIDE_SHELL) return env.LIBREIDE_SHELL;
  if (platform === 'win32') return env.COMSPEC || 'powershell.exe';
  return env.SHELL || '/bin/bash';
}

// A child shell attached to a PTY is already interactive; no extra args needed.
function shellArgs() {
  return [];
}

function loadNodePty() {
  // Tests point LIBREIDE_PTY at a stub module so main.js can boot under plain
  // Node without the Electron-ABI native binary.
  const override = process.env.LIBREIDE_PTY;
  // eslint-disable-next-line global-require, import/no-dynamic-require
  if (override) return require(path.resolve(override));
  // eslint-disable-next-line global-require
  return require('node-pty');
}

// One PTY-backed shell. Kept dumb on purpose: it forwards data and resize
// events and knows nothing about the renderer or IPC.
class TerminalSession {
  constructor({
    pty,
    shell,
    args = [],
    cwd,
    env,
    cols = DEFAULT_COLS,
    rows = DEFAULT_ROWS,
    onData,
    onExit,
  } = {}) {
    this.pty = pty;
    this.shell = shell;
    this.args = args;
    this.cwd = cwd || os.homedir();
    this.env = env || process.env;
    this.cols = cols;
    this.rows = rows;
    this.onData = onData;
    this.onExit = onExit;
    this.running = false;
    this.pid = null;
    this._proc = null;
    this._disposed = false;
  }

  start() {
    if (this.running) return { ok: false, error: 'Terminal session already running' };

    let proc;
    try {
      proc = this.pty.spawn(this.shell, this.args, {
        name: 'xterm-256color',
        cols: this.cols,
        rows: this.rows,
        cwd: this.cwd,
        env: this.env,
      });
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }

    this._proc = proc;
    this.running = true;
    this.pid = proc.pid;

    proc.onData((data) => {
      if (typeof this.onData === 'function') this.onData(data);
    });
    proc.onExit((info) => {
      this.running = false;
      this.pid = null;
      this._proc = null;
      // A deliberate dispose()/restart must not surface as a shell exit.
      if (this._disposed) return;
      if (typeof this.onExit === 'function') this.onExit(info || {});
    });

    return { ok: true, pid: this.pid, cols: this.cols, rows: this.rows, cwd: this.cwd };
  }

  write(data) {
    if (!this._proc) return false;
    try {
      this._proc.write(data);
      return true;
    } catch {
      return false;
    }
  }

  resize(cols, rows) {
    const c = Math.max(1, Math.floor(Number(cols)) || 0);
    const r = Math.max(1, Math.floor(Number(rows)) || 0);
    if (!c || !r) return false;
    this.cols = c;
    this.rows = r;
    if (!this._proc) return false;
    try {
      this._proc.resize(c, r);
      return true;
    } catch {
      return false;
    }
  }

  dispose() {
    if (!this._proc) return false;
    const proc = this._proc;
    this._disposed = true;
    this._proc = null;
    this.running = false;
    try {
      proc.kill();
    } catch {}
    return true;
  }
}

// Owns the single terminal session. A closed panel keeps the shell alive; a
// `dispose()`/restart tears it down explicitly.
class TerminalManager {
  constructor({
    loadPty = loadNodePty,
    shell,
    platform = process.platform,
    env = process.env,
  } = {}) {
    this._loadPty = loadPty;
    this._platform = platform;
    this._env = env;
    this._shell = shell || defaultShell(platform, env);
    this.session = null;
  }

  get running() {
    return Boolean(this.session && this.session.running);
  }

  get pid() {
    return this.session ? this.session.pid : null;
  }

  // Starts the shell if it isn't already running. Returns `{ ok, ... }`.
  start({ cwd, cols, rows, onData, onExit } = {}) {
    if (this.running) {
      return {
        ok: true,
        alreadyRunning: true,
        pid: this.pid,
        cols: this.session.cols,
        rows: this.session.rows,
        cwd: this.session.cwd,
      };
    }

    let pty;
    try {
      pty = this._loadPty();
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }

    const env = { ...this._env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
    const session = new TerminalSession({
      pty,
      shell: this._shell,
      args: shellArgs(),
      cwd,
      env,
      cols,
      rows,
      onData: (data) => { if (typeof onData === 'function') onData(data); },
      onExit: (info) => { if (typeof onExit === 'function') onExit(info); },
    });

    const result = session.start();
    if (!result.ok) return result;
    this.session = session;
    return result;
  }

  write(data) {
    return this.session ? this.session.write(data) : false;
  }

  resize(cols, rows) {
    return this.session ? this.session.resize(cols, rows) : false;
  }

  dispose() {
    if (!this.session) return false;
    const ok = this.session.dispose();
    this.session = null;
    return ok;
  }
}

module.exports = {
  resolveTerminalCwd,
  defaultShell,
  shellArgs,
  loadNodePty,
  TerminalSession,
  TerminalManager,
  DEFAULT_COLS,
  DEFAULT_ROWS,
};
