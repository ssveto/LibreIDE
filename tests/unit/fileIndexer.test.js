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

  it('indexes a root that itself lives under an ignored segment name', async () => {
    // A workspace opened at ~/out/myproject must still index its contents:
    // ignore rules only apply to segments beneath the root.
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-root-'));
    ws = path.join(parent, 'out', 'myproject');
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
    try {
      fs.writeFileSync(path.join(ws, 'src', 'app.js'), 'const a = 1;');
      const idx = await build();
      expect(idx.index.map((f) => f.relPath)).toEqual(['src/app.js']);
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
      ws = null;
    }
  });

  it('still ignores real build dirs inside a root named like an ignored segment', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-root-'));
    ws = path.join(parent, 'out', 'myproject');
    fs.mkdirSync(path.join(ws, 'node_modules', 'pkg'), { recursive: true });
    try {
      fs.writeFileSync(path.join(ws, 'app.js'), 'x');
      fs.writeFileSync(path.join(ws, 'node_modules', 'pkg', 'i.js'), 'x');
      const idx = await build();
      expect(idx.index.map((f) => f.relPath)).toEqual(['app.js']);
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
      ws = null;
    }
  });

  it('matches ignore patterns on Windows-style separator paths', () => {
    const idx = new FileIndexer();
    expect(idx.isIgnoredPathForTest('C:\\ws\\node_modules\\pkg\\i.js', 'C:\\ws')).toBe(true);
    expect(idx.isIgnoredPathForTest('C:\\ws\\src\\app.js', 'C:\\ws')).toBe(false);
    expect(idx.isIgnoredPathForTest('C:\\ws\\layout.js', 'C:\\ws')).toBe(false);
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

describe('FileIndexer: filename ranking', () => {
  it('finds abbreviations by subsequence without outranking literal matches', async () => {
    makeWs();
    write('contextPack.js');
    write('cacheParser.js');
    const idx = await build();

    // "cpk" is an ordered subsequence of "contextPack" (c…p…k) but not of
    // "cacheParser.js" (no k after p).
    const hits = idx.search('cpk').map((f) => f.relPath);
    expect(hits).toContain('contextPack.js');
    expect(hits).not.toContain('cacheParser.js');
  });

  it('does not fuzzy-match queries shorter than three characters', async () => {
    makeWs();
    write('contextPack.js');
    const idx = await build();
    expect(idx.search('cp')).toEqual([]);
  });

  it('rewards word-boundary matches within the same substring tier', async () => {
    makeWs();
    write('webpack.js');
    write('contextPack.js');
    const idx = await build();

    // Both are name-substring matches for "pack"; "contextPack" additionally
    // starts a word with the query, so it ranks first.
    const hits = idx.search('pack').map((f) => f.relPath);
    expect(hits[0]).toBe('contextPack.js');
  });

  it('weights a whole path segment match above a mere substring', async () => {
    makeWs();
    write('src/ui/renderer.js');
    write('src/myrendererhelpers.js');
    const idx = await build();

    const hits = idx.search('renderer').map((f) => f.relPath);
    expect(hits[0]).toBe('src/ui/renderer.js');
  });

  it('still returns no matches for an absent query', async () => {
    makeWs();
    write('alpha.js');
    const idx = await build();
    expect(idx.search('zzzzz')).toEqual([]);
  });
});
