const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');
const fs = require('node:fs');
const path = require('node:path');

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

  test('in-file find highlights matches and Escape keeps the editor open', async () => {
    ctx = await launchApp();
    await openAlpha();

    await ctx.window.locator('#editor-container .cm-content').click();
    await ctx.window.keyboard.press('Control+f');

    const find = ctx.window.locator('#editor-container .cm-search input[name="search"]');
    await expect(find).toBeVisible();
    await find.click();
    await ctx.window.keyboard.type('needle');
    await expect(ctx.window.locator('#editor-container .cm-searchMatch').first()).toBeVisible();

    // Escape dismisses only the find bar — the editor panel must stay open.
    await ctx.window.keyboard.press('Escape');
    await expect(ctx.window.locator('#editor-container .cm-search')).toHaveCount(0);
    await expect(ctx.window.locator('#editorPanel')).toBeVisible();
    await expect(ctx.window.locator('#editorFileName')).toHaveText('alpha.js');
  });

  test('saving persists the buffer to disk', async () => {
    ctx = await launchApp();
    await openAlpha();

    await ctx.window.locator('#editor-container .cm-content').click();
    await ctx.window.keyboard.type('// saved-please\n');
    await ctx.window.click('#editorSaveBtn');

    await expect(ctx.window.locator('#editorStatus')).toContainText('Saved');
    const content = fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8');
    expect(content).toContain('saved-please');
  });

  test('formats indentation and spacing on save', async () => {
    ctx = await launchApp();
    fs.writeFileSync(
      path.join(ctx.workspace, 'alpha.js'),
      'export const needle = 1;\n      const keep   =   true;\n'
    );
    await openAlpha();

    // Dirty the buffer without changing the meaningful content, then save.
    await ctx.window.locator('#editor-container .cm-content').click();
    await ctx.window.keyboard.press('Control+End');
    await ctx.window.keyboard.type('\n\n');
    await ctx.window.click('#editorSaveBtn');

    await expect(ctx.window.locator('#editorStatus')).toContainText('Saved');
    const content = fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8');
    expect(content).toBe('export const needle = 1;\nconst keep = true;\n');
  });

  test('saves the raw buffer when formatting cannot parse the file', async () => {
    ctx = await launchApp();
    fs.writeFileSync(path.join(ctx.workspace, 'alpha.js'), 'export const = ;\n');
    await openAlpha();

    await ctx.window.locator('#editor-container .cm-content').click();
    await ctx.window.keyboard.press('Control+End');
    await ctx.window.keyboard.type('// x\n');
    await ctx.window.click('#editorSaveBtn');

    await expect(ctx.window.locator('#editorStatus')).toContainText('format skipped');
    const content = fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8');
    expect(content).toContain('export const = ;');
    expect(content).toContain('// x');
  });
});
