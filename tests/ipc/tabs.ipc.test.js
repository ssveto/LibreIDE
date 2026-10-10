import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';

let app = null;

afterEach(() => {
  if (app) app.cleanup();
  app = null;
});

async function boot(settings) {
  app = await launchMain({
    settings: settings || { workspaces: [], activeService: 'deepseek', sidePanelWidth: null },
  });
  return app;
}

const activeTab = async () => {
  const { tabs } = await app.invoke('tabs-list');
  return tabs.find((t) => t.active) || null;
};

describe('IPC: tabs', () => {
  it('opens a single Home tab on launch', async () => {
    await boot();
    const { tabs } = await app.invoke('tabs-list');
    expect(tabs).toHaveLength(1);
    expect(tabs[0].kind).toBe('home');
    expect(tabs[0].active).toBe(true);
  });

  it('opens a chat tab for a service and makes it active', async () => {
    await boot();
    const res = await app.invoke('tab-create', { service: 'claude' });
    expect(res.success).toBe(true);
    const { tabs } = await app.invoke('tabs-list');
    // The chat dismissed the transient Home tab.
    expect(tabs.map((t) => t.service)).toEqual(['claude']);
    expect(tabs[0].active).toBe(true);
    expect(app.readSettings().activeService).toBe('claude');
  });

  it('dismisses the Home tab when a chat opens', async () => {
    await boot();
    await app.invoke('tab-create', { service: 'claude' });
    const { tabs } = await app.invoke('tabs-list');
    expect(tabs.some((t) => t.kind === 'home')).toBe(false);
  });

  it('allows multiple tabs for the same service', async () => {
    await boot();
    await app.invoke('tab-create', { service: 'claude' });
    await app.invoke('tab-create', { service: 'claude' });
    const { tabs } = await app.invoke('tabs-list');
    expect(tabs.filter((t) => t.service === 'claude')).toHaveLength(2);
    // Home was dismissed by the first chat.
    expect(tabs).toHaveLength(2);
  });

  it('rejects an unknown service', async () => {
    await boot();
    const res = await app.invoke('tab-create', { service: 'myspace' });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Unknown service/);
  });

  it('activates and closes tabs, reopening Home when empty', async () => {
    await boot();
    const gemini = (await app.invoke('tab-create', { service: 'gemini' })).tab;
    const claude = (await app.invoke('tab-create', { service: 'claude' })).tab;
    expect((await activeTab()).id).toBe(claude.id);

    await app.invoke('tab-activate', gemini.id);
    expect((await activeTab()).id).toBe(gemini.id);

    await app.invoke('tab-close', gemini.id);
    const { tabs } = await app.invoke('tabs-list');
    expect(tabs.some((t) => t.id === gemini.id)).toBe(false);
    expect((await activeTab()).id).toBe(claude.id);
  });

  it('re-opening Home after a chat creates a fresh Home tab and reuses it', async () => {
    await boot();
    const first = (await app.invoke('tabs-list')).tabs[0];
    await app.invoke('tab-create', { service: 'glm' });
    // The chat dismissed the original Home tab, so this is a new one.
    const res = await app.invoke('open-home');
    expect(res.tab.id).not.toBe(first.id);
    expect((await app.invoke('tabs-list')).tabs.filter((t) => t.kind === 'home')).toHaveLength(1);

    // A second open-home reuses it.
    const again = await app.invoke('open-home');
    expect(again.tab.id).toBe(res.tab.id);
    expect((await app.invoke('tabs-list')).tabs.filter((t) => t.kind === 'home')).toHaveLength(1);
  });

  it('closing the last tab reopens Home rather than leaving an empty shell', async () => {
    await boot();
    const home = (await app.invoke('tabs-list')).tabs[0];
    await app.invoke('tab-close', home.id);
    const { tabs } = await app.invoke('tabs-list');
    expect(tabs).toHaveLength(1);
    expect(tabs[0].kind).toBe('home');
    expect(tabs[0].active).toBe(true);
  });
});

describe('IPC: global tab history', () => {
  it('records navigations across services and labels them', async () => {
    await boot();
    global.__libreideTestHooks.recordNavigation('claude', 'https://claude.ai/chat/c1');
    global.__libreideTestHooks.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/abc');
    const { items } = await app.invoke('get-tab-history');
    expect(items.map((i) => i.service)).toEqual(['deepseek', 'claude']);
    expect(items[0].label).toBe('DeepSeek · abc');
  });

  it('ignores non-conversation URLs', async () => {
    await boot();
    global.__libreideTestHooks.recordNavigation('deepseek', 'https://chat.deepseek.com/');
    const { items } = await app.invoke('get-tab-history');
    expect(items).toEqual([]);
  });
});

describe('IPC: Home customization', () => {
  it('persists and normalizes the service grid order', async () => {
    await boot();
    expect(await app.invoke('get-home-service-order')).toEqual([
      'deepseek', 'gemini', 'glm', 'kimi', 'claude', 'chatgpt',
      'qwen', 'mistral', 'minimax',
    ]);

    const saved = await app.invoke('set-home-service-order', [
      'minimax', 'deepseek', 'bogus', 'minimax',
    ]);
    // Known ids only, de-duped and kept first; the rest appended in order.
    expect(saved[0]).toBe('minimax');
    expect(saved[1]).toBe('deepseek');
    expect(saved).toHaveLength(9);
    expect(saved).not.toContain('bogus');
    expect(saved).toContain('qwen');
    expect(app.readSettings().homeServiceOrder).toEqual(['minimax', 'deepseek']);
  });

  it('removes a single conversation from the reopen history', async () => {
    await boot();
    global.__libreideTestHooks.recordNavigation('claude', 'https://claude.ai/chat/c1');
    global.__libreideTestHooks.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/abc');
    expect((await app.invoke('get-tab-history')).items).toHaveLength(2);

    const res = await app.invoke('remove-tab-history', 'https://claude.ai/chat/c1');
    expect(res.items).toHaveLength(1);
    const { items } = await app.invoke('get-tab-history');
    expect(items[0].service).toBe('deepseek');
  });

  it('reports the pinned files', async () => {
    await boot();
    expect(await app.invoke('get-pinned-files')).toEqual([]);
  });
});
