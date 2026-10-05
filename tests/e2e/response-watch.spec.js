const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// Opt-in response watcher: when enabled, the chat preload tells main once a
// reply has finished streaming, and the UI shows a notice. Nothing is scraped
// or applied automatically. The fixture exposes window.__streamAssistant for
// this test only.
test.describe('opt-in response watcher', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  const REPLY = [
    'FILE: alpha.js',
    '<<<<<<< SEARCH',
    'export const needle = 1;',
    '=======',
    'export const needle = 2;',
    '>>>>>>> REPLACE',
  ].join('\n');

  test('defaults to off and persists a toggle', async () => {
    ctx = await launchApp();
    expect(ctx.readSettings().watchResponses).toBeFalsy();
    expect(await ctx.window.evaluate(() => window.api.getWatchResponses())).toBe(false);

    await ctx.window.evaluate(() => window.api.setWatchResponses(true));
    expect(ctx.readSettings().watchResponses).toBe(true);
    expect(await ctx.window.evaluate(() => window.api.getWatchResponses())).toBe(true);
  });

  test('signals a finished reply when enabled', async () => {
    ctx = await launchApp();
    await ctx.window.evaluate(() => {
      window.__detected = [];
      window.api.onChatResponseDetected((payload) => window.__detected.push(payload));
    });
    await ctx.window.evaluate(() => window.api.setWatchResponses(true));

    await ctx.evalChat('deepseek', `window.__streamAssistant(${JSON.stringify(REPLY)})`);

    await expect
      .poll(async () => ctx.window.evaluate(() => window.__detected.length), { timeout: 6000 })
      .toBeGreaterThan(0);

    const first = await ctx.window.evaluate(() => window.__detected[0]);
    expect(first.service).toBe('deepseek');
    await expect(ctx.window.locator('#editPanelBtn')).toHaveClass(/has-notice/);
  });

  test('stays silent while disabled', async () => {
    ctx = await launchApp();
    await ctx.window.evaluate(() => {
      window.__detected = [];
      window.api.onChatResponseDetected((payload) => window.__detected.push(payload));
    });

    await ctx.evalChat('deepseek', `window.__streamAssistant(${JSON.stringify(REPLY)})`);
    // The quiet window is 700 ms; wait well past it.
    await ctx.window.waitForTimeout(1600);

    expect(await ctx.window.evaluate(() => window.__detected.length)).toBe(0);
  });
});
