import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, write, rm } from './helpers/fixtures.mjs';

let app = null;
let ws = null;

async function boot() {
  ws = makeWorkspace();
  write(ws, 'alpha.js', 'export function needle(x) {\n  return x + 1;\n}\n');
  write(ws, 'beta.js', 'import { needle } from "./alpha";\nneedle(1);\n');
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

describe('IPC: context pack budget', () => {
  it('defaults to 32 KB', async () => {
    await boot();
    expect(await app.invoke('get-pack-budget')).toBe(32 * 1024);
  });

  it('persists a new budget', async () => {
    await boot();
    expect(await app.invoke('set-pack-budget', 16384)).toBe(16384);
    expect(await app.invoke('get-pack-budget')).toBe(16384);
  });

  it('clamps an out-of-range budget', async () => {
    await boot();
    expect(await app.invoke('set-pack-budget', 1)).toBe(4 * 1024);
    expect(await app.invoke('set-pack-budget', 10 * 1024 * 1024)).toBe(512 * 1024);
  });
});

describe('IPC: build-context-pack', () => {
  it('builds a pack from a content search', async () => {
    await boot();
    const res = await app.invoke('build-context-pack', { query: 'needle' });
    expect(res.ok).toBe(true);
    expect(['rg', 'js']).toContain(res.engine);
    expect(res.items.length).toBeGreaterThanOrEqual(1);
    expect(res.items.some((i) => i.kind === 'definition')).toBe(true);
    expect(res.text).toContain('needle');
    expect(res.bytes).toBeLessThanOrEqual(res.budget);
  });

  it('honours a per-call budget override', async () => {
    await boot();
    const res = await app.invoke('build-context-pack', { query: 'needle', budgetBytes: 8192 });
    expect(res.budget).toBe(8192);
    expect(res.bytes).toBeLessThanOrEqual(8192);
  });

  it('flags each candidate with an included boolean', async () => {
    await boot();
    const res = await app.invoke('build-context-pack', { query: 'needle' });
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.every((i) => typeof i.included === 'boolean')).toBe(true);
    expect(res.candidateCount).toBe(res.items.length);
  });

  it('returns an empty pack for a blank query', async () => {
    await boot();
    const res = await app.invoke('build-context-pack', { query: '   ' });
    expect(res.ok).toBe(true);
    expect(res.items).toEqual([]);
    expect(res.text).toBe('');
  });
});

describe('IPC: format-context-pack', () => {
  it('formats a user-selected subset and reports its size', async () => {
    await boot();
    const built = await app.invoke('build-context-pack', { query: 'needle' });
    expect(built.items.length).toBeGreaterThan(0);

    const first = built.items[0];
    const res = await app.invoke('format-context-pack', { query: 'needle', items: [first] });
    expect(res.ok).toBe(true);
    expect(res.count).toBe(1);
    expect(res.text).toContain(first.relPath);
    expect(res.bytes).toBeGreaterThan(0);
    expect(res.tokens).toBeGreaterThan(0);

    // A single-item subset can never be larger than the full pack.
    const full = await app.invoke('format-context-pack', {
      query: 'needle',
      items: built.items,
    });
    expect(res.bytes).toBeLessThanOrEqual(full.bytes);
  });

  it('formats nothing for an empty selection', async () => {
    await boot();
    const res = await app.invoke('format-context-pack', { query: 'needle', items: [] });
    expect(res.ok).toBe(true);
    expect(res.count).toBe(0);
    expect(res.text).toBe('');
    expect(res.bytes).toBe(0);
  });
});

describe('IPC: context-pack-stale', () => {
  it('flags a file changed after the build', async () => {
    await boot();
    const built = await app.invoke('build-context-pack', { query: 'needle' });
    expect(built.items.length).toBeGreaterThan(0);

    const items = built.items.map((it) => ({
      id: it.id,
      path: it.path,
      mtimeMs: it.mtimeMs,
    }));

    const clean = await app.invoke('context-pack-stale', { items });
    expect(clean.ok).toBe(true);
    expect(clean.stale).toEqual([]);
    expect(clean.missing).toEqual([]);

    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(built.items[0].path, future, future);

    const dirty = await app.invoke('context-pack-stale', { items });
    expect(dirty.stale.length).toBeGreaterThan(0);
  });
});

describe('IPC: pack-to-edit', () => {
  it('tags packed files and writes a full-file edit prompt', async () => {
    await boot();
    const built = await app.invoke('build-context-pack', { query: 'needle' });
    const items = built.items.filter((i) => i.included).map((i) => ({ path: i.path }));

    const res = await app.invoke('pack-to-edit', { mode: 'files', items });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe('files');
    expect(res.fileCount).toBeGreaterThan(0);

    const set = await app.invoke('get-edit-set');
    expect(set.length).toBe(res.fileCount);
    expect(await app.invoke('get-edit-mode')).toBe(true);

    const prompt = await app.invoke('get-file-content', res.path);
    expect(prompt.content).toContain('FILES TO EDIT');
  });

  it('writes a lean snippet prompt in snippets mode', async () => {
    await boot();
    const built = await app.invoke('build-context-pack', { query: 'needle' });
    const items = built.items.filter((i) => i.included).map((i) => ({
      path: i.path,
      relPath: i.relPath,
      startLine: i.startLine,
      endLine: i.endLine,
      imports: i.imports,
      body: i.body,
    }));

    const res = await app.invoke('pack-to-edit', { mode: 'snippets', items });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe('snippets');

    const prompt = await app.invoke('get-file-content', res.path);
    expect(prompt.content).toContain('RELEVANT CONTEXT');
    expect(prompt.content).toContain('alpha.js');
  });

  it('rejects an empty pack', async () => {
    await boot();
    const res = await app.invoke('pack-to-edit', { mode: 'files', items: [] });
    expect(res.ok).toBe(false);
  });
});
