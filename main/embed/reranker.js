'use strict';

// Lightweight, dependency-free lexical reranker.
//
// Blends the semantic (cosine) score with a cheap lexical signal computed from
// the query and each candidate's chunk text / symbol / path. Reranking happens
// BEFORE fusion: it reorders the semantic candidate list so that exact
// identifier and keyword matches rise above merely similar neighbours, which
// improves the rank at which the right file is retrieved.
//
// Used by both the app (`main.js`) and the benchmark (`bench/rerank*.js`).

function tokenize(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .split(/[^a-z0-9_$]+/)
    .filter(Boolean);
}

// Fraction of query terms that appear in the candidate's haystack (path +
// symbol + optional text). Uses a set so repeated terms don't double-count.
function coverage(queryTerms, haystack) {
  if (queryTerms.size === 0) return 0;
  const hay = new Set(tokenize(haystack));
  let hit = 0;
  for (const t of queryTerms) if (hay.has(t)) hit += 1;
  return hit / queryTerms.size;
}

const DEFAULT_ALPHA = 0.5; // weight of the semantic score; 1 - alpha goes to coverage

/**
 * @param {{ alpha?: number }} [opts] alpha = weight of the semantic score.
 *   alpha=1 disables reranking (returns the input order).
 * @returns {(query: string, results: Array<object>) => Array<object>}
 */
function makeLexicalReranker({ alpha = DEFAULT_ALPHA } = {}) {
  return function rerank(query, results) {
    if (!Array.isArray(results) || results.length === 0) return results;
    const qTerms = new Set(tokenize(query));
    const maxSem = Math.max(...results.map((r) => Number(r.score) || 0), 1e-9);

    return results
      .map((r) => {
        const sem = (Number(r.score) || 0) / maxSem; // normalize to 0..1
        const hay = `${r.relPath || ''} ${r.symbol || ''} ${r.text || ''}`;
        const lex = coverage(qTerms, hay);
        return { ...r, rerankScore: alpha * sem + (1 - alpha) * lex, lex };
      })
      .sort((a, b) =>
        b.rerankScore - a.rerankScore ||
        (Number(b.score) || 0) - (Number(a.score) || 0) ||
        String(a.id).localeCompare(String(b.id))
      );
  };
}

module.exports = { makeLexicalReranker, tokenize, coverage, DEFAULT_ALPHA };
