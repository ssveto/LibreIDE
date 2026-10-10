const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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

  test('the semantic toggle fuses meaning-based retrieval into results', async () => {
    ctx = await launchApp();
    await seed();

    // Enable semantic search via the pack overlay (stub embedder in tests).
    await ctx.window.click('#packBtn');
    await ctx.window.click('#semanticEnableBtn');
    await expect(ctx.window.locator('#semanticBanner')).toBeHidden({ timeout: 20000 });
    await ctx.window.click('#closePackOverlayBtn');

    await ctx.window.click('#searchBtn');
    await ctx.window.check('#optSemantic');
    await ctx.window.fill('#searchInput', 'needle');
    await ctx.window.click('#searchRunBtn');

    await expect(ctx.window.locator('#searchResults')).toContainText('alpha.js', { timeout: 15000 });
    await expect(ctx.window.locator('#searchStatus')).toContainText(/semantic/);
  });
});

test.describe('search files (content + filename)', () => {
  let ctx = null;
  let ws = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
    if (ws) {
      try { fs.rmSync(ws, { recursive: true, force: true }); } catch {}
      ws = null;
    }
  });

  test('a filename query surfaces the file itself and its content matches', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-search-name-'));
    fs.writeFileSync(path.join(ws, 'index.html'), '<div id="root"></div>\n');
    fs.writeFileSync(path.join(ws, 'app.js'), "import './index.html';\nexport const x = 1;\n");

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addSource());
    await ctx.waitForIndex(2);

    await ctx.window.click('#searchBtn');
    await ctx.window.fill('#searchInput', 'index.html');
    await ctx.window.click('#searchRunBtn');

    // The file itself is listed (name match), with its badge…
    const nameHit = ctx.window.locator('#searchResults .result-file-match').first();
    await expect(nameHit).toBeVisible({ timeout: 15000 });
    await expect(nameHit).toContainText('index.html');
    await expect(nameHit.locator('.result-name-badge')).toBeVisible();

    // …and the content hit inside app.js is still shown.
    await expect(ctx.window.locator('#searchResults')).toContainText('app.js');
  });

  test('a fuzzy filename query surfaces the file', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-search-fuzzy-'));
    fs.writeFileSync(path.join(ws, 'contextPack.js'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(ws, 'search.js'), 'export const y = 2;\n');

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addSource());
    await ctx.waitForIndex(2);

    await ctx.window.click('#searchBtn');
    // "cpk" is a subsequence abbreviation of "contextPack", not of "search.js".
    await ctx.window.fill('#searchInput', 'cpk');
    await ctx.window.click('#searchRunBtn');

    const nameHit = ctx.window.locator('#searchResults .result-file-match').first();
    await expect(nameHit).toBeVisible({ timeout: 15000 });
    await expect(nameHit).toContainText('contextPack.js');
  });

  test('a per-hit button opens the editor at that line and scrolls to it', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-search-line-'));
    const lines = [];
    for (let i = 1; i <= 59; i++) {
      lines.push(i === 40 ? 'const needle = 40;' : `const filler${i} = ${i};`);
    }
    fs.writeFileSync(path.join(ws, 'deep.js'), lines.join('\n') + '\n');

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addSource());
    await ctx.waitForIndex(1);

    await ctx.window.click('#searchBtn');
    await ctx.window.fill('#searchInput', 'needle');
    await ctx.window.click('#searchRunBtn');

    const hit = ctx.window.locator('#searchResults .result-hit').first();
    await expect(hit).toBeVisible({ timeout: 15000 });
    await hit.locator('.result-open').click();

    await expect(ctx.window.locator('#editorPanel')).toBeVisible();
    await expect(ctx.window.locator('#editorFileName')).toHaveText('deep.js');
    await expect(ctx.window.locator('#editorStatus')).toContainText('Ln 40');

    // The target line is far enough down that centering must scroll the view.
    const scrollTop = await ctx.window
      .locator('#editorPanel .cm-scroller')
      .evaluate((el) => el.scrollTop);
    expect(scrollTop).toBeGreaterThan(0);
  });
});
