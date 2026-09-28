import { describe, it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';

import {
  stripAnsi,
  resolveTerminalCwd,
  TerminalRunner,
  MAX_OUTPUT_BYTES,
} from '../../main/terminal.js';

describe('stripAnsi', () => {
  it('removes SGR color codes', () => {
    expect(stripAnsi('\u001b[31mred\u001b[0m')).toBe('red');
  });

  it('removes cursor/erase sequences', () => {
    expect(stripAnsi('a\u001b[2Kb\u001b[1;1Hc')).toBe('abc');
  });

  it('leaves plain text untouched', () => {
    expect(stripAnsi('plain text')).toBe('plain text');
  });

  it('coerces non-strings', () => {
    expect(stripAnsi(42)).toBe('42');
  });
});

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

function runCollect(runner, command, opts = {}) {
  return new Promise((resolve) => {
    let out = '';
    const result = runner.run(command, {
      ...opts,
      onData: (_stream, data) => { out += data; },
      onExit: (info) => resolve({ ...info, out }),
    });
    if (!result.ok) resolve({ ...result, out });
  });
}

describe('TerminalRunner', () => {
  it('runs a command and streams stdout', async () => {
    const runner = new TerminalRunner();
    const res = await runCollect(runner, 'printf hello');
    expect(res.out).toBe('hello');
    expect(res.code).toBe(0);
  });

  it('captures stderr separately', async () => {
    const runner = new TerminalRunner();
    const chunks = [];
    await new Promise((resolve) => {
      runner.run('printf oops >&2', {
        onData: (stream, data) => chunks.push({ stream, data }),
        onExit: resolve,
      });
    });
    expect(chunks).toEqual([{ stream: 'stderr', data: 'oops' }]);
  });

  it('rejects an empty command', () => {
    const runner = new TerminalRunner();
    expect(runner.run('   ')).toMatchObject({ ok: false });
  });

  it('rejects a second concurrent command', async () => {
    const runner = new TerminalRunner();
    const first = runCollect(runner, 'sleep 5');
    expect(runner.running).toBe(true);
    const second = runner.run('printf nope');
    expect(second).toMatchObject({ ok: false });
    expect(second.error).toMatch(/already running/i);
    runner.killAll();
    await first;
  });

  it('kills a running command', async () => {
    const runner = new TerminalRunner();
    const done = runCollect(runner, 'sleep 30');
    await new Promise((r) => setTimeout(r, 150));
    expect(runner.kill()).toBe(true);
    const res = await done;
    expect(res.signal).toBe('SIGTERM');
    expect(runner.running).toBe(false);
  });

  it('truncates output past the cap and stops the process', async () => {
    const runner = new TerminalRunner({ maxOutputBytes: 8 });
    const res = await runCollect(runner, 'printf abcdefghijklmnop');
    expect(res.out).toContain('abcdefgh');
    expect(res.out).toContain('[output truncated]');
  });

  it('exposes a 1 MB default cap', () => {
    expect(MAX_OUTPUT_BYTES).toBe(1024 * 1024);
  });
});
