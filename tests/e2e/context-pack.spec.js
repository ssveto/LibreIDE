const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launchApp } = require('./helpers/app.cjs');

test.describe('context pack composer', () => {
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

  async function openComposer(query) {
    await ctx.window.click('#packBtn');
    await expect(ctx.window.locator('#packOverlay')).toBeVisible();
    await ctx.window.fill('#packQuery', query);
    await ctx.window.click('#packBuildBtn');
  }

  test('builds a pack and renders a grouped preview', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');

    await expect(ctx.window.locator('#packCandidates .pack-candidate').first())
      .toBeVisible({ timeout: 15000 });
    await expect(ctx.window.locator('#packPreview')).toContainText('needle');
    await expect(ctx.window.locator('#packPreview')).toContainText('alpha.js');
    await expect(ctx.window.locator('#packSummary')).toContainText(/included/);
  });

  test('unchecking every candidate empties the preview', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');

    const boxes = ctx.window.locator('#packCandidates input[type="checkbox"]');
    await expect(boxes.first()).toBeVisible({ timeout: 15000 });
    const n = await boxes.count();
    for (let i = 0; i < n; i++) {
      if (await boxes.nth(i).isChecked()) await boxes.nth(i).uncheck();
    }

    await expect(ctx.window.locator('#packPreview')).toHaveText('');
    await expect(ctx.window.locator('#packPreviewMeta')).toHaveText('');
  });

  test('a budget preset updates the label and persists', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#packBtn');
    await ctx.window.click('.pack-preset[data-bytes="16384"]');

    await expect(ctx.window.locator('#packBudgetValue')).toHaveText('16 KB');
    await expect(ctx.window.locator('.pack-preset[data-bytes="16384"]')).toHaveClass(/active/);
    await expect.poll(() => ctx.readSettings().contextPackBudget).toBe(16384);
  });

  test('promotes the current search query into the composer', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#searchBtn');
    await ctx.window.fill('#searchInput', 'needle');
    await ctx.window.click('#searchRunBtn');
    await expect(ctx.window.locator('#searchResults')).toContainText('alpha.js', { timeout: 15000 });

    await ctx.window.click('#searchPackBtn');

    await expect(ctx.window.locator('#packOverlay')).toBeVisible();
    await expect(ctx.window.locator('#packQuery')).toHaveValue('needle');
    await expect(ctx.window.locator('#packPreview')).toContainText('needle');
  });

  test('closes on Escape', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#packBtn');
    await expect(ctx.window.locator('#packOverlay')).toBeVisible();
    await ctx.window.keyboard.press('Escape');
    await expect(ctx.window.locator('#packOverlay')).toBeHidden();
  });
});

test.describe('context pack composer — phase 3', () => {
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

  test('a new search replaces the pack, then Clear resets', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aide-pack-acc-'));
    fs.writeFileSync(path.join(ws, 'alpha.js'), 'export function alphaFn() { return 1; }\n');
    fs.mkdirSync(path.join(ws, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'sub', 'beta.js'), 'export function betaFn() { return 2; }\n');

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(2);

    await ctx.window.click('#packBtn');

    await ctx.window.fill('#packQuery', 'alphaFn');
    await ctx.window.click('#packBuildBtn');
    await expect(ctx.window.locator('#packCandidates')).toContainText('alpha.js', { timeout: 15000 });

    await ctx.window.fill('#packQuery', 'betaFn');
    await ctx.window.click('#packBuildBtn');
    await expect(ctx.window.locator('#packCandidates')).toContainText('sub/beta.js', { timeout: 15000 });
    // The earlier query's candidate is gone: each search replaces the pack.
    await expect(ctx.window.locator('#packCandidates')).not.toContainText('alpha.js');

    await ctx.window.click('#packClearBtn');
    await expect(ctx.window.locator('#packCandidates .result-empty')).toContainText('No candidates');
    await expect(ctx.window.locator('#packPreview')).toHaveText('');
  });

  test('expands relative imports into the pack', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aide-pack-imp-'));
    fs.writeFileSync(path.join(ws, 'lib.js'), 'export function helper() {\n  return 1;\n}\n');
    fs.writeFileSync(
      path.join(ws, 'main.js'),
      "import { helper } from './lib';\n\nexport function run() {\n  return helper();\n}\n"
    );

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(2);

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'run');
    await ctx.window.click('#packBuildBtn');

    // lib.js is only reached through the relative import, so its 'imp' badge
    // proves the import closure ran.
    await expect(ctx.window.locator('#packCandidates')).toContainText('lib.js', { timeout: 15000 });
    await expect(ctx.window.locator('#packCandidates .pack-kind.kind-import').first())
      .toBeVisible({ timeout: 15000 });
  });
});

test.describe('context pack — phase 4/5', () => {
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

  async function seedDefault() {
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);
  }

  test('sends packed files to Edit mode', async () => {
    ctx = await launchApp();
    await seedDefault();

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'needle');
    await ctx.window.click('#packBuildBtn');
    await expect(ctx.window.locator('#packCandidates .pack-candidate').first())
      .toBeVisible({ timeout: 15000 });

    await ctx.window.click('#packEditBtn');

    await expect(ctx.window.locator('#editOverlay')).toBeVisible();
    await expect(ctx.window.locator('#editTaggedList')).toContainText('alpha.js');
  });

  test('whole-file escalation includes the rest of the file', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aide-pack-whole-'));
    fs.writeFileSync(
      path.join(ws, 'alpha.js'),
      [
        'export function target() {',
        '  return 1;',
        '}',
        '',
        'export function other() {',
        '  return 2;',
        '}',
      ].join('\n')
    );

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(1);

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'target');
    await ctx.window.click('#packBuildBtn');
    await expect(ctx.window.locator('#packCandidates .pack-candidate').first())
      .toBeVisible({ timeout: 15000 });

    // Snippet-only: the unrelated function is not in the preview.
    await expect(ctx.window.locator('#packPreview')).not.toContainText('export function other');

    await ctx.window.locator('#packCandidates .pack-whole').first().click();

    await expect(ctx.window.locator('#packCandidates .pack-whole.active')).toBeVisible();
    await expect(ctx.window.locator('#packPreview')).toContainText('export function other');
  });
});

test.describe('context pack — instruction prompt', () => {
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

  async function build(query) {
    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', query);
    await ctx.window.click('#packBuildBtn');
    await expect(ctx.window.locator('#packCandidates .pack-candidate').first())
      .toBeVisible({ timeout: 15000 });
  }

  test('inserts the instruction before the context', async () => {
    ctx = await launchApp();
    await seed();
    await build('needle');

    await ctx.window.fill('#packPrompt', 'EXPLAIN_THIS_42');
    await ctx.window.click('#packInsertBtn');

    await expect.poll(async () =>
      ctx.evalChat('deepseek', "document.querySelector('#composer').innerText || ''")
    ).toContain('EXPLAIN_THIS_42');

    const text = await ctx.evalChat('deepseek', "document.querySelector('#composer').innerText || ''");
    expect(text).toContain('## Context for:');
    expect(text.indexOf('EXPLAIN_THIS_42')).toBeLessThan(text.indexOf('## Context for:'));
  });

  test('forwards the instruction to Send to Edit', async () => {
    ctx = await launchApp();
    await seed();
    await build('needle');

    await ctx.window.fill('#packPrompt', 'RENAME_THE_THING_7');
    await ctx.window.click('#packEditBtn');

    await expect(ctx.window.locator('#editOverlay')).toBeVisible();
    const prompt = fs.readFileSync(path.join(ctx.userData, 'edit-prompt.md'), 'utf8');
    expect(prompt).toContain('RENAME_THE_THING_7');
  });

  test('sends declaration snippets to Edit with the snippets button', async () => {
    ctx = await launchApp();
    await seed();
    await build('needle');

    await ctx.window.fill('#packPrompt', 'SNIPPET_MODE_8');
    await ctx.window.click('#packSnippetsBtn');

    await expect(ctx.window.locator('#editOverlay')).toBeVisible();
    const prompt = fs.readFileSync(path.join(ctx.userData, 'edit-prompt.md'), 'utf8');
    expect(prompt).toContain('SNIPPET_MODE_8');
    expect(prompt).toMatch(/RELEVANT CONTEXT/);
  });

  test('loads a saved prompt from the pack dropdown', async () => {
    ctx = await launchApp();
    await seed();
    await ctx.window.click('#packBtn');

    await ctx.window.evaluate(() =>
      window.api.savePrompt({ scope: 'pack', name: 'Pack prompt X', text: 'PACK_PROMPT_X_1' })
    );
    await ctx.window.click('#closePackOverlayBtn');
    await ctx.window.click('#packBtn');

    await ctx.window
      .locator('#packPromptSelect')
      .selectOption({ label: 'Pack prompt X' });
    await expect(ctx.window.locator('#packPrompt')).toHaveValue('PACK_PROMPT_X_1');
  });

  test('inserts a prompt-only message when the pack is empty', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packPrompt', 'JUST_A_PROMPT_9');
    await ctx.window.click('#packInsertBtn');

    await expect.poll(async () =>
      ctx.evalChat('deepseek', "document.querySelector('#composer').innerText || ''")
    ).toContain('JUST_A_PROMPT_9');
  });
});
