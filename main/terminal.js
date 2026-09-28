'use strict';

// Simple line-oriented command runner for the bottom terminal panel. This is
// deliberately NOT a PTY: commands run through the platform shell with
// `spawn(..., { shell: true })`, output is streamed back as plain text, and
// full-screen interactive programs (vim, top) are unsupported. Keeping it
// PTY-free avoids a native `node-pty` dependency and the packaging pain that
// comes with it.

const { spawn } = require('child_process');
const os = require('os');
const path = require('path');

// Per-run output ceiling. Once exceeded the process is killed and a truncation
// marker is appended so a runaway command can't exhaust renderer memory.
const MAX_OUTPUT_BYTES = 1024 * 1024;

// CSI/OSC/ESC sequences. Enough to keep the plain-text scrollback readable
// when a command emits color/cursor codes despite NO_COLOR.
const ANSI_RE =
  // eslint-disable-next-line no-control-regex
  /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

function stripAnsi(text) {
  return String(text).replace(ANSI_RE, '');
}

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

class TerminalRunner {
  constructor({ maxOutputBytes = MAX_OUTPUT_BYTES, platform = process.platform } = {}) {
    this.maxOutputBytes = maxOutputBytes;
    this.platform = platform;
    this._runs = new Map();
    this._seq = 0;
  }

  get running() {
    return this._runs.size > 0;
  }

  // Runs a single command. Only one may be active at a time; a second call is
  // rejected so output streams can't interleave. Returns `{ ok, id, cwd }` or
  // `{ ok: false, error }`.
  run(command, { cwd, onData, onExit } = {}) {
    const cmd = String(command == null ? '' : command).trim();
    if (!cmd) return { ok: false, error: 'Empty command' };
    if (this._runs.size > 0) {
      return { ok: false, error: 'A command is already running' };
    }

    const id = `t${++this._seq}`;
    const workdir = cwd || os.homedir();

    let child;
    try {
      child = spawn(cmd, {
        cwd: workdir,
        shell: true,
        // Detach on POSIX so we can signal the whole process group and not
        // leave orphaned children behind.
        detached: this.platform !== 'win32',
        env: {
          ...process.env,
          TERM: 'dumb',
          NO_COLOR: '1',
          FORCE_COLOR: '0',
        },
        windowsHide: true,
      });
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }

    const run = { id, child, bytes: 0, truncated: false, finished: false };
    this._runs.set(id, run);

    const finish = (info) => {
      if (run.finished) return;
      run.finished = true;
      this._runs.delete(id);
      if (typeof onExit === 'function') onExit(info);
    };

    // Cap + sanitize before handing a chunk to the renderer.
    const emit = (stream, chunk) => {
      if (!chunk || run.truncated) return;
      let text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      text = stripAnsi(text);

      const remaining = this.maxOutputBytes - run.bytes;
      if (remaining <= 0) {
        this._truncate(run, onData, stream);
        return;
      }
      const size = Buffer.byteLength(text, 'utf8');
      if (size > remaining) {
        // Slice on the byte budget; multibyte boundary artifacts are harmless
        // in a log view.
        text = text.slice(0, remaining);
        run.bytes = this.maxOutputBytes;
        this._truncate(run, onData, stream, text);
        return;
      }
      run.bytes += size;
      if (typeof onData === 'function') onData(stream, text);
    };

    child.stdout.on('data', (c) => emit('stdout', c));
    child.stderr.on('data', (c) => emit('stderr', c));

    child.on('error', (err) => {
      finish({ id, code: null, signal: null, error: err.message });
    });

    child.on('close', (code, signal) => {
      finish({
        id,
        code,
        signal: signal || null,
        truncated: run.truncated,
      });
    });

    return { ok: true, id, cwd: workdir };
  }

  _truncate(run, onData, stream, tail = '') {
    if (run.truncated) return;
    run.truncated = true;
    if (typeof onData === 'function') onData(stream, tail + '\n[output truncated]\n');
    this.kill(run.id);
  }

  kill(id) {
    const run = id ? this._runs.get(id) : this._runs.values().next().value;
    if (!run) return false;

    const signal = (sig) => {
      try {
        if (this.platform !== 'win32' && run.child.pid) {
          process.kill(-run.child.pid, sig);
        } else {
          run.child.kill(sig);
        }
      } catch {
        try { run.child.kill(sig); } catch {}
      }
    };

    signal('SIGTERM');
    // Escalate if the process ignores SIGTERM.
    const t = setTimeout(() => signal('SIGKILL'), 2000);
    if (t.unref) t.unref();
    return true;
  }

  killAll() {
    for (const id of Array.from(this._runs.keys())) this.kill(id);
  }
}

module.exports = {
  stripAnsi,
  resolveTerminalCwd,
  TerminalRunner,
  MAX_OUTPUT_BYTES,
};
