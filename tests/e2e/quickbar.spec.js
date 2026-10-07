const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// The shell toolbar is a browser-style tab strip: Home + a service dropdown +
// a "new tab" button, then the open tabs (newest leftmost). A single Home tab
// opens on launch; chat tabs are opened on demand and own their own views.
//
// Home is a thin launcher: prompt + model + "Add context" (which opens the
// toolbar pack) + recents. The full context pack lives only in the toolbar
// overlay and is covered by context-pack.spec.js.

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
  });

  test('the dropdown + new-tab button opens a chat tab, newest leftmost', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.selectOption('#serviceSelect', 'claude');
    await ctx.window.click('#newTabBtn');
    await expect(ctx.window.locator('#tabStrip .tab').first()).toContainText('Claude');

    await ctx.window.selectOption('#serviceSelect', 'gemini');
    await ctx.window.click('#newTabBtn');
    // Newest tab opens to the left of the previous ones.
    await expect(ctx.window.locator('#tabStrip .tab').first()).toContainText('Gemini');
    await expect(ctx.window.locator('#tabStrip .tab').nth(1)).toContainText('Claude');
    await expect(ctx.window.locator('#tabStrip .tab').nth(2)).toContainText('Home');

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

  test('the prompt dropdown lists shipped presets and applies one', async () => {
    ctx = await launchApp({ service: false });
    const select = ctx.window.locator('#homePromptSelect');
    await expect(select.locator('optgroup[label="General"]')).toHaveCount(1);
    await expect(
      select.locator('option', { hasText: 'Explain (Simplified English' })
    ).toHaveCount(1);
    await select.selectOption('general-plan');
    await expect(ctx.window.locator('#homePrompt')).toHaveValue(/implementation plan/);

    // The native option popup must be readable (dark bg, light text) — a
    // regression here shipped invisible white-on-white options.
    const colors = await ctx.window.evaluate(() => {
      const sel = document.getElementById('homePromptSelect');
      const opt = sel.querySelector('optgroup[label="General"] option');
      const cs = getComputedStyle(opt);
      return { color: cs.color, background: cs.backgroundColor };
    });
    expect(colors.background).not.toBe('rgba(0, 0, 0, 0)');
    expect(colors.background).toBe('rgb(44, 44, 46)');
  });

  test('changing the model preserves the prompt', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.fill('#homePrompt', 'keep me around');
    await ctx.window.selectOption('#homeModel', 'claude');
    await expect(ctx.window.locator('#homePrompt')).toHaveValue('keep me around');
    await ctx.window.selectOption('#homeModel', 'auto');
    await expect(ctx.window.locator('#homePrompt')).toHaveValue('keep me around');
  });

  test('the Add context button opens the toolbar context pack', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.click('#homeContextBtn');
    await expect(ctx.window.locator('#packOverlay')).toBeVisible();
  });

  test('the Auto-send toggle persists', async () => {
    ctx = await launchApp({ service: false });
    await expect(ctx.window.locator('#homeAutoSubmit')).not.toBeChecked();
    await ctx.window.check('#homeAutoSubmit');
    await expect.poll(() => ctx.readSettings().autoSubmit).toBe(true);
  });

  test('defaults to the last used service', async () => {
    ctx = await launchApp({ service: false });
    // Fresh install bootstraps to a login-free service so the first send works.
    await expect(ctx.window.locator('#homeModel')).toHaveValue('qwen');
    // Opening a chat records it as the last used service; Home follows it back.
    await ctx.openService('claude');
    await ctx.window.click('#homeBtn');
    await expect(ctx.window.locator('#homeModel')).toHaveValue('claude');
  });

  test('lists recent conversations', async () => {
    ctx = await launchApp({ service: false });
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/aaaaaa');
    await expect(ctx.window.locator('#homeRecents')).toBeVisible();
    await expect(ctx.window.locator('#homeRecentsList .home-recent-item')).toHaveCount(1);
    await expect(ctx.window.locator('#homeRecentsList')).toContainText('DeepSeek');
  });

  test('submitting from Home routes, opens a chat tab and injects the prompt', async () => {
    ctx = await launchApp({ service: false });
    await expect(ctx.window.locator('#homePage')).toBeVisible();
    await ctx.window.fill('#homePrompt', 'refactor this function');
    // Auto routing picks DeepSeek for a coding prompt.
    await ctx.window.selectOption('#homeModel', 'auto');
    await expect(ctx.window.locator('#homeRouteReason')).toContainText('DeepSeek');
    await ctx.window.click('#homeSubmitBtn');

    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');
    const state = await ctx.state();
    expect(state.activeService).toBe('deepseek');
    await expect(ctx.window.locator('#tabStrip .tab.active')).toContainText('DeepSeek');
    await expect(ctx.window.locator('#homePage')).toBeHidden();

    // The prompt landed in the fixture's composer.
    await expect.poll(async () => ctx.evalChat(
      'deepseek', "document.querySelector('#composer').innerText || ''"
    )).toContain('refactor this function');

    // The draft is preserved: reopening Home keeps the prompt to try another model.
    await ctx.window.click('#homeBtn');
    await expect(ctx.window.locator('#homePage')).toBeVisible();
    await expect(ctx.window.locator('#homePrompt')).toHaveValue('refactor this function');
  });

  test('submitting from Home survives an SPA that replaces its composer', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.fill('#homePrompt', 'hello mistral');
    await ctx.window.selectOption('#homeModel', 'mistral');
    await ctx.window.click('#homeSubmitBtn');

    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');
    expect((await ctx.state()).activeService).toBe('mistral');

    // Wait out the fixture's hydration swap, then confirm the prompt is still
    // there. The Mistral fixture renders a skeleton composer, then replaces it
    // once it hydrates (wiping anything typed into the skeleton). A one-shot
    // insert used to land in the skeleton and vanish, leaving the real chat
    // empty.
    await ctx.window.waitForTimeout(2000);
    await expect
      .poll(
        async () => ctx.evalChat('mistral', "document.querySelector('#composer').innerText || ''"),
        { timeout: 15000 }
      )
      .toContain('hello mistral');
  });

  test('inserts into a shadow-DOM composer and auto-submits (Gemini)', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.check('#homeAutoSubmit');
    await ctx.window.selectOption('#homeModel', 'gemini');
    await ctx.window.fill('#homePrompt', 'shadow hello');
    await ctx.window.click('#homeSubmitBtn');

    await expect.poll(async () => (await ctx.state()).activeService).toBe('gemini');

    // The prompt reached the composer inside <rich-textarea>'s shadow root
    // (a plain document.querySelectorAll cannot see it)…
    await expect.poll(async () => ctx.evalChat('gemini', 'window.__geminiText()'))
      .toContain('shadow hello');

    // …and auto-submit fired: the fixture moved the text to the sent log.
    await expect.poll(async () =>
      ctx.evalChat('gemini', 'JSON.stringify(window.__geminiSent())')
    ).toContain('shadow hello');
  });
});
