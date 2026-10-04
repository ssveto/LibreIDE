'use strict';

// Context-builder benchmark (retrieval quality).
//
// Runs a fixed query→expected-file suite through the real pack pipeline twice:
//   - lexical only  (ripgrep / JS fallback)
//   - hybrid        (lexical + local embeddings, fused via RRF)
//
// and reports recall@K / precision@K / MRR. Deterministic and offline: it uses
// the stub embedder, so it validates the *mechanism* and surfaces regressions,
// not the accuracy of a production sentence model.

const path = require('path');
const { buildContextPack } = require('../main/contextPack');

// K is the number of items (chunks) considered a "hit" window. Pack items are
// chunk-level, so we count an item as correct when its file matches a file we
// expected the query to retrieve.
const DEFAULT_K = 10;

function filesOf(pack, k = DEFAULT_K) {
  const included = (pack.items || []).filter((i) => i.included);
  return included.slice(0, k).map((i) => i.relPath);
}

function firstRelevantRank(pack, expected) {
  const list = (pack.items || []).filter((i) => i.included);
  for (let i = 0; i < list.length; i++) {
    if (expected.has(list[i].relPath)) return i + 1;
  }
  return 0;
}

function scoreOne(pack, expected, k) {
  const top = filesOf(pack, k);
  const hits = top.filter((f) => expected.has(f)).length;
  const recall = expected.size ? new Set(top.filter((f) => expected.has(f))).size / expected.size : 0;
  const precision = top.length ? hits / top.length : 0;
  const extra = top.filter((f) => !expected.has(f)).length;
  const rank = firstRelevantRank(pack, expected);
  return { hits, recall, precision, extra, mrr: rank ? 1 / rank : 0 };
}

/**
 * @param {{ cases: Array<{query:string, files:string[], semanticQuery?:string}>, buildPack: Function, k?: number }} opts
 *   `buildPack` receives a case and a `semantic` flag and must return a pack.
 */
function runSuite({ cases, buildPack, k = DEFAULT_K }) {
  const perCase = [];
  const agg = (semantic) => ({ recall: 0, precision: 0, mrr: 0, hits: 0, extra: 0, n: 0 });

  const totals = { lexical: agg(), hybrid: agg() };

  for (const c of cases) {
    const expected = new Set(c.files || []);
    const lex = scoreOne(buildPackResult(buildPack, c, false), expected, k);
    const hyb = scoreOne(buildPackResult(buildPack, c, true), expected, k);

    perCase.push({ query: c.query, lexical: lex, hybrid: hyb });

    for (const [key, s, t] of [['lexical', lex, totals.lexical], ['hybrid', hyb, totals.hybrid]]) {
      void key;
      t.recall += s.recall;
      t.precision += s.precision;
      t.mrr += s.mrr;
      t.hits += s.hits;
      t.extra += s.extra;
      t.n += 1;
    }
  }

  const finish = (t) => ({
    recall: t.n ? t.recall / t.n : 0,
    precision: t.n ? t.precision / t.n : 0,
    mrr: t.n ? t.mrr / t.n : 0,
    avgHits: t.n ? t.hits / t.n : 0,
    avgExtra: t.n ? t.extra / t.n : 0,
  });

  return {
    k,
    totals: { lexical: finish(totals.lexical), hybrid: finish(totals.hybrid) },
    perCase,
  };
}

// Supports an async buildPack via a tiny sync-unwrap cache. The CLI awaits a
// "prepared" result set; the pure harness stays synchronous for unit tests.
function buildPackResult(buildPack, c, semantic) {
  const res = buildPack(c, semantic);
  if (res && typeof res.then === 'function') {
    throw new Error('runSuite expects a prepared (synchronous) buildPack; use preparePack');
  }
  return res;
}

function fmtPct(n) {
  return `${(n * 100).toFixed(1)}%`;
}

function formatReport(report) {
  const lines = [];
  lines.push(`Benchmark: recall@${report.k} / precision@${report.k} (chunk-level, by file)`);
  lines.push('');
  lines.push('              recall   precision   MRR    extra');
  lines.push(
    `  lexical     ${fmtPct(report.totals.lexical.recall).padStart(6)}   ` +
    `${fmtPct(report.totals.lexical.precision).padStart(8)}   ${report.totals.lexical.mrr.toFixed(2)}   ` +
    `${report.totals.lexical.avgExtra.toFixed(2)}`
  );
  lines.push(
    `  hybrid      ${fmtPct(report.totals.hybrid.recall).padStart(6)}   ` +
    `${fmtPct(report.totals.hybrid.precision).padStart(8)}   ${report.totals.hybrid.mrr.toFixed(2)}   ` +
    `${report.totals.hybrid.avgExtra.toFixed(2)}`
  );
  lines.push('');
  lines.push('  extra = avg files included that were not expected (lower is cleaner)');
  lines.push('');
  lines.push('Per-query (lexical -> hybrid), file-based:');
  for (const r of report.perCase) {
    const mark = r.hybrid.recall > r.lexical.recall ? '+' : (r.hybrid.recall < r.lexical.recall ? '-' : '=');
    lines.push(
      `  [${mark}] ${r.query.padEnd(34)} ` +
      `l=${fmtPct(r.lexical.recall)} p=${fmtPct(r.lexical.precision)} | ` +
      `h=${fmtPct(r.hybrid.recall)} p=${fmtPct(r.hybrid.precision)}`
    );
  }
  return lines.join('\n');
}

module.exports = { runSuite, scoreOne, filesOf, formatReport, fmtPct, DEFAULT_K };
