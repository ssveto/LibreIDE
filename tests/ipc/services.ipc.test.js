import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';

let app = null;

afterEach(() => {
  if (app) app.cleanup();
  app = null;
});

async function boot(settings, overrides = {}) {
  app = await launchMain({
    settings: settings || { workspaces: [], activeService: 'deepseek', sidePanelWidth: null },
    ...overrides,
  });
  return app;
}

describe('IPC: switch-service', () => {
  it('rejects an unknown service', async () => {
    await boot();
    const res = await app.invoke('switch-service', 'myspace');
    expect(res).toEqual({ success: false, error: 'Unknown service: myspace' });
  });

  it('is a no-op when switching to the already-active service', async () => {
    await boot();
    const before = app.readSettings();
    const res = await app.invoke('switch-service', 'deepseek');
    expect(res).toEqual({ success: true, activeService: 'deepseek' });
    expect(app.readSettings().activeService).toBe(before.activeService);
  });

  it('persists a real switch and creates the view lazily', async () => {
    await boot();
    const res = await app.invoke('switch-service', 'claude');
    expect(res).toEqual({ success: true, activeService: 'claude' });
    expect(app.readSettings().activeService).toBe('claude');
  });
});

describe('IPC: get-active-service (URL mapping)', () => {
  it('maps known chat hosts', async () => {
    await boot();
    expect(await app.invokeAs('https://chat.deepseek.com/a/chat', 'get-active-service')).toBe('deepseek');
    expect(await app.invokeAs('https://gemini.google.com/app', 'get-active-service')).toBe('gemini');
    expect(await app.invokeAs('https://chat.z.ai/', 'get-active-service')).toBe('glm');
    expect(await app.invokeAs('https://www.kimi.com/', 'get-active-service')).toBe('kimi');
    expect(await app.invokeAs('https://chatgpt.com/', 'get-active-service')).toBe('chatgpt');
    expect(await app.invokeAs('https://claude.ai/chat/1', 'get-active-service')).toBe('claude');
    expect(await app.invokeAs('https://chat.qwen.ai/', 'get-active-service')).toBe('qwen');
    expect(await app.invokeAs('https://chat.mistral.ai/', 'get-active-service')).toBe('mistral');
    expect(await app.invokeAs('https://agent.minimax.io/', 'get-active-service')).toBe('minimax');
    expect(await app.invokeAs('https://chat.minimax.io/', 'get-active-service')).toBe('minimax');
  });

  // The renderer itself is file:// so its hostname is empty; the handler then
  // reports 'unknown'. Documented behavior (no caller relies on it today).
  it('reports unknown for the file:// renderer', async () => {
    await boot();
    expect(await app.invoke('get-active-service')).toBe('unknown');
  });
});

describe('IPC: side-panel width', () => {
  it('clamps above the maximum for the window', async () => {
    await boot(undefined, { windowWidth: 1280 }); // max(480, 640) = 640
    expect(await app.invoke('set-side-panel-width', 9999, true)).toBe(640);
  });

  it('clamps below the minimum', async () => {
    await boot();
    expect(await app.invoke('set-side-panel-width', 10, true)).toBe(280);
  });

  it('rounds a fractional width', async () => {
    await boot();
    expect(await app.invoke('set-side-panel-width', 333.7, true)).toBe(334);
  });

  it('does not persist while drag-resizing (persist=false)', async () => {
    await boot();
    await app.invoke('set-side-panel-width', 400, false);
    // In-memory width changes, but settings.json is untouched.
    expect(await app.invoke('get-side-panel-width')).toBe(400);
    expect(app.readSettings().sidePanelWidth).toBeNull();
  });

  it('persists the width when asked', async () => {
    await boot();
    await app.invoke('set-side-panel-width', 400, true);
    expect(app.readSettings().sidePanelWidth).toBe(400);
  });

  it('returns the default 20% width when nothing is stored', async () => {
    await boot(undefined, { windowWidth: 2000 });
    expect(await app.invoke('get-side-panel-width')).toBe(400);
  });
});

describe('IPC: visibility toggles', () => {
  it('acknowledges chat and side-panel visibility changes', async () => {
    await boot();
    expect(await app.invoke('set-chat-visible', false)).toBe(true);
    expect(await app.invoke('set-chat-visible', true)).toBe(true);
    expect(await app.invoke('set-side-panel-visible', true)).toBe(true);
    expect(await app.invoke('set-side-panel-visible', false)).toBe(true);
  });
});

describe('IPC: watch responses', () => {
  it('defaults off and persists a toggle', async () => {
    await boot();
    expect(await app.invoke('get-watch-responses')).toBe(false);
    expect(await app.invoke('set-watch-responses', true)).toBe(true);
    expect(app.readSettings().watchResponses).toBe(true);
    expect(await app.invoke('get-watch-responses')).toBe(true);
  });

  it('ignores a completion signal from an unrecognized sender', async () => {
    await boot();
    await app.invoke('set-watch-responses', true);
    await app.send('chat-response-complete', { service: 'deepseek' });
    expect(app.state.sentChannels.some((e) => e.ch === 'chat-response-detected')).toBe(false);
  });
});
