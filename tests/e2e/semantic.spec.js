const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { launchApp } = require('./helpers/app.cjs');

// Hermetic: LIBREIDE_TEST=1 loads local fixture chat pages; LIBREIDE_EMBEDDER=stub keeps
// the semantic index deterministic with no model download or network access.
test.describe('semantic onboarding', () => {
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

  async function seedWithUserData(userData) {
    ctx = await launchApp({ userData });
    await seed();
  }

  test('shows the intro banner, then indexes and resolves to ready', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#packBtn');
    await expect(ctx.window.locator('#packOverlay')).toBeVisible();

    // Intro state: banner visible, Enable offered, semantic off.
    await expect(ctx.window.locator('#semanticBanner')).toBeVisible();
    await expect(ctx.window.locator('#semanticEnableBtn')).toBeVisible();
    await expect(ctx.window.locator('#packSemantic')).not.toBeChecked();

    await ctx.window.click('#semanticEnableBtn');

    // After indexing completes the banner folds away and the box stays checked.
    await expect(ctx.window.locator('#semanticBanner')).toBeHidden({ timeout: 20000 });
    await expect(ctx.window.locator('#packSemantic')).toBeChecked();
    await expect.poll(() => ctx.readSettings().semanticEnabled).toBe(true);
  });

  test('“Maybe later” hides the banner without enabling semantic search', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#packBtn');
    await expect(ctx.window.locator('#semanticBanner')).toBeVisible();
    await ctx.window.click('#semanticLaterBtn');

    await expect(ctx.window.locator('#semanticBanner')).toBeHidden();
    expect(ctx.readSettings().semanticEnabled).toBeFalsy();
  });

  test('a semantic query surfaces candidates once enabled', async () => {
    ctx = await launchApp();
    await seed();

    await ctx.window.click('#packBtn');
    await ctx.window.click('#semanticEnableBtn');
    await expect(ctx.window.locator('#semanticBanner')).toBeHidden({ timeout: 20000 });

    await ctx.window.fill('#packQuery', 'alpha');
    await ctx.window.click('#packBuildBtn');
    await expect(ctx.window.locator('#packCandidates .pack-candidate').first())
      .toBeVisible({ timeout: 15000 });
    await expect(ctx.window.locator('#packStatus')).toContainText(/semantic|included/);
  });

  test('falls back to lexical-only when the model is absent', async () => {
    // Request real embeddings; with no model downloaded the worker degrades to
    // the stub and the pack must still build from the lexical search.
    ctx = await launchApp({ embedder: 'real' });
    await seed();

    await ctx.window.click('#packBtn');
    await ctx.window.click('#semanticEnableBtn');
    await expect(ctx.window.locator('#semanticBanner')).toBeHidden({ timeout: 20000 });

    await ctx.window.fill('#packQuery', 'alpha');
    await ctx.window.click('#packBuildBtn');
    await expect(ctx.window.locator('#packCandidates .pack-candidate').first())
      .toBeVisible({ timeout: 15000 });
    await expect(ctx.window.locator('#packPreview')).toContainText('alpha.js');
  });

  test('persists the enabled state across relaunch and skips the intro', async () => {
    const os = require('node:os');
    const path = require('node:path');
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-e2e-persist-'));

    await seedWithUserData(userData);
    await ctx.window.click('#packBtn');
    await ctx.window.click('#semanticEnableBtn');
    await expect(ctx.window.locator('#semanticBanner')).toBeHidden({ timeout: 20000 });

    const workspace = ctx.workspace;
    await ctx.close();

    ctx = await launchApp({ userData, workspace });
    await ctx.window.click('#packBtn');
    await expect(ctx.window.locator('#packSemantic')).toBeChecked();

    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  });
});
