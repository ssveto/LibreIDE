const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// The chat views must present a plain Chrome identity at every layer. This pins
// the UA string (webPreferences.userAgent) and the main-world
// navigator.userAgentData shim injected by the preload. If the shim silently
// fails — e.g. webFrame is unavailable — the JS layer falls back to Electron's
// Chromium-only brands and this test catches it.
test.describe('browser identity parity', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('chat views advertise plain Chrome, never Electron', async () => {
    ctx = await launchApp();

    const ua = await ctx.evalChat('deepseek', 'navigator.userAgent');
    expect(ua).toContain('Chrome/');
    expect(ua).not.toContain('Electron');
    expect(ua).not.toContain('LibreIDE');
  });

  test('navigator.userAgentData matches the UA identity', async () => {
    ctx = await launchApp();

    const raw = await ctx.evalChat(
      'deepseek',
      'JSON.stringify({ brands: (navigator.userAgentData || {}).brands || [], platform: (navigator.userAgentData || {}).platform || null })'
    );
    const { brands, platform } = JSON.parse(raw);
    const names = brands.map((b) => b.brand);

    expect(names).toContain('Chromium');
    expect(names).toContain('Google Chrome');
    expect(platform).toBeTruthy();

    // The Chrome major in the UA and the Client Hints must agree.
    const ua = await ctx.evalChat('deepseek', 'navigator.userAgent');
    const major = ua.match(/Chrome\/(\d+)/)[1];
    const chromeBrand = brands.find((b) => b.brand === 'Google Chrome');
    expect(chromeBrand.version).toBe(major);
  });
});
