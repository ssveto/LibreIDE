import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FileIndexer } from '../../main/fileIndexer.js';

let root;
let indexer;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aide-index-'));
  indexer = new FileIndexer();
});

afterEach(() => {
  try { indexer.stopWatching(); } catch {}
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

function write(rel, content = 'x') {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

async function waitFor(fn, timeout = 8000, interval = 100) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, interval));
  }
  return false;
}

// chokidar attaches its inotify watch asynchronously; writing before the
// watcher emits 'ready' can be missed with ignoreInitial:true.
async function startWatchingReady(ix) {
  ix.startWatching();
  await Promise.all(ix.watchers.map((w) => new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    w.once('ready', finish);
    setTimeout(finish, 2000);
  })));
}

describe('FileIndexer.setWorkspaces', () => {
  it('keeps only directories that exist', () => {
    const file = write('a.js');
    const dir = path.join(root, 'src');
    fs.mkdirSync(dir, { recursive: true });
    indexer.setWorkspaces([dir, file, path.join(root, 'missing')]);
    expect(indexer.workspaces).toEqual([dir]);
  });

  it('tolerates a null/undefined list', () => {
    indexer.setWorkspaces(null);
    expect(indexer.workspaces).toEqual([]);
  });
});

describe('FileIndexer.buildIndex', () => {
  it('indexes text and binary files but ignores dependency/build dirs', async () => {
    write('src/app.js', 'const a = 1;');
    write('README.md', '# hi');
    write('asset.bin', Buffer.from([0, 1, 2]));
    write('node_modules/pkg/index.js', 'module.exports = 1;');
    write('.git/config', '[core]');
    write('dist/bundle.js', 'built');
    write('__pycache__/x.pyc', 'x');

    indexer.setWorkspaces([root]);
    await indexer.buildIndex();

    const rels = indexer.index.map((f) => f.relPath).sort();
    expect(rels).toContain(path.join('src', 'app.js'));
    expect(rels).toContain('README.md');
    expect(rels).toContain('asset.bin');
    expect(rels.some((r) => r.includes('node_modules'))).toBe(false);
    expect(rels.some((r) => r.includes('.git'))).toBe(false);
    expect(rels.some((r) => r.includes('dist'))).toBe(false);
    expect(rels.some((r) => r.includes('__pycache__'))).toBe(false);

    const js = indexer.index.find((f) => f.relPath.endsWith('app.js'));
    const bin = indexer.index.find((f) => f.relPath === 'asset.bin');
    expect(js.isText).toBe(true);
    expect(bin.isText).toBe(false);
  });

  it('skips files larger than 5 MB', async () => {
    write('huge.log', Buffer.alloc(5 * 1024 * 1024 + 1, 0x41));
    write('ok.log', 'small');
    indexer.setWorkspaces([root]);
    await indexer.buildIndex();
    const rels = indexer.index.map((f) => f.relPath);
    expect(rels).toContain('ok.log');
    expect(rels).not.toContain('huge.log');
  });

  it('notifies via onUpdate with the final count', async () => {
    write('a.js');
    write('b.js');
    indexer.setWorkspaces([root]);
    const counts = [];
    indexer.onUpdate = (c) => counts.push(c);
    await indexer.buildIndex();
    expect(counts.at(-1)).toBe(2);
  });
});

describe('FileIndexer.search ranking', () => {
  beforeEach(async () => {
    write('app.js');
    write('src/app-utils.js');
    write('src/other.js');
    indexer.setWorkspaces([root]);
    await indexer.buildIndex();
  });

  it('ranks an exact basename match highest', () => {
    const [first] = indexer.search('app.js');
    expect(path.basename(first.path)).toBe('app.js');
  });

  it('ranks prefix matches above substring matches', () => {
    const results = indexer.search('app');
    const names = results.map((f) => path.basename(f.path));
    expect(names.indexOf('app.js')).toBeLessThan(names.indexOf('app-utils.js'));
  });

  it('matches on relative path segments', () => {
    const rels = indexer.search('src').map((f) => f.relPath);
    expect(rels.length).toBeGreaterThanOrEqual(2);
  });

  it('caps results at the limit', () => {
    for (let i = 0; i < 50; i++) write(`many/file-${i}.js`);
    return indexer.buildIndex().then(() => {
      expect(indexer.search('').length).toBeLessThanOrEqual(30);
      expect(indexer.search('file', 5).length).toBe(5);
    });
  });
});

describe('FileIndexer sources & selection', () => {
  it('indexes only enabled sources', async () => {
    const enabled = path.join(root, 'on');
    const disabled = path.join(root, 'off');
    write('on/a.js');
    write('off/b.js');
    indexer.setSources([
      { path: enabled, enabled: true },
      { path: disabled, enabled: false },
    ]);
    await indexer.buildIndex();
    const rels = indexer.index.map((f) => f.relPath);
    expect(rels).toContain('a.js');
    expect(rels).not.toContain('b.js');
    // Both roots stay in workspaces so confinement still covers the disabled one.
    expect(indexer.workspaces).toEqual([enabled, disabled]);
  });

  it('excludes disabled paths from the index but lists them in scanDirectory', async () => {
    write('keep.js');
    const skip = write('skip.js');
    indexer.setWorkspaces([root]);
    indexer.setFileSelection({ disabledPaths: [skip] });
    await indexer.buildIndex();

    expect(indexer.index.map((f) => f.relPath)).toEqual(['keep.js']);

    const nodes = await indexer.scanDirectory(root);
    expect(nodes.find((n) => n.path === skip)).toMatchObject({ enabled: false });
    expect(nodes.find((n) => n.relPath === 'keep.js')).toMatchObject({ enabled: true });
  });

  it('ranks pinned files first', async () => {
    write('app.js');
    const pinned = write('src/app-utils.js');
    indexer.setWorkspaces([root]);
    indexer.setFileSelection({ pinnedFiles: [pinned] });
    await indexer.buildIndex();

    const [first] = indexer.search('app');
    expect(first.path).toBe(pinned);
    expect(first.pinned).toBe(true);
  });

  it('setFileSelection tolerates partial payloads', () => {
    indexer.setWorkspaces([root]);
    expect(() => indexer.setFileSelection({ pinnedFiles: [] })).not.toThrow();
    expect(() => indexer.setFileSelection()).not.toThrow();
  });
});

describe('FileIndexer watcher lifecycle', () => {
  it('adds and removes files reported by chokidar', async () => {
    indexer.setWorkspaces([root]);
    await indexer.buildIndex();
    await startWatchingReady(indexer);

    const added = write('watched.js', 'let x = 1;');
    expect(await waitFor(() => indexer.index.some((f) => f.path === added))).toBe(true);

    fs.unlinkSync(added);
    expect(await waitFor(() => !indexer.index.some((f) => f.path === added))).toBe(true);
  });

  it('updates size on change', async () => {
    indexer.setWorkspaces([root]);
    const target = write('grow.js', 'a');
    await indexer.buildIndex();
    await startWatchingReady(indexer);

    fs.appendFileSync(target, 'bbbbbb');
    expect(await waitFor(() => {
      const f = indexer.index.find((x) => x.path === target);
      return f && f.size === 7;
    })).toBe(true);
  });

  it('startWatching is idempotent (closes previous watchers)', async () => {
    indexer.setWorkspaces([root]);
    await indexer.buildIndex();
    indexer.startWatching();
    const first = indexer.watchers.slice();
    indexer.startWatching();
    expect(indexer.watchers.length).toBe(first.length);
    expect(indexer.watchers).not.toBe(first);
  });

  it('stopWatching clears watchers and is safe to call twice', () => {
    indexer.setWorkspaces([root]);
    indexer.startWatching();
    indexer.stopWatching();
    expect(indexer.watchers).toEqual([]);
    expect(() => indexer.stopWatching()).not.toThrow();
  });

  it('does not index .Aide-*.bak restore points', async () => {
    write('app.js', 'const a = 1;');
    write('app.js.Aide-1700000000000.bak', 'const a = 0;');
    indexer.setWorkspaces([root]);
    await indexer.buildIndex();
    expect(indexer.index.some((f) => f.relPath.includes('.Aide-'))).toBe(false);
  });
});
