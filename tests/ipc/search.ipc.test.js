import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, write, rm } from './helpers/fixtures.mjs';

let app = null;
let ws = null;

async function boot() {
  ws = makeWorkspace();
  write(ws, 'alpha.js', 'export const needle = 1;\n');
  write(ws, 'beta.txt', 'nothing to see here\n');
  app = await launchMain({
    settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null },
  });
  await waitForIndex();
  return app;
}

async function waitForIndex(timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await app.invoke('get-index-size')) >= 2) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

afterEach(() => {
  if (app) app.cleanup();
  app = null;
  if (ws) rm(ws);
  ws = null;
});

describe('IPC: file index queries', () => {
  it('lists indexed files sorted by relative path', async () => {
    await boot();
    const files = await app.invoke('list-indexed-files');
    expect(files.map((f) => f.relPath)).toEqual(['alpha.js', 'beta.txt']);
    expect(files[0]).toHaveProperty('isText', true);
  });

  it('reports the index size', async () => {
    await boot();
    expect(await app.invoke('get-index-size')).toBe(2);
  });
});

describe('IPC: search-files', () => {
  it('returns matches with path metadata', async () => {
    await boot();
    const results = await app.invoke('search-files', 'alpha');
    expect(results.some((f) => f.relPath === 'alpha.js')).toBe(true);
    const hit = results.find((f) => f.relPath === 'alpha.js');
    expect(hit).toMatchObject({ isText: true });
    expect(typeof hit.size).toBe('number');
  });

  it('returns an empty list (not an error) for no matches', async () => {
    await boot();
    expect(await app.invoke('search-files', 'zzzzz')).toEqual([]);
  });

  it('uses slash-mention wording in the no-targets error', async () => {
    await boot();
    const res = await app.invoke('write-edit-instructions', { instruction: 'x' });
    expect(res.error).not.toMatch(/@-mention/);
    expect(res.error).toMatch(/\//);
  });
});

describe('IPC: edit-prompt injection into search', () => {
  it('prepends the inline edit-prompt.md while edit mode is on', async () => {
    await boot();
    await app.invoke('set-edit-mode', true);
    await app.invoke('write-edit-instructions', { instruction: 'x', files: [`${ws}/alpha.js`] });

    const results = await app.invoke('search-files', 'edit-prompt');
    expect(results[0]).toMatchObject({ relPath: 'edit-prompt.md', inline: true, isText: true });
  });

  it('does not inject the edit prompt while edit mode is off', async () => {
    await boot();
    await app.invoke('write-edit-instructions', { instruction: 'x', files: [`${ws}/alpha.js`] });
    const results = await app.invoke('search-files', 'edit-prompt');
    expect(results).toEqual([]);
  });
});

describe('IPC: search-contents', () => {
  it('finds content and reports the engine', async () => {
    await boot();
    const res = await app.invoke('search-contents', { query: 'needle' });
    expect(res.ok).toBe(true);
    expect(['rg', 'js']).toContain(res.engine);
    expect(res.results.some((r) => r.relPath === 'alpha.js')).toBe(true);
  });

  it('returns an empty result set for a blank query', async () => {
    await boot();
    const res = await app.invoke('search-contents', { query: '   ' });
    expect(res.ok).toBe(true);
    expect(res.results).toEqual([]);
  });
});
