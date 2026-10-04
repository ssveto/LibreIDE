import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadSuite, normalizeRel } from '../../bench/corpus.js';
import { makeLexicalReranker, tokenize, coverage } from '../../bench/rerank.js';
import { rankMetrics } from '../../bench/rerank-ab.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'));
const writeJson = (dir, name, obj) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, JSON.stringify(obj));
  return p;
};

describe('bench corpus loader', () => {
  it('normalizes relative paths', () => {
    expect(normalizeRel('./src/a.js')).toBe('src/a.js');
    expect(normalizeRel('src\\a.js')).toBe('src/a.js');
    expect(normalizeRel('/abs/x.js')).toBe('abs/x.js');
  });

  it('loads a JSON array of cases', () => {
    const dir = tmp();
    try {
      const q = writeJson(dir, 'q.json', [
        { query: 'a', files: ['./src/x.js'] },
        { query: 'b', files: ['src/y.js', 'src/z.js'] },
      ]);
      const suite = loadSuite({ corpusDir: dir, queriesFile: q });
      expect(suite.cases).toEqual([
        { query: 'a', files: ['src/x.js'] },
        { query: 'b', files: ['src/y.js', 'src/z.js'] },
      ]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('accepts a { cases: [...] } wrapper', () => {
    const dir = tmp();
    try {
      const q = writeJson(dir, 'q.json', { cases: [{ query: 'a', files: ['x.js'] }] });
      expect(loadSuite({ corpusDir: dir, queriesFile: q }).cases).toHaveLength(1);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('skips comment/metadata entries without a query', () => {
    const dir = tmp();
    try {
      const q = writeJson(dir, 'q.json', [
        { _comment: 'suite docs' },
        { query: 'real', files: ['x.js'] },
      ]);
      const suite = loadSuite({ corpusDir: dir, queriesFile: q });
      expect(suite.cases).toEqual([{ query: 'real', files: ['x.js'] }]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('rejects a file with only comment entries', () => {
    const dir = tmp();
    try {
      const q = writeJson(dir, 'q.json', [{ _comment: 'nothing usable' }]);
      expect(() => loadSuite({ corpusDir: dir, queriesFile: q })).toThrow(/no usable cases/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('rejects a missing corpus, missing queries, and malformed cases', () => {
    const dir = tmp();
    try {
      expect(() => loadSuite({ corpusDir: path.join(dir, 'nope'), queriesFile: 'x' }))
        .toThrow(/corpus directory not found/);
      expect(() => loadSuite({ corpusDir: dir, queriesFile: path.join(dir, 'nope.json') }))
        .toThrow(/queries file not found/);

      const bad = writeJson(dir, 'bad.json', [{ files: ['x.js'] }]);
      expect(() => loadSuite({ corpusDir: dir, queriesFile: bad })).toThrow(/missing a non-empty "query"/);

      const noFiles = writeJson(dir, 'nf.json', [{ query: 'q', files: [] }]);
      expect(() => loadSuite({ corpusDir: dir, queriesFile: noFiles })).toThrow(/no "files"/);

      const notJson = path.join(dir, 'junk.json');
      fs.writeFileSync(notJson, '{ not json');
      expect(() => loadSuite({ corpusDir: dir, queriesFile: notJson })).toThrow(/not valid JSON/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('bench reranker', () => {
  it('tokenizes and computes coverage', () => {
    expect(tokenize('Refresh, the SESSION-token')).toEqual(['refresh', 'the', 'session', 'token']);
    expect(coverage(new Set(['session', 'token']), 'refresh session token')).toBe(1);
    expect(coverage(new Set(['session', 'missing']), 'session only')).toBe(0.5);
    expect(coverage(new Set(), 'anything')).toBe(0);
  });

  it('lifts candidates with lexical overlap above higher-cosine ones', () => {
    const rerank = makeLexicalReranker({ alpha: 0.5 });
    const base = [
      { relPath: 'src/session.js', symbol: 'guard', score: 0.58, text: 'stop a stale request' },
      { relPath: 'src/auth.js', symbol: 'renewAuth', score: 0.30, text: 'refresh the session token' },
    ];
    const out = rerank('refresh the session token', base);
    expect(out[0].relPath).toBe('src/auth.js');
    expect(out[0].rerankScore).toBeGreaterThan(out[1].rerankScore);
  });

  it('alpha=1 disables reranking (semantic order preserved)', () => {
    const rerank = makeLexicalReranker({ alpha: 1 });
    const base = [
      { relPath: 'a.js', symbol: null, score: 0.9, text: '' },
      { relPath: 'b.js', symbol: null, score: 0.1, text: 'query words here' },
    ];
    expect(rerank('query words here', base)[0].relPath).toBe('a.js');
  });

  it('handles empty result lists', () => {
    expect(makeLexicalReranker()('q', [])).toEqual([]);
    expect(makeLexicalReranker()('q', null)).toBeNull();
  });
});

describe('bench rankMetrics', () => {
  it('dedupes by file and measures recall + MRR', () => {
    const list = [
      { relPath: 'x.js' }, { relPath: 'x.js' }, { relPath: 'a.js' }, { relPath: 'b.js' },
    ];
    const m = rankMetrics(list, new Set(['a.js']), 10);
    expect(m.files).toEqual(['x.js', 'a.js', 'b.js']);
    expect(m.recall).toBe(1);
    expect(m.mrr).toBeCloseTo(1 / 2, 5);
  });

  it('handles no matches and empty input', () => {
    expect(rankMetrics([{ relPath: 'x.js' }], new Set(['a.js']), 10).mrr).toBe(0);
    expect(rankMetrics([], new Set(['a.js']), 10).recall).toBe(0);
  });

  it('respects K for recall but not MRR', () => {
    const list = [{ relPath: 'z.js' }, { relPath: 'a.js' }];
    expect(rankMetrics(list, new Set(['a.js']), 1).recall).toBe(0);
    expect(rankMetrics(list, new Set(['a.js']), 1).mrr).toBeCloseTo(1 / 2, 5);
  });
});
