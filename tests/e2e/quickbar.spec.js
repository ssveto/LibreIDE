const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { launchApp } = require('./helpers/app.cjs');

// The shell toolbar is a browser-style tab strip: Home + a service dropdown +
// a "new tab" button, then the open tabs (newest leftmost). A single Home tab
// opens on launch; chat tabs are opened on demand and own their own views.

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

  test('the context pack stacks: search, then list, then prompt', async () => {
    ctx = await launchApp({ service: false });
    const q = await ctx.window.locator('#homePackQuery').boundingBox();
    const list = await ctx.window.locator('#homePackCandidates').boundingBox();
    const prompt = await ctx.window.locator('#homePrompt').boundingBox();
    // The list sits below the search field…
    expect(list.y).toBeGreaterThan(q.y + q.height - 1);
    // …and the prompt below the list.
    expect(prompt.y).toBeGreaterThan(list.y + list.height - 1);
  });

  test('the Home page fits the viewport without scrolling', async () => {
    ctx = await launchApp({ service: false });
    const overflow = await ctx.window.evaluate(() => {
      const p = document.getElementById('homePage');
      return p.scrollHeight - p.clientHeight;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('pressing Enter in the pack query runs the search', async () => {
    ctx = await launchApp({ service: false });
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);
    await ctx.window.fill('#homePackQuery', 'needle');
    await ctx.window.press('#homePackQuery', 'Enter');
    await expect(
      ctx.window.locator('#homePackCandidates .pack-candidate').first()
    ).toBeVisible({ timeout: 15000 });
  });

  test('changing the model preserves the prompt and context', async () => {
    ctx = await launchApp({ service: false });
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);
    await ctx.window.fill('#homePrompt', 'keep me around');
    await ctx.window.fill('#homePackQuery', 'needle');
    await ctx.window.click('#homePackSearchBtn');
    await expect(
      ctx.window.locator('#homePackCandidates .pack-candidate').first()
    ).toBeVisible({ timeout: 15000 });
    // Home groups matches under a file node and labels each child with its kind.
    await expect(ctx.window.locator('#homePackCandidates .pack-file').first()).toBeVisible();
    await expect(ctx.window.locator('#homePackCandidates .pack-kind').first()).toBeVisible();
    // Each file row can open it in the code editor.
    await expect(ctx.window.locator('#homePackCandidates .pack-file .pack-open').first()).toBeVisible();
    const before = await ctx.window.locator('#homePackPreview').textContent();

    await ctx.window.selectOption('#homeModel', 'claude');
    await expect(ctx.window.locator('#homePrompt')).toHaveValue('keep me around');
    expect(await ctx.window.locator('#homePackPreview').textContent()).toBe(before);

    await ctx.window.selectOption('#homeModel', 'auto');
    await expect(ctx.window.locator('#homePrompt')).toHaveValue('keep me around');
  });

  test('the Home Context pane renders a collapsible, highlighted list', async () => {
    ctx = await launchApp({ service: false });
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);
    await ctx.window.fill('#homePackQuery', 'needle');
    await ctx.window.click('#homePackSearchBtn');

    const sections = ctx.window.locator('#homePackCandidates .pack-file-sec');
    await expect(sections.first()).toBeVisible({ timeout: 15000 });
    await expect(sections.first()).toHaveClass(/open/);
    await expect(sections.first().locator('.snippet-line').first()).toBeVisible();

    // Even with a populated context list, the page itself must not scroll.
    const overflow = await ctx.window.evaluate(() => {
      const p = document.getElementById('homePage');
      return p.scrollHeight - p.clientHeight;
    });
    expect(overflow).toBeLessThanOrEqual(1);

    // Raw mode shows the exact payload and hides the list.
    await ctx.window.click('#homePackPreviewModes [data-mode="raw"]');
    await expect(ctx.window.locator('#homePackPreview')).toBeVisible();
    await expect(ctx.window.locator('#homePackPreview')).toContainText('## Context for:');
    await expect(ctx.window.locator('#homePackCandidates')).toBeHidden();
  });

  test('the Home budget control persists and re-runs the search', async () => {
    ctx = await launchApp({ service: false });
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);
    await ctx.window.fill('#homePackQuery', 'needle');
    await ctx.window.click('#homePackSearchBtn');
    await expect(ctx.window.locator('#homePackCandidates .pack-file-sec').first())
      .toBeVisible({ timeout: 15000 });

    await ctx.window.click('#homePage .pack-preset[data-bytes="16384"]');
    await expect.poll(() => ctx.readSettings().contextPackBudget).toBe(16384);
    await expect(ctx.window.locator('#homeBudgetValue')).toHaveText('16 KB');
    await expect(ctx.window.locator('#homePackSummary')).toContainText('of');
  });

  test('the Home prompt dropdown lists shipped presets and applies one', async () => {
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

  test('submitting from Home routes, opens a chat tab and injects the prompt', async () => {
    ctx = await launchApp({ service: false });
    await expect(ctx.window.locator('#homePage')).toBeVisible();
    await ctx.window.fill('#homePrompt', 'refactor this function');
    // Auto routing picks DeepSeek for a coding prompt.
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

  test('the Home Semantic checkbox enables and indexes semantic search', async () => {
    ctx = await launchApp({ service: false });
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);

    // Present a (fake) installed model so enabling never attempts a download.
    // The stub embedder handles indexing, keeping the test fully offline.
    const modelDir = path.join(ctx.userData, 'models', 'bge-small-en-v1.5-int8');
    fs.mkdirSync(modelDir, { recursive: true });
    fs.writeFileSync(path.join(modelDir, 'model.onnx'), 'fake');

    await expect(ctx.window.locator('#homePackSemantic')).not.toBeChecked();
    await ctx.window.check('#homePackSemantic');

    await expect.poll(() => ctx.readSettings().semanticEnabled).toBe(true);
    await expect(ctx.window.locator('#homeStatus')).toContainText(/ready/i, { timeout: 20000 });
    await expect(ctx.window.locator('#homePackSemantic')).toBeChecked();
  });
});
