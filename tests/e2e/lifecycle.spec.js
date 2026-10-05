const { test, expect } = require('@playwright/test');
const { launchApp, spawnSecondInstance } = require('./helpers/app.cjs');

// Lifecycle + the single-instance lock. A second copy sharing the persist:*
// partitions would hit the IndexedDB LOCK and log the user out, so the app
// must refuse to start twice.
test.describe('app lifecycle', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('launches the LibreIDE window with a Home tab', async () => {
    ctx = await launchApp({ service: false });
    await expect(ctx.window).toHaveTitle('LibreIDE');

    const state = await ctx.state();
    expect(state.activeTabKind).toBe('home');
    expect(state.chatServices).toEqual([]);
    await expect(ctx.window.locator('#homePage')).toBeVisible();
  });

  test('a second instance exits instead of taking the lock', async () => {
    ctx = await launchApp({ service: false });
    const exitCode = await spawnSecondInstance(ctx.userData);
    expect(typeof exitCode).toBe('number');

    // The first instance is unaffected and still responsive.
    await expect(ctx.window).toHaveTitle('LibreIDE');
    expect((await ctx.state()).activeTabKind).toBe('home');
  });
});
