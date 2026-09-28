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

  test('launches the Aide window with the default chat views', async () => {
    ctx = await launchApp();
    await expect(ctx.window).toHaveTitle('Aide');

    const state = await ctx.state();
    expect(state.activeService).toBe('deepseek');
    expect(state.chatServices).toEqual(expect.arrayContaining(['deepseek', 'gemini']));
    expect(state.chatVisible).toBe(true);
  });

  test('a second instance exits instead of taking the lock', async () => {
    ctx = await launchApp();
    const exitCode = await spawnSecondInstance(ctx.userData);
    expect(typeof exitCode).toBe('number');

    // The first instance is unaffected and still responsive.
    await expect(ctx.window).toHaveTitle('Aide');
    expect((await ctx.state()).activeService).toBe('deepseek');
  });
});
