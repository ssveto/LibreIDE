import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expandSourceRename, globToRegExp, isExcluded } from '../../main/sourceRename.js';

// These tests only touch a throwaway temp workspace — never a real chat site or
// the network.
let root;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-rename-'));
});

afterEach(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

function write(rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

// Build a fileIndexer.index-shaped list from the files on disk.
function indexOf(rels) {
  return rels.map((rel) => ({
    path: path.join(root, rel),
    relPath: rel,
    isText: true,
  }));
}

describe('globToRegExp', () => {
  it('matches a single-segment star', () => {
    expect(globToRegExp('ui/*.html').test('ui/index.html')).toBe(true);
    expect(globToRegExp('ui/*.html').test('ui/sub/index.html')).toBe(false);
  });

  it('matches a recursive star', () => {
    expect(globToRegExp('src/**/*.js').test('src/a/b/c.js')).toBe(true);
  });
});

describe('isExcluded', () => {
  it('skips node_modules, .git, tests and restore points', () => {
    expect(isExcluded('node_modules/x.js')).toBe(true);
    expect(isExcluded('tests/unit/a.test.js')).toBe(true);
    expect(isExcluded('.git/config')).toBe(true);
    expect(isExcluded('.libreide/backups/app.js.libreIDE-1700000000000.bak')).toBe(true);
    expect(isExcluded('app.js.libreIDE-1700000000000.bak')).toBe(true);
    expect(isExcluded('src/app.js')).toBe(false);
  });
});

describe('expandSourceRename', () => {
  it('expands across every indexed file, honoring INCLUDE globs', () => {
    write('a.js', 'const LibreIDE = 1;\n');
    write('ui/index.html', '<title>LibreIDE</title>\n<span>LibreIDE</span>\n');
    write('notes.md', 'LibreIDE\n');
    const files = indexOf(['a.js', 'ui/index.html', 'notes.md']);

    const res = expandSourceRename(
      { action: 'replace-in-sources', oldText: 'LibreIDE', newText: 'WebChat Libre', include: ['ui/*.html', 'a.js'] },
      { files }
    );

    expect(res.edits).toHaveLength(2);
    const byFile = Object.fromEntries(res.edits.map((e) => [path.basename(e.file), e]));
    expect(byFile['a.js']).toBeTruthy();
    expect(byFile['index.html']).toBeTruthy();
    expect(byFile['notes.md']).toBeUndefined();
    expect(res.edits.every((e) => e.policy.all)).toBe(true);
  });

  it('omits files with no match', () => {
    write('a.js', 'no hits here\n');
    const res = expandSourceRename(
      { action: 'replace-in-sources', oldText: 'LibreIDE', newText: 'X', include: [] },
      { files: indexOf(['a.js']) }
    );
    expect(res.error).toMatch(/No files matched/);
  });

  it('confines to onlyPaths when an edit-tagged set is supplied', () => {
    write('a.js', 'LibreIDE\n');
    write('b.js', 'LibreIDE\n');
    const files = indexOf(['a.js', 'b.js']);
    const onlyPaths = [path.join(root, 'a.js')];

    const res = expandSourceRename(
      { action: 'replace-in-sources', oldText: 'LibreIDE', newText: 'X', include: [] },
      { files, onlyPaths }
    );
    expect(res.edits).toHaveLength(1);
    expect(res.edits[0].file).toBe(path.join(root, 'a.js'));
  });

  it('skips excluded files even without an INCLUDE list', () => {
    write('tests/unit/a.js', 'LibreIDE\n');
    write('src/app.js', 'LibreIDE\n');
    const res = expandSourceRename(
      { action: 'replace-in-sources', oldText: 'LibreIDE', newText: 'X', include: [] },
      { files: indexOf(['tests/unit/a.js', 'src/app.js']) }
    );
    expect(res.edits.map((e) => e.file)).toEqual([path.join(root, 'src', 'app.js')]);
  });
});
