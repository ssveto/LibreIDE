const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// The CodeMirror editor lives in ui/editor.bundle.js and talks to main only
// through window.api. These tests drive the real editor UI.
test.describe('code editor panel', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  async function openAlpha() {
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addSource());
    await ctx.waitForIndex(3);

    await ctx.window.click('#sourcesBtn');
    await ctx.window.locator('#indexFileList li', { hasText: 'alpha.js' }).first().click();
    await expect(ctx.window.locator('#editorPanel')).toBeVisible();
    await expect(ctx.window.locator('#editorFileName')).toHaveText('alpha.js');
  }

  test('opens a file and marks the buffer dirty on edit', async () => {
    ctx = await launchApp();
    await openAlpha();

    await ctx.window.locator('#editor-container .cm-content').click();
    await ctx.window.keyboard.type('// touched\n');

    await expect(ctx.window.locator('#editorDirty')).toBeVisible();
    await expect(ctx.window.locator('#editorSaveBtn')).toBeEnabled();
  });

  test('saving persists the buffer to disk', async () => {
    ctx = await launchApp();
    await openAlpha();

    await ctx.window.locator('#editor-container .cm-content').click();
    await ctx.window.keyboard.type('// saved-please\n');
    await ctx.window.click('#editorSaveBtn');

    await expect(ctx.window.locator('#editorStatus')).toContainText('Saved');
    const content = require('node:fs').readFileSync(require('node:path').join(ctx.workspace, 'alpha.js'), 'utf8');
    expect(content).toContain('saved-please');
  });
});
