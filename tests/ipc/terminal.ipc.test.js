import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, rm } from './helpers/fixtures.mjs';

// All commands here are local shell builtins/utilities (`printf`, `sleep`). No
// network access, no chat services: the harness boots main.js with LIBREIDE_TEST=1.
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

async function waitFor(predicate, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

function terminalOutput() {
  return app.state.sentChannels
    .filter((c) => c.ch === 'terminal-output')
    .map((c) => c.args[0].data)
    .join('');
}

afterEach(() => {
  if (app) app.cleanup();
  app = null;
  if (ws) rm(ws);
  ws = null;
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

describe('IPC: terminal-run', () => {
  it('streams stdout and reports the exit code', async () => {
    await boot();
    const result = await app.invoke('terminal-run', { command: 'printf hello' });
    expect(result).toMatchObject({ ok: true, cwd: ws });

    expect(await waitFor(() =>
      app.state.sentChannels.some((c) => c.ch === 'terminal-exit')
    )).toBe(true);

    expect(terminalOutput()).toContain('hello');
    const exit = app.state.sentChannels.find((c) => c.ch === 'terminal-exit');
    expect(exit.args[0]).toMatchObject({ code: 0 });
  });

  it('rejects a second command while one is running', async () => {
    await boot();
    const first = await app.invoke('terminal-run', { command: 'sleep 5' });
    expect(first.ok).toBe(true);

    const second = await app.invoke('terminal-run', { command: 'printf nope' });
    expect(second).toMatchObject({ ok: false });
    expect(second.error).toMatch(/already running/i);

    await app.invoke('terminal-kill');
  });

  it('kills a running command', async () => {
    await boot();
    const first = await app.invoke('terminal-run', { command: 'sleep 30' });
    expect(first.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 150));

    expect(await app.invoke('terminal-kill')).toBe(true);
    expect(await waitFor(() =>
      app.state.sentChannels.some((c) => c.ch === 'terminal-exit')
    )).toBe(true);

    const exit = app.state.sentChannels.find((c) => c.ch === 'terminal-exit');
    expect(exit.args[0].signal).toBe('SIGTERM');
  });

  it('rejects an empty command', async () => {
    await boot();
    const result = await app.invoke('terminal-run', { command: '   ' });
    expect(result).toMatchObject({ ok: false });
  });
});
