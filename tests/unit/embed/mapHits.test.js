import { describe, it, expect } from 'vitest';

import {
  buildChunkIndex,
  chunkForLine,
  chunkIdForLine,
  rankLexicalHits,
  keyOf,
} from '../../../main/embed/mapHits.js';

const CHUNKS = [
  { id: 'a.js::alpha', path: '/ws/a.js', relPath: 'a.js', startLine: 3, endLine: 6 },
  { id: 'a.js::beta', path: '/ws/a.js', relPath: 'a.js', startLine: 10, endLine: 12 },
];

describe('buildChunkIndex / chunkForLine', () => {
  it('resolves a line to its enclosing chunk by path or relPath', () => {
    const index = buildChunkIndex(CHUNKS);
    expect(chunkIdForLine(index, '/ws/a.js', 4)).toBe('a.js::alpha');
    expect(chunkIdForLine(index, 'a.js', 11)).toBe('a.js::beta');
    expect(chunkForLine(index, '/ws/a.js', 4)).toMatchObject({ startLine: 3, endLine: 6 });
    expect(chunkIdForLine(index, '/ws/a.js', 8)).toBe(null);
    expect(chunkIdForLine(index, '/ws/missing.js', 1)).toBe(null);
    expect(chunkIdForLine(index, '/ws/a.js', 'nope')).toBe(null);
  });

  it('ignores chunks without an id and tolerates an empty input', () => {
    expect(buildChunkIndex([]).size).toBe(0);
    expect(buildChunkIndex([null, {}, { id: 'x' }]).size).toBe(0);
  });
});

describe('keyOf', () => {
  it('prefers path then relPath', () => {
    expect(keyOf({ path: '/a', relPath: 'a' })).toBe('/a');
    expect(keyOf({ relPath: 'a' })).toBe('a');
    expect(keyOf(null)).toBe(null);
  });
});

describe('rankLexicalHits', () => {
  it('collapses multiple hits inside one chunk into a single candidate', () => {
    const index = buildChunkIndex(CHUNKS);
    const hits = [
      { path: '/ws/a.js', relPath: 'a.js', line: 3, text: 'x' },
      { path: '/ws/a.js', relPath: 'a.js', line: 4, text: 'y' },
      { path: '/ws/a.js', relPath: 'a.js', line: 5, text: 'z' },
    ];
    const ranked = rankLexicalHits(hits, index);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({ id: 'a.js::alpha', hitCount: 3, line: 3 });
  });

  it('preserves the lexical ranking order across chunks', () => {
    const index = buildChunkIndex(CHUNKS);
    const hits = [
      { path: '/ws/a.js', relPath: 'a.js', line: 10 },
      { path: '/ws/a.js', relPath: 'a.js', line: 3 },
    ];
    expect(rankLexicalHits(hits, index).map((r) => r.id)).toEqual(['a.js::beta', 'a.js::alpha']);
  });

  it('uses a synthetic id for lines outside any chunk', () => {
    const index = buildChunkIndex(CHUNKS);
    const ranked = rankLexicalHits([{ path: '/ws/a.js', relPath: 'a.js', line: 50 }], index);
    expect(ranked[0]).toMatchObject({
      id: '/ws/a.js:50',
      startLine: 50,
      endLine: 50,
      hitCount: 1,
    });
  });

  it('carries the enclosing-declaration snippet through', () => {
    const index = buildChunkIndex(CHUNKS);
    const ranked = rankLexicalHits(
      [
        {
          path: '/ws/a.js',
          relPath: 'a.js',
          line: 4,
          snippet: { startLine: 2, endLine: 8, heuristic: 'brace', language: 'js', imports: '' },
        },
      ],
      index
    );
    expect(ranked[0].snippet).toMatchObject({ startLine: 2, endLine: 8, heuristic: 'brace', language: 'js' });
  });

  it('ignores malformed hits and empty input', () => {
    const index = buildChunkIndex(CHUNKS);
    expect(rankLexicalHits([null, {}, { line: 3 }], index)).toEqual([]);
    expect(rankLexicalHits([], index)).toEqual([]);
    expect(rankLexicalHits(undefined, index)).toEqual([]);
  });

  it('works without a chunk index (synthetic ids only)', () => {
    const ranked = rankLexicalHits([{ path: '/ws/a.js', line: 1 }]);
    expect(ranked[0].id).toBe('/ws/a.js:1');
  });
});
