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

  test('a file row opens that file in the code editor', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');
    const openBtn = ctx.window.locator('#packCandidates .pack-file .pack-open').first();
    await expect(openBtn).toBeVisible({ timeout: 15000 });
    await openBtn.click();

    await expect(ctx.window.locator('#packOverlay')).toBeHidden();
    await expect(ctx.window.locator('#editorPanel')).toBeVisible();
    await expect(ctx.window.locator('#editorFileName')).toHaveText('alpha.js');
  });

  test('excluding every candidate empties the payload', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');

    const rootCb = ctx.window.locator(
      '#packCandidates .pack-root > .pack-file-header .pack-file-check'
    );
    await expect(rootCb).toBeChecked({ timeout: 15000 });
    await rootCb.uncheck();

    await expect(ctx.window.locator('#packPreview')).toHaveText('');
    await expect(ctx.window.locator('#packPreviewMeta')).toHaveText('');
  });

  test('a budget preset updates the label and persists', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#packBtn');
    await ctx.window.click('#packOverlay .pack-preset[data-tokens="16000"]');

    await expect(ctx.window.locator('#packBudgetValue')).toHaveText('16k t');
    await expect(ctx.window.locator('#packOverlay .pack-preset[data-tokens="16000"]')).toHaveClass(/active/);
    await expect.poll(() => ctx.readSettings().contextPackBudget).toBe(16000 * 3.5);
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

  test('restores the last pack when the composer is reopened', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');
    await expect(ctx.window.locator('#packCandidates .pack-candidate').first())
      .toBeVisible({ timeout: 15000 });

    // Untick a candidate so we can prove the selection survives the reopen.
    const row = ctx.window.locator('#packCandidates .pack-candidate').first();
    await row.locator('input[type="checkbox"]').uncheck();
    await expect(row).toHaveClass(/excluded/);

    await ctx.window.keyboard.press('Escape');
    await expect(ctx.window.locator('#packOverlay')).toBeHidden();

    // Reopening from the toolbar restores the search and selection — no re-search.
    await ctx.window.click('#packBtn');
    await expect(ctx.window.locator('#packOverlay')).toBeVisible();
    await expect(ctx.window.locator('#packQuery')).toHaveValue('needle');
    const rowAgain = ctx.window.locator('#packCandidates .pack-candidate').first();
    await expect(rowAgain).toBeVisible();
    await expect(rowAgain).toHaveClass(/excluded/);
  });

  test('renders a readable, collapsible tree with metadata and the first file expanded', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');

    const sections = ctx.window.locator('#packCandidates .pack-file-sec');
    await expect(sections.first()).toBeVisible({ timeout: 15000 });
    expect(await sections.count()).toBeGreaterThan(0);

    // The top-ranked file is expanded; the rest start collapsed.
    await expect(sections.first()).toHaveClass(/open/);
    if ((await sections.count()) > 1) {
      await expect(sections.nth(1)).not.toHaveClass(/open/);
    }

    await expect(sections.first().locator('.pack-file-path')).toBeVisible();
    await expect(ctx.window.locator('#packCandidates')).toContainText('alpha.js');
    // The tree is metadata only: source belongs to the right panes.
    expect(await ctx.window.locator('#packCandidates .snippet-line').count()).toBe(0);

    // The Pack pane holds the highlighted source.
    await ctx.window.click('#packOverlay .pack-tab[data-view="pack"]');
    await expect(ctx.window.locator('#packChosen .snippet-line').first()).toBeVisible();
  });

  test('toggles between the interactive list and the raw payload', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');
    await expect(ctx.window.locator('#packCandidates .pack-file-sec').first())
      .toBeVisible({ timeout: 15000 });

    // Raw shows the exact markdown payload and hides the list.
    await ctx.window.click('#packPreviewModes [data-mode="raw"]');
    await expect(ctx.window.locator('#packPreview')).toBeVisible();
    await expect(ctx.window.locator('#packPreview')).toContainText('## Context for:');
    await expect(ctx.window.locator('#packCandidates')).toBeHidden();

    // Rendered restores the interactive list.
    await ctx.window.click('#packPreviewModes [data-mode="rendered"]');
    await expect(ctx.window.locator('#packCandidates .pack-file-sec').first()).toBeVisible();
    await expect(ctx.window.locator('#packPreview')).toBeHidden();
  });

  test('the code list dominates the composer while the prompt stays compact', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');
    await expect(ctx.window.locator('#packCandidates .pack-file-sec').first())
      .toBeVisible({ timeout: 15000 });

    const list = await ctx.window.locator('#packCandidates').boundingBox();
    const prompt = await ctx.window.locator('#packPrompt').boundingBox();
    expect(list.height).toBeGreaterThan(prompt.height * 2);
  });

  test('excluding a declaration dims it in place instead of removing it', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');

    const row = ctx.window.locator('#packCandidates .pack-candidate').first();
    await expect(row).toBeVisible({ timeout: 15000 });
    await row.locator('input[type="checkbox"]').uncheck();
    await expect(row).toHaveClass(/excluded/);
    await expect(row).toBeVisible();
  });

  test('a declaration row opens the editor at its line', async () => {
    ctx = await launchApp();
    await seed();

    await openComposer('needle');

    const lineBtn = ctx.window.locator('#packCandidates .pack-candidate .pack-open-line').first();
    await expect(lineBtn).toBeVisible({ timeout: 15000 });
    await lineBtn.click();

    await expect(ctx.window.locator('#packOverlay')).toBeHidden();
    await expect(ctx.window.locator('#editorPanel')).toBeVisible();
    await expect(ctx.window.locator('#editorFileName')).toHaveText('alpha.js');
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
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-acc-'));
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
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-imp-'));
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
    // lib.js may be a collapsed section, so assert attachment, not visibility.
    await expect(ctx.window.locator('#packCandidates .pack-kind.kind-import').first())
      .toBeAttached({ timeout: 15000 });
  });

  test('groups matches by file and deselects a whole file in one click', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-tree-'));
    fs.writeFileSync(
      path.join(ws, 'multi.js'),
      [
        'export function first() {',
        '  return needle;',
        '}',
        '',
        'export function second() {',
        '  return needle;',
        '}',
      ].join('\n')
    );

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(1);

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'needle');
    await ctx.window.click('#packBuildBtn');

    const file = ctx.window.locator('#packCandidates .pack-file', { hasText: 'multi.js' }).first();
    await expect(file).toBeVisible({ timeout: 15000 });

    // Both keyword occurrences live under the one file node.
    const children = file.locator('.pack-children .pack-candidate');
    expect(await children.count()).toBeGreaterThanOrEqual(2);

    const fileCb = file.locator('.pack-file-check');
    const childBoxes = file.locator('.pack-children input[type="checkbox"]');
    await expect(fileCb).toBeChecked();

    // Deselecting one instance leaves the file checkbox indeterminate.
    await childBoxes.first().uncheck();
    expect(await fileCb.evaluate((el) => el.indeterminate)).toBe(true);
    await childBoxes.first().check();
    await expect(fileCb).toBeChecked();

    // One click on the file deselects every instance below it.
    await fileCb.uncheck();
    await expect(childBoxes.first()).not.toBeChecked();
    await expect(childBoxes.nth(1)).not.toBeChecked();
    await expect(file).toHaveClass(/excluded/);
    await expect(ctx.window.locator('#packPreview')).toHaveText('');
  });

  test('the master node selects and deselects every result', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-all-'));
    fs.writeFileSync(path.join(ws, 'a.js'), 'export const needle = 1;\n');
    fs.writeFileSync(path.join(ws, 'b.js'), 'export const needle = 2;\n');

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(2);

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'needle');
    await ctx.window.click('#packBuildBtn');

    const rootCb = ctx.window.locator('#packCandidates .pack-root > .pack-file-header .pack-file-check');
    await expect(rootCb).toBeChecked({ timeout: 15000 });

    // One click on the master node drops every file from the pack.
    await rootCb.uncheck();
    await expect(rootCb).not.toBeChecked();
    await expect(ctx.window.locator('#packCandidates .pack-file').first()).toHaveClass(/excluded/);
    await expect(ctx.window.locator('#packPreview')).toHaveText('');

    // …and one click brings them all back.
    await rootCb.check();
    await expect(ctx.window.locator('#packPreview')).toContainText('needle');
    const fileBoxes = ctx.window.locator(
      '#packCandidates .pack-file > .pack-file-header .pack-file-check'
    );
    const n = await fileBoxes.count();
    for (let i = 0; i < n; i++) await expect(fileBoxes.nth(i)).toBeChecked();
  });

  test('keeps an expanded file open when focusing and navigating its rows', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-open-'));
    fs.writeFileSync(path.join(ws, 'a.js'), 'export const needle = 1;\n');
    fs.writeFileSync(
      path.join(ws, 'multi.js'),
      [
        'export function first() {',
        '  return needle;',
        '}',
        'export function second() {',
        '  return needle;',
        '}',
      ].join('\n') + '\n'
    );

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(2);

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'needle');
    await ctx.window.click('#packBuildBtn');

    const file = ctx.window.locator('#packCandidates .pack-file', { hasText: 'multi.js' }).first();
    await expect(file).toBeVisible({ timeout: 15000 });
    // Non-first files start collapsed.
    await expect(file).not.toHaveClass(/open/);

    // Clicking the file row (not just the tiny disclosure) expands it.
    await file.locator('.pack-file-name').click();
    await expect(file).toHaveClass(/open/);

    // Ticking the include checkbox must not collapse the file.
    await file.locator('.pack-file-check').click();
    await expect(file).toHaveClass(/open/);

    // Focusing a row inside it must not collapse the section.
    await file.locator('.pack-child-name').first().click();
    await expect(file).toHaveClass(/open/);

    // Moving to the next hit in the same file (through the pane button) keeps it open.
    await ctx.window.locator('#packBody button', { hasText: 'next' }).first().click();
    await expect(file).toHaveClass(/open/);
  });

  test('a declaration row opens the editor at its meta line and scrolls', async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-line-'));
    const lines = [];
    for (let i = 1; i <= 59; i++) {
      lines.push(i === 40 ? 'export const needle = 40;' : `const filler${i} = ${i};`);
    }
    fs.writeFileSync(path.join(ws, 'deep.js'), lines.join('\n') + '\n');

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(1);

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'needle');
    await ctx.window.click('#packBuildBtn');

    const cand = ctx.window.locator('#packCandidates .pack-candidate').first();
    await expect(cand).toBeVisible({ timeout: 15000 });
    const meta = await cand.locator('.pack-cand-meta').innerText();
    const line = Number((meta.match(/L(\d+)/) || [])[1]);
    expect(line).toBeGreaterThan(1);

    await cand.locator('.pack-open-line').click();

    await expect(ctx.window.locator('#packOverlay')).toBeHidden();
    await expect(ctx.window.locator('#editorPanel')).toBeVisible();
    await expect(ctx.window.locator('#editorFileName')).toHaveText('deep.js');
    await expect(ctx.window.locator('#editorStatus')).toContainText(`Ln ${line}`);

    // The target line is far enough down that centering must scroll the view.
    const scrollTop = await ctx.window
      .locator('#editorPanel .cm-scroller')
      .evaluate((el) => el.scrollTop);
    expect(scrollTop).toBeGreaterThan(0);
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
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-whole-'));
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

test.describe('context pack — two-pane layout', () => {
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

  // A 40-line file whose hit sits at line 20, so the Evaluate viewer has
  // neighbouring lines to load from disk above and below it.
  async function buildDeep() {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-panes-'));
    const lines = [];
    for (let i = 1; i <= 40; i++) {
      lines.push(i === 20 ? 'export const needle = 20;' : `const filler${i} = ${i};`);
    }
    fs.writeFileSync(path.join(ws, 'deep.js'), lines.join('\n') + '\n');

    ctx = await launchApp({ workspace: ws });
    await ctx.setOpenDialog([ws]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(1);
    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'needle');
    await ctx.window.click('#packBuildBtn');
    await expect(ctx.window.locator('#packCandidates .pack-candidate').first())
      .toBeVisible({ timeout: 15000 });
  }

  test('Evaluate shows the hit and its neighbours', async () => {
    await buildDeep();

    // Evaluate is the default tab and the top hit is focused automatically.
    await expect(ctx.window.locator('.pack-tab[data-view="evaluate"]')).toHaveClass(/active/);
    await expect(ctx.window.locator('#packBody .pack-eval-head')).toContainText('deep.js');
    await expect(ctx.window.locator('#packBody .pack-why')).toHaveCount(0);
    await expect(ctx.window.locator('#packEvalCode')).toContainText('export const needle = 20;');
    await expect(ctx.window.locator('#packEvalCode .pack-eval-line.hit').first()).toBeVisible();
    // Context lines outside the hit are read from disk around it.
    await expect(ctx.window.locator('#packEvalCode .pack-eval-line:not(.hit)').first()).toBeVisible();
  });

  test('the Pack tab lists the chosen source and chips', async () => {
    await buildDeep();

    await ctx.window.click('.pack-tab[data-view="pack"]');
    await expect(ctx.window.locator('.pack-tab[data-view="pack"]')).toHaveClass(/active/);
    await expect(ctx.window.locator('#packChosen .snippet-line').first()).toBeVisible();
    await expect(ctx.window.locator('#packChosen')).toContainText('needle');
    await expect(ctx.window.locator('#packBody .pack-chip').first()).toBeVisible();
  });

  test('signature-only trims the Evaluate view', async () => {
    await buildDeep();

    const sig = ctx.window.locator('#packBody .pack-eval-ctl label', { hasText: 'signature only' });
    await sig.locator('input').check();
    // The view collapses to the signature line plus an ellipsis (payload unchanged).
    await expect(ctx.window.locator('#packEvalCode .pack-eval-line')).toHaveCount(2);
    await expect(ctx.window.locator('#packEvalCode')).toContainText('...');
  });

  test('ticking a hit from the tree keeps it in the pack', async () => {
    ctx = await launchApp();
    await ctx.setOpenDialog([ctx.workspace]);
    await ctx.window.evaluate(() => window.api.addWorkspace());
    await ctx.waitForIndex(3);

    await ctx.window.click('#packBtn');
    await ctx.window.fill('#packQuery', 'needle');
    await ctx.window.click('#packBuildBtn');
    const row = ctx.window.locator('#packCandidates .pack-candidate').first();
    await expect(row).toBeVisible({ timeout: 15000 });

    const cb = row.locator('input[type="checkbox"]');
    if (await cb.isChecked()) await cb.uncheck();
    await cb.check();
    await expect(ctx.window.locator('#packTabBadge')).not.toHaveText('0 · 0t');
  });
});
