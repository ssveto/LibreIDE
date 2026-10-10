const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The IDE view is a full-window explorer + tabbed editor that opens over the
// chat. It reuses the Sources tree rendering, the CodeMirror bundle, and the
// file IPC; these tests drive the real UI and assert the resume guarantees
// (close/reopen and app restart land you on the same tabs, cursor and drafts).
test.describe('files & editor (IDE view)', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  const activeCm = () => ctx.window.locator('#ideEditorContainer .ide-editor-tab.active .cm-content');

  async function openIdeWithSource() {
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addSource());
    await ctx.waitForIndex(3);
    await ctx.window.click('#ideBtn');
    await expect(ctx.window.locator('#idePanel')).toBeVisible();
  }

  async function expandSourceAndOpen(fileName) {
    await ctx.window.locator('#ideTree .source-row-source .source-name').first().click();
    const row = ctx.window.locator('#ideTree .source-row-file', { hasText: fileName }).first();
    await expect(row).toBeVisible();
    await row.click();
    await expect(ctx.window.locator('#ideFileName')).toHaveText(fileName);
  }

  async function quickOpen(fileName) {
    await ctx.window.fill('#ideQuickOpen', fileName.replace(/\.[^.]+$/, ''));
    const hit = ctx.window.locator('#ideQuickResults li', { hasText: fileName }).first();
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(ctx.window.locator('#ideFileName')).toHaveText(fileName);
  }

  test('browses the selected folders and opens a file in the editor', async () => {
    ctx = await launchApp();
    await openIdeWithSource();

    await expect(ctx.window.locator('#ideTree')).toContainText(path.basename(ctx.workspace));
    await expandSourceAndOpen('alpha.js');

    await expect(activeCm()).toContainText('needle');
    await expect(ctx.window.locator('#ideStatus')).toContainText('Ln 1');
  });

  test('quick-open finds a file by name and opens it', async () => {
    ctx = await launchApp();
    await openIdeWithSource();
    await quickOpen('util.js');
  });

  test('clicking a folder line expands it and files offer an open button', async () => {
    ctx = await launchApp();
    await openIdeWithSource();

    // Expand the source root by clicking the row itself (not the name/triangle).
    await ctx.window.locator('#ideTree .source-row-source').first().click();
    const srcDir = ctx.window.locator('#ideTree .source-row-dir', { hasText: 'src' }).first();
    await expect(srcDir).toBeVisible();

    // Expand the nested folder by clicking its line too.
    await srcDir.click();
    const fileRow = ctx.window.locator('#ideTree .source-row-file', { hasText: 'util.js' }).first();
    await expect(fileRow).toBeVisible();

    // Every file carries an explicit open-in-editor button that routes to the
    // side-panel code editor (not an IDE tab); the IDE view steps aside.
    await fileRow.locator('.source-btn').click();
    await expect(ctx.window.locator('#idePanel')).toBeHidden();
    await expect(ctx.window.locator('#editorPanel')).toBeVisible();
    await expect(ctx.window.locator('#editorFileName')).toHaveText('util.js');
  });

  test('editing and saving writes to disk', async () => {
    ctx = await launchApp();
    await openIdeWithSource();
    await expandSourceAndOpen('alpha.js');

    await activeCm().click();
    await ctx.window.keyboard.type('// ide-save\n');
    await expect(ctx.window.locator('#ideDirty')).toBeVisible();
    await ctx.window.click('#ideSaveBtn');

    await expect(ctx.window.locator('#ideStatus')).toContainText('Saved');
    expect(fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8')).toContain('ide-save');
  });

  test('right-click creates a new file on disk and opens it as a tab', async () => {
    ctx = await launchApp();
    await openIdeWithSource();
    await ctx.window.locator('#ideTree .source-row-source').first().click({ button: 'right' });

    const menu = ctx.window.locator('.tree-context-menu');
    await expect(menu).toBeVisible();

    await menu.locator('.tree-context-item', { hasText: 'New file' }).click();
    await ctx.window.fill('.tree-prompt-input', 'created.js');
    await ctx.window.click('.tree-prompt-ok');

    await expect(menu).toBeHidden();
    expect(fs.readFileSync(path.join(ctx.workspace, 'created.js'), 'utf8')).toBe('');
    await expect(ctx.window.locator('#ideTree .source-row-file', { hasText: 'created.js' })).toBeVisible();
    await expect(ctx.window.locator('#ideFileName')).toHaveText('created.js');
  });

  test('right-click creates a new folder in the tree', async () => {
    ctx = await launchApp();
    await openIdeWithSource();
    await ctx.window.locator('#ideTree .source-row-source').first().click({ button: 'right' });

    const menu = ctx.window.locator('.tree-context-menu');
    await menu.locator('.tree-context-item', { hasText: 'New folder' }).click();
    await ctx.window.fill('.tree-prompt-input', 'newdir');
    await ctx.window.click('.tree-prompt-ok');

    expect(fs.statSync(path.join(ctx.workspace, 'newdir')).isDirectory()).toBe(true);
    await expect(ctx.window.locator('#ideTree .source-row-dir', { hasText: 'newdir' })).toBeVisible();
  });

  test('refuses to create a file that already exists', async () => {
    ctx = await launchApp();
    await openIdeWithSource();
    await ctx.window.locator('#ideTree .source-row-source').first().click({ button: 'right' });

    ctx.window.on('dialog', (dialog) => dialog.dismiss());
    await ctx.window.locator('.tree-context-menu .tree-context-item', { hasText: 'New file' }).click();
    await ctx.window.fill('.tree-prompt-input', 'alpha.js');
    await ctx.window.click('.tree-prompt-ok');

    expect(fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8')).toContain('needle');
  });

  test('opens multiple files as tabs and switches between them', async () => {
    ctx = await launchApp();
    await openIdeWithSource();
    await expandSourceAndOpen('alpha.js');

    await quickOpen('util.js');
    await expect(ctx.window.locator('#ideTabs .ide-tab')).toHaveCount(2);
    await expect(ctx.window.locator('#ideTabs .ide-tab.active')).toHaveText(/util\.js/);

    await ctx.window.locator('#ideTabs .ide-tab', { hasText: 'alpha.js' }).click();
    await expect(ctx.window.locator('#ideFileName')).toHaveText('alpha.js');
    await expect(activeCm()).toContainText('needle');
  });

  test('keeps unsaved edits per tab and prompts before closing a dirty tab', async () => {
    ctx = await launchApp();
    await openIdeWithSource();
    await expandSourceAndOpen('alpha.js');

    await activeCm().click();
    await ctx.window.keyboard.type('// tab-draft\n');

    // Opening a second file must not discard the first tab's edits.
    await quickOpen('util.js');
    await expect(ctx.window.locator('#ideTabs .ide-tab', { hasText: 'alpha.js' }).locator('.ide-tab-dirty')).toBeVisible();
    await expect(activeCm()).not.toContainText('tab-draft');

    // Back to the first tab: the unsaved buffer is intact.
    await ctx.window.locator('#ideTabs .ide-tab', { hasText: 'alpha.js' }).click();
    await expect(activeCm()).toContainText('tab-draft');

    // Closing the dirty tab asks first, then removes it.
    ctx.window.once('dialog', (dialog) => dialog.accept());
    await ctx.window.locator('#ideTabs .ide-tab', { hasText: 'alpha.js' }).locator('.ide-tab-close').click();
    await expect(ctx.window.locator('#ideTabs .ide-tab')).toHaveCount(1);
    await expect(ctx.window.locator('#ideFileName')).toHaveText('util.js');
  });

  test('closing and reopening the view restores the tabs and unsaved buffers', async () => {
    ctx = await launchApp();
    await openIdeWithSource();
    await expandSourceAndOpen('alpha.js');
    await activeCm().click();
    await ctx.window.keyboard.type('// keep-for-resume\n');
    await quickOpen('util.js');

    // Leave the view, then come back.
    await ctx.window.keyboard.press('Escape');
    await expect(ctx.window.locator('#idePanel')).toBeHidden();
    await ctx.window.click('#ideBtn');
    await expect(ctx.window.locator('#idePanel')).toBeVisible();

    await expect(ctx.window.locator('#ideTabs .ide-tab')).toHaveCount(2);
    await expect(ctx.window.locator('#ideFileName')).toHaveText('util.js');
    await ctx.window.locator('#ideTabs .ide-tab', { hasText: 'alpha.js' }).click();
    await expect(activeCm()).toContainText('keep-for-resume');
    await expect(ctx.window.locator('#ideDirty')).toBeVisible();
  });

  test('resumes the open tabs and drafts after an app restart', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-ide-user-'));
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-ide-ws-'));
    fs.writeFileSync(path.join(workspace, 'alpha.js'), 'export const needle = 1;\n');
    fs.writeFileSync(path.join(workspace, 'notes.md'), '# Notes\n\nneedle\n');
    fs.mkdirSync(path.join(workspace, 'src'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'src', 'util.js'), 'export const util = 1;\n');

    try {
      ctx = await launchApp({ userData, workspace });
      await openIdeWithSource();
      await expandSourceAndOpen('alpha.js');
      await activeCm().click();
      await ctx.window.keyboard.type('// draft-survives-restart\n');
      await quickOpen('util.js');
      // Let the debounced persist write the drafts to localStorage.
      await ctx.window.waitForTimeout(700);
      await ctx.close();
      ctx = null;

      // Same userData + workspace: settings and localStorage survive.
      ctx = await launchApp({ userData, workspace });
      await ctx.waitForIndex(1);
      await ctx.window.click('#ideBtn');
      await expect(ctx.window.locator('#idePanel')).toBeVisible();

      await expect(ctx.window.locator('#ideTabs .ide-tab')).toHaveCount(2);
      await ctx.window.locator('#ideTabs .ide-tab', { hasText: 'alpha.js' }).click();
      await expect(activeCm()).toContainText('draft-survives-restart');
      await expect(ctx.window.locator('#ideDirty')).toBeVisible();
    } finally {
      if (ctx) { await ctx.close(); ctx = null; }
      try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
      try { fs.rmSync(workspace, { recursive: true, force: true }); } catch {}
    }
  });
});
