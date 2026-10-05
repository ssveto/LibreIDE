'use strict';

// Auto-tune the semantic relevance floor + relative margin.
//
// The floor/margin are read from the environment at module load, so each
// candidate pair is evaluated in a fresh child process via `run.js --json`.
//
//   node bench/tune.js --model /path/model.onnx
//   node bench/tune.js --corpus ./src --queries q.json --model /path/model.onnx
//   node bench/tune.js --metric mrr --embedder real
//   node bench/tune.js --model M --write        # persist the best into tuning.json
//
// Prints a grid sorted by the chosen metric and the best operating point.

const fs = require('fs');
const { spawnSync } = require('child_process');
const path = require('path');

const RUN = path.join(__dirname, 'run.js');

const MIN_GRID = [0.05, 0.2, 0.35, 0.45, 0.55];
const MARGIN_GRID = [0.70, 0.75, 0.80, 0.90, 0.95];

function parseArgs(argv) {
  const out = {
    model: null,
    tokenizer: null,
    corpus: null,
    queries: null,
    embedder: 'real',
    k: 10,
    metric: 'mrr',
    json: false,
    write: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model') out.model = argv[++i];
    else if (a === '--tokenizer') out.tokenizer = argv[++i];
    else if (a === '--corpus') out.corpus = argv[++i];
    else if (a === '--queries') out.queries = argv[++i];
    else if (a === '--embedder') out.embedder = argv[++i];
    else if (a === '--k') out.k = Number(argv[++i]) || 10;
    else if (a === '--metric') out.metric = String(argv[++i] || 'mrr').toLowerCase();
    else if (a === '--json') out.json = true;
    else if (a === '--write') out.write = true;
  }
  return out;
}

function runOnce(args, { min, margin }) {
  const cliArgs = [
    RUN, '--json', '--embedder', args.embedder, '--k', String(args.k),
  ];
  if (args.model) cliArgs.push('--model', args.model);
  if (args.tokenizer) cliArgs.push('--tokenizer', args.tokenizer);
  if (args.corpus) cliArgs.push('--corpus', args.corpus);
  if (args.queries) cliArgs.push('--queries', args.queries);

  const res = spawnSync(process.execPath, cliArgs, {
    encoding: 'utf8',
    env: {
      ...process.env,
      LIBREIDE_SEMANTIC_MIN: String(min),
      LIBREIDE_SEMANTIC_MARGIN: String(margin),
    },
  });
  if (res.status !== 0) {
    throw new Error(`sweep run failed (min=${min}, margin=${margin}): ${res.stderr || res.stdout}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    throw new Error(`could not parse run output (min=${min}, margin=${margin})`);
  }
  // Pick the requested embedder variant; fall back to the first available.
  const want = args.embedder === 'stub' ? 'stub' : 'real';
  const variant = parsed.variants.find((v) => v.kind === want) || parsed.variants[0];
  if (!variant) throw new Error('no variant produced');
  return { totals: variant.totals.hybrid, usedReal: variant.usedReal, modelId: variant.modelId };
}

function scoreOf(totals, metric) {
  switch (metric) {
    case 'recall': return totals.recall;
    case 'precision': return totals.precision;
    // Default: a balanced blend that rewards recall but penalises diffuse noise.
    case 'f1': {
      const p = totals.precision; const r = totals.recall;
      return p + r > 0 ? (2 * p * r) / (p + r) : 0;
    }
    case 'mrr':
    default: return totals.mrr;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const rows = [];

  for (const margin of MARGIN_GRID) {
    for (const min of MIN_GRID) {
      let out;
      try {
        out = runOnce(args, { min, margin });
      } catch (err) {
        console.error(`! ${err.message}`);
        continue;
      }
      rows.push({ min, margin, ...out.totals, score: scoreOf(out.totals, args.metric), usedReal: out.usedReal, modelId: out.modelId });
    }
  }

  if (rows.length === 0) {
    console.error('[tune] no successful runs');
    process.exit(1);
  }

  const best = rows.slice().sort((a, b) =>
    b.score - a.score || b.recall - a.recall || a.precision - b.precision
  )[0];

  if (args.json) {
    console.log(JSON.stringify({
      metric: args.metric,
      grid: { min: MIN_GRID, margin: MARGIN_GRID },
      best,
      rows,
    }, null, 2));
    return;
  }

  const fmt = (n) => `${(n * 100).toFixed(1)}%`;
  console.log(`Tuning semantic floor/margin — metric: ${args.metric}`);
  if (rows[0].modelId) console.log(`Model: ${rows[0].modelId}${rows[0].usedReal ? '' : ' (fell back to stub!)'}`);
  console.log('');
  console.log('  min    margin   recall   precision   MRR    extra    score');
  for (const r of rows.slice().sort((a, b) => b.score - a.score)) {
    console.log(
      `  ${r.min.toFixed(2)}   ${r.margin.toFixed(2)}    ` +
      `${fmt(r.recall).padStart(6)}   ${fmt(r.precision).padStart(8)}   ` +
      `${r.mrr.toFixed(2)}   ${r.avgExtra.toFixed(2)}   ${r.score.toFixed(3)}`
    );
  }
  console.log('');
  console.log(`Best: LIBREIDE_SEMANTIC_MIN=${best.min} LIBREIDE_SEMANTIC_MARGIN=${best.margin}` +
    `  (recall ${fmt(best.recall)}, precision ${fmt(best.precision)}, MRR ${best.mrr.toFixed(2)})`);

  if (args.write) {
    writeTuning(best);
  }
}

// Persist the best floor/margin into main/embed/tuning.json so the app and
// future bench runs share the tuned values.
function writeTuning(best) {
  const tuningPath = path.join(__dirname, '..', 'main', 'embed', 'tuning.json');
  let current = {};
  try { current = JSON.parse(fs.readFileSync(tuningPath, 'utf8')); } catch { current = {}; }
  current.minSemanticScore = Number(best.min);
  current.semanticRelMargin = Number(best.margin);
  fs.writeFileSync(tuningPath, JSON.stringify(current, null, 2) + '\n');
  console.log(`\nWrote minSemanticScore=${best.min}, semanticRelMargin=${best.margin} -> ${path.relative(process.cwd(), tuningPath)}`);
}

main();
