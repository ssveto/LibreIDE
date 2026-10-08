import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, rm } from './helpers/fixtures.mjs';

// The terminal is a real PTY-backed shell in production, but the native
// `node-pty` addon is built for the Electron ABI, so the harness points
// `LIBREIDE_PTY` at tests/ipc/helpers/ptyStub.cjs. All assertions here are about
// the wiring (start/input/resize/restart), not the shell itself.
let app = null;
let ws = null;

async function boot() {
  ws = makeWorkspace();
  app = await launchMain({
    settings: {
      sources: [{ path: ws, enabled: true, label: null }],
      activeService: 'deepseek',
      sidePanelWidth: null,
      terminalHeight: null,
    },
  });
  return app;
}

function channelData(channel) {
  return app.state.sentChannels
    .filter((c) => c.ch === channel)
    .map((c) => c.args[0] && c.args[0].data)
    .join('');
}

afterEach(() => {
  if (app) app.cleanup();
  app = null;
  if (ws) rm(ws);
  ws = null;
  if (globalThis.__libreidePtyProcs) globalThis.__libreidePtyProcs.length = 0;
});

describe('IPC: terminal state', () => {
  it('uses the first enabled source as the working directory', async () => {
    await boot();
    const state = await app.invoke('terminal-get-state');
    expect(state.cwd).toBe(ws);
    expect(state.open).toBe(false);
    expect(state.running).toBe(false);
  });

  it('toggles open state and returns it', async () => {
    await boot();
    expect(await app.invoke('terminal-set-open', true)).toBe(true);
    expect(await app.invoke('terminal-get-state')).toMatchObject({ open: true });
    expect(await app.invoke('terminal-set-open', false)).toBe(false);
    expect(await app.invoke('terminal-get-state')).toMatchObject({ open: false });
  });

  it('persists a clamped panel height', async () => {
    await boot();
    const height = await app.invoke('terminal-set-height', 9999, true);
    expect(height).toBeLessThanOrEqual(700);
    expect(app.readSettings().terminalHeight).toBe(height);
  });
});

describe('IPC: terminal session', () => {
  it('auto-starts a shell when the panel opens', async () => {
    await boot();
    await app.invoke('terminal-set-open', true);
    const state = await app.invoke('terminal-get-state');
    expect(state.running).toBe(true);
    expect(state.pid).toBeGreaterThan(0);
    expect(state.cwd).toBe(ws);
  });

  it('pipes input into the PTY and streams output back', async () => {
    await boot();
    await app.invoke('terminal-set-open', true);
    await app.send('terminal-input', { data: 'printf hi\n' });
    expect(channelData('terminal-data')).toContain('printf hi\n');
  });

  it('accepts a fitted grid size without dropping the session', async () => {
    await boot();
    await app.invoke('terminal-set-open', true);
    await app.send('terminal-resize', { cols: 120, rows: 40 });
    const state = await app.invoke('terminal-get-state');
    expect(state.running).toBe(true);
  });

  it('keeps the shell alive when the panel is closed', async () => {
    await boot();
    await app.invoke('terminal-set-open', true);
    const pid = (await app.invoke('terminal-get-state')).pid;
    await app.invoke('terminal-set-open', false);
    const state = await app.invoke('terminal-get-state');
    expect(state.open).toBe(false);
    expect(state.running).toBe(true);
    expect(state.pid).toBe(pid);
  });

  it('restart replaces the shell', async () => {
    await boot();
    await app.invoke('terminal-set-open', true);
    const first = (await app.invoke('terminal-get-state')).pid;

    const result = await app.invoke('terminal-restart');
    expect(result.ok).toBe(true);
    const state = await app.invoke('terminal-get-state');
    expect(state.running).toBe(true);
    expect(state.pid).not.toBe(first);
    // Restarting is deliberate: it must not surface as a shell exit.
    expect(app.state.sentChannels.some((c) => c.ch === 'terminal-exit')).toBe(false);
  });

  it('reports shell exit and clears running', async () => {
    await boot();
    await app.invoke('terminal-set-open', true);
    const proc = globalThis.__libreidePtyProcs.at(-1);
    expect(proc).toBeTruthy();

    proc._exit({ exitCode: 3, signal: 0 });
    await new Promise((r) => setTimeout(r, 0));

    const state = await app.invoke('terminal-get-state');
    expect(state.running).toBe(false);
    const exit = app.state.sentChannels.find((c) => c.ch === 'terminal-exit');
    expect(exit.args[0]).toMatchObject({ exitCode: 3 });
  });
});
