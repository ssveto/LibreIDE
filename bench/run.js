'use strict';

// Context-builder benchmark runner.
//
//   node bench/run.js                              # synthetic fixture, stub
//   node bench/run.js --embedder both              # stub vs real, side by side
//   node bench/run.js --corpus ./src --queries q.json
//   node bench/run.js --k 5 --json
//   node bench/run.js --model /path/model.onnx [--tokenizer /path/tokenizer.json]
//
// Drives the real pipeline: FileIndexer -> searchWorkspace (rg) -> optional
// SemanticIndexer -> buildContextPack. The stub path is offline + deterministic;
// the real path needs onnxruntime-node and a model file (docs/semantic-search.md).

const fs = require('fs');
const os = require('os');
const path = require('path');

const { FileIndexer } = require('../main/fileIndexer');
const { buildContextPack } = require('../main/contextPack');
const { SemanticIndexer } = require('../main/embed/indexer');
const modelModule = require('../main/embed/model');
const { FILES, CASES } = require('./fixture');
const { loadSuite } = require('./corpus');
const { runSuite, formatReport } = require('./lib');

const STUB_DIM = 256;
const DEFAULT_BUDGET = 64 * 1024;

function parseArgs(argv) {
  const out = {
    k: 10,
    json: false,
    embedder: 'stub',
    model: null,
    tokenizer: null,
    userData: null,
    corpus: null,
    queries: null,
    rerank: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--k') out.k = Number(argv[++i]) || 10;
    else if (a === '--json') out.json = true;
    else if (a === '--embedder') out.embedder = String(argv[++i] || 'stub').toLowerCase();
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--tokenizer') out.tokenizer = argv[++i];
    else if (a === '--user-data') out.userData = argv[++i];
    else if (a === '--corpus') out.corpus = argv[++i];
    else if (a === '--queries') out.queries = argv[++i];
    else if (a === '--rerank') out.rerank = Number(argv[++i]); // alpha, or NaN for default
  }
  if (!['stub', 'real', 'both'].includes(out.embedder)) out.embedder = 'stub';
  return out;
}

function materialize(dir) {
  for (const [rel, content] of Object.entries(FILES)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

// Resolve model + tokenizer paths for a real run.
function probeReal(modelPath, userData, tokenizerPath) {
  if (!modelModule.isOrtAvailable()) {
    return { ok: false, reason: 'onnxruntime-node not installed' };
  }
  const resolved = modelPath || modelModule.resolveEffectiveModelPath(userData);
  if (!resolved || !fs.existsSync(resolved)) {
    return { ok: false, reason: 'no model file found (use --model or fetch:model)' };
  }
  const tok = tokenizerPath || path.join(path.dirname(resolved), modelModule.DEFAULT_TOKENIZER_FILE);
  return { ok: true, modelPath: resolved, tokenizerPath: fs.existsSync(tok) ? tok : null };
}

function requiresReal(kind) {
  return kind === 'real' || kind === 'both';
}

// Resolve the suite + the directory to index: a real corpus or the synthetic one.
function resolveInputs({ corpus, queries }, scratchDir) {
  if (corpus || queries) {
    if (!corpus || !queries) {
      throw new Error('both --corpus and --queries are required for a real-corpus run');
    }
    const { cases, corpusDir } = loadSuite({ corpusDir: corpus, queriesFile: queries });
    return { cases, roots: [corpusDir], synthetic: false };
  }
  materialize(scratchDir);
  return { cases: CASES, roots: [scratchDir], synthetic: true };
}

// Build both pack variants for every case, holding semantic results in memory so
// the pure scorer stays synchronous and a reranker can post-process them.
async function collectPacks({ cases, roots, records, semantic, budgetBytes = DEFAULT_BUDGET, rerank = null }) {
  const results = new Map();
  for (const c of cases) {
    let semanticResults = await semantic.query(c.query, 40);
    if (rerank) semanticResults = await rerank(c.query, semanticResults);
    results.set(`${c.query}::lex`, await buildContextPack({
      opts: { query: c.query },
      roots,
      files: records,
      budgetBytes,
      expand: { references: true, imports: true, semantic: false },
    }));
    results.set(`${c.query}::hyb`, await buildContextPack({
      opts: { query: c.query },
      roots,
      files: records,
      budgetBytes,
      expand: { references: true, imports: true, semantic: Array.isArray(semanticResults) },
      semanticResults,
    }));
  }
  return results;
}

async function runVariant({ kind, storeDir, files, roots, cases, k, rerank = null, label = null }) {
  const semantic = new SemanticIndexer({
    workerKind: 'thread',
    embedderKind: kind === 'real' ? 'real' : 'stub',
    dim: kind === 'real' ? undefined : STUB_DIM,
    modelPath: kind === 'real' ? files.modelPath : null,
    tokenizerPath: kind === 'real' ? files.tokenizerPath : null,
    storePath: path.join(storeDir, `.vector-index-${kind}.bin`),
  });

  await semantic.init();
  await semantic.indexFiles(files.records);
  const status = semantic.status();
  const usedReal = kind === 'real' && status.modelId && !/^stub/.test(status.modelId);

  try {
    const results = await collectPacks({ cases, roots, records: files.records, semantic, rerank });
    const report = runSuite({
      cases,
      k,
      buildPack: (c, useSemantic) => results.get(`${c.query}::${useSemantic ? 'hyb' : 'lex'}`),
    });
    return { kind, variant: label || kind, modelId: status.modelId, usedReal, report };
  } finally {
    try { await semantic.dispose(); } catch {}
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { k, json, embedder, model, tokenizer, userData } = args;
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-bench-store-'));
  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-bench-ws-'));
  const notes = [];

  try {
    const input = resolveInputs(args, scratchDir);

    const indexer = new FileIndexer();
    indexer.setWorkspaces(input.roots);
    await indexer.buildIndex();
    const files = { records: indexer.index, modelPath: null, tokenizerPath: null };

    // Reconcile query-file paths against what was actually indexed, so a query
    // file written relative to the repo root still works when the corpus is a
    // subdirectory.
    let cases = input.cases;
    if (!input.synthetic) {
      const { reconcileCases } = require('./corpus');
      const rec = reconcileCases(input.cases, files.records);
      cases = rec.cases;
      for (const u of rec.unresolved) {
        notes.push(`unresolved expectation: "${u.file}" for query "${u.query}"`);
      }
    }

    let realProbe = { ok: false, reason: 'not requested' };
    if (requiresReal(embedder)) {
      const effectiveUserData = userData || path.join(os.homedir(), '.config', 'LibreIDE');
      realProbe = probeReal(model, effectiveUserData, tokenizer);
      if (realProbe.ok) {
        files.modelPath = realProbe.modelPath;
        files.tokenizerPath = realProbe.tokenizerPath;
      } else {
        notes.push(`real embedder unavailable: ${realProbe.reason} — real run skipped`);
      }
    }

    const wanted = embedder === 'both' ? ['stub', 'real'] : [embedder];
    const variants = [];
    for (const kind of wanted) {
      if (kind === 'real' && !realProbe.ok) continue;
      variants.push(await runVariant({
        kind, storeDir, files, roots: input.roots, cases, k, label: kind,
      }));
    }

    // Optional reranked variant over the primary embedder.
    if (args.rerank != null) {
      const { makeLexicalReranker } = require('./rerank');
      const alpha = Number.isFinite(args.rerank) ? args.rerank : 0.5;
      const primaryKind = wanted.includes('real') && realProbe.ok ? 'real' : 'stub';
      variants.push(await runVariant({
        kind: primaryKind,
        storeDir,
        files,
        roots: input.roots,
        cases,
        k,
        rerank: makeLexicalReranker({ alpha }),
        label: `${primaryKind}+rerank(α=${alpha})`,
      }));
    }

    if (json) {
      console.log(JSON.stringify({
        k,
        corpus: input.synthetic ? 'synthetic' : 'real',
        files: files.records.length,
        queries: cases.length,
        notes,
        variants: variants.map((v) => ({
          kind: v.kind, variant: v.variant, modelId: v.modelId, usedReal: v.usedReal, totals: v.report.totals,
        })),
        perCase: variants.length ? variants[0].report.perCase : [],
      }, null, 2));
      return;
    }

    console.log(`Corpus: ${input.synthetic ? 'synthetic' : 'real'} (${files.records.length} files), ${cases.length} queries`);
    for (const n of notes) console.log(`! ${n}`);

    for (const v of variants) {
      const isReal = v.kind === 'real' && v.variant === 'real';
      const label = isReal
        ? `real (${v.modelId})${v.usedReal ? '' : ' [fell back to stub]'}`
        : (v.variant || v.kind);
      console.log(`\n=== ${label} ===`);
      console.log(formatReport(v.report));
    }

    // Deltas vs the first variant's hybrid totals.
    if (variants.length >= 2) {
      const base = variants[0];
      for (const v of variants.slice(1)) {
        const delta = (key) =>
          ((v.report.totals.hybrid[key] - base.report.totals.hybrid[key]) * 100).toFixed(1);
        console.log(`\nHybrid delta (${v.variant} vs ${base.variant}):`);
        console.log(`  recall    ${delta('recall')} pts`);
        console.log(`  precision ${delta('precision')} pts`);
        console.log(`  MRR       ${delta('mrr')} pts`);
      }
    }
  } finally {
    try { fs.rmSync(storeDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(scratchDir, { recursive: true, force: true }); } catch {}
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[bench] failed:', err);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  probeReal,
  requiresReal,
  resolveInputs,
  collectPacks,
  runVariant,
  materialize,
  STUB_DIM,
  DEFAULT_BUDGET,
};
