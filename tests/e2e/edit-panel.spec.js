const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { launchApp } = require('./helpers/app.cjs');

// Restore points now live under <workspace>/.libreide/backups, so a top-level
// readdir no longer finds them.
function findBackup(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.includes('.libreIDE-')) return path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findBackup(path.join(dir, entry.name));
      if (hit) return hit;
    }
  }
  return null;
}

// The Edit workspace is a two-card modal above the native chat view. These
// tests assert overlay coordination, prompt round-tripping, injection into the
// real fixture composer, and the text -> edits apply path.
test.describe('edit workspace modal', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('opening the modal hides chat and closing restores it', async () => {
    ctx = await launchApp();
    await ctx.window.click('#editPanelBtn');
    await expect.poll(async () => (await ctx.state()).chatVisible).toBe(false);
    await expect(ctx.window.locator('#editOverlay')).toBeVisible();

    await ctx.window.click('#closeEditOverlayBtn');
    await expect.poll(async () => (await ctx.state()).chatVisible).toBe(true);
  });

  test('saves and resets the prompt template', async () => {
    ctx = await launchApp();
    await ctx.window.click('#editPanelBtn');

    await ctx.window.fill('#editPromptText', 'my custom edit prompt');
    await ctx.window.click('#editSavePromptBtn');
    await expect.poll(() => ctx.readSettings().editPrompt).toBe('my custom edit prompt');

    await ctx.window.click('#editResetPromptBtn');
    const value = await ctx.window.inputValue('#editPromptText');
    expect(value).toMatch(/SEARCH\/REPLACE/);
  });

  test('inserts the prompt into the fixture chat composer', async () => {
    ctx = await launchApp();
    await ctx.window.click('#editPanelBtn');
    await ctx.window.fill('#editPromptText', 'REFACTOR_ME_42');
    await ctx.window.click('#editInsertChatBtn');

    await expect.poll(async () =>
      ctx.evalChat('deepseek', "document.querySelector('#composer').innerText || ''")
    ).toContain('REFACTOR_ME_42');
  });

  test('previews a pasted reply, then applies it with a backup', async () => {
    ctx = await launchApp();
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);

    await ctx.window.click('#editPanelBtn');
    const output = [
      'FILE: alpha.js',
      '<<<<<<< SEARCH',
      'export const needle = 1;',
      '=======',
      'export const needle = 7;',
      '>>>>>>> REPLACE',
    ].join('\n');
    await ctx.window.fill('#editOutputText', output);

    // Apply is disabled until a successful preview.
    await expect(ctx.window.locator('#editApplyBtn')).toBeDisabled();
    await ctx.window.click('#editPreviewBtn');
    await expect(ctx.window.locator('#editPreviewWrap')).toBeVisible();
    await expect(ctx.window.locator('#editPreviewDiff')).toContainText('+export const needle = 7;');
    // The interactive merge view mounts for embeddable diffs.
    await expect(ctx.window.locator('#editPreviewMerge .cm-mergeView').first()).toBeVisible();
    await expect(ctx.window.locator('#editApplyBtn')).toBeEnabled();

    await ctx.window.click('#editApplyBtn');

    await expect.poll(() =>
      fs.readFileSync(path.join(ctx.workspace, 'alpha.js'), 'utf8')
    ).toContain('export const needle = 7;');
    expect(fs.readdirSync(ctx.workspace).some((f) => f.includes('.libreIDE-'))).toBe(false);
    expect(findBackup(ctx.workspace)).toBeTruthy();
  });

  test('loads a saved prompt from the dropdown', async () => {
    ctx = await launchApp();
    await ctx.window.click('#editPanelBtn');

    // Saving a prompt through the API populates the library, then the dropdown
    // must load its text into the textarea.
    await ctx.window.evaluate(() =>
      window.api.savePrompt({ scope: 'edit', name: 'Rename prompt', text: 'RENAME_EVERYWHERE_5' })
    );
    await ctx.window.click('#closeEditOverlayBtn');
    await ctx.window.click('#editPanelBtn');

    const select = ctx.window.locator('#editPromptSelect');
    await select.selectOption({ label: 'Rename prompt' });
    await expect(ctx.window.locator('#editPromptText')).toHaveValue('RENAME_EVERYWHERE_5');
  });

  test('replaces every occurrence with REPLACE ALL', async () => {
    ctx = await launchApp();
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);

    fs.writeFileSync(path.join(ctx.workspace, 'many.js'), 'LibreIDE one\nLibreIDE two\nLibreIDE three\n');

    await ctx.window.click('#editPanelBtn');
    const output = [
      'FILE: many.js',
      '<<<<<<< SEARCH',
      'LibreIDE',
      '=======',
      'WebChat Libre',
      '>>>>>>> REPLACE ALL',
    ].join('\n');
    await ctx.window.fill('#editOutputText', output);
    await ctx.window.click('#editPreviewBtn');
    await ctx.window.click('#editApplyBtn');

    await expect.poll(() =>
      fs.readFileSync(path.join(ctx.workspace, 'many.js'), 'utf8')
    ).toBe('WebChat Libre one\nWebChat Libre two\nWebChat Libre three\n');
  });

  test('shows invalid blocks in the preview and keeps Apply disabled', async () => {
    ctx = await launchApp();
    await ctx.window.click('#editPanelBtn');
    const output = [
      'FILE: nope.js',
      '<<<<<<< SEARCH',
      'this text is absent',
      '=======',
      'x',
      '>>>>>>> REPLACE',
    ].join('\n');
    await ctx.window.fill('#editOutputText', output);
    await ctx.window.click('#editPreviewBtn');

    await expect(ctx.window.locator('#editPreviewDiff')).toContainText('not found');
    await expect(ctx.window.locator('#editApplyBtn')).toBeDisabled();
  });
});
