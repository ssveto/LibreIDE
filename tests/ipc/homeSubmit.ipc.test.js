import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';

let app = null;

afterEach(() => {
  if (app) app.cleanup();
  app = null;
});

const boot = () =>
  launchMain({ settings: { workspaces: [], activeService: 'deepseek', sidePanelWidth: null } });

describe('IPC: Home auto-submit', () => {
  it('is off by default and never fires a send', async () => {
    app = await boot();
    expect(await app.invoke('get-auto-submit')).toBe(false);
    app.state.inputEvents.length = 0;

    const res = await app.invoke('submit-prompt', { service: 'deepseek', prompt: 'hello' });
    expect(res.ok).toBe(true);
    expect(res.submitted).toBe(false);
    expect(app.state.inputEvents).toHaveLength(0);
  });

  it('fires a Return key after inserting when enabled', async () => {
    app = await boot();
    expect(await app.invoke('set-auto-submit', true)).toBe(true);
    app.state.inputEvents.length = 0;

    const res = await app.invoke('submit-prompt', { service: 'deepseek', prompt: 'hello' });
    expect(res.ok).toBe(true);
    expect(res.submitted).toBe(true);

    const kinds = app.state.inputEvents.map((e) => `${e.type}:${e.keyCode}`);
    expect(kinds).toContain('keyDown:Return');
    expect(kinds).toContain('keyUp:Return');
  });

  it('persists the toggle', async () => {
    app = await boot();
    await app.invoke('set-auto-submit', true);
    expect(app.readSettings().autoSubmit).toBe(true);
  });
});
