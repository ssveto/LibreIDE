import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { SemanticIndexer } from '../../../main/embed/indexer.js';

let dir = null;
let indexer = null;

function makeDir() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-idx-'));
  return dir;
}

function writeFile(name, content) {
  const p = path.join(dir, name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

function fileRecord(p, relPath) {
  return { path: p, relPath, mtime: fs.statSync(p).mtimeMs, isText: true };
}

function makeIndexer(extra = {}) {
  makeDir();
  return new SemanticIndexer({
    workerKind: 'thread',
    embedderKind: 'stub',
    dim: 64,
    storePath: path.join(dir, 'vector-index.bin'),
    debounceMs: 5,
    saveDebounceMs: 5,
    batchSize: 2,
    ...extra,
  });
}

const AUTH = 'export function renewAuth() {\n  // refresh the auth token\n}\n';
const THEME = 'export function paintCanvas() {\n  // draw the colors\n}\n';

afterEach(async () => {
  if (indexer) {
    try { await indexer.dispose(); } catch { /* ignore */ }
    indexer = null;
  }
  if (dir) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    dir = null;
  }
});

describe('SemanticIndexer', () => {
  it('indexes files in the worker and answers semantic queries', async () => {
    indexer = makeIndexer();
    const auth = writeFile('auth.js', AUTH);
    const theme = writeFile('theme.js', THEME);

    const st = await indexer.init();
    expect(st).toMatchObject({ ready: true, modelId: 'stub-64' });

    const res = await indexer.indexFiles([fileRecord(auth, 'auth.js'), fileRecord(theme, 'theme.js')]);
    expect(res.ok).toBe(true);
    expect(res.chunks).toBeGreaterThan(0);

    const results = await indexer.query('refresh auth token', 3);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].relPath).toBe('auth.js');
  });

  it('uses caller-supplied ctags symbols for chunk boundaries', async () => {
    indexer = makeIndexer();
    const p = writeFile(
      'multi.js',
      'function alpha() {\n  return 1;\n}\nfunction beta() {\n  return 2;\n}\n'
    );
    const rec = fileRecord(p, 'multi.js');
    rec.symbols = [
      { name: 'alpha', line: 1, kind: 'function' },
      { name: 'beta', line: 4, kind: 'function' },
    ];
    await indexer.init();
    await indexer.indexFiles([rec]);

    const symbols = (await indexer.query('return', 10)).map((r) => r.symbol).filter(Boolean);
    expect(symbols).toContain('alpha');
    expect(symbols).toContain('beta');
  });

  it('chunks an IIFE-wrapped file by declaration without caller symbols', async () => {
    indexer = makeIndexer();
    const src = [
      '(() => {',
      '  function alpha() {',
      '    return 1;',
      '  }',
      '  function beta() {',
      '    return 2;',
      '  }',
      '})();',
      '',
    ].join('\n');
    const p = writeFile('iife.js', src);
    await indexer.init();
    await indexer.indexFiles([fileRecord(p, 'iife.js')]);

    // With ctags absent the worker falls back to heuristicSymbols; with ctags
    // present it uses ctags. Either way the chunks are declaration-aligned.
    const symbols = (await indexer.query('return function', 10)).map((r) => r.symbol).filter(Boolean);
    expect(symbols).toEqual(expect.arrayContaining(['alpha', 'beta']));
  });

  it('skips unchanged files unless forced', async () => {
    indexer = makeIndexer();
    const auth = writeFile('auth.js', AUTH);
    await indexer.init();

    const first = await indexer.indexFiles([fileRecord(auth, 'auth.js')]);
    expect(first.chunks).toBeGreaterThan(0);

    const second = await indexer.indexFiles([fileRecord(auth, 'auth.js')]);
    expect(second.skipped).toBe(1);
    expect(second.chunks).toBe(0);

    const forced = await indexer.indexFiles([fileRecord(auth, 'auth.js')], { force: true });
    expect(forced.skipped).toBe(0);
    expect(forced.chunks).toBeGreaterThan(0);
  });

  it('debounces rapid changes and indexes only the final state', async () => {
    indexer = makeIndexer({ debounceMs: 20 });
    const p = writeFile('auth.js', AUTH);
    await indexer.init();
    await indexer.indexFiles([fileRecord(p, 'auth.js')]);

    fs.writeFileSync(p, 'export function renewAuth() {\n  // auth token v2\n}\n');
    indexer.scheduleFileChange(fileRecord(p, 'auth.js'));
    fs.writeFileSync(p, 'export function renewAuth() {\n  // auth token zzfinalzz\n}\n');
    indexer.scheduleFileChange(fileRecord(p, 'auth.js'));

    await new Promise((r) => setTimeout(r, 120));

    const results = await indexer.query('zzfinalzz', 3);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].relPath).toBe('auth.js');
  });

  it('removes a file from the index', async () => {
    indexer = makeIndexer();
    const p = writeFile('auth.js', AUTH);
    await indexer.init();
    await indexer.indexFiles([fileRecord(p, 'auth.js')]);
    expect((await indexer.query('auth token', 3)).length).toBeGreaterThan(0);

    await indexer.removeFile(p);
    expect(await indexer.query('auth token', 3)).toEqual([]);
  });

  it('cancels a running pass', async () => {
    indexer = makeIndexer({ batchSize: 1 });
    const files = [];
    for (let i = 0; i < 20; i++) {
      files.push(fileRecord(writeFile(`f${i}.js`, `export function fn${i}() { return ${i}; }\n`), `f${i}.js`));
    }
    await indexer.init();

    const p = indexer.indexFiles(files);
    indexer.cancel();
    const res = await p;
    expect(res.ok).toBe(false);
  });

  it('emits progress and status events', async () => {
    indexer = makeIndexer();
    const p = writeFile('auth.js', AUTH);
    await indexer.init();

    const events = [];
    indexer.on('progress', (s) => events.push(['progress', s.done]));
    indexer.on('status', (s) => events.push(['status', s.ready]));

    await indexer.indexFiles([fileRecord(p, 'auth.js')]);
    expect(events.some((e) => e[0] === 'progress')).toBe(true);
    expect(events.some((e) => e[0] === 'status')).toBe(true);
  });

  it('reloads the persisted index on a fresh instance', async () => {
    indexer = makeIndexer();
    const p = writeFile('auth.js', AUTH);
    await indexer.init();
    expect(indexer.status().loaded).toBe(false);
    await indexer.indexFiles([fileRecord(p, 'auth.js')]);

    const storePath = path.join(dir, 'vector-index.bin');
    await indexer.dispose();
    indexer = null;

    indexer = new SemanticIndexer({
      workerKind: 'thread',
      embedderKind: 'stub',
      dim: 64,
      storePath,
      debounceMs: 5,
      saveDebounceMs: 5,
    });
    const st = await indexer.init();
    expect(st.ready).toBe(true);
    expect(st.loaded).toBe(true);

    const results = await indexer.query('auth token', 3);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].relPath).toBe('auth.js');
  });

  it('returns [] for a blank or uninitialised query', async () => {
    indexer = makeIndexer();
    expect(await indexer.query('   ')).toEqual([]);
    await indexer.init();
    expect(await indexer.query('')).toEqual([]);
  });
});
