const { test, expect } = require('@playwright/test');
const { launchApp } = require('./helpers/app.cjs');

// Credential capture now lives entirely in the isolated preload world: the page
// cannot read the captured values, and it cannot reach ipcRenderer. The old
// window.postMessage + nonce bridge (and its `window.__libreide*` globals) is gone,
// so a page-level forgery must have no effect.
//
// We observe the forward by registering an extra ipcMain listener in the test —
// this isolates the bridge from the (host-keyring-dependent) persistence path,
// which cannot save when safeStorage falls back to `basic_text`.
test.describe('credential capture (isolated preload)', () => {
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

  // Type into the fixture login form and submit it. The fixture removes the
  // password field on submit, which is the watcher's "logged in" signal.
  function submitFixtureLogin(email, password) {
    return ctx.evalChat(
      'deepseek',
      `(() => {
        const e = document.getElementById('login-email');
        const p = document.getElementById('login-pass');
        if (!e || !p) return false;
        e.value = ${JSON.stringify(email)};
        p.value = ${JSON.stringify(password)};
        e.dispatchEvent(new Event('input', { bubbles: true }));
        p.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('login-btn').click();
        return true;
      })()`
    );
  }

  test('ignores a credential payload forged by page script', async () => {
    ctx = await launchApp();
    await capture();

    await ctx.evalChat(
      'deepseek',
      `window.postMessage({ type: 'credentials', email: 'attacker@example.com', password: 'hunter2' }, '*'); true;`
    );
    await ctx.window.waitForTimeout(1200);

    expect(await captured()).toEqual([]);
  });

  test('forwards credentials typed into the login form', async () => {
    ctx = await launchApp();
    await capture();

    expect(await submitFixtureLogin('user@example.com', 's3cret')).toBe(true);

    await expect.poll(captured, { timeout: 8000 }).toHaveLength(1);
    expect((await captured())[0]).toMatchObject({
      service: 'deepseek',
      email: 'user@example.com',
      password: 's3cret',
    });
  });

  // TEST_MODE forces `--password-store=basic`, so this exercises the weak
  // plain-text fallback end-to-end: main opts into Electron's v10 scheme and the
  // captured login is persisted instead of being silently dropped.
  test('persists credentials via the weak fallback when no OS keychain is available', async () => {
    ctx = await launchApp();
    const backend = await ctx.app.evaluate(({ safeStorage }) =>
      typeof safeStorage.getSelectedStorageBackend === 'function'
        ? safeStorage.getSelectedStorageBackend()
        : null
    );
    test.skip(backend !== 'basic_text', 'not running in the basic_text fallback');

    await ctx.setMessageBox(0); // Save
    await submitFixtureLogin('user@example.com', 's3cret');

    await expect
      .poll(
        () => ctx.window.evaluate(() => window.api.hasCredentials('deepseek')),
        { timeout: 8000 }
      )
      .toBe(true);
  });
});
