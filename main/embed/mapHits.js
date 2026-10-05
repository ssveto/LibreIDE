'use strict';

// Maps line-level lexical hits (from ripgrep) onto chunk-level identities so
// they can be fused with semantic (chunk-level) results via RRF.
//
// rg often returns several hits inside one declaration. Those must collapse to
// a single candidate; the chunk keeps the best (earliest) hit's rank.

function keyOf(x) {
  if (!x) return null;
  return x.path || x.relPath || null;
}

/**
 * Build a lookup from path/relPath -> sorted chunk ranges. Both keys are
 * registered (when present) so callers can look up by whichever they have.
 */
function buildChunkIndex(chunks = []) {
  const index = new Map();
  for (const c of chunks) {
    if (!c || !c.id) continue;
    const range = {
      id: c.id,
      startLine: Number(c.startLine) || 1,
      endLine: Number(c.endLine) || Number(c.startLine) || 1,
    };
    for (const key of [c.path, c.relPath]) {
      if (!key) continue;
      let list = index.get(key);
      if (!list) { list = []; index.set(key, list); }
      list.push(range);
    }
  }
  for (const list of index.values()) {
    list.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
  }
  return index;
}

function chunkForLine(index, path, line) {
  const list = index.get(path);
  const n = Number(line);
  if (!list || !Number.isFinite(n)) return null;
  for (const r of list) {
    if (n >= r.startLine && n <= r.endLine) return r;
  }
  return null;
}

function chunkIdForLine(index, path, line) {
  const r = chunkForLine(index, path, line);
  return r ? r.id : null;
}

/**
 * Convert raw lexical hits into a ranked list of chunk candidates.
 *
 * @param {Array<{ path?: string, relPath?: string, line: number, text?: string }>} hits
 * @param {Map} index from buildChunkIndex
 * @returns {Array<object>} candidates with a 1-based `rank`, best first
 */
function rankLexicalHits(hits = [], index) {
  const best = new Map();
  const list = Array.isArray(hits) ? hits : [];

  list.forEach((hit, i) => {
    if (!hit) return;
    const key = keyOf(hit);
    const line = Number(hit.line);
    if (!key || !Number.isFinite(line)) return;

    const range = index ? chunkForLine(index, key, line) : null;
    const id = range ? range.id : `${key}:${line}`;
    const rank = i + 1;
    const existing = best.get(id);

    if (!existing) {
      best.set(id, {
        id,
        path: hit.path || null,
        relPath: hit.relPath || null,
        line,
        startLine: range ? range.startLine : line,
        endLine: range ? range.endLine : line,
        text: hit.text || '',
        // Keep the enclosing-declaration snippet computed by searchWorkspace.
        // Without it a hit that maps to no retrieved semantic chunk degrades to
        // a one-line window once fusion rebuilds its synthetic snippet.
        snippet: hit.snippet || null,
        hitCount: 1,
        rank,
      });
    } else {
      existing.hitCount += 1;
      if (rank < existing.rank) {
        existing.rank = rank;
        existing.line = line;
        existing.text = hit.text || existing.text;
      }
    }
  });

  return Array.from(best.values()).sort(
    (a, b) => a.rank - b.rank || String(a.id).localeCompare(String(b.id))
  );
}

module.exports = { keyOf, buildChunkIndex, chunkForLine, chunkIdForLine, rankLexicalHits };
