const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// The window nudges layout on ready-to-show (1px, reverted next frame), so a
// single sample can catch a transient. Wait for two identical readings.
async function settledWidth(ctx, service) {
  let prev = null;
  for (let i = 0; i < 25; i++) {
    const w = (await ctx.state()).bounds[service].width;
    await ctx.window.waitForTimeout(60);
    const next = (await ctx.state()).bounds[service].width;
    if (w === next) return w;
    prev = next;
  }
  return prev;
}

// The embedded chat is a native layer ABOVE the renderer's HTML, so every HTML
// overlay must call setChatVisible(false) or it is covered. These tests assert
// the main-process state and native view bounds, not just DOM visibility.
test.describe('native view / overlay coordination', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('opening Sources hides the chat view and closing restores it', async () => {
    ctx = await launchApp();
    await ctx.window.click('#sourcesBtn');
    await expect.poll(async () => (await ctx.state()).chatVisible).toBe(false);

    await ctx.window.click('#closeSourcesBtn');
    await expect.poll(async () => (await ctx.state()).chatVisible).toBe(true);
  });

  test('opening Search reserves a strip from the active chat view', async () => {
    ctx = await launchApp();
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');

    const before = await settledWidth(ctx, 'deepseek');
    expect(before).toBeGreaterThan(0);

    await ctx.window.click('#searchBtn');
    await expect.poll(async () => (await ctx.state()).sidePanelVisible).toBe(true);

    // layoutChatViews applies a transient 1px nudge that reverts on the next
    // frame; wait for the settled width.
    await expect.poll(
      async () => before - (await settledWidth(ctx, 'deepseek')),
      { timeout: 5000 }
    ).toBeGreaterThanOrEqual(280);

    await ctx.window.click('#closeSearchBtn');
    await expect.poll(async () => (await ctx.state()).sidePanelVisible).toBe(false);
    await expect.poll(
      async () => settledWidth(ctx, 'deepseek'),
      { timeout: 5000 }
    ).toBe(before);
  });

  test('Escape closes the Sources modal and restores the chat view', async () => {
    ctx = await launchApp();
    await ctx.window.click('#sourcesBtn');
    await expect.poll(async () => (await ctx.state()).chatVisible).toBe(false);

    await ctx.window.keyboard.press('Escape');
    await expect.poll(async () => (await ctx.state()).chatVisible).toBe(true);
  });
});
