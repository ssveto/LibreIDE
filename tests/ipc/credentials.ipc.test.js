import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { launchMain } from './helpers/harness.mjs';

let app = null;

afterEach(() => {
  if (app) app.cleanup();
  app = null;
});

async function boot(overrides = {}) {
  app = await launchMain({
    settings: { workspaces: [], activeService: 'deepseek', sidePanelWidth: null },
    ...overrides,
  });
  return app;
}

const credsPath = () => path.join(app.userData, 'credentials.bin');

describe('IPC: save-credentials', () => {
  it('refuses to store credentials when the OS keychain is unavailable', async () => {
    await boot({ encryptionAvailable: false });
    const res = await app.invoke('save-credentials', { service: 'deepseek', email: 'a@b.c', password: 'p' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/keychain unavailable/i);
    expect(fs.existsSync(credsPath())).toBe(false);
  });

  // On Linux with no Secret Service, main opts into Electron's v10 plain-text
  // scheme so persistence keeps working (weakly) instead of silently failing.
  it.skipIf(process.platform !== 'linux')(
    'falls back to weak encryption when the backend is basic_text',
    async () => {
      await boot({ encryptionAvailable: false, encryptionBackend: 'basic_text' });
      expect(app.state.plainTextForced).toBe(true);
      const res = await app.invoke('save-credentials', {
        service: 'deepseek',
        email: 'a@b.c',
        password: 'sekret',
      });
      expect(res.ok).toBe(true);
      expect(await app.invoke('has-credentials', 'deepseek')).toBe(true);
    }
  );

  it('rejects a payload with missing fields', async () => {
    await boot();
    expect((await app.invoke('save-credentials', { service: 'deepseek' })).error).toBe('Missing fields');
    expect((await app.invoke('save-credentials', {})).error).toBe('Missing fields');
  });

  it('stores credentials encrypted with 0600 permissions', async () => {
    await boot();
    const res = await app.invoke('save-credentials', { service: 'deepseek', email: 'a@b.c', password: 'sekret' });
    expect(res.ok).toBe(true);

    const raw = app.readCredsRaw();
    expect(raw).toBeTruthy();
    expect(raw.toString('utf8').startsWith('enc:')).toBe(true);
    expect(fs.statSync(credsPath()).mode & 0o777).toBe(0o600);
  });
});

describe('IPC: has / clear credentials', () => {
  it('reports presence and clears per service', async () => {
    await boot();
    await app.invoke('save-credentials', { service: 'deepseek', email: 'a@b.c', password: 'p' });
    expect(await app.invoke('has-credentials', 'deepseek')).toBe(true);
    expect(await app.invoke('has-credentials', 'gemini')).toBe(false);

    await app.invoke('clear-credentials', 'deepseek');
    expect(await app.invoke('has-credentials', 'deepseek')).toBe(false);
  });

  it('clears all credentials when no service is given', async () => {
    await boot();
    await app.invoke('save-credentials', { service: 'deepseek', email: 'a@b.c', password: 'p' });
    await app.invoke('save-credentials', { service: 'gemini', email: 'g@b.c', password: 'p' });

    await app.invoke('clear-credentials', undefined);
    expect(await app.invoke('has-credentials', 'deepseek')).toBe(false);
    expect(await app.invoke('has-credentials', 'gemini')).toBe(false);
  });
});

describe('IPC: chat-credentials-captured (save prompt)', () => {
  it('saves when the user chooses Save', async () => {
    await boot({ messageBox: 'save' });
    await app.send('chat-credentials-captured', { service: 'deepseek', email: 'a@b.c', password: 'sekret' });

    expect(await app.invoke('has-credentials', 'deepseek')).toBe(true);
    expect(app.state.dialogCalls.filter((c) => c.type === 'message')).toHaveLength(1);
  });

  it('records a "never" choice and stops prompting', async () => {
    await boot({ messageBox: 'never' });
    await app.send('chat-credentials-captured', { service: 'deepseek', email: 'a@b.c', password: 'sekret' });
    expect(await app.invoke('has-credentials', 'deepseek')).toBe(false);

    await app.send('chat-credentials-captured', { service: 'deepseek', email: 'a@b.c', password: 'sekret' });
    // Only the first capture prompted.
    expect(app.state.dialogCalls.filter((c) => c.type === 'message')).toHaveLength(1);
  });

  it('does not prompt for an unchanged, already-saved credential', async () => {
    await boot();
    await app.invoke('save-credentials', { service: 'deepseek', email: 'a@b.c', password: 'p' });
    await app.send('chat-credentials-captured', { service: 'deepseek', email: 'a@b.c', password: 'p' });
    expect(app.state.dialogCalls.filter((c) => c.type === 'message')).toHaveLength(0);
  });

  it('ignores incomplete payloads', async () => {
    await boot({ messageBox: 'save' });
    await app.send('chat-credentials-captured', { service: 'deepseek', email: 'a@b.c' });
    await app.send('chat-credentials-captured', { email: 'a@b.c', password: 'p' });
    await app.send('chat-credentials-captured', {});

    expect(app.state.dialogCalls.filter((c) => c.type === 'message')).toHaveLength(0);
    expect(await app.invoke('has-credentials', 'deepseek')).toBe(false);
  });

  it('refuses to prompt when encryption is unavailable', async () => {
    await boot({ encryptionAvailable: false, messageBox: 'save' });
    await app.send('chat-credentials-captured', { service: 'deepseek', email: 'a@b.c', password: 'p' });
    expect(app.state.dialogCalls.filter((c) => c.type === 'message')).toHaveLength(0);
  });
});

describe('IPC: autofill-active', () => {
  it('returns ok when an active chat view exists', async () => {
    await boot();
    global.__libreideTestHooks.openService('deepseek');
    const res = await app.invoke('autofill-active');
    expect(res.ok).toBe(true);
  });

  it('errors when the active service has no view', async () => {
    await boot({ settings: { workspaces: [], activeService: 'bogus', sidePanelWidth: null } });
    const res = await app.invoke('autofill-active');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/No active view/);
  });
});
