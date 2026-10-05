'use strict';

// Compare embedding models on quality AND resource use.
//
//   node bench/models.js
//   node bench/models.js --corpus main --queries bench/queries.repo.json
//
// For each model it reports: model size, load time, indexing time per file,
// query latency, and the hybrid recall/precision/MRR on the suite. Intended to
// answer "is a bigger / code-specific model worth it?" with numbers.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { FileIndexer } = require('../main/fileIndexer');
const { buildContextPack } = require('../main/contextPack');
const { SemanticIndexer } = require('../main/embed/indexer');
const { loadSuite, reconcileCases } = require('./corpus');
const { runSuite } = require('./lib');

const DEFAULT_MODELS = [
  { name: 'bge-small-en-v1.5', dir: path.join(os.homedir(), '.config', 'LibreIDE', 'models', 'bge-small-en-v1.5-int8') },
  { name: 'all-MiniLM-L6-v2', dir: '/tmp/opencode/models/minilm' },
  { name: 'bge-base-en-v1.5', dir: '/tmp/opencode/models/bge-base' },
  { name: 'jina-code-v2-base', dir: '/tmp/opencode/models/jina-code' },
];

function parseArgs(argv) {
  const out = { corpus: 'main', queries: path.join(__dirname, 'queries.repo.json'), k: 10, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--corpus') out.corpus = argv[++i];
    else if (a === '--queries') out.queries = argv[++i];
    else if (a === '--k') out.k = Number(argv[++i]) || 10;
    else if (a === '--json') out.json = true;
  }
  return out;
}

function sizeOf(dir) {
  try {
    const s = fs.statSync(path.join(dir, 'model.onnx'));
    return s.size;
  } catch { return 0; }
}

async function evaluateModel(model, { roots, records, cases, k, storeDir }) {
  const t0 = Date.now();
  const semantic = new SemanticIndexer({
    workerKind: 'thread',
    embedderKind: 'real',
    modelPath: path.join(model.dir, 'model.onnx'),
    tokenizerPath: fs.existsSync(path.join(model.dir, 'tokenizer.json'))
      ? path.join(model.dir, 'tokenizer.json') : null,
    storePath: path.join(storeDir, `.v-${model.name.replace(/\W+/g, '_')}.bin`),
  });

  await semantic.init();
  const loadMs = Date.now() - t0;
  const status = semantic.status();
  const usedReal = status.modelId && !/^stub/.test(status.modelId);
  if (!usedReal) {
    await semantic.dispose();
    return { name: model.name, error: 'fell back to stub (model unusable)' };
  }

  const tIndex = Date.now();
  await semantic.indexFiles(records);
  const indexMs = Date.now() - tIndex;

  // Query latency: average over a few repeats of a representative query.
  const q = cases[0] ? cases[0].query : 'auth';
  const tQ = Date.now();
  const REPEATS = 5;
  for (let i = 0; i < REPEATS; i++) await semantic.query(q, 40);
  const queryMs = (Date.now() - tQ) / REPEATS;

  // Quality: build packs for every case with this model.
  const results = new Map();
  for (const c of cases) {
    const semanticResults = await semantic.query(c.query, 40);
    results.set(`${c.query}::lex`, await buildContextPack({
      opts: { query: c.query }, roots, files: records, budgetBytes: 64 * 1024,
      expand: { references: true, imports: true, semantic: false },
    }));
    results.set(`${c.query}::hyb`, await buildContextPack({
      opts: { query: c.query }, roots, files: records, budgetBytes: 64 * 1024,
      expand: { references: true, imports: true, semantic: Array.isArray(semanticResults) },
      semanticResults,
    }));
  }
  const report = runSuite({
    cases, k,
    buildPack: (c, sem) => results.get(`${c.query}::${sem ? 'hyb' : 'lex'}`),
  });

  await semantic.dispose();
  return {
    name: model.name,
    modelId: status.modelId,
    dim: status.dim,
    sizeBytes: sizeOf(model.dir),
    loadMs,
    indexMs,
    indexPerFileMs: records.length ? indexMs / records.length : 0,
    queryMs,
    totals: report.totals,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'models-store-'));

  try {
    const { cases: rawCases, corpusDir } = loadSuite({ corpusDir: args.corpus, queriesFile: args.queries });
    const indexer = new FileIndexer();
    indexer.setWorkspaces([corpusDir]);
    await indexer.buildIndex();
    const records = indexer.index;
    const { cases } = reconcileCases(rawCases, records);

    const available = DEFAULT_MODELS.filter(
      (m) => fs.existsSync(path.join(m.dir, 'model.onnx'))
    );

    const rows = [];
    for (const model of available) {
      process.stderr.write(`[models] evaluating ${model.name}…\n`);
      try {
        rows.push(await evaluateModel(model, { roots: [corpusDir], records, cases, k: args.k, storeDir }));
      } catch (err) {
        rows.push({ name: model.name, error: err.message });
      }
    }

    if (args.json) {
      console.log(JSON.stringify({ corpus: args.corpus, files: records.length, queries: cases.length, rows }, null, 2));
      return;
    }

    const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
    const mb = (n) => `${(n / (1024 * 1024)).toFixed(0)} MB`;
    console.log(`\nModel comparison — ${records.length} files, ${cases.length} queries, K=${args.k}\n`);
    console.log('  model                 size   dim  load    index/f  query   recall  prec   MRR');
    for (const r of rows) {
      if (r.error) { console.log(`  ${r.name.padEnd(20)}  ERROR: ${r.error}`); continue; }
      console.log(
        `  ${r.name.padEnd(20)}  ${mb(r.sizeBytes).padStart(5)}  ${String(r.dim).padStart(3)}  ` +
        `${(r.loadMs + 'ms').padStart(5)}  ${(r.indexPerFileMs.toFixed(1) + 'ms').padStart(6)}  ` +
        `${(r.queryMs.toFixed(0) + 'ms').padStart(5)}  ` +
        `${(r.totals.hybrid.recall * 100).toFixed(1).padStart(5)}%  ` +
        `${(r.totals.hybrid.precision * 100).toFixed(1).padStart(5)}%  ${r.totals.hybrid.mrr.toFixed(2)}`
      );
    }
    console.log('\n  size = model.onnx on disk; load = session create; index/f = per file; query = per semantic query');
    void kb;
  } finally {
    try { fs.rmSync(storeDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => { console.error('[models] failed:', err); process.exit(1); });

module.exports = { evaluateModel, DEFAULT_MODELS };
