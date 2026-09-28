const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { launchApp } = require('./helpers/app.cjs');

// The attach driver runs against a real WebContentsView and real Chrome DevTools
// Protocol. The DeepSeek path (no drop selectors) sets files directly on the
// page's <input type=file>; the fixture page records what landed.
test.describe('CDP file attachment', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  async function waitForComposer() {
    await expect.poll(async () => ctx.evalChat(
      'deepseek', "!!document.querySelector('input[type=file]')"
    ), { timeout: 15000 }).toBe(true);
  }

  test('attaches a readable file to the DeepSeek composer', async () => {
    ctx = await launchApp();
    const file = path.join(ctx.workspace, 'note.txt');
    fs.writeFileSync(file, 'attach me');

    await waitForComposer();
    const res = await ctx.attach('deepseek', file);
    expect(res.success).toBe(true);
    expect(res.method).toBe('deepseek-direct');

    await expect.poll(async () => {
      const raw = await ctx.evalChat('deepseek', 'JSON.stringify(window.__attached)');
      return raw ? JSON.parse(raw) : [];
    }).toEqual(['note.txt']);

    const chip = await ctx.evalChat(
      'deepseek', "!!document.querySelector('[data-testid=attachment-chip]')"
    );
    expect(chip).toBe(true);
  });

  test('reports an unreadable path without touching the page', async () => {
    ctx = await launchApp();
    const res = await ctx.attach('deepseek', '/no/such/file.txt');
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/not readable/i);
  });
});
