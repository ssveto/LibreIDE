'use strict';

// Reranker A/B.
//
// Compares the *semantic candidate ranking* with and without a reranker, using
// rank-based metrics (recall@K, MRR) directly on the candidate list. This is
// where a reranker operates, so it isolates its effect from the pack budget.
//
//   node bench/rerank-ab.js --model /path/model.onnx
//   node bench/rerank-ab.js --corpus ./src --queries q.json --model /path/model.onnx
//   node bench/rerank-ab.js --alphas 0.2,0.5,0.8

const fs = require('fs');
const os = require('os');
const path = require('path');

const { FileIndexer } = require('../main/fileIndexer');
const { SemanticIndexer } = require('../main/embed/indexer');
const modelModule = require('../main/embed/model');
const { FILES, CASES } = require('./fixture');
const { loadSuite } = require('./corpus');
const { makeLexicalReranker } = require('./rerank');

const STUB_DIM = 256;

function parseArgs(argv) {
  const out = {
    embedder: 'real', model: null, tokenizer: null, corpus: null, queries: null,
    k: 10, topN: 40, alphas: [0, 0.3, 0.5, 0.8], json: false, userData: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model') out.model = argv[++i];
    else if (a === '--tokenizer') out.tokenizer = argv[++i];
    else if (a === '--corpus') out.corpus = argv[++i];
    else if (a === '--queries') out.queries = argv[++i];
    else if (a === '--embedder') out.embedder = argv[++i];
    else if (a === '--k') out.k = Number(argv[++i]) || 10;
    else if (a === '--top-n') out.topN = Number(argv[++i]) || 40;
    else if (a === '--alphas') out.alphas = String(argv[++i]).split(',').map(Number).filter(Number.isFinite);
    else if (a === '--json') out.json = true;
    else if (a === '--user-data') out.userData = argv[++i];
  }
  return out;
}

// Rank-based metrics on a flat candidate list (deduped by file, first occurrence).
function rankMetrics(list, expected, k) {
  const seen = new Set();
  const files = [];
  for (const r of list) {
    if (!r || seen.has(r.relPath)) continue;
    seen.add(r.relPath);
    files.push(r.relPath);
  }
  const top = files.slice(0, k);
  const recall = expected.size
    ? new Set(top.filter((f) => expected.has(f))).size / expected.size
    : 0;
  let mrr = 0;
  for (let i = 0; i < files.length; i++) {
    if (expected.has(files[i])) { mrr = 1 / (i + 1); break; }
  }
  return { recall, mrr, files };
}

function materialize(dir) {
  for (const [rel, content] of Object.entries(FILES)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-rr-store-'));
  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-rr-ws-'));

  try {
    let cases; let roots;
    if (args.corpus || args.queries) {
      const suite = loadSuite({ corpusDir: args.corpus, queriesFile: args.queries });
      cases = suite.cases; roots = [suite.corpusDir];
    } else {
      materialize(scratchDir); cases = CASES; roots = [scratchDir];
    }

    const indexer = new FileIndexer();
    indexer.setWorkspaces(roots);
    await indexer.buildIndex();

    // Reconcile query-file paths against indexed relPaths (see bench/corpus.js).
    if (args.corpus || args.queries) {
      const { reconcileCases } = require('./corpus');
      cases = reconcileCases(cases, indexer.index).cases;
    }

    let modelPath = null; let tokenizerPath = null;
    let usedReal = false;
    if (args.embedder === 'real') {
      if (!modelModule.isOrtAvailable()) throw new Error('onnxruntime-node not installed');
      const userData = args.userData || path.join(os.homedir(), '.config', 'LibreIDE');
      modelPath = args.model || modelModule.resolveEffectiveModelPath(userData);
      if (!modelPath || !fs.existsSync(modelPath)) throw new Error('no model file (use --model)');
      const tok = args.tokenizer || path.join(path.dirname(modelPath), modelModule.DEFAULT_TOKENIZER_FILE);
      tokenizerPath = fs.existsSync(tok) ? tok : null;
    }

    const semantic = new SemanticIndexer({
      workerKind: 'thread',
      embedderKind: args.embedder === 'real' ? 'real' : 'stub',
      dim: args.embedder === 'real' ? undefined : STUB_DIM,
      modelPath, tokenizerPath,
      storePath: path.join(storeDir, '.vector-index.bin'),
    });
    await semantic.init();
    await semantic.indexFiles(indexer.index);
    const modelId = semantic.status().modelId || null;
    usedReal = args.embedder === 'real' && !/^stub/.test(modelId || '');

    // Precompute base semantic candidates per query.
    const baseByQuery = new Map();
    for (const c of cases) {
      baseByQuery.set(c.query, await semantic.query(c.query, args.topN));
    }
    await semantic.dispose();

    const configs = [{ label: 'hybrid (no rerank)', alpha: null }];
    for (const a of args.alphas) configs.push({ label: `rerank α=${a}`, alpha: a });

    const results = configs.map((cfg) => {
      let recall = 0; let mrr = 0;
      for (const c of cases) {
        const base = baseByQuery.get(c.query) || [];
        const list = cfg.alpha == null ? base : makeLexicalReranker({ alpha: cfg.alpha })(c.query, base);
        const m = rankMetrics(list, new Set(c.files), args.k);
        recall += m.recall; mrr += m.mrr;
      }
      const n = cases.length || 1;
      return { label: cfg.label, recall: recall / n, mrr: mrr / n };
    });

    const fmt = (x) => `${(x * 100).toFixed(1)}%`;
    if (args.json) {
      console.log(JSON.stringify({ k: args.k, topN: args.topN, queries: cases.length, usedReal, results }, null, 2));
      return;
    }
    console.log(`Reranker A/B — ${modelId || args.embedder} embedder, ${cases.length} queries, topN=${args.topN}`);
    console.log('');
    console.log('  config                recall@' + args.k + '   MRR');
    for (const r of results) {
      console.log(`  ${r.label.padEnd(20)}  ${fmt(r.recall).padStart(7)}   ${r.mrr.toFixed(3)}`);
    }
  } finally {
    try { fs.rmSync(storeDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(scratchDir, { recursive: true, force: true }); } catch {}
  }
}

if (require.main === module) {
  main().catch((err) => { console.error('[rerank-ab] failed:', err); process.exit(1); });
}

module.exports = { rankMetrics };
