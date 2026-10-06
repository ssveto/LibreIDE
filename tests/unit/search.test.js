import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  buildDisplayCommand,
  buildExcludeGlobs,
  searchWorkspace,
  resolveRipgrepPath,
  MAX_RESULTS,
  _resetRipgrepCache,
} from '../../main/search.js';

let root;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-search-'));
  fs.writeFileSync(path.join(root, 'one.js'), 'const needle = 1;\nconst other = 2;\n');
  fs.writeFileSync(path.join(root, 'two.txt'), 'NEEDLE uppercase\n');
  fs.writeFileSync(path.join(root, 'many.txt'),
    Array.from({ length: MAX_RESULTS + 40 }, (_, i) => `hit line ${i}`).join('\n'));
});

afterAll(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

function indexOf(dir) {
  return fs.readdirSync(dir).map((name) => {
    const p = path.join(dir, name);
    const stat = fs.statSync(p);
    return { path: p, relPath: name, root: dir, size: stat.size, isText: name.endsWith('.txt') || name.endsWith('.js') };
  });
}

const OPTS = (over = {}) => ({ query: '', caseSensitive: false, regex: false, wholeWord: false, ...over });

describe('buildDisplayCommand (shell-injection safety)', () => {
  it('leaves simple tokens unquoted', () => {
    const cmd = buildDisplayCommand(OPTS({ query: 'hello' }), ['/ws']);
    expect(cmd).toContain('-e hello');
    expect(cmd).toContain('/ws');
  });

  it('quotes a query containing spaces', () => {
    expect(buildDisplayCommand(OPTS({ query: 'hello world' }), ['/ws']))
      .toContain("-e 'hello world'");
  });

  it('quotes a query containing shell metacharacters', () => {
    const cmd = buildDisplayCommand(OPTS({ query: 'a; rm -rf /' }), ['/ws']);
    expect(cmd).toContain("-e 'a; rm -rf /'");
  });

  it('escapes single quotes inside the query', () => {
    const cmd = buildDisplayCommand(OPTS({ query: "it's" }), ['/ws']);
    // shellQuote turns it's into 'it'\''s'
    expect(cmd).toContain("-e 'it'\\''s'");
  });
});

describe('searchWorkspace', () => {
  it('short-circuits an empty query without scanning', async () => {
    const res = await searchWorkspace({ opts: OPTS({ query: '   ' }), roots: [root], files: indexOf(root) });
    expect(res).toMatchObject({ ok: true, results: [], truncated: false });
    expect(res.command).toBeNull();
  });

  it('reports when there are no valid workspace roots', async () => {
    const res = await searchWorkspace({ opts: OPTS({ query: 'needle' }), roots: ['/does/not/exist'], files: [] });
    expect(res.ok).toBe(true);
    expect(res.results).toEqual([]);
    expect(res.note).toMatch(/no workspace folders/);
  });

  it('finds a match and attaches a snippet', async () => {
    const res = await searchWorkspace({ opts: OPTS({ query: 'needle' }), roots: [root], files: indexOf(root) });
    expect(res.ok).toBe(true);
    expect(['rg', 'js']).toContain(res.engine);
    const hit = res.results.find((r) => r.relPath === 'one.js');
    expect(hit).toBeTruthy();
    expect(hit.line).toBe(1);
    expect(hit.snippet).toBeTruthy();
    expect(hit.snippet.body).toContain('needle');
  });

  it('is case-insensitive by default and case-sensitive when asked', async () => {
    const insensitive = await searchWorkspace({ opts: OPTS({ query: 'needle' }), roots: [root], files: indexOf(root) });
    expect(insensitive.results.length).toBeGreaterThanOrEqual(2);

    const sensitive = await searchWorkspace({ opts: OPTS({ query: 'needle', caseSensitive: true }), roots: [root], files: indexOf(root) });
    expect(sensitive.results.every((r) => r.text.includes('needle'))).toBe(true);
  });

  it('honors whole-word matching', async () => {
    const res = await searchWorkspace({ opts: OPTS({ query: 'needl', wholeWord: true }), roots: [root], files: indexOf(root) });
    expect(res.results.every((r) => /\bneedl\b/.test(r.text))).toBe(true);
  });

  it('truncates at MAX_RESULTS', async () => {
    const res = await searchWorkspace({ opts: OPTS({ query: 'hit line' }), roots: [root], files: indexOf(root) });
    expect(res.results.length).toBeLessThanOrEqual(MAX_RESULTS);
    expect(res.truncated).toBe(true);
  });

  it('only searches files left checked in Sources & files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-search-sel-'));
    try {
      const srcDir = path.join(dir, 'src');
      const testsDir = path.join(dir, 'tests');
      fs.mkdirSync(srcDir);
      fs.mkdirSync(testsDir);
      const kept = path.join(srcDir, 'impl.js');
      const skipped = path.join(testsDir, 'impl.test.js');
      fs.writeFileSync(kept, 'const needle = 1;\n');
      fs.writeFileSync(skipped, 'const needle = 2;\n');

      const files = [
        { path: kept, relPath: 'src/impl.js', root: dir, size: 16, isText: true },
      ];

      const res = await searchWorkspace({
        opts: OPTS({ query: 'needle' }),
        roots: [dir],
        files,
        disabledPaths: [testsDir],
      });

      expect(res.results.map((r) => r.path)).toEqual([kept]);
      expect(res.command).toContain('--glob');
      expect(res.command).toContain('tests');
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });
});

describe('buildExcludeGlobs', () => {
  it('turns disabled paths into root-relative exclude globs', () => {
    const globs = buildExcludeGlobs(
      ['/ws/tests', '/ws/src/legacy.js', '/elsewhere/x.js'],
      ['/ws']
    );
    expect(globs).toEqual(['!**/tests', '!**/src/legacy.js']);
  });

  it('returns nothing without roots', () => {
    expect(buildExcludeGlobs(['/ws/tests'], [])).toEqual([]);
  });
});

describe('resolveRipgrepPath', () => {
  it('prefers the LIBREIDE_RG override', () => {
    expect(resolveRipgrepPath({
      env: { LIBREIDE_RG: '/custom/rg' },
      resourcesPath: '/res',
      existsSync: () => true,
    })).toBe('/custom/rg');
  });

  it('uses a bundled binary under resourcesPath when present', () => {
    const bundled = path.join('/res', 'rg', 'linux-x64', 'rg');
    expect(resolveRipgrepPath({
      env: {},
      resourcesPath: '/res',
      existsSync: (p) => p === bundled,
      platform: 'linux',
      arch: 'x64',
    })).toBe(bundled);
  });

  it('uses rg.exe for the bundled Windows binary', () => {
    const bundled = path.join('/res', 'rg', 'win32-x64', 'rg.exe');
    expect(resolveRipgrepPath({
      env: {},
      resourcesPath: '/res',
      existsSync: (p) => p === bundled,
      platform: 'win32',
      arch: 'x64',
    })).toBe(bundled);
  });

  it('falls back to PATH rg when nothing is bundled', () => {
    expect(resolveRipgrepPath({ env: {}, resourcesPath: '/res', existsSync: () => false })).toBe('rg');
    expect(resolveRipgrepPath({ env: {}, resourcesPath: null, existsSync: () => false })).toBe('rg');
  });
});

describe('searchWorkspace (bundled ripgrep)', () => {
  it('runs the binary named by LIBREIDE_RG', async () => {
    if (process.platform === 'win32') return; // POSIX shim only
    const shim = path.join(root, 'rg-shim.sh');
    fs.writeFileSync(shim, '#!/bin/sh\ncase "$1" in --version) echo "ripgrep 15.2.0"; exit 0;; esac\nexit 1\n');
    fs.chmodSync(shim, 0o755);
    const prev = process.env.LIBREIDE_RG;
    process.env.LIBREIDE_RG = shim;
    _resetRipgrepCache();
    try {
      const res = await searchWorkspace({
        opts: OPTS({ query: 'needle' }),
        roots: [root],
        files: indexOf(root),
      });
      // The shim reports a version (so rg is "available") but returns no hits,
      // so the engine is rg and the JS scan is bypassed.
      expect(res.engine).toBe('rg');
    } finally {
      if (prev === undefined) delete process.env.LIBREIDE_RG;
      else process.env.LIBREIDE_RG = prev;
      _resetRipgrepCache();
    }
  });
});

describe('searchWorkspace (forced JS fallback engine)', () => {
  it('falls back to the in-memory index when ripgrep is unavailable', async () => {
    const prevPath = process.env.PATH;
    process.env.PATH = '';
    vi.resetModules();
    const mod = await import('../../main/search.js');
    try {
      const res = await mod.searchWorkspace({
        opts: OPTS({ query: 'needle' }),
        roots: [root],
        files: indexOf(root),
      });
      expect(res.engine).toBe('js');
      expect(res.note).toMatch(/ripgrep not found/);
      expect(res.results.some((r) => r.relPath === 'one.js')).toBe(true);
    } finally {
      process.env.PATH = prevPath;
      vi.resetModules();
    }
  });

  it('skips binary files in the JS fallback', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-search-bin-'));
    try {
      const bin = path.join(dir, 'data.txt');
      fs.writeFileSync(bin, Buffer.concat([Buffer.from('needle'), Buffer.from([0])]));
      const txt = path.join(dir, 'real.txt');
      fs.writeFileSync(txt, 'needle\n');
      const files = [
        { path: bin, relPath: 'data.txt', root: dir, size: 7, isText: true },
        { path: txt, relPath: 'real.txt', root: dir, size: 7, isText: true },
      ];
      const prevPath = process.env.PATH;
      process.env.PATH = '';
      vi.resetModules();
      const mod = await import('../../main/search.js');
      try {
        const res = await mod.searchWorkspace({ opts: OPTS({ query: 'needle' }), roots: [dir], files });
        expect(res.results.map((r) => r.relPath)).toEqual(['real.txt']);
      } finally {
        process.env.PATH = prevPath;
        vi.resetModules();
      }
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('returns a friendly error for an invalid regex', async () => {
    const prevPath = process.env.PATH;
    process.env.PATH = '';
    vi.resetModules();
    const mod = await import('../../main/search.js');
    try {
      const res = await mod.searchWorkspace({
        opts: OPTS({ query: '(', regex: true }),
        roots: [root],
        files: indexOf(root),
      });
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/Invalid pattern/);
    } finally {
      process.env.PATH = prevPath;
      vi.resetModules();
    }
  });
});
