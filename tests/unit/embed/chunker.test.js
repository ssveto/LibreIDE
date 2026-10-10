import { describe, it, expect } from 'vitest';

import {
  chunkFile,
  looksBinary,
  symbolSegments,
  heuristicSegments,
  splitByBudget,
  DEFAULT_MAX_CHARS,
} from '../../../main/embed/chunker.js';

describe('looksBinary', () => {
  it('flags null bytes and control-heavy content', () => {
    expect(looksBinary('abc\u0000def')).toBe(true);
    expect(looksBinary('plain text')).toBe(false);
    expect(looksBinary('')).toBe(false);
  });
});

describe('symbolSegments', () => {
  it('returns null with no usable symbols', () => {
    expect(symbolSegments(['a', 'b'], [])).toBeNull();
    expect(symbolSegments(['a', 'b'], [{ name: 'x', line: 99 }])).toBeNull();
  });

  it('builds a header segment plus one per symbol', () => {
    const lines = ['import x;', '', 'function a() {}', '', 'function b() {}'];
    const segs = symbolSegments(lines, [
      { name: 'b', line: 5 },
      { name: 'a', line: 3 },
    ]);
    // Ranges run up to the next symbol (blank lines included); chunkFile trims.
    expect(segs).toEqual([
      { start: 1, end: 2, symbol: null, kind: 'header' },
      { start: 3, end: 4, symbol: 'a', kind: 'symbol' },
      { start: 5, end: 5, symbol: 'b', kind: 'symbol' },
    ]);
  });
});

describe('heuristicSegments', () => {
  it('splits on column-0 declarations only', () => {
    const lines = ['const a = 1;', 'function foo() {', '  const inner = 2;', '}', 'class Bar {}'];
    const segs = heuristicSegments(lines);
    expect(segs.map((s) => s.start)).toEqual([1, 2, 5]);
    expect(segs[0]).toMatchObject({ start: 1, end: 1, kind: 'window' });
  });
});

describe('splitByBudget', () => {
  it('splits on the line budget', () => {
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i}`);
    expect(splitByBudget(lines, 1, 10, 4, 100000)).toEqual([[1, 4], [5, 8], [9, 10]]);
  });

  it('splits on the char budget but never emits an empty piece', () => {
    const lines = ['x'.repeat(50), 'y'.repeat(50), 'z'.repeat(50)];
    expect(splitByBudget(lines, 1, 3, 100, 60)).toEqual([[1, 1], [2, 2], [3, 3]]);
  });

  it('always keeps an over-long single line in its own piece', () => {
    expect(splitByBudget(['x'.repeat(500)], 1, 1, 10, 10)).toEqual([[1, 1]]);
  });
});

describe('chunkFile', () => {
  it('returns [] for empty, whitespace, or binary content', () => {
    expect(chunkFile({ relPath: 'a.js', content: '' })).toEqual([]);
    expect(chunkFile({ relPath: 'a.js', content: '   \n\n ' })).toEqual([]);
    expect(chunkFile({ relPath: 'a.bin', content: 'abc\u0000def' })).toEqual([]);
  });

  it('splits on ctags symbols with a header segment', () => {
    const content = [
      "import x from 'x';",
      '',
      'export function alpha() {',
      '  return 1;',
      '}',
      '',
      'export function beta() {',
      '  return 2;',
      '}',
    ].join('\n');

    const chunks = chunkFile({
      relPath: 'a.js',
      content,
      symbols: [
        { name: 'alpha', line: 3, kind: 'function' },
        { name: 'beta', line: 7, kind: 'function' },
      ],
    });

    expect(chunks.map((c) => c.symbol)).toEqual([null, 'alpha', 'beta']);
    expect(chunks[0].kind).toBe('header');
    expect(chunks[1]).toMatchObject({ startLine: 3, endLine: 5, id: 'a.js::alpha' });
    expect(chunks[2]).toMatchObject({ startLine: 7, endLine: 9, id: 'a.js::beta' });
    expect(chunks[1].text).toContain('return 1;');
  });

  it('falls back to heuristic declaration boundaries without symbols', () => {
    const content = [
      'const a = 1;',
      '',
      'function foo() {',
      '  return a;',
      '}',
      '',
      'class Bar {',
      '  m() {}',
      '}',
    ].join('\n');

    const chunks = chunkFile({ relPath: 'b.js', content });
    expect(chunks).toHaveLength(3);
    expect(chunks.map((c) => c.startLine)).toEqual([1, 3, 7]);
    expect(chunks[2].kind).toBe('window');
  });

  it('splits oversized segments and keeps ids unique and contiguous', () => {
    const content = Array.from({ length: 10 }, (_, i) => `  item${i} = ${i};`).join('\n');
    const chunks = chunkFile({ relPath: 'c.js', content, maxLines: 4 });

    expect(chunks.length).toBeGreaterThan(1);
    const ids = chunks.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(chunks[0].startLine).toBe(1);
    expect(chunks[chunks.length - 1].endLine).toBe(10);
  });

  it('splits on the char budget', () => {
    const content = Array.from(
      { length: 6 },
      (_, i) => `  const long${i} = '${'x'.repeat(40)}';`
    ).join('\n');
    const chunks = chunkFile({ relPath: 'd.js', content, maxChars: 60 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.text.length <= 200)).toBe(true);
  });

  it('keeps default-budget chunks near the embedding window', () => {
    // A declaration far larger than the model's 512-token window must split,
    // otherwise its tail is never embedded (the tokenizer truncates embedText).
    const content = Array.from(
      { length: 200 },
      (_, i) => `  const value${i} = compute(${i}, 'padding padding padding');`
    ).join('\n');
    const chunks = chunkFile({ relPath: 'big.js', content });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.text.length <= DEFAULT_MAX_CHARS + 200)).toBe(true);
  });

  it('puts relPath and symbol into embedText but not the raw text', () => {
    const content = 'function zed() {\n  return 1;\n}\n';
    const [chunk] = chunkFile({
      relPath: 'src/z.js',
      content,
      symbols: [{ name: 'zed', line: 1 }],
    });
    expect(chunk.embedText).toContain('src/z.js');
    expect(chunk.embedText).toContain('zed');
    expect(chunk.text).not.toContain(' · ');
  });

  it('sets both path and relPath when provided', () => {
    const [chunk] = chunkFile({
      path: '/ws/a.js',
      relPath: 'a.js',
      content: 'const a = 1;',
    });
    expect(chunk.path).toBe('/ws/a.js');
    expect(chunk.relPath).toBe('a.js');
  });
});
