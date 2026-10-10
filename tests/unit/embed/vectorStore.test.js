import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VectorStore, MAGIC } from '../../../main/embed/vectorStore.js';
import { createStubEmbedder } from '../../../main/embed/stubEmbedder.js';

const chunk = (id, text, extra = {}) => ({
  id,
  relPath: 'a.js',
  path: '/ws/a.js',
  symbol: null,
  kind: 'window',
  startLine: 1,
  endLine: 1,
  text,
  ...extra,
});

const TEXTS = [
  'alpha authentication token',
  'beta rendering canvas',
  'gamma database query',
];

async function seededStore() {
  const embedder = createStubEmbedder({ dim: 32 });
  const store = new VectorStore({ dim: 32, modelId: embedder.id });
  const vectors = await embedder.embed(TEXTS);
  store.upsert('/ws/a.js', 1000, TEXTS.map((t, i) => chunk(`a.js::c${i}`, t)), vectors);
  return { store, embedder };
}

describe('VectorStore', () => {
  it('searches by similarity (normalized dot product)', async () => {
    const { store, embedder } = await seededStore();
    const [q] = await embedder.embed(['authentication token']);
    const results = store.search(q, 3);
    expect(results[0].id).toBe('a.js::c0');
    expect(results[0].score).toBeGreaterThan(results[1].score);
    expect(results.map((r) => r.id)).toContain('a.js::c1');
  });

  it('replaces a file on re-upsert instead of duplicating', async () => {
    const { store, embedder } = await seededStore();
    const [v] = await embedder.embed(['delta new content']);
    store.upsert('/ws/a.js', 2000, [chunk('a.js::new', 'delta new content')], [v]);
    expect(store.size).toBe(1);

    const [q] = await embedder.embed(['delta']);
    expect(store.search(q, 3)[0].id).toBe('a.js::new');
  });

  it('removes a file and reports how many entries went', async () => {
    const { store } = await seededStore();
    expect(store.remove('/ws/a.js')).toBe(3);
    expect(store.size).toBe(0);
    expect(store.remove('/ws/a.js')).toBe(0);
  });

  it('honours topK and rejects dimension mismatches', async () => {
    const { store, embedder } = await seededStore();
    const [q] = await embedder.embed(['anything']);
    expect(store.search(q, 2)).toHaveLength(2);
    expect(store.search(new Float32Array(5), 2)).toEqual([]);
    expect(store.search(new Float32Array(0), 2)).toEqual([]);
  });

  it('infers dim from the first vector when not given', async () => {
    const embedder = createStubEmbedder({ dim: 16 });
    const store = new VectorStore({});
    const [v] = await embedder.embed(['x']);
    store.upsert('/f', 1, [chunk('f::1', 'x')], [v]);
    expect(store.dim).toBe(16);
    expect(store.search(v, 1)).toHaveLength(1);
  });

  it('skips entries whose vector dimension disagrees', async () => {
    const store = new VectorStore({ dim: 8, modelId: 'm' });
    const added = store.upsert('/f', 1, [chunk('f::1', 'x')], [new Float32Array(4)]);
    expect(added).toBe(0);
    expect(store.size).toBe(0);
  });

  it('round-trips through disk and rejects a model mismatch', async () => {
    const { store, embedder } = await seededStore();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vec-'));
    const file = path.join(dir, 'index.bin');
    try {
      expect(store.save(file)).toBe(3);
      expect(fs.readFileSync(file).toString('ascii', 0, 4)).toBe(MAGIC);
      // Atomic save: no staging file left behind after the rename.
      expect(fs.readdirSync(dir).filter((f) => f.startsWith('index.bin.tmp-'))).toEqual([]);

      const loaded = VectorStore.load(file, { expectedModelId: embedder.id });
      expect(loaded).not.toBeNull();
      expect(loaded.size).toBe(3);
      expect(loaded.dim).toBe(32);

      const [q] = await embedder.embed(['database query']);
      expect(loaded.search(q, 1)[0].id).toBe(store.search(q, 1)[0].id);
      expect(loaded.mtimeFor('/ws/a.js')).toBe(1000);

      expect(VectorStore.load(file, { expectedModelId: 'other-model' })).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists chunk text so the reranker has content after a restart', async () => {
    const { store, embedder } = await seededStore();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vec-text-'));
    const file = path.join(dir, 'index.bin');
    try {
      expect(store.save(file)).toBe(3);
      const loaded = VectorStore.load(file, { expectedModelId: embedder.id });
      expect(loaded).not.toBeNull();
      const [q] = await embedder.embed(['authentication token']);
      const [top] = loaded.search(q, 1);
      expect(top.id).toBe('a.js::c0');
      expect(top.text).toContain('alpha');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns null for a missing or corrupt file', () => {
    expect(VectorStore.load('/nope/does-not-exist.bin')).toBeNull();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vec-bad-'));
    const file = path.join(dir, 'bad.bin');
    try {
      fs.writeFileSync(file, 'not a vector store');
      expect(VectorStore.load(file)).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a store written by an older schema version', async () => {
    const embedder = createStubEmbedder({ dim: 8 });
    const store = new VectorStore({ dim: 8, modelId: embedder.id, version: 1 });
    const [v] = await embedder.embed(['x']);
    store.upsert('/f', 1, [chunk('f::1', 'x')], [v]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vec-ver-'));
    const file = path.join(dir, 'index.bin');
    try {
      store.save(file);
      // Even with the right model, a stale chunker schema forces a rebuild.
      expect(VectorStore.load(file, { expectedModelId: embedder.id })).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
