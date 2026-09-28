const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// chat-preload forwards captured login credentials to main via window.postMessage,
// but ONLY when the message carries the per-view nonce passed through
// additionalArguments. A script on the third-party page cannot read the nonce,
// so a forged message without it must be ignored.
//
// We observe the forward by registering an extra ipcMain listener in the test —
// this isolates the nonce bridge from the (host-keyring-dependent) persistence
// path, which cannot save when safeStorage falls back to `basic_text`.
test.describe('credential capture nonce bridge', () => {
  let ctx = null;

  test.afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  async function capture() {
    await ctx.app.evaluate(({ ipcMain }) => {
      globalThis.__capturedCreds = [];
      ipcMain.on('chat-credentials-captured', (_e, payload) => {
        globalThis.__capturedCreds.push(payload);
      });
    });
  }

  const captured = () => ctx.app.evaluate(() => globalThis.__capturedCreds || []);

  test('ignores a credential message with the wrong nonce', async () => {
    ctx = await launchApp();
    await capture();

    await ctx.postToChat('deepseek', {
      __aide_nonce: 'forged-nonce',
      type: 'credentials',
      email: 'attacker@example.com',
      password: 'hunter2',
    });
    await ctx.window.waitForTimeout(600);

    expect(await captured()).toEqual([]);
  });

  test('forwards a credential message with the correct nonce', async () => {
    ctx = await launchApp();
    await capture();
    const nonces = await ctx.nonces();
    expect(nonces.deepseek).toBeTruthy();

    await ctx.postToChat('deepseek', {
      __aide_nonce: nonces.deepseek,
      type: 'credentials',
      email: 'user@example.com',
      password: 's3cret',
    });

    await expect.poll(captured, { timeout: 8000 }).toHaveLength(1);
    expect((await captured())[0]).toMatchObject({
      service: 'deepseek',
      email: 'user@example.com',
      password: 's3cret',
    });
  });

  test('never persists credentials when the OS keychain is unavailable', async () => {
    ctx = await launchApp();
    const available = await ctx.app.evaluate(
      ({ safeStorage }) => safeStorage.isEncryptionAvailable()
    );
    test.skip(available, 'host keychain available; refusal path covered by IPC tests');

    await ctx.setMessageBox(0); // would Save if it got that far
    const nonces = await ctx.nonces();
    await ctx.postToChat('deepseek', {
      __aide_nonce: nonces.deepseek,
      type: 'credentials',
      email: 'user@example.com',
      password: 's3cret',
    });
    await ctx.window.waitForTimeout(500);

    expect(await ctx.window.evaluate(() => window.api.hasCredentials('deepseek'))).toBe(false);
  });
});
