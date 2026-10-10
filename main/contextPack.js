'use strict';

const fs = require('fs');
const path = require('path');
const { searchWorkspace } = require('./search');
const { extractSnippet } = require('./snippet');
const {
  SIMPLE_IDENT_RE,
  declaredName,
  looksLikeDefinition,
  firstDeclaredName,
  getFileSymbols,
} = require('./symbols');
const {
  importBindings,
  isRelativeSpecifier,
  resolveImport,
  findDeclarationLine,
} = require('./importResolver');
const { reciprocalRankFusion } = require('./embed/rrf');
const { rankLexicalHits, buildChunkIndex } = require('./embed/mapHits');

const DEFAULT_BUDGET_BYTES = 32 * 1024;
const MIN_BUDGET_BYTES = 4 * 1024;
const MAX_BUDGET_BYTES = 512 * 1024;

// Never read more than this for snippet materialization.
const { MAX_FILE_BYTES, looksBinary } = require('./filePolicy');
// A merged cluster is split once it would exceed this many lines, so a file
// with dense hits does not collapse into a whole-file paste.
const MAX_MERGED_LINES = 600;
const MAX_ITEMS = 60;
// Cap reference expansion so a common identifier does not fan out into a
// disproportionate number of rg invocations.
const MAX_REFERENCE_SYMBOLS = 6;

const BYTES_PER_TOKEN = 3.5;
const RESERVE_FRACTION = 0.25;
const WORD_MATCH_BOOST = 1.2;
const CENTRALITY_WEIGHT = 0.1;

const { tuningNumber } = require('./embed/tuning');

// A semantic RRF score is compared against a fixed reference so a strong
// meaning-based match can nudge an item's value up to (at most) this factor.
const MAX_SEMANTIC_BOOST = tuningNumber('LIBREIDE_SEMANTIC_BOOST', 'maxSemanticBoost', 1.35, { min: 1, max: 5 });
const RRF_REFERENCE = tuningNumber('LIBREIDE_RRF_REFERENCE', 'rrfReference', 1 / 30, { min: 0, max: 1 });

// Ranking weights per item kind. The query's own definition first, then the
// enclosing declaration, then call sites, then imported symbols, then a bare
// context window (fallback snippet).
const BASE_WEIGHT = {
  definition: 1.0,
  declaration: 0.8,
  reference: 0.5,
  import: 0.3,
  window: 0.5,
};
const KIND_RANK = { definition: 0, declaration: 1, reference: 2, import: 3, window: 4 };

// ---------------------------------------------------------------------------
// Budget helpers
// ---------------------------------------------------------------------------

function normalizeBudget(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_BUDGET_BYTES;
  return Math.max(MIN_BUDGET_BYTES, Math.min(MAX_BUDGET_BYTES, Math.round(n)));
}

function estimateTokens(bytes) {
  const b = Number(bytes) || 0;
  return Math.ceil(b / BYTES_PER_TOKEN);
}

// ---------------------------------------------------------------------------
// File cache (content + mtime, shared across expansion passes)
// ---------------------------------------------------------------------------

async function readFileCached(p, cache) {
  if (cache && cache.has(p)) return cache.get(p);
  let val = null;
  try {
    const stat = await fs.promises.stat(p);
    if (stat.isFile() && stat.size <= MAX_FILE_BYTES) {
      const buf = await fs.promises.readFile(p);
      if (!looksBinary(buf)) {
        val = {
          content: buf.toString('utf-8'),
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        };
      }
    }
  } catch {
    val = null;
  }
  if (cache) cache.set(p, val);
  return val;
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

function classifyHit(hit, query, origin) {
  const src = origin || (hit && hit.origin) || 'seed';
  if (src === 'import') return 'import';
  if (looksLikeDefinition((hit && hit.text) || '', query)) return 'definition';
  if (src === 'reference') return 'reference';
  const h = hit && hit.snippet && hit.snippet.heuristic;
  if (h === 'brace' || h === 'indent' || h === 'clamped') return 'declaration';
  return 'window';
}

// A semantic hit is a chunk that matched by meaning rather than literal text.
// Keep the `kind` it reports, but let a synthetic (line) hit fall back to window.
function classifySemanticHit(hit) {
  const k = hit && hit.kind;
  if (k === 'definition' || k === 'declaration' || k === 'window' || k === 'import') return k;
  return 'window';
}

function snippetForFused(f) {
  const sn = f && f.snippet;
  const startLine = Number(sn && sn.startLine);
  if (Number.isFinite(startLine) && startLine > 0) {
    const endLine = Number(sn.endLine);
    return {
      startLine,
      endLine: Number.isFinite(endLine) && endLine >= startLine ? endLine : startLine,
      heuristic: sn.heuristic || 'semantic',
      language: sn.language || 'text',
      imports: typeof sn.imports === 'string' ? sn.imports : '',
    };
  }
  return {
    startLine: f.startLine,
    endLine: f.endLine || f.startLine,
    heuristic: 'semantic',
    language: 'text',
    imports: '',
  };
}

function semanticHitsFromFused(fused) {
  return (Array.isArray(fused) ? fused : [])
    .filter((f) => f && typeof f.startLine === 'number')
    .map((f) => ({
      id: f.id,
      path: f.path || null,
      relPath: f.relPath || null,
      line: f.startLine,
      text: f.text || '',
      origin: 'semantic',
      semanticKind: f.kind || null,
      semanticSymbol: f.symbol || null,
      semanticScore: f.score || 0,
      // A fused entry carries either the original lexical snippet (a hit
      // collapsed onto a chunk) or just a chunk range (a genuine semantic hit).
      // Prefer the real enclosing-declaration snippet so fusion does not discard
      // the context the lexical path already resolved.
      snippet: snippetForFused(f),
    }));
}

// Line-level lexical hits can fall outside every ctags/heuristic chunk (e.g.
// ctags is unavailable). Synthesize a small window around each such line so it
// is not dropped from a semantic-enabled pack.
function lexicalGapHits(fused, scanHits) {
  const covered = new Set(
    (Array.isArray(fused) ? fused : []).map((f) => f && f.id).filter(Boolean)
  );
  const out = [];
  for (const h of Array.isArray(scanHits) ? scanHits : []) {
    const key = h.path || h.relPath;
    const line = Number(h.line);
    if (!key || !Number.isFinite(line)) continue;
    if (covered.has(`${key}:${line}`)) continue;
    // searchWorkspace already computed the enclosing-declaration snippet; keep
    // it rather than collapsing the hit to a single line. Only synthesize a
    // one-line window when no usable snippet is available.
    const sn = h.snippet;
    const snStart = Number(sn && sn.startLine);
    const snippet = Number.isFinite(snStart) && snStart > 0
      ? sn
      : {
          startLine: line,
          endLine: line,
          heuristic: 'semantic-gap',
          language: 'text',
          imports: '',
        };
    out.push({
      ...h,
      origin: 'semantic-gap',
      snippet,
    });
  }
  return out;
}

// Fuse the lexical and semantic ranked lists. Semantic results are already
// chunk-level; lexical line hits are first collapsed onto their enclosing
// chunk so both lists share a document key.
//
// A relevance floor keeps weakly-matched chunks out. Real sentence models
// compress cosine scores into a narrow band, so an absolute threshold alone
// cannot separate signal from noise; we also keep only results within a margin
// of the best score. Without this, a diffuse semantic result set floods the
// pack with the whole corpus and dilutes precision on queries lexical search
// already handled.
//
// Defaults were tuned with `bench:tune` on the repo's own sources with
// bge-small-en-v1.5 (see bench/README.md). They are model-dependent; override
// with the env vars below.
const MIN_SEMANTIC_SCORE = tuningNumber('LIBREIDE_SEMANTIC_MIN', 'minSemanticScore', 0.35);   // absolute: drop near-orthogonal matches
const SEMANTIC_REL_MARGIN = tuningNumber('LIBREIDE_SEMANTIC_MARGIN', 'semanticRelMargin', 0.90);  // relative: keep scores >= top * margin

// Relative importance of each retrieval list in the fusion. Lexical hits are
// exact-text evidence and are trusted more; a real sentence model's cosine
// scores are noisy enough that an exact identifier match must not be buried by
// semantically-similar neighbours. Semantic-only results still surface (they are
// the only signal when lexical finds nothing), but they cannot override a
// strong lexical hit.
const LEXICAL_WEIGHT = tuningNumber('LIBREIDE_LEXICAL_WEIGHT', 'lexicalWeight', 0.7);
const SEMANTIC_WEIGHT = tuningNumber('LIBREIDE_SEMANTIC_WEIGHT', 'semanticWeight', 0.3);

// Order the semantic list for fusion.
//
// When an upstream lexical reranker ran (main.js querySemantic), every candidate
// carries a blended `rerankScore` that lifts exact identifier/keyword matches
// over merely-similar neighbours. Prefer that order so reranking actually
// affects the fused ranking. `rerankScore` and cosine `score` live on different
// scales, so only use `rerankScore` when *all* candidates have one; otherwise
// fall back to cosine (the pre-rerank behaviour) rather than mixing scales.
function orderSemantic(candidates = []) {
  const allReranked = candidates.length > 0 &&
    candidates.every((r) => Number.isFinite(Number(r.rerankScore)));
  const key = (r) => (allReranked ? Number(r.rerankScore) : (Number(r.score) || 0));
  return candidates.slice().sort(
    (a, b) =>
      key(b) - key(a) ||
      (Number(b.score) || 0) - (Number(a.score) || 0) ||
      String(a.id).localeCompare(String(b.id))
  );
}

function fuseSemantic({
  scan = null,
  semanticResults = [],
  semanticLimit = 40,
  fusedLimit = semanticLimit,
  minScore = MIN_SEMANTIC_SCORE,
  relMargin = SEMANTIC_REL_MARGIN,
  lexicalWeight = LEXICAL_WEIGHT,
  semanticWeight = SEMANTIC_WEIGHT,
} = {}) {
  // Drop non-positive / below-floor neighbours; cosine on normalized vectors
  // is in [-1, 1], and 0 is "orthogonal / unrelated".
  let candidates = (Array.isArray(semanticResults) ? semanticResults : [])
    .filter((r) => r && r.id && (Number(r.score) || 0) > minScore)
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));

  // Relative gate: only keep results reasonably close to the best match. This
  // adapts to the model's score range instead of assuming a fixed scale.
  if (candidates.length) {
    const top = Number(candidates[0].score) || 0;
    candidates = candidates.filter((r) => (Number(r.score) || 0) >= top * relMargin);
  }
  // Cap the semantic list so a diffuse result set can't dominate fusion.
  const semanticChunks = candidates.slice(0, semanticLimit);

  // Lexical line hits collapse onto their enclosing semantic chunk so both
  // ranked lists share a document key.
  const lexical = rankLexicalHits(
    (scan && scan.results) || [],
    buildChunkIndex(semanticChunks)
  );
  const semantic = orderSemantic(semanticChunks).map((r) => ({ ...r, line: r.startLine }));

  const fused = reciprocalRankFusion([lexical, semantic], {
    limit: fusedLimit,
    weights: [lexicalWeight, semanticWeight],
  });
  return {
    lexicalCount: lexical.length,
    semanticCount: semantic.length,
    lexical,
    semantic,
    fused,
    fusedIds: new Set(fused.map((f) => f.id)),
  };
}

/**
 * Fuse a lexical `searchWorkspace` scan with semantic chunk candidates into the
 * search panel's per-hit result shape (`{ path, relPath, line, column, text,
 * snippet }`).
 *
 * The budgeted context pack uses `assemblePack`; the search panel needs the raw
 * fused list instead, so this reuses `fuseSemantic` and re-attaches provenance:
 * a fused candidate that a lexical hit collapsed onto keeps that hit's original
 * line/column/snippet, while a semantic-only chunk gets a synthesized
 * enclosing-declaration snippet and is tagged `origin: 'semantic'`.
 */
function fuseSearchResults(scan, semanticResults, opts = {}) {
  const base = scan && typeof scan === 'object' ? scan : {};
  const { limit = 0, ...fusionOpts } = opts || {};
  const fusion = fuseSemantic({ scan, semanticResults, fusedLimit: limit, ...fusionOpts });

  // Recover the original rg line/column/text for lexical candidates (rankLexicalHits
  // collapses hits to chunk level and drops the column).
  const rawByLine = new Map();
  for (const h of Array.isArray(base.results) ? base.results : []) {
    if (h && h.path) rawByLine.set(`${h.path}\0${h.line}`, h);
  }

  const lexicalById = new Map(fusion.lexical.map((l) => [l.id, l]));
  let results = [];
  for (const f of fusion.fused) {
    const lex = lexicalById.get(f.id);
    if (lex) {
      const raw = rawByLine.get(`${lex.path}\0${lex.line}`);
      results.push({
        path: lex.path,
        relPath: lex.relPath,
        line: lex.line,
        column: (raw && raw.column) || 1,
        text: (raw && raw.text) || lex.text,
        snippet: lex.snippet,
        origin: 'lexical',
        hitCount: lex.hitCount,
      });
      continue;
    }
    const startLine = Number(f.startLine);
    if (!Number.isFinite(startLine)) continue;
    results.push({
      path: f.path || null,
      relPath: f.relPath || null,
      line: startLine,
      column: 1,
      text: f.text || '',
      snippet: snippetForFused(f),
      origin: 'semantic',
      semanticKind: f.kind || null,
      semanticSymbol: f.symbol || null,
      semanticScore: f.score || 0,
    });
  }

  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  if (cap > 0) results = results.slice(0, cap);

  return {
    ...base,
    results,
    semantic: {
      used: true,
      lexicalCandidates: fusion.lexicalCount,
      semanticCandidates: fusion.semanticCount,
      fusedCandidates: fusion.fused.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Range merging (interval sweep)
// ---------------------------------------------------------------------------

function newCluster(p, relPath, entry) {
  return {
    path: p,
    relPath,
    startLine: entry.startLine,
    endLine: entry.endLine,
    entries: [entry],
  };
}

/**
 * Group hits by file and sweep-merge overlapping / enclosing snippet ranges.
 * Adjacent-but-disjoint ranges stay separate. A merged cluster is split when it
 * would exceed MAX_MERGED_LINES.
 */
function mergeRanges(hits) {
  const byPath = new Map();
  for (const hit of hits || []) {
    if (!hit || !hit.path) continue;
    const sn = hit.snippet || {};
    const line = hit.line || 1;
    const start = Math.min(sn.startLine || line, sn.endLine || line);
    const end = Math.max(sn.startLine || line, sn.endLine || line);
    if (!byPath.has(hit.path)) byPath.set(hit.path, []);
    byPath.get(hit.path).push({ hit, startLine: start, endLine: end });
  }

  const out = [];
  for (const [p, list] of byPath) {
    const withRel = list.find((e) => e.hit.relPath);
    const relPath = (withRel && withRel.hit.relPath) || p;
    list.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);

    let cluster = null;
    const flush = () => {
      if (cluster) out.push(cluster);
      cluster = null;
    };

    for (const e of list) {
      if (!cluster) {
        cluster = newCluster(p, relPath, e);
        continue;
      }
      const mergedEnd = Math.max(cluster.endLine, e.endLine);
      const mergedLen = mergedEnd - cluster.startLine + 1;
      if (e.startLine <= cluster.endLine && mergedLen <= MAX_MERGED_LINES) {
        cluster.endLine = mergedEnd;
        cluster.entries.push(e);
      } else {
        flush();
        cluster = newCluster(p, relPath, e);
      }
    }
    flush();
  }
  return out;
}

// ---------------------------------------------------------------------------
// Item materialization
// ---------------------------------------------------------------------------

function hasWordMatch(text, query) {
  if (!query || !SIMPLE_IDENT_RE.test(query)) return false;
  return new RegExp(`\\b${query}\\b`).test(text);
}

function makeId(relPath, symbol, startLine, endLine) {
  return symbol
    ? `${relPath}:${symbol}`
    : `${relPath}:${startLine}-${endLine}`;
}

async function buildItems(clusters, query, cache) {
  const items = [];
  for (const c of clusters) {
    let kind = 'window';
    let imports = '';
    let lang = 'text';
    let importSymbol = null;

    for (const e of c.entries) {
      const k = e.hit && e.hit.origin === 'semantic'
        ? classifySemanticHit({ kind: e.hit.semanticKind })
        : classifyHit(e.hit, query);
      if (KIND_RANK[k] < KIND_RANK[kind]) kind = k;
      const sn = e.hit.snippet;
      if (sn) {
        if (!imports && sn.imports) imports = sn.imports;
        if (lang === 'text' && sn.language && sn.language !== 'text') lang = sn.language;
      }
      if (e.hit.importSymbol) importSymbol = e.hit.importSymbol;
    }

    const file = await readFileCached(c.path, cache);
    let body;
    let mtimeMs = null;
    let size = null;
    if (file && file.content != null) {
      const lines = file.content.split(/\r?\n/);
      const start = Math.max(0, c.startLine - 1);
      const end = Math.min(lines.length, c.endLine);
      body = lines.slice(start, end).join('\n');
      mtimeMs = file.mtimeMs;
      size = file.size;
    } else {
      body = c.entries.map((e) => e.hit.text || '').filter(Boolean).join('\n');
    }

    // ctags tier: refine the definition verdict and the stable symbol name.
    let ctagsSymbol = null;
    const symbols = getFileSymbols(c.path, mtimeMs);
    if (symbols.length) {
      let best = null;
      for (const s of symbols) {
        if (s.line >= c.startLine && s.line <= c.endLine) {
          if (!best || s.line < best.line) best = s;
        }
      }
      if (best) ctagsSymbol = best.name;
      if (query && symbols.some(
        (s) => s.name === query && s.line >= c.startLine && s.line <= c.endLine
      )) {
        kind = 'definition';
      }
    }

    // Fused semantic chunk: prefer its own symbol name when present.
    let semanticSymbol = null;
    for (const e of c.entries) {
      if (e.hit && e.hit.origin === 'semantic' && e.hit.semanticSymbol) {
        semanticSymbol = e.hit.semanticSymbol;
        break;
      }
    }

    let symbol = null;
    if (kind === 'import') symbol = importSymbol;
    else if (kind === 'definition') symbol = query;
    else if (semanticSymbol) symbol = semanticSymbol;
    else if (ctagsSymbol) symbol = ctagsSymbol;
    else symbol = firstDeclaredName(body);

    items.push({
      id: makeId(c.relPath, symbol, c.startLine, c.endLine),
      kind,
      symbol,
      path: c.path,
      relPath: c.relPath,
      startLine: c.startLine,
      endLine: c.endLine,
      lang,
      imports,
      body,
      bytes: Buffer.byteLength(body, 'utf8') + Buffer.byteLength(imports, 'utf8'),
      wordMatch: hasWordMatch(body, query),
      hitCount: c.entries.length,
      mtimeMs,
      size,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Expansion: references + relative import closure
// ---------------------------------------------------------------------------

async function collectReferenceHits(seedItems, { roots, files, disabledPaths, query }) {
  const symbols = [];
  const push = (s) => {
    if (s && SIMPLE_IDENT_RE.test(s) && !symbols.includes(s)) symbols.push(s);
  };
  push(query);
  for (const it of seedItems) {
    if (it.kind === 'definition') push(it.symbol);
  }

  const extra = [];
  const refCounts = new Map();
  for (const sym of symbols.slice(0, MAX_REFERENCE_SYMBOLS)) {
    const res = await searchWorkspace({
      opts: { query: sym, caseSensitive: true, regex: false, wholeWord: true },
      roots,
      files,
      disabledPaths,
    });
    const hits = (res && res.results) || [];
    for (const h of hits) {
      extra.push({ ...h, origin: 'reference', refSymbol: sym });
    }
    refCounts.set(sym, hits.length);
  }
  return { extra, refCounts };
}

async function collectImportHits(items, { roots, files, cache }) {
  if (!roots || roots.length === 0) return [];
  const records = Array.isArray(files) ? files : [];
  const fileSet = new Set(records.map((f) => path.resolve(f.path)));
  const relByAbs = new Map(records.map((f) => [path.resolve(f.path), f.relPath]));

  const seen = new Set();
  const extra = [];

  for (const it of items) {
    if (!it.imports || !it.path) continue;
    for (const line of it.imports.split(/\r?\n/)) {
      const binding = importBindings(line);
      if (!binding || !isRelativeSpecifier(binding.spec) || binding.names.length === 0) {
        continue;
      }
      const target = resolveImport(binding.spec, it.path, roots, fileSet);
      if (!target) continue;

      const key = `${target}\0${binding.names.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const file = await readFileCached(target, cache);
      if (!file || file.content == null) continue;

      for (const name of binding.names) {
        const decl = findDeclarationLine(file.content, name);
        if (!decl) continue;
        const snippet = extractSnippet(file.content, decl.line, path.extname(target));
        extra.push({
          path: target,
          relPath: relByAbs.get(path.resolve(target)) || path.basename(target),
          line: decl.line,
          text: decl.text,
          origin: 'import',
          importSymbol: name,
          snippet,
        });
      }
    }
  }
  return extra;
}

function applyCentrality(items, refCounts) {
  if (!refCounts || refCounts.size === 0) return;
  for (const it of items) {
    const n = refCounts.get(it.symbol);
    if (n != null) {
      it.refCount = n;
      it.centrality = 1 + CENTRALITY_WEIGHT * Math.log2(1 + n);
    }
  }
}

// ---------------------------------------------------------------------------
// Ranking + budget selection
// ---------------------------------------------------------------------------

// Files that are rarely the intended edit target get a small value penalty so
// they do not crowd out real source. Tests match identifiers more often than the
// implementation they exercise, so they dominate raw lexical ranking.
const TEST_PATH_RE = /(^|\/)(tests?|__tests__|__mocks__|spec|specs)(\/|$)|\.(test|spec)\.[a-z]+$/i;
const TEST_PATH_PENALTY = 0.55;

/**
 * Two-tier selection: definitions reserve the first slice of the budget (with
 * the single smallest definition always allowed up to the full budget), then
 * the remaining items compete by value density (value per byte).
 */
function rankAndSelect(items, budgetBytes) {
  const B = normalizeBudget(budgetBytes);
  const reserve = Math.max(1, Math.ceil(B * RESERVE_FRACTION));

  const enriched = (items || []).map((it) => {
    // Semantic fusion score (when present) moderately boosts an item's value so
    // meaning-based matches survive budget competition without overwhelming the
    // lexical heuristics.
    const sem = Number(it.semanticScore) || 0;
    const semanticBoost = sem > 0
      ? Math.min(MAX_SEMANTIC_BOOST, 1 + (sem / RRF_REFERENCE) * (MAX_SEMANTIC_BOOST - 1))
      : 1;
    const pathPenalty = TEST_PATH_RE.test(String(it.relPath || '')) ? TEST_PATH_PENALTY : 1;
    const value =
      (BASE_WEIGHT[it.kind] || 0.3) *
      (it.wordMatch ? WORD_MATCH_BOOST : 1.0) *
      (it.centrality || 1) *
      semanticBoost *
      pathPenalty;
    const sizeFactor = it.bytes >= B ? 0 : 1 - it.bytes / B;
    return {
      ...it,
      semanticBoost,
      pathPenalty,
      value,
      score: value * sizeFactor,
      density: value / Math.max(1, it.bytes),
    };
  });

  const selected = [];
  const taken = new Set();
  let used = 0;

  const defs = enriched
    .filter((i) => i.kind === 'definition')
    .sort((a, b) => a.bytes - b.bytes || b.value - a.value);

  for (let i = 0; i < defs.length; i++) {
    if (selected.length >= MAX_ITEMS) break;
    const d = defs[i];
    // The first (smallest) definition may use the whole budget; later
    // definitions are capped at the reserve so call sites still get room.
    const cap = i === 0 ? B : Math.min(reserve, B);
    if (used + d.bytes > cap) break;
    selected.push(d);
    taken.add(d.id);
    used += d.bytes;
  }

  const rest = enriched
    .filter((i) => !taken.has(i.id))
    .sort((a, b) => b.density - a.density || a.bytes - b.bytes || a.id.localeCompare(b.id));

  for (const it of rest) {
    if (selected.length >= MAX_ITEMS) break;
    if (used + it.bytes > B) continue;
    selected.push(it);
    taken.add(it.id);
    used += it.bytes;
  }

  // Keep the selection in value order; formatting groups by file. (Ordering
  // for the prompt happens in orderForPrompt during assembly.)
  return {
    items: selected,
    all: enriched,
    bytes: used,
    budget: B,
    truncated: selected.length < enriched.length,
  };
}

// ---------------------------------------------------------------------------
// Ordering + de-noise (Stage 3, free wins)
// ---------------------------------------------------------------------------

// A "boilerplate" chunk is mostly license header, banners, or generated code —
// low signal for an edit. Kept when nothing else fills the budget, but ordered
// last so it does not crowd out real declarations.
const BOILERPLATE_RE =
  /(?:copyright|\(c\)|licensed under|all rights reserved|do not edit|auto-?generated|@generated|this file was generated)/i;

const BOILERPLATE_LINE_RATIO = 0.5;

function isBoilerplate(body) {
  const text = String(body || '');
  if (!text.trim()) return true;
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) return true;
  const marker = lines.filter((l) => BOILERPLATE_RE.test(l)).length;
  return marker / lines.length >= BOILERPLATE_LINE_RATIO;
}

// Order items for the prompt: highest-value material first (where models attend
// best), grouped so a file's snippets stay contiguous, with boilerplate last.
// Pure and stable — ties fall back to path then line.
function orderForPrompt(items) {
  const list = (items || []).map((it, idx) => ({
    it,
    idx,
    boiler: isBoilerplate(it.body) ? 1 : 0,
  }));

  list.sort((a, b) => {
    if (a.boiler !== b.boiler) return a.boiler - b.boiler;
    const va = a.it.value != null ? a.it.value : (a.it.score != null ? a.it.score : 0);
    const vb = b.it.value != null ? b.it.value : (b.it.score != null ? b.it.score : 0);
    if (vb !== va) return vb - va;
    const pa = String(a.it.relPath || '');
    const pb = String(b.it.relPath || '');
    if (pa !== pb) return pa.localeCompare(pb);
    if ((a.it.startLine || 0) !== (b.it.startLine || 0)) {
      return (a.it.startLine || 0) - (b.it.startLine || 0);
    }
    return a.idx - b.idx;
  });

  return list.map((x) => x.it);
}

// Collapse byte-identical snippets (same body) so duplicated code does not
// consume budget twice. Keeps the first occurrence in the given order.
function dedupeItems(items) {
  const seen = new Set();
  const out = [];
  for (const it of items || []) {
    const body = String((it && it.body) || '');
    if (!body.trim()) continue;
    const key = body.replace(/\s+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function fence(lang) {
  return '```' + (lang && lang !== 'text' ? lang : '');
}

const KIND_SUFFIX = {
  definition: ' · definition',
  reference: ' · call site',
  import: ' · import',
  window: ' · context',
  declaration: '',
};

function formatPack(items, query) {
  if (!items || items.length === 0) return '';
  const out = [];

  out.push(`## Context for: ${query}`);
  out.push('');

  // Group by file while preserving the incoming (value-ordered) sequence of
  // files, so the first file shown is the most relevant one.
  const byFile = new Map();
  for (const it of items) {
    if (!byFile.has(it.relPath)) byFile.set(it.relPath, []);
    byFile.get(it.relPath).push(it);
  }
  const order = Array.from(byFile.keys());

  out.push(`**Files (${order.length}):** ${order.map((f) => '`' + f + '`').join(', ')}`);
  out.push('');

  const importsEmitted = new Set();

  for (const relPath of order) {
    out.push(`### \`${relPath}\``);
    out.push('');

    for (const it of byFile.get(relPath)) {
      if (it.imports && it.imports.trim() && !importsEmitted.has(it.relPath)) {
        importsEmitted.add(it.relPath);
        out.push('**Imports**');
        out.push(fence(it.lang));
        out.push(it.imports.replace(/\s+$/, ''));
        out.push('```');
        out.push('');
      }

      const range = it.startLine === it.endLine
        ? `L${it.startLine}`
        : `L${it.startLine}–L${it.endLine}`;
      const suffix = KIND_SUFFIX[it.kind] || '';
      out.push(`**${range}${suffix}**`);
      out.push(fence(it.lang));
      out.push(String(it.body).replace(/\s+$/, ''));
      out.push('```');
      out.push('');
    }
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ---------------------------------------------------------------------------
// Staleness
// ---------------------------------------------------------------------------

/**
 * Re-stat the files backing `items` and report items whose file changed (or
 * disappeared) since the pack was built. `items` need only `{ id, path, mtimeMs }`.
 */
async function findStaleItems(items) {
  const stale = [];
  const missing = [];
  const seen = new Map();

  for (const it of items || []) {
    if (!it || !it.path) continue;
    let known = seen.get(it.path);
    if (known === undefined) {
      try {
        const stat = await fs.promises.stat(it.path);
        known = { exists: true, mtimeMs: stat.mtimeMs };
      } catch {
        known = { exists: false };
      }
      seen.set(it.path, known);
    }
    if (!known.exists) {
      missing.push(it.id);
      continue;
    }
    if (it.mtimeMs != null && known.mtimeMs !== it.mtimeMs) stale.push(it.id);
  }

  return { stale, missing };
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/**
 * Assemble a budgeted context pack from an already-computed searchWorkspace
 * result. Exposed separately so it can be unit-tested with synthetic hits.
 */
async function assemblePack(scan, { budgetBytes, query, expand, roots, files, disabledPaths, semanticResults } = {}) {
  const B = normalizeBudget(budgetBytes);
  const q = query != null ? String(query) : '';
  const ex = {
    references: Boolean(expand && expand.references),
    imports: Boolean(expand && expand.imports),
    semantic: Boolean(expand && expand.semantic),
  };
  const canExpand = Array.isArray(roots) && roots.length > 0;

  const cache = new Map();
  const seedHits = (scan && scan.results) || [];

  // Semantic path: fuse lexical + vector candidates via RRF. The fused list
  // REPLACES the raw seed hits so the two retrieval paths share one ranked
  // document list; non-fused lexical hits are kept as filler via gap windows.
  let fusion = null;
  let effectiveHits = seedHits;
  if (ex.semantic && Array.isArray(semanticResults)) {
    fusion = fuseSemantic({ scan, semanticResults });
    const scoreById = new Map(fusion.fused.map((f) => [f.id, f.score]));
    effectiveHits = semanticHitsFromFused(fusion.fused).concat(
      lexicalGapHits(fusion.fused, seedHits)
    );
    for (const h of effectiveHits) {
      const id = h.origin === 'semantic'
        ? h.id
        : `${h.path || h.relPath}:${h.line}`;
      if (scoreById.has(id)) h.semanticScore = scoreById.get(id);
    }
  }

  // Pass 1: seed items, used to discover definition symbols and import lines.
  const seedItems = await buildItems(mergeRanges(effectiveHits), q, cache);

  let refExtra = [];
  let refCounts = new Map();
  if (ex.references && canExpand) {
    ({ extra: refExtra, refCounts } = await collectReferenceHits(seedItems, {
      roots,
      files,
      disabledPaths,
      query: q,
    }));
  }
  const combined = effectiveHits.concat(refExtra);

  let importExtra = [];
  if (ex.imports && canExpand) {
    const midItems = await buildItems(mergeRanges(combined), q, cache);
    importExtra = await collectImportHits(midItems, { roots, files, cache });
  }

  const items = await buildItems(mergeRanges(combined.concat(importExtra)), q, cache);
  applyCentrality(items, refCounts);

  const sel = rankAndSelect(items, B);
  // Stage 3 free wins: drop duplicate bodies, then order the emitted pack by
  // value (important first, boilerplate last) rather than alphabetically.
  const selectedOrdered = orderForPrompt(dedupeItems(sel.items));
  const includedIds = new Set(selectedOrdered.map((i) => i.id));
  const allItems = dedupeItems((sel.all || items)).map((i) => ({
    ...i,
    included: includedIds.has(i.id),
  }));
  const text = formatPack(selectedOrdered, q);

  return {
    ok: true,
    engine: (scan && scan.engine) || 'rg',
    query: q,
    command: (scan && scan.command) || null,
    note: (scan && scan.note) || null,
    budget: B,
    bytes: sel.bytes,
    tokens: estimateTokens(sel.bytes),
    truncated: sel.truncated || Boolean(scan && scan.truncated),
    items: allItems,
    includedCount: sel.items.length,
    candidateCount: allItems.length,
    text,
    ...(fusion
      ? {
          semantic: {
            used: true,
            lexicalCandidates: fusion.lexicalCount,
            semanticCandidates: fusion.semanticCount,
            fusedCandidates: fusion.fused.length,
          },
        }
      : {}),
  };
}

/**
 * Run a content search, then fold the hits into a budgeted context pack.
 * `expand` opts into reference and relative-import expansion.
 */
async function buildContextPack({
  opts,
  roots,
  files,
  disabledPaths,
  budgetBytes,
  expand,
  semanticResults = null,
} = {}) {
  const query = String((opts && opts.query) || '');
  const B = normalizeBudget(budgetBytes);

  const empty = {
    ok: true,
    engine: 'rg',
    query,
    command: null,
    note: null,
    budget: B,
    bytes: 0,
    tokens: 0,
    truncated: false,
    items: [],
    includedCount: 0,
    candidateCount: 0,
    text: '',
  };

  const wantSemantic = Boolean(expand && expand.semantic);
  // Semantic retrieval can stand on its own: a natural-language query that
  // matches no literal text still yields candidates. Only bail early when
  // neither path can produce anything.
  const hasSemantic = wantSemantic && Array.isArray(semanticResults) && semanticResults.length > 0;
  if (!query.trim() && !hasSemantic) return empty;

  const scan = query.trim()
    ? await searchWorkspace({ opts, roots, files, disabledPaths })
    : { ok: true, engine: 'rg', command: null, roots: [], results: [], truncated: false };

  if (scan.error && (!scan.results || scan.results.length === 0) && !wantSemantic) {
    return { ...empty, ok: false, engine: scan.engine || 'rg', error: scan.error };
  }

  return assemblePack(scan, {
    budgetBytes: B,
    query,
    expand,
    roots,
    files,
    disabledPaths,
    semanticResults,
  });
}

module.exports = {
  buildContextPack,
  assemblePack,
  mergeRanges,
  rankAndSelect,
  formatPack,
  classifyHit,
  classifySemanticHit,
  semanticHitsFromFused,
  lexicalGapHits,
  fuseSemantic,
  fuseSearchResults,
  MIN_SEMANTIC_SCORE,
  isBoilerplate,
  orderForPrompt,
  dedupeItems,
  looksLikeDefinition,
  declaredName,
  firstDeclaredName,
  findStaleItems,
  normalizeBudget,
  estimateTokens,
  DEFAULT_BUDGET_BYTES,
  MIN_BUDGET_BYTES,
  MAX_BUDGET_BYTES,
  MAX_MERGED_LINES,
  MAX_ITEMS,
  MAX_REFERENCE_SYMBOLS,
  BYTES_PER_TOKEN,
};
