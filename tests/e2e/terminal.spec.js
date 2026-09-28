const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// The terminal is a native WebContentsView layered above the chat views, so it
// shows up as its own window/page. Everything here is hermetic: the app runs
// with AIDE_TEST=1 (local chat fixtures, no network) and commands are local
// shell builtins (`printf`), never network calls.
async function terminalWindow(app, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const found = app.windows().find((p) => p.url().includes('/ui/terminal.html'));
    if (found) return found;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

test.describe('terminal overlay', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('runs a local command without resizing the chat view', async () => {
    ctx = await launchApp();
    const before = (await ctx.state()).bounds.deepseek;

    const term = await terminalWindow(ctx.app);
    expect(term).not.toBeNull();
    await term.waitForLoadState('domcontentloaded');
    await term.waitForSelector('#fab');

    await term.click('#fab');
    await expect.poll(async () => (await ctx.state()).terminalOpen).toBe(true);

    // Expanding must overlay the chat, not reflow it.
    expect((await ctx.state()).bounds.deepseek).toEqual(before);

    await term.fill('#input', 'printf terminal-ok');
    await term.click('#runBtn');

    await expect.poll(() => term.textContent('#output'), { timeout: 8000 })
      .toContain('terminal-ok');
    await expect.poll(() => term.textContent('#output'), { timeout: 8000 })
      .toContain('exit 0');

    await term.click('#collapseBtn');
    await expect.poll(async () => (await ctx.state()).terminalOpen).toBe(false);
    expect((await ctx.state()).bounds.deepseek).toEqual(before);
  });
});
