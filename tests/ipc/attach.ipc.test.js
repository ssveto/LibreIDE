import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, write, rm } from './helpers/fixtures.mjs';

let app = null;
let ws = null;

afterEach(() => {
  if (app) app.cleanup();
  app = null;
  if (ws) rm(ws);
  ws = null;
});

async function boot(activeService = 'deepseek') {
  ws = makeWorkspace();
  write(ws, 'note.txt', 'attach me');
  app = await launchMain({
    settings: { workspaces: [ws], activeService, sidePanelWidth: null },
  });
  // Tabs are opened on demand now; attach targets the active chat tab.
  if (activeService !== 'bogus' && global.__libreideTestHooks) {
    global.__libreideTestHooks.openService(activeService);
  }
  return `${ws}/note.txt`;
}

describe('IPC: attach-file payload handling', () => {
  it('errors when no file path is supplied', async () => {
    await boot();
    expect(await app.invoke('attach-file')).toEqual({ success: false, error: 'No file path supplied' });
    expect(await app.invoke('attach-file', {})).toEqual({ success: false, error: 'No file path supplied' });
    expect(await app.invoke('attach-file', '')).toEqual({ success: false, error: 'No file path supplied' });
  });

  it('accepts both a bare string and a { filePath } object', async () => {
    const file = await boot();
    const bare = await app.invoke('attach-file', file);
    const wrapped = await app.invoke('attach-file', { filePath: file });

    // The mocked webContents has no CDP debugger, so the driver fails at the
    // attach step — proving the payload reached the driver either way.
    expect(bare.success).toBe(false);
    expect(wrapped.success).toBe(false);
    expect(bare.error).toMatch(/Debugger attach failed/);
    expect(wrapped.error).toMatch(/Debugger attach failed/);
  });

  it('errors when the active service has no chat view', async () => {
    const file = await boot('bogus');
    const res = await app.invoke('attach-file', file);
    expect(res).toEqual({ success: false, error: 'Chat view not available' });
  });
});
