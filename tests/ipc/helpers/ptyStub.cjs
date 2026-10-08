'use strict';

// Minimal `node-pty` stand-in for the IPC tests. The real module is a native
// addon built for Electron's ABI, so it can't be loaded by the plain-Node test
// harness. `main/terminal.js` requires whatever `LIBREIDE_PTY` points at.
//
// Kept deliberately tiny: it records writes/resizes, echoes writes back through
// `onData` (so a round-trip can be asserted), and lets a test force an exit.
let nextPid = 4000;

// All spawned fake processes, so a test can drive an exit/emit directly. Stored
// on globalThis because main.js loads this file through Node's native require
// while the test imports it through Vitest's runner — the two don't share a
// module instance, but they do share the realm.
const procs = (globalThis.__libreidePtyProcs = globalThis.__libreidePtyProcs || []);

function spawn(shell, args, opts = {}) {
  const dataCbs = [];
  const exitCbs = [];
  const proc = {
    pid: nextPid++,
    shell,
    args,
    cols: opts.cols || 80,
    rows: opts.rows || 24,
    cwd: opts.cwd,
    env: opts.env,
    written: [],
    resized: [],
    disposed: false,
    onData(cb) { dataCbs.push(cb); },
    onExit(cb) { exitCbs.push(cb); },
    write(data) {
      proc.written.push(data);
      for (const cb of dataCbs) cb(data);
    },
    resize(cols, rows) {
      proc.cols = cols;
      proc.rows = rows;
      proc.resized.push([cols, rows]);
    },
    kill() {
      proc.disposed = true;
      for (const cb of exitCbs) cb({ exitCode: 0, signal: 0 });
    },
    _emit(data) { for (const cb of dataCbs) cb(data); },
    _exit(info) { for (const cb of exitCbs) cb(info || { exitCode: 0, signal: 0 }); },
  };
  procs.push(proc);
  return proc;
}

module.exports = { spawn, procs, get lastPid() { return nextPid - 1; } };