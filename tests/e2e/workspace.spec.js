const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { launchApp } = require('./helpers/app.cjs');

// Sources management: the native folder picker is stubbed in the main process
// so the test can assert the full renderer -> IPC -> disk -> indexer path.
test.describe('sources & files', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('adds a folder through the UI, indexes it, and renders the tree', async () => {
    ctx = await launchApp();
    await ctx.window.click('#sourcesBtn');
    await expect(ctx.window.locator('#sourcesPanel')).toBeVisible();

    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.click('#addSourceBtn');

    const base = path.basename(ctx.workspace);
    await expect(ctx.window.locator('#sourceTree')).toContainText(base);
    await ctx.waitForIndex(3);
    expect(ctx.readSettings().sources.map((s) => s.path)).toContain(ctx.workspace);
    await expect(ctx.window.locator('#sourcesStatus')).toContainText('3 files indexed');

    await ctx.window.locator('#sourceTree .source-row-source .source-name').first().click();
    await expect(
      ctx.window.locator('#sourceTree .source-row-file', { hasText: 'alpha.js' })
    ).toBeVisible();
  });

  test('removes a source and persists the removal', async () => {
    ctx = await launchApp();
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addSource());
    await ctx.waitForIndex(3);

    await ctx.window.click('#sourcesBtn');
    await expect(ctx.window.locator('#sourceTree')).toContainText(path.basename(ctx.workspace));

    await ctx.window.locator('#sourceTree .source-remove').first().click();
    await expect(ctx.window.locator('#sourceTree')).not.toContainText(path.basename(ctx.workspace));
    expect(ctx.readSettings().sources).toEqual([]);
  });

  test('unchecking a file removes it from the index', async () => {
    ctx = await launchApp();
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addSource());
    await ctx.waitForIndex(3);

    await ctx.window.click('#sourcesBtn');
    await ctx.window.locator('#sourceTree .source-row-source .source-name').first().click();

    const fileRow = ctx.window.locator('#sourceTree .source-row-file', { hasText: 'alpha.js' });
    await fileRow.locator('.source-check').click();

    await expect.poll(
      async () => ctx.window.evaluate(() => window.api.getIndexSize())
    ).toBe(2);
    expect(ctx.readSettings().disabledPaths.length).toBe(1);
  });

  test('disables a folder and excludes its files', async () => {
    ctx = await launchApp();
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addSource());
    await ctx.waitForIndex(3);

    await ctx.window.click('#sourcesBtn');
    // Uncheck the source itself.
    await ctx.window.locator('#sourceTree .source-row-source .source-check').first().click();

    await expect.poll(
      async () => ctx.window.evaluate(() => window.api.getIndexSize())
    ).toBe(0);
    expect(ctx.readSettings().sources[0].enabled).toBe(false);
  });
});
