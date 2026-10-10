import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, write, rm } from './helpers/fixtures.mjs';

let app = null;
let ws = null;

async function boot(overrides = {}) {
  ws = makeWorkspace();
  write(ws, 'auth.js', 'export function renewAuth() {\n  // refresh the auth token\n}\n');
  write(ws, 'theme.js', 'export function paintCanvas() {\n  // draw the colors\n}\n');
  app = await launchMain({
    settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null },
    env: { LIBREIDE_EMBEDDER: 'stub', LIBREIDE_WORKER: 'thread' },
    ...overrides,
  });
  return app;
}

async function waitForIndex(a, min = 2) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if ((await a.invoke('get-index-size')) >= min) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

afterEach(() => {
  if (app) app.cleanup();
  app = null;
  if (ws) rm(ws);
  ws = null;
});

describe('IPC: semantic search toggle', () => {
  it('is off by default and persists changes', async () => {
    await boot();
    expect(await app.invoke('get-semantic-enabled')).toBe(false);
    expect(await app.invoke('set-semantic-enabled', true)).toBe(true);
    expect(app.readSettings().semanticEnabled).toBe(true);
    expect(await app.invoke('get-semantic-enabled')).toBe(true);
  });

  it('reports a status payload even before the index exists', async () => {
    await boot();
    const st = await app.invoke('semantic-status');
    expect(st).toMatchObject({ enabled: false });
    expect(typeof st.ready).toBe('boolean');
  });
});

describe('IPC: semantic index build + hybrid retrieval', () => {
  it('builds the index with the stub and returns semantic candidates', async () => {
    await boot();
    await waitForIndex(app);

    const built = await app.invoke('rebuild-semantic-index', {});
    expect(built.ok).toBe(true);
    expect(built.chunks).toBeGreaterThan(0);

    await app.invoke('set-semantic-enabled', true);
    const pack = await app.invoke('build-context-pack', { query: 'refresh auth token' });
    expect(pack.ok).toBe(true);
    expect(pack.items.length).toBeGreaterThan(0);
    expect(pack.semantic).toMatchObject({ used: true });
    expect(pack.semantic.semanticCandidates).toBeGreaterThan(0);
  });

  it('finds meaning-based matches even when the literal text is absent', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('rebuild-semantic-index', {});
    await app.invoke('set-semantic-enabled', true);

    // "auth token" never appears literally in theme.js, and the query shares no
    // tokens with the file names; semantic recall should still surface auth.js.
    const pack = await app.invoke('build-context-pack', { query: 'refresh auth token' });
    const files = pack.items.map((i) => i.relPath);
    expect(files).toContain('auth.js');
  });

  it('falls back to lexical-only when semantic is disabled', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('rebuild-semantic-index', {});

    const pack = await app.invoke('build-context-pack', { query: 'renewAuth' });
    expect(pack.ok).toBe(true);
    expect(pack.semantic).toBeUndefined();
    expect(pack.items.some((i) => i.relPath === 'auth.js')).toBe(true);
  });

  it('does not fail when the semantic toggle is on but no index was built', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('set-semantic-enabled', true);

    const pack = await app.invoke('build-context-pack', { query: 'renewAuth' });
    expect(pack.ok).toBe(true);
    // Lexical results still come through.
    expect(pack.items.some((i) => i.relPath === 'auth.js')).toBe(true);
  });

  it('honours an explicit per-request opt-in while the toggle is off', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('rebuild-semantic-index', {});
    expect(await app.invoke('get-semantic-enabled')).toBe(false);

    const pack = await app.invoke('build-context-pack', {
      query: 'refresh auth token',
      expand: { semantic: true },
    });
    expect(pack.ok).toBe(true);
    expect(pack.semantic).toMatchObject({ used: true });
  });

  it('suppresses semantic when the request explicitly opts out', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('rebuild-semantic-index', {});
    await app.invoke('set-semantic-enabled', true);

    const pack = await app.invoke('build-context-pack', {
      query: 'refresh auth token',
      expand: { semantic: false },
    });
    expect(pack.ok).toBe(true);
    expect(pack.semantic).toBeUndefined();
  });

  it('cancels a running build without throwing', async () => {
    await boot();
    await waitForIndex(app);
    const res = await app.invoke('cancel-semantic-index');
    expect(res.ok).toBe(true);
  });
});

describe('IPC: semantic model management', () => {
  it('reports model status under userData', async () => {
    await boot();
    const st = await app.invoke('semantic-model-status');
    expect(st.ok).toBe(true);
    expect(st.installed).toBe(false);
    expect(st.path).toContain('model.onnx');
    expect(st.path).toContain(app.userData);
  });

  it('refuses a download with no URL configured', async () => {
    await boot();
    // Model downloads are auto-triggered, but with no manifest URL and no env
    // override the handler must decline rather than hit the network.
    const prev = process.env.LIBREIDE_MODEL_URL;
    delete process.env.LIBREIDE_MODEL_URL;
    try {
      const res = await app.invoke('download-semantic-model', {});
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/No model URL/);
    } finally {
      if (prev !== undefined) process.env.LIBREIDE_MODEL_URL = prev;
    }
  });

  it('degrades to lexical-only when real embeddings are requested but unavailable', async () => {
    // Force the real (ONNX) path; without the native module/model the worker
    // must fall back to the stub and still answer queries.
    await boot({ env: { LIBREIDE_EMBEDDER: 'real', LIBREIDE_WORKER: 'thread' } });
    await waitForIndex(app);

    const built = await app.invoke('rebuild-semantic-index', {});
    expect(built.ok).toBe(true);

    await app.invoke('set-semantic-enabled', true);
    const pack = await app.invoke('build-context-pack', { query: 'refresh auth token' });
    expect(pack.ok).toBe(true);
    expect(pack.items.length).toBeGreaterThan(0);
  });
});

describe('IPC: semantic rerank alpha', () => {
  it('defaults to 1 (off) and persists a valid change', async () => {
    await boot();
    expect(await app.invoke('get-semantic-rerank-alpha')).toBe(1);
    expect(await app.invoke('set-semantic-rerank-alpha', 0.3)).toBe(0.3);
    expect(app.readSettings().semanticRerankAlpha).toBe(0.3);
  });

  it('clamps out-of-range input back to the default', async () => {
    await boot();
    expect(await app.invoke('set-semantic-rerank-alpha', 5)).toBe(1);
    expect(await app.invoke('set-semantic-rerank-alpha', 'nope')).toBe(1);
    expect(await app.invoke('set-semantic-rerank-alpha', -1)).toBe(1);
  });

  it('produces a pack when reranking is applied to a semantic query', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('rebuild-semantic-index', {});
    await app.invoke('set-semantic-enabled', true);
    await app.invoke('set-semantic-rerank-alpha', 0.3);

    const pack = await app.invoke('build-context-pack', { query: 'refresh auth token' });
    expect(pack.ok).toBe(true);
    expect(pack.semantic).toMatchObject({ used: true });
  });
});

describe('IPC: search-contents semantic fusion', () => {
  it('fuses semantic candidates into the panel results when enabled', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('rebuild-semantic-index', {});
    await app.invoke('set-semantic-enabled', true);

    const res = await app.invoke('search-contents', { query: 'refresh auth token' });
    expect(res.ok).toBe(true);
    expect(res.semantic).toMatchObject({ used: true });
    expect(res.semantic.semanticCandidates).toBeGreaterThan(0);
    expect(res.results.length).toBeGreaterThan(0);
    expect(res.results.some((r) => r.origin === 'semantic')).toBe(true);
  });

  it('honours an explicit per-request opt-in while the toggle is off', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('rebuild-semantic-index', {});
    expect(await app.invoke('get-semantic-enabled')).toBe(false);

    const res = await app.invoke('search-contents', { query: 'refresh auth token', semantic: true });
    expect(res.semantic).toMatchObject({ used: true });
  });

  it('stays lexical-only when semantic is disabled', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('rebuild-semantic-index', {});

    const res = await app.invoke('search-contents', { query: 'renewAuth' });
    expect(res.semantic).toBeUndefined();
    expect(res.results.some((r) => r.relPath === 'auth.js')).toBe(true);
  });

  it('degrades to lexical results when semantic is on but no index exists', async () => {
    await boot();
    await waitForIndex(app);
    await app.invoke('set-semantic-enabled', true);

    const res = await app.invoke('search-contents', { query: 'renewAuth' });
    expect(res.ok).toBe(true);
    expect(res.results.some((r) => r.relPath === 'auth.js')).toBe(true);
    expect(res.semantic).toMatchObject({ used: false });
  });
});
