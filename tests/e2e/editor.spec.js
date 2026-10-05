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

  async function waitForEditorWindow(timeout = 15000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const found = ctx.app
        .windows()
        .find((w) => w.url().includes('/ui/editor-window.html'));
      if (found) {
        await found.waitForLoadState('domcontentloaded');
        return found;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(
      `editor window not found; windows = ${ctx.app.windows().map((w) => w.url()).join(', ')}`
    );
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

  test('pops the editor into its own window, saves there, and docks back', async () => {
    ctx = await launchApp();
    await openAlpha();

    // Detach: the inline strip is released once the window mounts the buffer.
    await ctx.window.click('#editorPopoutBtn');
    const editorWin = await waitForEditorWindow();
    await editorWin.waitForSelector('#editor-container .cm-content');
    await expect(editorWin.locator('#editorFileName')).toHaveText('alpha.js');
    await expect(ctx.window.locator('#editorPanel')).toBeHidden();
    await expect.poll(async () => (await ctx.state()).editorDetached).toBe(true);

    // Edit + save inside the detached window.
    await editorWin.locator('#editor-container .cm-content').click();
    await editorWin.keyboard.type('// from-window\n');
    await expect(editorWin.locator('#editorDirty')).toBeVisible();
    await editorWin.click('#editorSaveBtn');
    await expect(editorWin.locator('#editorStatus')).toContainText('Saved');
    expect(fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8')).toContain('from-window');

    // Dock back: the inline editor returns with the same file.
    await editorWin.click('#dockEditorBtn');
    await expect(ctx.window.locator('#editorPanel')).toBeVisible();
    await expect(ctx.window.locator('#editorFileName')).toHaveText('alpha.js');
    await expect.poll(async () => (await ctx.state()).editorDetached).toBe(false);
    await expect(ctx.window.locator('#editor-container .cm-content')).toContainText('from-window');
  });

  test('closing the detached window discards unsaved changes after confirmation', async () => {
    ctx = await launchApp();
    await openAlpha();

    await ctx.window.click('#editorPopoutBtn');
    const editorWin = await waitForEditorWindow();
    await editorWin.waitForSelector('#editor-container .cm-content');
    await editorWin.locator('#editor-container .cm-content').click();
    await editorWin.keyboard.type('// do-not-save\n');
    await expect(editorWin.locator('#editorDirty')).toBeVisible();

    editorWin.on('dialog', (dialog) => dialog.accept());
    await editorWin.click('#closeEditorBtn');

    await expect.poll(async () => (await ctx.state()).editorWindowOpen).toBe(false);
    // Nothing was auto-saved, and the inline panel stays closed.
    expect(fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8')).not.toContain('do-not-save');
    await expect(ctx.window.locator('#editorPanel')).toBeHidden();
  });

  test('dismissing the discard prompt keeps the detached editor open', async () => {
    ctx = await launchApp();
    await openAlpha();

    await ctx.window.click('#editorPopoutBtn');
    const editorWin = await waitForEditorWindow();
    await editorWin.waitForSelector('#editor-container .cm-content');
    await editorWin.locator('#editor-container .cm-content').click();
    await editorWin.keyboard.type('// keep-me\n');
    await expect(editorWin.locator('#editorDirty')).toBeVisible();

    editorWin.on('dialog', (dialog) => dialog.dismiss());
    await editorWin.click('#closeEditorBtn');

    await expect.poll(async () => (await ctx.state()).editorWindowOpen).toBe(true);
    await expect(editorWin.locator('#editorDirty')).toBeVisible();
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

  test('formats on save inside the detached window', async () => {
    ctx = await launchApp();
    fs.writeFileSync(
      path.join(ctx.workspace, 'alpha.js'),
      'export const needle = 1;\n  const keep   =   true;\n'
    );
    await openAlpha();

    await ctx.window.click('#editorPopoutBtn');
    const editorWin = await waitForEditorWindow();
    await editorWin.waitForSelector('#editor-container .cm-content');
    await editorWin.locator('#editor-container .cm-content').click();
    await editorWin.keyboard.press('Control+s');

    await expect(editorWin.locator('#editorStatus')).toContainText('Saved');
    const content = fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8');
    expect(content).toBe('export const needle = 1;\nconst keep = true;\n');
  });
});
