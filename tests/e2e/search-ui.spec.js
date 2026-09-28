const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

test.describe('content search UI', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  async function seed() {
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);
  }

  test('finds workspace content and highlights matches', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#searchBtn');
    await ctx.window.fill('#searchInput', 'needle');
    await ctx.window.click('#searchRunBtn');

    await expect(ctx.window.locator('#searchResults')).toContainText('alpha.js', { timeout: 15000 });
    await expect(ctx.window.locator('#searchResults .search-mark').first()).toBeVisible();
    await expect(ctx.window.locator('#searchStatus')).toContainText(/match/);
    await expect(ctx.window.locator('#searchEngine')).toHaveText(/rg|js/);
  });

  test('a search with no matches shows the empty state', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#searchBtn');
    await ctx.window.fill('#searchInput', 'zzzz-not-present-zzzz');
    await ctx.window.click('#searchRunBtn');

    await expect(ctx.window.locator('#searchResults .result-empty')).toContainText('No matches');
  });

  test('the whole-word option narrows results', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#searchBtn');
    await ctx.window.fill('#searchInput', 'needl');
    await ctx.window.click('#searchRunBtn');
    await expect(ctx.window.locator('#searchResults')).toContainText('alpha.js');

    await ctx.window.check('#optWord');
    await ctx.window.click('#searchRunBtn');
    await expect(ctx.window.locator('#searchResults .result-empty')).toContainText('No matches');
  });
});
