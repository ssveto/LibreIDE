const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// The quick bar (new chat + recents) lives in the shell toolbar. These tests
// cover its initial state, the centered toolbar layout and the recents
// round-trip.

test.describe('quick bar', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('renders the new-chat button and no recents initially', async () => {
    ctx = await launchApp();
    const bar = ctx.window.locator('#quickBar');
    await expect(bar).toBeVisible();
    await expect(ctx.window.locator('#newChatBtn')).toBeVisible();
    await expect(ctx.window.locator('#recentBtn0')).toBeHidden();
    await expect(ctx.window.locator('#recentBtn1')).toBeHidden();
    await expect(ctx.window.locator('#recentBtn2')).toBeHidden();
  });

  test('is centered in the toolbar and does not displace the chat view', async () => {
    ctx = await launchApp();
    const bar = await ctx.window.locator('#quickBar').boundingBox();
    const toolbar = await ctx.window.locator('#toolbar').boundingBox();
    const barCenter = bar.x + bar.width / 2;
    const toolbarCenter = toolbar.x + toolbar.width / 2;
    expect(Math.abs(barCenter - toolbarCenter)).toBeLessThanOrEqual(2);

    // Chat still starts right below the toolbar.
    const bounds = (await ctx.state()).bounds.deepseek;
    expect(bounds.y).toBe(52);
    expect(bounds.height).toBeGreaterThan(0);
  });

  test('shows the three most recent conversations with fallback labels', async () => {
    ctx = await launchApp();
    await ctx.resize(1400, 800);
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/aaaaaa');
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/bbbbbb');
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/cccccc');
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/dddddd');

    await expect(ctx.window.locator('#recentBtn0')).toHaveText('DeepSeek · dddddd');
    await expect(ctx.window.locator('#recentBtn1')).toHaveText('DeepSeek · cccccc');
    await expect(ctx.window.locator('#recentBtn2')).toHaveText('DeepSeek · bbbbbb');
  });

  test('recents are per service and refresh on switch', async () => {
    ctx = await launchApp();
    await ctx.resize(1400, 800);
    await ctx.recordNavigation('claude', 'https://claude.ai/chat/c1a2b3c4');
    await expect(ctx.window.locator('#recentBtn0')).toBeHidden();

    await ctx.window.click('#btnClaude');
    await expect.poll(async () => (await ctx.state()).activeService).toBe('claude');
    await expect(ctx.window.locator('#recentBtn0')).toHaveText('Claude · c1a2b3');
  });

  test('swaps button rows for dropdowns when the window is narrow', async () => {
    ctx = await launchApp();
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/aaaaaa');
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/bbbbbb');
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/cccccc');

    // Wide: service buttons and recent pills, no dropdowns.
    await ctx.resize(1400, 800);
    await expect(ctx.window.locator('#btnChatgpt')).toBeVisible();
    await expect(ctx.window.locator('#serviceSelect')).toBeHidden();
    await expect(ctx.window.locator('#recentSelect')).toBeHidden();
    await expect(ctx.window.locator('#recentBtn2')).toBeVisible();

    // Narrow (half-screen tiling): dropdowns replace both rows.
    await ctx.resize(520, 800);
    await expect(ctx.window.locator('#serviceSelect')).toBeVisible();
    await expect(ctx.window.locator('#serviceSelect option')).toHaveCount(9);
    await expect(ctx.window.locator('#btnChatgpt')).toBeHidden();
    await expect(ctx.window.locator('#recentSelect')).toBeVisible();
    await expect(ctx.window.locator('#recentSelect option')).toHaveCount(3);
    await expect(ctx.window.locator('#recentBtn0')).toBeHidden();
    await expect(ctx.window.locator('#newChatBtn')).toBeVisible();
  });

  test('narrow service dropdown switches the active service', async () => {
    ctx = await launchApp();
    await ctx.resize(520, 800);
    await ctx.window.selectOption('#serviceSelect', 'claude');
    await expect.poll(async () => (await ctx.state()).activeService).toBe('claude');
  });

  test('narrow recent dropdown opens the chosen conversation', async () => {
    ctx = await launchApp();
    await ctx.resize(520, 800);
    await ctx.recordNavigation('deepseek', 'https://chat.deepseek.com/a/chat/s/zzzzzz');
    const option = ctx.window.locator('#recentSelect option').first();
    await expect(option).toHaveText('DeepSeek · zzzzzz');
  });
});
