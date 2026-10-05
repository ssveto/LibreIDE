import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FileIndexer } from '../../main/fileIndexer.js';

let ws = null;

function makeWs() {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-'));
  return ws;
}

function write(rel, content = 'x') {
  const p = path.join(ws, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

async function build(roots) {
  const idx = new FileIndexer();
  idx.setWorkspaces(roots || [ws]);
  await idx.buildIndex();
  return idx;
}

afterEach(() => {
  if (ws) { fs.rmSync(ws, { recursive: true, force: true }); ws = null; }
});

describe('FileIndexer: ignore patterns are path-segment bounded', () => {
  it('does NOT ignore files whose name merely contains an ignored substring', async () => {
    makeWs();
    // These previously vanished because /out/ matched "layout", "router", etc.
    write('main/layout.js');
    write('lib/router.js');
    write('src/rebuild.js');
    write('docs/building.md');
    write('src/outlier.js');
    write('src/without.js');
    write('src/distribute.js');

    const idx = await build();
    const rels = idx.index.map((f) => f.relPath).sort();
    expect(rels).toEqual([
      'docs/building.md',
      'lib/router.js',
      'main/layout.js',
      'src/distribute.js',
      'src/outlier.js',
      'src/rebuild.js',
      'src/without.js',
    ]);
  });

  it('still ignores real build/dependency directories', async () => {
    makeWs();
    write('src/app.js');
    write('node_modules/pkg/index.js');
    write('dist/bundle.js');
    write('build/out.js');
    write('out/generated.js');
    write('coverage/lcov.info');
    write('.git/config');
    write('target/debug/app');

    const idx = await build();
    const rels = idx.index.map((f) => f.relPath);
    expect(rels).toEqual(['src/app.js']);
  });

  it('ignores LibreIDE restore points', async () => {
    makeWs();
    write('src/app.js');
    write('src/app.js.libreIDE-1234.bak');
    const idx = await build();
    expect(idx.index.map((f) => f.relPath)).toEqual(['src/app.js']);
  });

  it('ignores the .libreide backup directory', async () => {
    makeWs();
    write('src/app.js');
    write('.libreide/backups/src/app.js.libreIDE-1234.bak');
    write('.libreide/notes.txt');
    const idx = await build();
    expect(idx.index.map((f) => f.relPath)).toEqual(['src/app.js']);
  });

  it('only matches a directory segment, not a prefix', async () => {
    makeWs();
    write('src/distribution.js');   // starts with "dist" but is a file
    write('src/outside.js');        // not a real "out" dir
    write('nodemon_modules.js');    // not the "node_modules" dir
    const idx = await build();
    const rels = idx.index.map((f) => f.relPath).sort();
    expect(rels).toEqual(['nodemon_modules.js', 'src/distribution.js', 'src/outside.js']);
  });
});

describe('FileIndexer: indexing and search', () => {
  it('indexes text files and flags their extension', async () => {
    makeWs();
    write('a.js', 'const a = 1;');
    write('b.md', '# hi');
    const idx = await build();
    const byRel = new Map(idx.index.map((f) => [f.relPath, f]));
    expect(byRel.get('a.js').isText).toBe(true);
    expect(byRel.get('b.md').isText).toBe(true);
  });

  it('searches filenames by substring, preferring exact matches', async () => {
    makeWs();
    write('contextPack.js');
    write('contextPack.test.js');
    write('search.js');
    const idx = await build();
    const hits = idx.search('contextPack').map((f) => f.relPath);
    expect(hits[0]).toBe('contextPack.js');
    expect(hits).toContain('contextPack.test.js');
    expect(hits).not.toContain('search.js');
  });

  it('returns recently modified files for an empty query', async () => {
    makeWs();
    write('a.js');
    write('b.js');
    const idx = await build();
    expect(idx.search('')).toHaveLength(2);
    expect(idx.search('', 1)).toHaveLength(1);
  });
});
