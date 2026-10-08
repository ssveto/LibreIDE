const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// The terminal is a native WebContentsView hosting a real PTY-backed shell
// rendered by xterm.js. On Wayland the view is destroyed when the panel closes
// and rebuilt on the next open (a hidden view never repaints), so the terminal
// page only exists while the panel is open. Everything here is hermetic: the app
// runs with LIBREIDE_TEST=1 and LIBREIDE_SHELL=/bin/sh, and the only commands
// run are local `printf`s — never a network call.
async function terminalWindow(app, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const found = app.windows().find((p) => p.url().includes('/ui/terminal.html'));
    if (found) return found;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

function terminalText(term) {
  return term.evaluate(() => {
    if (typeof window.__libreideTerminalText !== 'function') return '';
    return window.__libreideTerminalText();
  });
}

// The native chat view must not be reflowed by opening/closing the terminal
// overlay. Allow 1px for compositor/window rounding (Hyprland fractional
// scaling can shift the toplevel by a pixel); a real reflow moves it far more.
function sameBounds(after, before) {
  if (!after || !before) return false;
  return (
    after.x === before.x
    && after.y === before.y
    && Math.abs(after.width - before.width) <= 1
    && Math.abs(after.height - before.height) <= 1
  );
}

async function openTerminal(ctx) {
  await ctx.window.click('#terminalBtn');
  await expect.poll(async () => (await ctx.state()).terminalOpen).toBe(true);
  await expect.poll(async () => (await ctx.state()).terminalRunning).toBe(true);
  await expect.poll(async () => {
    const b = (await ctx.state()).terminalBounds;
    return b && b.width > 100 && b.height > 100;
  }).toBe(true);
  const term = await terminalWindow(ctx.app);
  expect(term).not.toBeNull();
  await term.waitForSelector('.xterm-screen', { state: 'visible' });
  await term.waitForFunction(() => typeof window.__libreideTerminalText === 'function');
  return term;
}

async function closeTerminal(ctx) {
  await ctx.window.click('#terminalBtn');
  await expect.poll(async () => (await ctx.state()).terminalOpen).toBe(false);
  // The view is destroyed while closed, so there are no bounds.
  await expect.poll(async () => (await ctx.state()).terminalBounds).toBe(null);
}

test.describe('terminal overlay', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('runs a local command in a real shell without resizing the chat view', async () => {
    ctx = await launchApp();
    await expect.poll(async () => (await ctx.state()).activeTabKind).toBe('chat');

    // Sample the chat bounds once the window has settled, right before opening.
    await ctx.window.waitForTimeout(500);
    const before = (await ctx.state()).bounds.deepseek;

    const term = await openTerminal(ctx);
    await expect(ctx.window.locator('#terminalBtn')).toHaveClass(/active/);

    // Expanding must overlay the chat, not reflow it.
    expect(sameBounds((await ctx.state()).bounds.deepseek, before)).toBe(true);

    await term.click('.xterm-screen');
    await term.keyboard.type('printf terminal-ok');
    await term.keyboard.press('Enter');
    await expect.poll(() => terminalText(term), { timeout: 8000 }).toContain('terminal-ok');

    await closeTerminal(ctx);
    expect(sameBounds((await ctx.state()).bounds.deepseek, before)).toBe(true);
  });

  // Regression: closing destroys the view, reopening builds a fresh one and
  // replays the scrollback, and the same live shell is reused.
  test('reopens with the same live shell and restored scrollback', async () => {
    ctx = await launchApp();

    let term = await openTerminal(ctx);
    const pid = (await ctx.state()).terminalPid;

    await term.click('.xterm-screen');
    await term.keyboard.type('printf first-ok');
    await term.keyboard.press('Enter');
    await expect.poll(() => terminalText(term), { timeout: 8000 }).toContain('first-ok');

    await closeTerminal(ctx);

    term = await openTerminal(ctx);
    const state = await ctx.state();
    expect(state.terminalRunning).toBe(true);
    expect(state.terminalPid).toBe(pid);
    // Scrollback is replayed into the fresh view.
    await expect.poll(() => terminalText(term), { timeout: 8000 }).toContain('first-ok');

    await term.click('.xterm-screen');
    await term.keyboard.type('printf second-ok');
    await term.keyboard.press('Enter');
    await expect.poll(() => terminalText(term), { timeout: 8000 }).toContain('second-ok');
  });

  // The toolbar button lives in the base renderer, so it must always toggle the
  // overlay even though the terminal view only exists while open.
  test('toolbar Terminal button toggles the overlay', async () => {
    ctx = await launchApp({ service: false });
    await ctx.window.waitForSelector('#terminalBtn');

    await ctx.window.click('#terminalBtn');
    await expect.poll(async () => (await ctx.state()).terminalOpen).toBe(true);
    await expect(ctx.window.locator('#terminalBtn')).toHaveClass(/active/);

    await ctx.window.click('#terminalBtn');
    await expect.poll(async () => (await ctx.state()).terminalOpen).toBe(false);
    await expect(ctx.window.locator('#terminalBtn')).not.toHaveClass(/active/);
  });

  // The bar's Close button closes the panel without reaching for the toolbar.
  test('bar Close button closes the overlay', async () => {
    ctx = await launchApp();
    const term = await openTerminal(ctx);

    await term.click('#closeBtn');
    await expect.poll(async () => (await ctx.state()).terminalOpen).toBe(false);
    await expect.poll(async () => (await ctx.state()).terminalBounds).toBe(null);
    await expect(ctx.window.locator('#terminalBtn')).not.toHaveClass(/active/);
  });
});
