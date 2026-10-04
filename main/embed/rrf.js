'use strict';

// Reciprocal Rank Fusion (RRF).
//
// Fuses one or more ranked lists into a single ranking. Fusing by *rank*
// (instead of raw score) lets us combine lexical hits and cosine-similarity
// hits, which live on different, incomparable scales:
//
//   score(d) = Σ_m 1 / (k + rank_m(d))
//
// A candidate missing from a list contributes no term (it is NOT treated as
// rank ∞). Ranking is 1-based; k (~60) smooths the pull of the top positions.

const DEFAULT_K = 60;

function normalizeLists(lists) {
  if (!Array.isArray(lists)) return [];
  return lists.map((l) => (Array.isArray(l) ? l : []));
}

/**
 * @param {Array<Array<{ id: string }>>} lists ranked best-first
 * @param {{ k?: number, weights?: number[], limit?: number }} [opts]
 * @returns {Array<object>} fused items (original fields + `score`), best first
 */
function reciprocalRankFusion(lists, opts = {}) {
  const { k = DEFAULT_K, weights = null, limit = 0 } = opts || {};
  const safeK = Number.isFinite(k) && k >= 0 ? k : DEFAULT_K;
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;

  const scores = new Map();
  const meta = new Map();

  normalizeLists(lists).forEach((list, li) => {
    const weight = Array.isArray(weights) && Number.isFinite(weights[li]) ? weights[li] : 1;
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const id = item && item.id;
      // Keep the best (first) rank when an id appears twice in one list.
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const rank = i + 1;
      scores.set(id, (scores.get(id) || 0) + weight / (safeK + rank));
      if (!meta.has(id)) meta.set(id, item);
    }
  });

  const fused = [];
  for (const [id, score] of scores) {
    fused.push({ ...meta.get(id), id, score });
  }
  fused.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
  return safeLimit > 0 ? fused.slice(0, safeLimit) : fused;
}

module.exports = { DEFAULT_K, reciprocalRankFusion };
