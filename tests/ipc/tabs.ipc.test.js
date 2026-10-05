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
    // Newest tab is leftmost.
    expect(tabs.map((t) => t.service)).toEqual(['claude', null]);
    expect(tabs[0].active).toBe(true);
    expect(app.readSettings().activeService).toBe('claude');
  });

  it('allows multiple tabs for the same service', async () => {
    await boot();
    await app.invoke('tab-create', { service: 'claude' });
    await app.invoke('tab-create', { service: 'claude' });
    const { tabs } = await app.invoke('tabs-list');
    expect(tabs.filter((t) => t.service === 'claude')).toHaveLength(2);
    // Both claude tabs exist alongside the Home tab.
    expect(tabs).toHaveLength(3);
  });

  it('rejects an unknown service', async () => {
    await boot();
    const res = await app.invoke('tab-create', { service: 'myspace' });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Unknown service/);
  });

  it('activates and closes tabs, keeping one Home tab', async () => {
    await boot();
    const home = (await app.invoke('tabs-list')).tabs[0];
    const created = await app.invoke('tab-create', { service: 'gemini' });
    const gemini = created.tab;
    expect((await activeTab()).id).toBe(gemini.id);

    await app.invoke('tab-activate', home.id);
    expect((await activeTab()).id).toBe(home.id);

    await app.invoke('tab-close', home.id);
    const { tabs } = await app.invoke('tabs-list');
    expect(tabs.some((t) => t.id === home.id)).toBe(false);
    expect((await activeTab()).id).toBe(gemini.id);
  });

  it('re-opening Home reuses the existing Home tab', async () => {
    await boot();
    const first = (await app.invoke('tabs-list')).tabs[0];
    await app.invoke('tab-create', { service: 'glm' });
    const res = await app.invoke('open-home');
    expect(res.tab.id).toBe(first.id);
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

describe('IPC: route-prompt', () => {
  it('routes a coding prompt to a coding service with a reason', async () => {
    await boot();
    const res = await app.invoke('route-prompt', { prompt: 'refactor this function' });
    expect(res.ok).toBe(true);
    expect(res.service).toBe('deepseek');
    expect(res.reason).toMatch(/coding/);
  });

  it('uses the fallback for an unmatched prompt', async () => {
    await boot();
    const res = await app.invoke('route-prompt', { prompt: 'hello there', fallback: 'claude' });
    expect(res.service).toBe('claude');
  });
});

describe('IPC: submit-prompt', () => {
  it('turns the Home tab into a chat tab and inserts the prompt', async () => {
    await boot();
    const res = await app.invoke('submit-prompt', { service: 'auto', prompt: 'debug this bug' });
    expect(res.ok).toBe(true);
    expect(res.service).toBe('deepseek');
    const { tabs } = await app.invoke('tabs-list');
    expect(tabs).toHaveLength(1);
    expect(tabs[0].kind).toBe('chat');
    expect(tabs[0].service).toBe('deepseek');
    expect(tabs[0].active).toBe(true);
  });

  it('honours an explicit service', async () => {
    await boot();
    const res = await app.invoke('submit-prompt', { service: 'claude', prompt: 'hi' });
    expect(res.service).toBe('claude');
    expect(app.readSettings().activeService).toBe('claude');
  });

  it('rejects an empty prompt', async () => {
    await boot();
    const res = await app.invoke('submit-prompt', { service: 'auto', prompt: '  ' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Nothing to send/);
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
