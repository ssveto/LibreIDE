import { describe, it, expect } from 'vitest';

import { fuseSearchResults } from '../../main/contextPack.js';

const semChunk = (id, relPath, startLine, endLine, kind = 'window', symbol = null, score = 0.5) => ({
  id,
  path: `/ws/${relPath}`,
  relPath,
  kind,
  symbol,
  startLine,
  endLine,
  text: 'chunk text',
  score,
});

const lexicalHit = (relPath, line, column = 7) => ({
  path: `/ws/${relPath}`,
  relPath,
  line,
  column,
  text: 'hit text',
  snippet: { startLine: line, endLine: line, heuristic: 'window', language: 'js', imports: '' },
});

describe('fuseSearchResults', () => {
  it('keeps a collapsed lexical hit line/column/text/snippet and tags it lexical', () => {
    const scan = { results: [lexicalHit('a.js', 3)], command: 'rg a' };
    const semantic = [semChunk('a.js::alpha', 'a.js', 1, 10)];
    const res = fuseSearchResults(scan, semantic);

    const hit = res.results.find((r) => r.path === '/ws/a.js');
    expect(hit).toMatchObject({ line: 3, column: 7, text: 'hit text', origin: 'lexical' });
    expect(hit.snippet).toEqual(scan.results[0].snippet);
    // Base scan fields are preserved for the panel.
    expect(res.command).toBe('rg a');
  });

  it('surfaces a semantic-only chunk with a synthesized snippet and provenance', () => {
    const scan = { results: [] };
    const semantic = [semChunk('b.js::beta', 'b.js', 2, 8, 'definition', 'beta', 0.6)];
    const res = fuseSearchResults(scan, semantic);

    const hit = res.results.find((r) => r.path === '/ws/b.js');
    expect(hit).toMatchObject({
      origin: 'semantic',
      line: 2,
      semanticSymbol: 'beta',
      semanticKind: 'definition',
    });
    expect(hit.snippet.startLine).toBe(2);
    expect(hit.snippet.endLine).toBe(8);
    expect(hit.semanticScore).toBeGreaterThan(0);
  });

  it('reports semantic candidate counts in the summary', () => {
    const scan = { results: [lexicalHit('a.js', 3)] };
    const semantic = [semChunk('a.js::alpha', 'a.js', 1, 10), semChunk('c.js::c', 'c.js', 1, 4)];
    const res = fuseSearchResults(scan, semantic);
    expect(res.semantic).toMatchObject({
      used: true,
      lexicalCandidates: 1,
      semanticCandidates: 2,
    });
    expect(res.semantic.fusedCandidates).toBeGreaterThan(0);
  });

  it('caps the fused list to the requested limit', () => {
    const scan = { results: [] };
    const semantic = [
      semChunk('a.js::a', 'a.js', 1, 5, 'window', null, 0.6),
      semChunk('b.js::b', 'b.js', 1, 5, 'window', null, 0.55),
      semChunk('c.js::c', 'c.js', 1, 5, 'window', null, 0.5),
    ];
    const res = fuseSearchResults(scan, semantic, { limit: 2 });
    expect(res.results).toHaveLength(2);
  });

  it('degrades to lexical hits when there are no semantic candidates', () => {
    const scan = { results: [lexicalHit('a.js', 3)] };
    const res = fuseSearchResults(scan, []);
    expect(res.results.map((r) => r.origin)).toEqual(['lexical']);
    expect(res.results[0].line).toBe(3);
  });
});
