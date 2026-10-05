const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// Hermetic: LIBREIDE_TEST=1 loads local fixture chat pages; no live services.
test.describe('prompt library', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  async function openEdit() {
    await ctx.window.click('#editPanelBtn');
    await expect(ctx.window.locator('#editOverlay')).toBeVisible();
  }

  async function saveAs(name, text) {
    await ctx.window.fill('#editPromptText', text);
    await ctx.window.click('#editPromptSaveAsBtn');
    await expect(ctx.window.locator('#editPromptNameRow')).toBeVisible();
    await ctx.window.fill('#editPromptName', name);
    await ctx.window.click('#editPromptNameSaveBtn');
  }

  test('Save as… creates a named prompt, selects and applies it', async () => {
    ctx = await launchApp();
    await openEdit();
    await saveAs('My prompt', 'DO_THE_THING');

    const opts = await ctx.window.locator('#editPromptSelect option').allTextContents();
    expect(opts).toContain('My prompt');
    await expect(ctx.window.locator('#editPromptSelect')).toHaveValue(/^p-/);
    expect(ctx.readSettings().editPrompt).toBe('DO_THE_THING');
    await expect(ctx.window.locator('#editPromptNameRow')).toBeHidden();
  });

  test('Update overwrites the selected prompt instead of duplicating', async () => {
    ctx = await launchApp();
    await openEdit();
    await saveAs('Prompt A', 'AAA');

    await ctx.window.fill('#editPromptText', 'AAA v2');
    await expect(ctx.window.locator('#editPromptHint')).toContainText(/unsaved/i);
    await ctx.window.click('#editPromptUpdateBtn');
    await expect(ctx.window.locator('#editPromptHint')).toContainText('Updated');

    const lib = ctx.readSettings().promptLibrary;
    expect(lib).toHaveLength(1);
    expect(lib[0].text).toBe('AAA v2');
  });

  test('Rename changes the name without creating a copy', async () => {
    ctx = await launchApp();
    await openEdit();
    await saveAs('Old name', 'BODY');

    await ctx.window.click('#editPromptRenameBtn');
    await expect(ctx.window.locator('#editPromptNameRow')).toBeVisible();
    await ctx.window.fill('#editPromptName', 'New name');
    await ctx.window.click('#editPromptNameSaveBtn');

    const opts = await ctx.window.locator('#editPromptSelect option').allTextContents();
    expect(opts).toContain('New name');
    expect(opts).not.toContain('Old name');
    expect(ctx.readSettings().promptLibrary).toHaveLength(1);
  });

  test('Delete removes the selected prompt after confirmation', async () => {
    ctx = await launchApp();
    await openEdit();
    await saveAs('Doomed', 'DELETE_ME');

    ctx.window.on('dialog', (d) => d.accept());
    await ctx.window.click('#editPromptDeleteBtn');

    await expect.poll(() => ctx.readSettings().promptLibrary.length).toBe(0);
    await expect(ctx.window.locator('#editPromptSelect')).toHaveValue('');
  });

  test('built-in prompts cannot be updated, renamed, or deleted', async () => {
    ctx = await launchApp();
    await openEdit();
    await ctx.window.selectOption('#editPromptSelect', {
      label: 'Default SEARCH/REPLACE (built-in)',
    });

    await expect(ctx.window.locator('#editPromptUpdateBtn')).toBeDisabled();
    await expect(ctx.window.locator('#editPromptRenameBtn')).toBeDisabled();
    await expect(ctx.window.locator('#editPromptDeleteBtn')).toBeDisabled();
    await expect(ctx.window.locator('#editPromptSaveAsBtn')).toBeEnabled();
    await expect(ctx.window.locator('#editPromptHint')).toContainText(/built-in/i);
    // Built-ins stay editable so you can tweak them and Save as… a copy.
    await expect(ctx.window.locator('#editPromptText')).toBeEditable();
  });

  test('warns before discarding unsaved prompt edits', async () => {
    ctx = await launchApp();
    await openEdit();
    await saveAs('Dirty prompt', 'ORIGINAL');

    let seen = '';
    ctx.window.on('dialog', async (d) => { seen = d.message(); await d.dismiss(); });
    await ctx.window.fill('#editPromptText', 'MODIFIED');
    await ctx.window.selectOption('#editPromptSelect', '');

    await expect.poll(() => seen).toMatch(/discard unsaved/i);
    // Declining the switch keeps the prompt selected.
    await expect(ctx.window.locator('#editPromptSelect')).toHaveValue(/^p-/);
  });

  test('pack instruction persists across close and reopen', async () => {
    ctx = await launchApp();
    await ctx.window.click('#packBtn');
    await expect(ctx.window.locator('#packOverlay')).toBeVisible();

    await ctx.window.fill('#packPrompt', 'PACK_INSTRUCTION_PERSIST');
    await expect.poll(() => {
      try { return ctx.readSettings().packPrompt; } catch { return null; }
    }).toBe('PACK_INSTRUCTION_PERSIST');

    await ctx.window.click('#closePackOverlayBtn');
    await expect(ctx.window.locator('#packOverlay')).toBeHidden();

    await ctx.window.click('#packBtn');
    await expect(ctx.window.locator('#packPrompt')).toHaveValue('PACK_INSTRUCTION_PERSIST');
  });
});
