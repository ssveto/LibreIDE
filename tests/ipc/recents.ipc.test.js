import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';
import { state } from './helpers/electronStub.mjs';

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

const hooks = () => global.__libreideTestHooks;

describe('IPC: recent conversations', () => {
  it('starts empty for the active service', async () => {
    await boot();
    expect(await app.invoke('get-recent-conversations')).toEqual([]);
    expect(await app.invoke('get-recent-conversations', 'claude')).toEqual([]);
  });

  it('records a navigation, persists it, and labels it from the title', async () => {
    await boot();
    hooks().recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/abc');
    hooks().recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/def');

    const items = await app.invoke('get-recent-conversations', 'deepseek');
    expect(items.map((i) => i.id)).toEqual(['def', 'abc']);

    const stored = app.readSettings().recentConversations.deepseek;
    expect(stored.map((e) => e.id)).toEqual(['def', 'abc']);

    // A fallback label is exposed to the renderer.
    expect(items[0].label).toBe('DeepSeek · def');
  });

  it('ignores non-conversation URLs', async () => {
    await boot();
    hooks().recordNavigation('deepseek', 'https://chat.deepseek.com/');
    hooks().recordNavigation('deepseek', 'https://example.com/nope');
    expect(await app.invoke('get-recent-conversations', 'deepseek')).toEqual([]);
  });

  it('looks up the requested service, defaulting to the active one', async () => {
    await boot();
    hooks().recordNavigation('claude', 'https://claude.ai/chat/c1');
    expect(await app.invoke('get-recent-conversations', 'claude')).toHaveLength(1);
    expect(await app.invoke('get-recent-conversations')).toEqual([]);
  });
});

describe('IPC: open-conversation', () => {
  it('rejects a URL that is not a conversation for the service', async () => {
    await boot();
    const res = await app.invoke('open-conversation', { url: 'https://evil.example/x' });
    expect(res.success).toBe(false);
    expect(app.readSettings().activeService).toBe('deepseek');
  });

  it('switches service when the conversation belongs to another one', async () => {
    await boot();
    const res = await app.invoke('open-conversation', {
      service: 'claude',
      url: 'https://claude.ai/chat/c1',
    });
    expect(res).toEqual({ success: true, service: 'claude', url: 'https://claude.ai/chat/c1' });
    expect(app.readSettings().activeService).toBe('claude');
  });
});

describe('IPC: new-chat', () => {
  it('navigates to the base URL for services without a shortcut', async () => {
    await boot();
    const res = await app.invoke('new-chat', 'deepseek');
    expect(res).toEqual({
      success: true,
      service: 'deepseek',
      mode: 'url',
      url: 'https://chat.deepseek.com/',
    });
  });

  it('uses the keyboard shortcut for gemini', async () => {
    await boot();
    const res = await app.invoke('new-chat', 'gemini');
    expect(res).toEqual({ success: true, service: 'gemini', mode: 'shortcut' });
    expect(app.readSettings().activeService).toBe('gemini');
  });
});

describe('IPC: recents broadcasting', () => {
  it('pushes recents-updated when switching services', async () => {
    await boot();
    state.sentChannels.length = 0;
    await app.invoke('switch-service', 'claude');
    expect(state.sentChannels.some((c) => c.ch === 'recents-updated')).toBe(true);
  });
});
