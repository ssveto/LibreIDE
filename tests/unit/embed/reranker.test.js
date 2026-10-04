import { describe, it, expect } from 'vitest';

import { makeLexicalReranker, tokenize, coverage, DEFAULT_ALPHA } from '../../../main/embed/reranker.js';
import { rankAndSelect } from '../../../main/contextPack.js';

describe('reranker: tokenize / coverage', () => {
  it('tokenizes on non-identifier characters', () => {
    expect(tokenize('Refresh, the SESSION-token')).toEqual(['refresh', 'the', 'session', 'token']);
    expect(tokenize(null)).toEqual([]);
  });

  it('computes query-term coverage', () => {
    expect(coverage(new Set(['session', 'token']), 'refresh session token')).toBe(1);
    expect(coverage(new Set(['session', 'missing']), 'session only')).toBe(0.5);
    expect(coverage(new Set(), 'anything')).toBe(0);
  });
});

describe('reranker: makeLexicalReranker', () => {
  it('lifts lexical matches above higher-cosine neighbours', () => {
    const rerank = makeLexicalReranker({ alpha: 0.5 });
    const base = [
      { id: 'a', relPath: 'src/session.js', symbol: 'guard', score: 0.58, text: 'stop a stale request' },
      { id: 'b', relPath: 'src/auth.js', symbol: 'renewAuth', score: 0.30, text: 'refresh the session token' },
    ];
    const out = rerank('refresh the session token', base);
    expect(out[0].id).toBe('b');
    expect(out[0].rerankScore).toBeGreaterThan(out[1].rerankScore);
  });

  it('alpha=1 preserves the semantic order', () => {
    const rerank = makeLexicalReranker({ alpha: 1 });
    const base = [
      { id: 'a', relPath: 'a.js', score: 0.9, text: '' },
      { id: 'b', relPath: 'b.js', score: 0.1, text: 'query words here' },
    ];
    expect(rerank('query words here', base)[0].id).toBe('a');
  });

  it('is deterministic with tie-breaking by id', () => {
    const rerank = makeLexicalReranker({ alpha: 0.5 });
    const base = [
      { id: 'z', relPath: 'x.js', score: 0.5, text: '' },
      { id: 'a', relPath: 'x.js', score: 0.5, text: '' },
    ];
    expect(rerank('nomatch', base).map((r) => r.id)).toEqual(['a', 'z']);
  });

  it('handles empty and null lists', () => {
    const rerank = makeLexicalReranker();
    expect(rerank('q', [])).toEqual([]);
    expect(rerank('q', null)).toBeNull();
  });

  it('exposes a default alpha', () => {
    expect(DEFAULT_ALPHA).toBe(0.5);
  });
});

describe('rankAndSelect: test-file penalty', () => {
  const item = (over) => ({
    id: over.id, kind: over.kind || 'window', relPath: over.relPath,
    startLine: 1, endLine: 2, body: 'x', imports: '', bytes: 100, ...over,
  });

  it('penalizes test paths so real source wins at equal value', () => {
    const sel = rankAndSelect([
      item({ id: 'src', relPath: 'main/contextPack.js' }),
      item({ id: 'test', relPath: 'tests/unit/contextPack.test.js' }),
    ], 32 * 1024);
    const byId = new Map(sel.all.map((i) => [i.id, i]));
    expect(byId.get('test').pathPenalty).toBeLessThan(1);
    expect(byId.get('src').pathPenalty).toBe(1);
    expect(byId.get('src').value).toBeGreaterThan(byId.get('test').value);
  });

  it('matches common test/spec locations', () => {
    const paths = ['tests/x.js', 'test/x.js', 'src/__tests__/x.js', 'a/b.test.js', 'a/b.spec.ts'];
    for (const relPath of paths) {
      const sel = rankAndSelect([item({ id: 'x', relPath })], 32 * 1024);
      expect(sel.all[0].pathPenalty).toBeLessThan(1);
    }
  });

  it('leaves ordinary source untouched', () => {
    const sel = rankAndSelect([item({ id: 'x', relPath: 'main/embed/rrf.js' })], 32 * 1024);
    expect(sel.all[0].pathPenalty).toBe(1);
  });
});
