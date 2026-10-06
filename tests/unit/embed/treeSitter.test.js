import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  GRAMMAR_BY_EXT,
  configure,
  resolveDefaultDirs,
  grammarIdForExt,
  treeSitterSymbols,
  extractSymbols,
  __reset,
} from '../../../main/embed/treeSitter.js';
import { chunkFile } from '../../../main/embed/chunker.js';
import { createTaskWorker } from '../../../main/embed/taskWorker.js';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const QUERY_DIR = path.join(REPO_ROOT, 'resources', 'tree-sitter', 'queries');
const GRAMMAR_DIR = path.join(
  REPO_ROOT,
  'node_modules',
  '@vscode',
  'tree-sitter-wasm',
  'wasm'
);

// The real-parse tests need both the optional runtime dependency and a prebuilt
// grammar; skip cleanly when either is absent (e.g. `npm ci --omit=dev`).
const runtimeAvailable = (() => {
  try { require.resolve('web-tree-sitter/web-tree-sitter.wasm'); return true; } catch { return false; }
})();
const grammarAvailable = fs.existsSync(path.join(GRAMMAR_DIR, 'tree-sitter-javascript.wasm'));
const canParse = runtimeAvailable && grammarAvailable;

function mkNode(text, line, endLine = line) {
  return {
    text,
    startPosition: { row: line - 1 },
    endPosition: { row: endLine - 1 },
  };
}

const names = (syms) => (syms || []).map((s) => s.name);
const lines = (syms) => (syms || []).map((s) => s.line);

describe('treeSitter — extension mapping', () => {
  it('maps common extensions to grammar ids (with or without a dot)', () => {
    expect(grammarIdForExt('.js')).toBe('javascript');
    expect(grammarIdForExt('ts')).toBe('typescript');
    expect(grammarIdForExt('.tsx')).toBe('tsx');
    expect(grammarIdForExt('.py')).toBe('python');
    expect(grammarIdForExt('.go')).toBe('go');
    expect(grammarIdForExt('.rs')).toBe('rust');
    expect(grammarIdForExt('.rb')).toBe('ruby');
    expect(grammarIdForExt('.php')).toBe('php');
    expect(grammarIdForExt('.css')).toBe('css');
    expect(grammarIdForExt('.sh')).toBe('bash');
  });

  it('returns null for unknown extensions', () => {
    expect(grammarIdForExt('.txt')).toBeNull();
    expect(grammarIdForExt('')).toBeNull();
    expect(grammarIdForExt(null)).toBeNull();
  });

  it('every mapped grammar has a committed query file', () => {
    const ids = new Set(Object.values(GRAMMAR_BY_EXT));
    for (const id of ids) {
      const query = id === 'tsx' ? 'typescript' : id;
      expect(fs.existsSync(path.join(QUERY_DIR, `${query}.scm`)), `${query}.scm`).toBe(true);
    }
  });
});

describe('treeSitter — resolveDefaultDirs', () => {
  beforeEach(() => __reset());

  it('honours LIBREIDE_TS_DIR', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-'));
    const original = process.env.LIBREIDE_TS_DIR;
    try {
      fs.mkdirSync(path.join(dir, 'grammars'));
      process.env.LIBREIDE_TS_DIR = dir;
      const resolved = resolveDefaultDirs(null);
      expect(resolved.grammarDir).toBe(path.join(dir, 'grammars'));
      expect(resolved.queryDir).toBe(path.join(dir, 'queries'));
    } finally {
      if (original === undefined) delete process.env.LIBREIDE_TS_DIR;
      else process.env.LIBREIDE_TS_DIR = original;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to the repo resources dir', () => {
    const original = process.env.LIBREIDE_TS_DIR;
    try {
      delete process.env.LIBREIDE_TS_DIR;
      const resolved = resolveDefaultDirs(null);
      // The committed queries live in-repo, so a root is always found in dev.
      expect(resolved.queryDir).toBe(QUERY_DIR);
    } finally {
      if (original !== undefined) process.env.LIBREIDE_TS_DIR = original;
    }
  });
});

describe('treeSitter — extractSymbols (pure)', () => {
  const fakeQuery = (matches) => ({ matches: () => matches });

  it('keeps outermost definitions and prunes nested ones', () => {
    const query = fakeQuery([
      { captures: [
        { name: 'definition.function', node: mkNode('alpha() {}', 1, 4) },
        { name: 'name', node: mkNode('alpha', 1) },
      ] },
      { captures: [
        { name: 'definition.function', node: mkNode('nested() {}', 2, 2) },
        { name: 'name', node: mkNode('nested', 2) },
      ] },
      { captures: [
        { name: 'definition.function', node: mkNode('beta() {}', 5, 5) },
        { name: 'name', node: mkNode('beta', 5) },
      ] },
    ]);
    const out = extractSymbols(query, {});
    expect(names(out)).toEqual(['alpha', 'beta']);
    expect(lines(out)).toEqual([1, 5]);
  });

  it('ignores matches without a name or definition capture', () => {
    const query = fakeQuery([
      { captures: [{ name: 'name', node: mkNode('orphan', 1) }] },
      { captures: [{ name: 'definition.class', node: mkNode('class {}', 2, 2) }] },
    ]);
    expect(extractSymbols(query, {})).toEqual([]);
  });

  it('dedupes identical name+line matches', () => {
    const query = fakeQuery([
      { captures: [
        { name: 'definition.function', node: mkNode('f', 3, 3) },
        { name: 'name', node: mkNode('f', 3) },
      ] },
      { captures: [
        { name: 'definition.function', node: mkNode('f', 3, 3) },
        { name: 'name', node: mkNode('f', 3) },
      ] },
    ]);
    expect(extractSymbols(query, {})).toEqual([{ name: 'f', line: 3, kind: 'function' }]);
  });
});

describe('treeSitter — graceful fallback', () => {
  beforeEach(() => __reset());

  it('returns null for an unknown extension without loading the runtime', async () => {
    expect(await treeSitterSymbols('hello', '.txt')).toBeNull();
  });

  it('returns null for empty content', async () => {
    configure({ grammarDir: GRAMMAR_DIR, queryDir: QUERY_DIR });
    expect(await treeSitterSymbols('', '.js')).toBeNull();
    expect(await treeSitterSymbols('   \n', '.js')).toBeNull();
  });

  it('returns null when no grammar dir is configured', async () => {
    configure({ grammarDir: null, queryDir: null });
    expect(await treeSitterSymbols('function f() {}', '.js')).toBeNull();
  });

  it('returns null when the grammar wasm is missing', async () => {
    configure({ grammarDir: '/nonexistent/grammars', queryDir: QUERY_DIR });
    expect(await treeSitterSymbols('function f() {}', '.js')).toBeNull();
  });
});

describe.skipIf(!canParse)('treeSitter — real grammars', () => {
  beforeEach(() => {
    __reset();
    configure({ grammarDir: GRAMMAR_DIR, queryDir: QUERY_DIR });
  });

  it('extracts outermost JavaScript declarations', async () => {
    const src = [
      'function alpha(a) {',
      '  function nested() { return 1; }',
      '  return nested();',
      '}',
      'const beta = () => {',
      '  return 2;',
      '};',
      'class Gamma {',
      '  method() {}',
      '}',
    ].join('\n');
    const syms = await treeSitterSymbols(src, '.js');
    expect(names(syms)).toEqual(['alpha', 'beta', 'Gamma']);
    expect(lines(syms)).toEqual([1, 5, 8]);
  });

  it('extracts Python top-level defs/classes only', async () => {
    const src = [
      'def top():',
      '    def inner():',
      '        pass',
      '    return inner',
      '',
      'class Widget:',
      '    def method(self):',
      '        pass',
    ].join('\n');
    const syms = await treeSitterSymbols(src, '.py');
    expect(names(syms)).toEqual(['top', 'Widget']);
    expect(lines(syms)).toEqual([1, 6]);
  });

  it('produces declaration-aligned chunks via the chunker seam', async () => {
    const src = [
      '(() => {',
      '  function alpha() {',
      '    return 1;',
      '  }',
      '  function beta() {',
      '    return 2;',
      '  }',
      '})();',
    ].join('\n');
    const symbols = await treeSitterSymbols(src, '.js');
    const chunks = chunkFile({ path: 'iife.js', relPath: 'iife.js', content: src, symbols });
    const decl = chunks.filter((c) => c.symbol);
    expect(decl.map((c) => c.symbol)).toEqual(['alpha', 'beta']);
    expect([decl[0].startLine, decl[0].endLine]).toEqual([2, 4]);
  });

  it('is wired through the embedding worker init handshake', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-worker-'));
    const file = path.join(dir, 'sample.js');
    fs.writeFileSync(file, [
      'function alpha() {',
      '  function nested() { return 1; }',
      '  return nested();',
      '}',
      'const beta = () => 2;',
      'class Gamma { method() {} }',
      '',
    ].join('\n'));

    const worker = createTaskWorker('thread');
    const next = () => new Promise((resolve, reject) => {
      const onMsg = (m) => { worker.off('message', onMsg); worker.off('error', onErr); resolve(m); };
      const onErr = (e) => { worker.off('message', onMsg); worker.off('error', onErr); reject(e); };
      worker.on('message', onMsg);
      worker.on('error', onErr);
    });

    try {
      const init = next();
      worker.postMessage({
        id: 1,
        type: 'init',
        embedderKind: 'stub',
        dim: 8,
        storePath: null,
        treeSitter: { grammarDir: GRAMMAR_DIR, queryDir: QUERY_DIR },
      });
      expect(await init).toMatchObject({ ok: true });

      const embed = next();
      worker.postMessage({
        id: 2,
        type: 'embedFiles',
        files: [{ fileKey: file, path: file, relPath: 'sample.js', mtimeMs: 1 }],
      });
      const embedded = await embed;
      // Outermost declarations: alpha, beta, Gamma (nested/method pruned).
      expect(embedded.results[0].chunks).toBe(3);

      const query = next();
      worker.postMessage({ id: 3, type: 'query', text: 'alpha', topK: 10 });
      const { results } = await query;
      expect(results.map((r) => r.symbol).filter(Boolean).sort())
        .toEqual(['Gamma', 'alpha', 'beta']);
      // The chunker labels every declaration-aligned segment `symbol`.
      expect(new Set(results.map((r) => r.kind))).toEqual(new Set(['symbol']));
    } finally {
      await worker.terminate();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
