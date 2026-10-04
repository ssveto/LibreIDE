import { describe, it, expect } from 'vitest';

import {
  fuseSemantic,
  semanticHitsFromFused,
  lexicalGapHits,
  classifySemanticHit,
  rankAndSelect,
} from '../../main/contextPack.js';

const semChunk = (id, relPath, startLine, endLine, kind = 'window', symbol = null, score = 0.5) => ({
  id,
  path: `/ws/${relPath}`,
  relPath,
  kind,
  symbol,
  startLine,
  endLine,
  text: '',
  score,
});

const lexicalHit = (relPath, line) => ({
  path: `/ws/${relPath}`,
  relPath,
  line,
  text: 'hit',
  snippet: { startLine: line, endLine: line, heuristic: 'window', language: 'js', imports: '' },
});

describe('classifySemanticHit', () => {
  it('passes through known kinds and defaults to window', () => {
    expect(classifySemanticHit({ kind: 'definition' })).toBe('definition');
    expect(classifySemanticHit({ kind: 'declaration' })).toBe('declaration');
    expect(classifySemanticHit({ kind: 'import' })).toBe('import');
    expect(classifySemanticHit({ kind: 'weird' })).toBe('window');
    expect(classifySemanticHit(null)).toBe('window');
  });
});

describe('semanticHitsFromFused', () => {
  it('maps fused chunks to synthetic hits with a snippet', () => {
    const hits = semanticHitsFromFused([
      { id: 'a.js::x', path: '/ws/a.js', relPath: 'a.js', startLine: 3, endLine: 8, kind: 'definition', symbol: 'x', score: 0.5 },
    ]);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      id: 'a.js::x',
      origin: 'semantic',
      semanticKind: 'definition',
      semanticSymbol: 'x',
      line: 3,
      snippet: { startLine: 3, endLine: 8, heuristic: 'semantic' },
    });
  });

  it('drops entries without a usable start line', () => {
    expect(semanticHitsFromFused([{ id: 'a', relPath: 'a.js' }])).toEqual([]);
    expect(semanticHitsFromFused(null)).toEqual([]);
  });
});

describe('lexicalGapHits', () => {
  it('keeps lexical hits that no fused chunk covers', () => {
    const fused = [{ id: '/ws/a.js:10' }];
    const hits = lexicalGapHits(fused, [lexicalHit('a.js', 5), lexicalHit('a.js', 10)]);
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(5);
    expect(hits[0].origin).toBe('semantic-gap');
    expect(hits[0].snippet.heuristic).toBe('semantic-gap');
  });
});

describe('fuseSemantic', () => {
  it('collapses lexical line hits onto their enclosing chunk before fusion', () => {
    const scan = {
      results: [lexicalHit('a.js', 3), lexicalHit('a.js', 4)],
    };
    const semantic = [semChunk('a.js::alpha', 'a.js', 1, 10)];
    const { lexicalCount, semanticCount, fused } = fuseSemantic({ scan, semanticResults: semantic });
    expect(lexicalCount).toBe(1); // two line hits -> one chunk
    expect(semanticCount).toBe(1);
    expect(fused[0].id).toBe('a.js::alpha');
  });

  it('fuses lexical-only, semantic-only, and shared chunks', () => {
    const scan = { results: [lexicalHit('b.js', 1)] };
    const semantic = [semChunk('a.js::alpha', 'a.js', 1, 5)];
    const { fused } = fuseSemantic({ scan, semanticResults: semantic });
    const ids = fused.map((f) => f.id);
    expect(ids).toContain('a.js::alpha');
    expect(ids).toContain('/ws/b.js:1');
  });

  it('handles empty inputs gracefully', () => {
    expect(fuseSemantic().fused).toEqual([]);
    expect(fuseSemantic({ scan: null, semanticResults: [] }).fused).toEqual([]);
  });

  it('drops semantic candidates below the relevance floor', () => {
    const scan = { results: [] };
    const semantic = [
      semChunk('good', 'a.js', 1, 5, 'window', null, 0.6),
      semChunk('zero', 'b.js', 1, 5, 'window', null, 0),
      semChunk('weak', 'c.js', 1, 5, 'window', null, 0.01),
    ];
    const { semanticCount, fused } = fuseSemantic({ scan, semanticResults: semantic });
    expect(semanticCount).toBe(1);
    expect(fused.map((f) => f.id)).toEqual(['good']);
  });

  it('caps the semantic list so a diffuse result set cannot dominate', () => {
    const scan = { results: [] };
    const semantic = Array.from({ length: 20 }, (_, i) =>
      semChunk(`c${i}.js::1-5`, `c${i}.js`, 1, 5, 'window', null, 0.5 - i * 0.001)
    );
    const { semanticCount } = fuseSemantic({ scan, semanticResults: semantic, semanticLimit: 5 });
    expect(semanticCount).toBe(5);
  });

  it('keeps only results within the relative margin of the top score', () => {
    const scan = { results: [] };
    const semantic = [
      semChunk('top.js::1-5', 'top.js', 1, 5, 'window', null, 0.60),
      semChunk('near.js::1-5', 'near.js', 1, 5, 'window', null, 0.55), // >= 0.6*0.85
      semChunk('far.js::1-5', 'far.js', 1, 5, 'window', null, 0.30),   // < 0.6*0.85
    ];
    const { semanticCount, fused } = fuseSemantic({
      scan,
      semanticResults: semantic,
      relMargin: 0.85,
    });
    expect(semanticCount).toBe(2);
    expect(fused.map((f) => f.id).sort()).toEqual(['near.js::1-5', 'top.js::1-5']);
  });
});

describe('rankAndSelect semantic boost', () => {
  const item = (overrides) => ({
    id: 'x',
    kind: 'window',
    relPath: 'a.js',
    startLine: 1,
    endLine: 2,
    bytes: 100,
    body: 'x',
    imports: '',
    ...overrides,
  });

  it('boosts a semantically scored item above an identical unscored one', () => {
    const plain = item({ id: 'plain', semanticScore: 0 });
    const boosted = item({ id: 'boosted', semanticScore: 0.5 });
    const sel = rankAndSelect([plain, boosted], 32 * 1024);
    const byId = new Map(sel.all.map((i) => [i.id, i]));
    expect(byId.get('boosted').value).toBeGreaterThan(byId.get('plain').value);
    expect(byId.get('boosted').semanticBoost).toBeGreaterThan(1);
  });

  it('caps the boost so semantics never overwhelm lexical heuristics', () => {
    const sel = rankAndSelect([item({ id: 'x', semanticScore: 999 })], 32 * 1024);
    expect(sel.all[0].semanticBoost).toBeLessThanOrEqual(1.35);
  });

  it('leaves unscored items unboosted and preserves JSON-like output', () => {
    const sel = rankAndSelect([item({ id: 'x' })], 32 * 1024);
    expect(sel.all[0].semanticBoost).toBe(1);
    expect(typeof sel.bytes).toBe('number');
  });
});
