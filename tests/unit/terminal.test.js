import { describe, it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';

import {
  resolveTerminalCwd,
  defaultShell,
  shellArgs,
  TerminalSession,
  TerminalManager,
  DEFAULT_COLS,
  DEFAULT_ROWS,
} from '../../main/terminal.js';

// A stand-in for the `node-pty` module. The real one is a native addon built
// for Electron's ABI and cannot load under plain Node.
function fakePty({ throwOnSpawn = false } = {}) {
  const procs = [];
  return {
    procs,
    spawn(shell, args, opts) {
      if (throwOnSpawn) throw new Error('spawn failed');
      const dataCbs = [];
      const exitCbs = [];
      const proc = {
        pid: 1000 + procs.length,
        shell,
        args,
        opts,
        writes: [],
        resizes: [],
        killed: false,
        onData(cb) { dataCbs.push(cb); },
        onExit(cb) { exitCbs.push(cb); },
        write(data) { proc.writes.push(data); },
        resize(cols, rows) { proc.resizes.push([cols, rows]); },
        kill() {
          proc.killed = true;
          for (const cb of exitCbs) cb({ exitCode: 0, signal: 0 });
        },
        emit(data) { for (const cb of dataCbs) cb(data); },
      };
      procs.push(proc);
      return proc;
    },
  };
}

describe('resolveTerminalCwd', () => {
  it('uses the first enabled source', () => {
    const sources = [
      { path: '/tmp/disabled', enabled: false },
      { path: '/tmp/enabled', enabled: true },
      { path: '/tmp/other', enabled: true },
    ];
    expect(resolveTerminalCwd(sources, '/fallback')).toBe('/tmp/enabled');
  });

  it('treats a missing enabled flag as enabled', () => {
    expect(resolveTerminalCwd([{ path: '/tmp/one' }], '/fallback')).toBe('/tmp/one');
  });

  it('falls back when no source is enabled', () => {
    expect(resolveTerminalCwd([{ path: '/tmp/off', enabled: false }], '/fallback'))
      .toBe('/fallback');
  });

  it('falls back for a non-array', () => {
    expect(resolveTerminalCwd(null, '/fallback')).toBe('/fallback');
  });

  it('defaults the fallback to the home directory', () => {
    expect(resolveTerminalCwd([], undefined)).toBe(os.homedir());
  });

  it('resolves relative paths', () => {
    expect(resolveTerminalCwd([{ path: 'rel' }], '/fallback'))
      .toBe(path.resolve('rel'));
  });
});

describe('defaultShell', () => {
  it('honors LIBREIDE_SHELL', () => {
    expect(defaultShell('linux', { LIBREIDE_SHELL: '/bin/zsh', SHELL: '/bin/bash' }))
      .toBe('/bin/zsh');
  });

  it('uses $SHELL on POSIX', () => {
    expect(defaultShell('linux', { SHELL: '/bin/fish' })).toBe('/bin/fish');
  });

  it('falls back to /bin/bash on POSIX', () => {
    expect(defaultShell('linux', {})).toBe('/bin/bash');
  });

  it('uses COMSPEC on Windows when present', () => {
    expect(defaultShell('win32', { COMSPEC: 'C:\\Windows\\System32\\cmd.exe' }))
      .toBe('C:\\Windows\\System32\\cmd.exe');
  });

  it('falls back to powershell.exe on Windows', () => {
    expect(defaultShell('win32', {})).toBe('powershell.exe');
  });
});

describe('shellArgs', () => {
  it('needs no flags — a PTY-attached shell is already interactive', () => {
    expect(shellArgs()).toEqual([]);
  });
});

describe('TerminalSession', () => {
  it('spawns a 256-color PTY and forwards output', () => {
    const pty = fakePty();
    const chunks = [];
    const session = new TerminalSession({
      pty,
      shell: '/bin/bash',
      cwd: '/work',
      env: { TERM: 'xterm-256color' },
      onData: (d) => chunks.push(d),
    });

    const res = session.start();
    expect(res).toMatchObject({ ok: true, cwd: '/work' });
    expect(session.running).toBe(true);

    const proc = pty.procs[0];
    expect(proc.shell).toBe('/bin/bash');
    expect(proc.opts).toMatchObject({ name: 'xterm-256color', cols: DEFAULT_COLS, rows: DEFAULT_ROWS });
    proc.emit('hello');
    expect(chunks).toEqual(['hello']);
  });

  it('forwards writes and resizes to the PTY', () => {
    const pty = fakePty();
    const session = new TerminalSession({ pty, shell: '/bin/bash' });
    session.start();
    const proc = pty.procs[0];

    expect(session.write('ls\r')).toBe(true);
    expect(proc.writes).toEqual(['ls\r']);

    expect(session.resize(120, 40)).toBe(true);
    expect(proc.resizes).toEqual([[120, 40]]);
    expect(session.cols).toBe(120);
    expect(session.rows).toBe(40);
  });

  it('reports exit and stops running', () => {
    const pty = fakePty();
    const exits = [];
    const session = new TerminalSession({
      pty, shell: '/bin/bash', onExit: (info) => exits.push(info),
    });
    session.start();
    pty.procs[0].kill();

    expect(session.running).toBe(false);
    expect(session.pid).toBe(null);
    expect(exits).toEqual([{ exitCode: 0, signal: 0 }]);
  });

  it('returns an error when the PTY cannot spawn', () => {
    const session = new TerminalSession({ pty: fakePty({ throwOnSpawn: true }), shell: '/bin/bash' });
    expect(session.start()).toMatchObject({ ok: false, error: 'spawn failed' });
    expect(session.running).toBe(false);
  });

  it('dispose kills the PTY', () => {
    const pty = fakePty();
    const session = new TerminalSession({ pty, shell: '/bin/bash' });
    session.start();
    expect(session.dispose()).toBe(true);
    expect(pty.procs[0].killed).toBe(true);
    expect(session.running).toBe(false);
  });

  it('does not emit a shell-exit event on a deliberate dispose', () => {
    const pty = fakePty();
    const exits = [];
    const session = new TerminalSession({
      pty, shell: '/bin/bash', onExit: (info) => exits.push(info),
    });
    session.start();
    session.dispose();
    expect(pty.procs[0].killed).toBe(true);
    expect(exits).toEqual([]);
  });
});

describe('TerminalManager', () => {
  it('starts one session and reports running/pid', () => {
    const pty = fakePty();
    const mgr = new TerminalManager({ loadPty: () => pty, shell: '/bin/bash' });

    const res = mgr.start({ cwd: '/work' });
    expect(res.ok).toBe(true);
    expect(mgr.running).toBe(true);
    expect(mgr.pid).toBe(pty.procs[0].pid);
    expect(pty.procs[0].opts.env.TERM).toBe('xterm-256color');
    expect(pty.procs[0].opts.env.COLORTERM).toBe('truecolor');
  });

  it('does not spawn a second shell while one is running', () => {
    const pty = fakePty();
    const mgr = new TerminalManager({ loadPty: () => pty, shell: '/bin/bash' });
    mgr.start({});
    const second = mgr.start({});
    expect(second).toMatchObject({ ok: true, alreadyRunning: true });
    expect(pty.procs).toHaveLength(1);
  });

  it('dispose tears the session down', () => {
    const pty = fakePty();
    const mgr = new TerminalManager({ loadPty: () => pty, shell: '/bin/bash' });
    mgr.start({});
    expect(mgr.dispose()).toBe(true);
    expect(mgr.running).toBe(false);
    expect(mgr.pid).toBe(null);
  });

  it('surfaces a loader failure instead of throwing', () => {
    const mgr = new TerminalManager({
      loadPty: () => { throw new Error('no native module'); },
      shell: '/bin/bash',
    });
    expect(mgr.start({})).toMatchObject({ ok: false, error: 'no native module' });
    expect(mgr.running).toBe(false);
  });
});
