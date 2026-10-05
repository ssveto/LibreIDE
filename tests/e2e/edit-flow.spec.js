const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { launchApp } = require('./helpers/app.cjs');

// Restore points now live under <workspace>/.libreide/backups.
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

// Edit mode: the prompt file is written into userData, and applying a
// SEARCH/REPLACE edit must mutate the real file and leave a backup.
test.describe('edit mode (SEARCH/REPLACE)', () => {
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

  test('writes edit instructions and applies a valid block', async () => {
    ctx = await launchApp();
    await seed();
    const target = path.join(ctx.workspace, 'alpha.js');

    const written = await ctx.window.evaluate((p) => window.api.writeEditInstructions({
      instruction: 'bump the needle',
      files: [p],
    }), target);
    expect(written.ok).toBe(true);
    expect(fs.existsSync(path.join(ctx.userData, 'edit-prompt.md'))).toBe(true);

    const applied = await ctx.window.evaluate(() => window.api.applyEdits([
      { file: 'alpha.js', oldText: 'export const needle = 1;', newText: 'export const needle = 2;' },
    ]));
    expect(applied.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toContain('export const needle = 2;');
    expect(findBackup(ctx.workspace)).toBeTruthy();
  });

  test('rejects a block whose SEARCH text does not match', async () => {
    ctx = await launchApp();
    await seed();
    const target = path.join(ctx.workspace, 'alpha.js');

    const applied = await ctx.window.evaluate(() => window.api.applyEdits([
      { file: 'alpha.js', oldText: 'this text is absent', newText: 'x' },
    ]));
    expect(applied.ok).toBe(false);
    expect(fs.readFileSync(target, 'utf8')).toContain('export const needle = 1;');
  });
});
