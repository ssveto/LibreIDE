const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// The shell toolbar is a browser-style tab strip: Home + a service dropdown +
// a "new tab" button, then the open tabs (newest leftmost). A single Home tab
// opens on launch; chat tabs are opened on demand and own their own views.
//
// Home is a thin launcher: a service grid + "Add context" (which opens the
// toolbar pack) + "Search files" + recents. The full context pack lives only in
// the toolbar overlay and is covered by context-pack.spec.js.

test.describe('tab strip', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('opens a single Home tab on launch', async () => {
    ctx = await launchApp({ service: false });
    await expect(ctx.window.locator('#homeBtn')).toBeVisible();
    await expect(ctx.window.locator('#serviceSelect')).toBeVisible();
    await expect(ctx.window.locator('#newTabBtn')).toBeVisible();
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveCount(1);
    await expect(ctx.window.locator('#tabStrip .tab')).toContainText('Home');
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveClass(/active/);
    await expect(ctx.window.locator('#homePage')).toBeVisible();
  });

  test('the Home button reuses the existing Home tab', async () => {
    ctx = await launchApp({ service: false });
    await ctx.openService('claude');
    await ctx.window.click('#homeBtn');
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveCount(2);
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('home');
    // The Home tab (wherever it sits in the strip) is the active one.
    await expect(ctx.window.locator('#tabStrip .tab.active')).toContainText('Home');

    // Clicking Home again reuses it instead of stacking a second Home tab.
    await ctx.window.click('#homeBtn');
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveCount(2);
  });

  test('opening a service from Home dismisses the Home tab', async () => {
    ctx = await launchApp({ service: false });
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveCount(1);
    await expect(ctx.window.locator('#tabStrip .tab')).toContainText('Home');

    await ctx.window
      .locator('#homeServices .home-service-btn', { hasText: 'Claude' })
      .click();
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');
    // Home is transient: opening a chat leaves only the chat tab.
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveCount(1);
    await expect(ctx.window.locator('#tabStrip .tab')).toContainText('Claude');

    // Closing the last chat brings Home back.
    await ctx.window.locator('#tabStrip .tab.active .tab-close').click();
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveCount(1);
    await expect(ctx.window.locator('#tabStrip .tab')).toContainText('Home');
  });

  test('the dropdown + new-tab button opens a chat tab, newest leftmost', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.selectOption('#serviceSelect', 'claude');
    await ctx.window.click('#newTabBtn');
    await expect(ctx.window.locator('#tabStrip .tab').first()).toContainText('Claude');

    await ctx.window.selectOption('#serviceSelect', 'gemini');
    await ctx.window.click('#newTabBtn');
    // Newest tab opens to the left of the previous ones; the first chat
    // dismissed the Home tab, so only the two chats remain.
    await expect(ctx.window.locator('#tabStrip .tab').first()).toContainText('Gemini');
    await expect(ctx.window.locator('#tabStrip .tab').nth(1)).toContainText('Claude');
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveCount(2);

    const state = await ctx.state();
    expect(state.activeTabKind).toBe('chat');
    expect(state.chatServices).toEqual(expect.arrayContaining(['claude', 'gemini']));
  });

  test('clicking a tab activates it and closing removes it', async () => {
    ctx = await launchApp({ service: false });
    await ctx.openService('claude');
    await ctx.window.click('#homeBtn');
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('home');

    // Activate the Claude tab by its label.
    const claudeTab = ctx.window.locator('#tabStrip .tab', { hasText: 'Claude' });
    await claudeTab.click();
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');

    // Close the Claude tab; Home should be the only one left.
    await claudeTab.locator('.tab-close').click();
    await expect(ctx.window.locator('#tabStrip .tab')).toHaveCount(1);
    await expect(ctx.window.locator('#tabStrip .tab')).toContainText('Home');
  });

  test('reopen-history lists previously used conversations across services', async () => {
    ctx = await launchApp({ service: false });
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/aaaaaa');
    await ctx.recordNavigation('claude', 'https://claude.ai/chat/c1a2b3c4');

    await ctx.window.click('#tabHistoryBtn');
    const menu = ctx.window.locator('#tabHistoryMenu');
    await expect(menu).toBeVisible();

    // The dropdown must escape the toolbar: its top area is the topmost
    // hit-testable element, not the Home page painting behind it.
    const onTop = await ctx.window.evaluate(() => {
      const m = document.getElementById('tabHistoryMenu');
      const r = m.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + 8, r.top + 8);
      return !!(el && m.contains(el));
    });
    expect(onTop).toBe(true);

    await expect(menu.locator('.tab-history-item')).toHaveCount(2);
    await expect(menu.locator('.tab-history-item').first()).toContainText('Claude');

    // Reopening an entry opens it in a tab.
    await menu.locator('.tab-history-item').first().click();
    await expect.poll(async () => {
      const tabs = (await ctx.listTabs()).tabs;
      return tabs.some((t) => t.service === 'claude' && t.url.includes('c1a2b3c4'));
    }).toBe(true);
  });

  test('the service dropdown reflects the active chat tab', async () => {
    ctx = await launchApp({ service: false });
    await ctx.openService('glm');
    await expect(ctx.window.locator('#serviceSelect')).toHaveValue('glm');
  });
});

test.describe('Home launcher', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('the Home page fits the viewport without scrolling', async () => {
    ctx = await launchApp({ service: false });
    const overflow = await ctx.window.evaluate(() => {
      const p = document.getElementById('homePage');
      return p.scrollHeight - p.clientHeight;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('renders a button per service and opens a chat tab', async () => {
    ctx = await launchApp({ service: false });
    const buttons = ctx.window.locator('#homeServices .home-service-btn');
    await expect(buttons).toHaveCount(9);
    await expect(buttons.first()).toContainText('DeepSeek');

    await buttons.filter({ hasText: 'Claude' }).click();
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');
    expect((await ctx.state()).activeService).toBe('claude');
    await expect(ctx.window.locator('#tabStrip .tab.active')).toContainText('Claude');
    await expect(ctx.window.locator('#homePage')).toBeHidden();
  });

  test('the Add context button opens the toolbar context pack', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.click('#homeContextBtn');
    await expect(ctx.window.locator('#packOverlay')).toBeVisible();
  });

  test('the Files & editor button opens the IDE view', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.click('#homeIdeBtn');
    await expect(ctx.window.locator('#idePanel')).toBeVisible();
  });

  test('the Terminal button opens the terminal', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.click('#homeTerminalBtn');
    await expect.poll(async () => (await ctx.state()).terminalOpen).toBe(true);
  });

  test('the Search panel docks beside Home instead of covering it', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.click('#homeSearchBtn');
    await expect(ctx.window.locator('#searchPanel')).toBeVisible();
    await expect(ctx.window.locator('#homePage')).toBeVisible();
    const gap = await ctx.window.evaluate(() => {
      const home = document.getElementById('homePage').getBoundingClientRect();
      const panel = document.getElementById('searchPanel').getBoundingClientRect();
      return home.right - panel.left;
    });
    // The Home page's right edge must not run under the docked panel.
    expect(gap).toBeLessThanOrEqual(1);
  });

  test('lists recent conversations', async () => {
    ctx = await launchApp({ service: false });
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/aaaaaa');
    await expect(ctx.window.locator('#homeRecents')).toBeVisible();
    await expect(ctx.window.locator('#homeRecentsList .home-recent-item')).toHaveCount(1);
    await expect(ctx.window.locator('#homeRecentsList')).toContainText('DeepSeek');
  });

  test('recents show a relative time and can be removed', async () => {
    ctx = await launchApp({ service: false });
    await ctx.recordNavigation('claude', 'https://claude.ai/chat/c1a2b3c4');
    await expect(ctx.window.locator('.home-recent-row')).toHaveCount(1);
    await expect(ctx.window.locator('.home-recent-time')).toHaveText(/just now|ago/);

    await ctx.window.locator('.home-recent-remove').click();
    await expect(ctx.window.locator('#homeRecents')).toBeHidden();
  });

  test('clicking an open service focuses it instead of duplicating', async () => {
    ctx = await launchApp({ service: false });
    const claude = ctx.window.locator('#homeServices .home-service-btn', { hasText: 'Claude' });
    await claude.click();
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');
    expect((await ctx.listTabs()).tabs.filter((t) => t.service === 'claude')).toHaveLength(1);

    // Back to Home: the service is marked open, and clicking focuses it.
    await ctx.window.click('#homeBtn');
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('home');
    await expect(ctx.window.locator('#homeServices .home-service.open')).toHaveCount(1);
    await claude.click();
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');
    expect((await ctx.listTabs()).tabs.filter((t) => t.service === 'claude')).toHaveLength(1);
  });

  test('the service ＋ button opens an extra chat tab', async () => {
    ctx = await launchApp({ service: false });
    const glm = ctx.window.locator('#homeServices .home-service', { hasText: 'GLM' });
    await glm.hover();
    await glm.locator('.home-service-new').click();
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');
    expect((await ctx.listTabs()).tabs.filter((t) => t.service === 'glm')).toHaveLength(1);

    await ctx.window.click('#homeBtn');
    const glm2 = ctx.window.locator('#homeServices .home-service', { hasText: 'GLM' });
    await glm2.hover();
    await glm2.locator('.home-service-new').click();
    expect((await ctx.listTabs()).tabs.filter((t) => t.service === 'glm')).toHaveLength(2);
  });

  test('the status line reports the indexed file count', async () => {
    ctx = await launchApp({ service: false });
    await expect(ctx.window.locator('#homeStatus')).toBeVisible();
    await expect(ctx.window.locator('#homeIndexCount')).toHaveText('0');
  });

  test('dragging a service reorders the grid and persists', async () => {
    ctx = await launchApp({ service: false });
    const src = ctx.window.locator('#homeServices .home-service', { hasText: 'MiniMax' });
    const dst = ctx.window.locator('#homeServices .home-service', { hasText: 'DeepSeek' });
    await src.dragTo(dst);

    await expect.poll(async () =>
      (await ctx.window.evaluate(() => window.api.getHomeServiceOrder()))[0]
    ).toBe('minimax');
    await expect(ctx.window.locator('#homeServices .home-service').first()).toContainText('MiniMax');
  });
});
