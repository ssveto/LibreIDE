# Context-Builder Benchmark

A small, offline harness that measures retrieval quality of the context pack so
we can validate changes and spot regressions. It is **not** a product feature.

```
npm run bench                          # default suite, K=10, stub embedder
npm run bench -- --embedder both       # stub vs real, side by side
npm run bench -- --embedder real       # real model only
npm run bench -- --corpus ./src --queries queries.json   # real corpus
npm run bench -- --k 5
npm run bench -- --model /path/to/model.onnx [--tokenizer t.json]
npm run bench -- --rerank 0.5          # add a reranked variant
npm run bench -- --json                # machine-readable

npm run bench:tune -- --model /path/model.onnx   # sweep floor/margin
npm run bench:rerank -- --model /path/model.onnx # reranker A/B
```

> The `npm run` form needs `--` before flags so npm passes them through.

## Real-corpus mode

Point the harness at any source tree plus a query file (`bench/queries.example.json`
is a template):

```
node bench/run.js --corpus /path/to/repo --queries queries.json --embedder real --model model.onnx
```

Query file is a JSON array of `{ query, files }` (or `{ cases: [...] }`), where
`files` lists the relPaths that *should* appear. This is the only way to get
trustworthy numbers — the synthetic fixture is a smoke test.

## Embedder modes

- `stub` (default) — deterministic hashing embedder. Offline, reproducible.
- `real` — the ONNX model. Requires `onnxruntime-node` and a model file
  (`--model PATH`, or a bundled/downloaded model discoverable via
  `resolveEffectiveModelPath`).
- `both` — runs stub and real, prints a **Hybrid delta** comparing their
  recall/precision/MRR.

When `real` is requested but unavailable, the runner prints a `! real embedder
unavailable: …` note and skips it rather than failing.

## What it measures

Recall@K, precision@K, and MRR over a fixed query→expected-file suite, comparing:

- **lexical** — ripgrep / JS fallback only
- **hybrid** — lexical + local embeddings fused via RRF

Pack items are chunk-level; a chunk counts as correct when its file is one the
query should retrieve. K is the number of included chunks considered.

## How it runs

`bench/run.js` drives the real pipeline:

```
FileIndexer -> searchWorkspace (rg) -> SemanticIndexer (stub) -> buildContextPack
```

- Corpus: `bench/fixture.js` — a synthetic 5-file repo with literal and
  paraphrase queries.
- Embedder: the deterministic **stub**, so results are reproducible with no
  model or network.
- Temp workspace is created and removed per run.

## Baseline (stub embedder, 11-file corpus, 8 queries)

| | recall@10 | precision@10 | MRR | extra |
|---|---|---|---|---|
| lexical | 37.5% | 25.0% | 0.31 | 0.25 |
| hybrid (stub) | 87.5% | 81.3% | 0.94 | 0.38 |
| hybrid (real, bge-small) | 81.3% | 36.6% | 0.56 | 2.75 |

The gain over lexical comes entirely from paraphrase queries (`refresh the
session token` etc.), which lexical scores 0% and hybrid scores 100%.

## Auto-tuning the floor (`bench:tune`)

Real models need per-model tuning. `bench:tune` runs a grid of
`LIBREIDE_SEMANTIC_MIN` × `LIBREIDE_SEMANTIC_MARGIN` (each in a fresh process) and prints
the best operating point by metric (`--metric recall|precision|mrr|f1`):

```
npm run bench:tune -- --model model.onnx                 # tune on the fixture
npm run bench:tune -- --corpus main --queries bench/queries.repo.json --model model.onnx
npm run bench:tune -- --model model.onnx --write         # persist best -> tuning.json
```

`--write` saves the best `minSemanticScore` / `semanticRelMargin` into
**`main/embed/tuning.json`**, which the app and future bench runs read
automatically. Environment variables (`LIBREIDE_SEMANTIC_MIN`, …) still override the
file, so ad-hoc sweeps need no edits.

## Reproducible tuning (`main/embed/tuning.json`)

The tuned values ship as a config file read by `main/embed/tuning.js` with the
precedence **env var > tuning.json > built-in default**:

| key | config | env override |
|---|---|---|
| `minSemanticScore` | 0.35 | `LIBREIDE_SEMANTIC_MIN` |
| `semanticRelMargin` | 0.95 | `LIBREIDE_SEMANTIC_MARGIN` |
| `lexicalWeight` | 0.7 | `LIBREIDE_LEXICAL_WEIGHT` |
| `semanticWeight` | 0.3 | `LIBREIDE_SEMANTIC_WEIGHT` |
| `maxSemanticBoost` | 1.35 | `LIBREIDE_SEMANTIC_BOOST` |
| `rrfReference` | ≈0.0333 | `LIBREIDE_RRF_REFERENCE` |
| `rerankAlpha` | 1 | (settings: `semanticRerankAlpha`) |

Values are model-specific: re-run `bench:tune --write` if you change the model.

Re-run after the 800-char chunk change (real `bge-small`, `main`, 64 queries, MRR
metric). The relative margin is still the binding knob; the absolute floor is
**insensitive** (0.05–0.55 all tie), so `--write`'s tie-break picked `0.05`. We
keep `0.35` as a low-signal guard (drop near-orthogonal matches when the margin
isn't binding — e.g. a lone weak candidate).

Margin 0.90 is optimal by MRR, but 0.95 ships: it is essentially tied on MRR,
scores higher on F1 (82.7% vs 80.3%), and more than halves the noise, which is
what a budgeted context pack cares about. Switch back to 0.90 if raw recall
matters more:

| margin | recall@10 | precision@10 | MRR | extra |
|---|---|---|---|---|
| 0.90 | 97.7% | 68.2% | **0.92** | 2.55 |
| **0.95 (current)** | 93.0% | **74.4%** | 0.91 | **1.09** |


## Reranker A/B (`bench:rerank`)

`bench/rerank.js` is a dependency-free lexical reranker; `bench:rerank` measures
it on the **candidate ranking** (recall@K + MRR, where a reranker actually
operates):

```
npm run bench:rerank -- --model model.onnx
npm run bench:rerank -- --alphas 0.2,0.5,0.8
```

Result on the synthetic corpus with `bge-small`:

| config | recall@10 | MRR |
|---|---|---|
| hybrid (no rerank) | 100% | 0.478 |
| rerank α=0.3 | 100% | **0.844** |
| rerank α=0.8 | 100% | 0.677 |

The lexical reranker raises symbol/path matches over higher-cosine-but-less-
relevant neighbours. It is a candidate-level signal; whether it improves the
*final pack* depends on the budget and chunking — with the current ~800-char
chunks it does not, so it ships off (see the Reranker section below).

## Model comparison (`bench:models`)

`bench/models.js` compares embedding models on **quality and resource use**:

```
npm run bench:models
npm run bench:models -- --corpus main --queries bench/queries.repo.json
```

It reports model size, session load time, indexing time per file, per-query
latency, and hybrid recall/precision/MRR. Candidates live in `DEFAULT_MODELS`.

### Results on this repo (40 files, 64 queries)

| model | size | dim | load | index/file | query | recall | precision | MRR |
|---|---|---|---|---|---|---|---|---|
| **bge-small-en-v1.5** (current) | 32 MB | 384 | 325 ms | 847 ms | **5 ms** | **96.1%** | 66.4% | 0.86 |
| all-MiniLM-L6-v2 | 22 MB | 384 | 170 ms | 544 ms | 29 ms | 81.3% | 69.8% | 0.80 |
| bge-base-en-v1.5 | 105 MB | 768 | 551 ms | 2585 ms | 14 ms | 95.3% | 66.7% | 0.88 |
| jina-code-v2-base | 154 MB | 768 | 461 ms | 3010 ms | 15 ms | 89.8% | 78.5% | 0.89 |

**Verdict:** the current `bge-small` is the best trade-off — highest recall, by
far the fastest query (5 ms), smallest load/index. `bge-base` and `jina-code`
cost 3–5× the size and indexing for a small MRR bump. `jina-code` wins precision
(78.5%) if you want code-tuned ranking and can accept ~150 MB + slower indexing.

> These numbers require **real tokenization** (`tokenizers`). With the earlier
> fallback tokenizer `bge-small` scored ~53% recall — the tokenizer, not the
> model, was the bottleneck.

## Findings from the real repo

Running against this repo's own `main/` directory (38 files, 64 queries, `bench/queries.repo.json`)
with `bge-small-en-v1.5-int8` produced the honest picture:

| config | recall@10 | precision@10 | MRR | extra |
|---|---|---|---|---|
| lexical | 12.5% | 7.3% | 0.10 | 0.22 |
| hybrid (stub) | 37.5% | 24.7% | 0.34 | 2.14 |
| hybrid (real, tuned) | **53.1%** | 16.8% | **0.37** | 6.64 |

On a broader, more paraphrase-heavy suite the semantic value is clear: recall
rises from 12.5% to 53.1% and MRR from 0.10 to 0.37. The trade-off is `extra`
(unexpected files) — the real model pulls in more context than lexical.

Key lessons, now baked into the code:

1. **Semantic fusion must not override exact lexical hits.** An early version
   regressed keyword queries (`reciprocalRankFusion`, `extractSnippet`, …) from
   100% → 0% because a flood of semantically-similar files buried the exact
   match. Fix: lexical and semantic lists are now **weighted** in RRF
   (`LIBREIDE_LEXICAL_WEIGHT=0.7`, `LIBREIDE_SEMANTIC_WEIGHT=0.3`).
2. **Test files pollute results.** Tests mention identifiers more than the
   implementation does, so they dominated raw lexical ranking. Fix: a modest
   **test-path penalty** in `rankAndSelect`.
3. **The floor is model-specific.** `bench:tune` on this corpus confirmed the
   `MIN=0.35`, `MARGIN=0.90` defaults are near-optimal for MRR/recall.

### Bonus: a real indexing bug the suite exposed

Building the corpus surfaced a bug in `main/fileIndexer.js`: ignore patterns were
matched as raw substrings, so `/out/` also matched `layout.js` (and `/dist/`
matched `distribution.js`). Files were silently missing from the index, `/`
mentions, and search. Fixed to match **path segments**; `tests/unit/fileIndexer.test.js`
guards it.


### Reranker

The lexical reranker (`main/embed/reranker.js`) was previously ignored by
`fuseSemantic`, which re-sorted semantic candidates by raw cosine and dropped the
reranker's `rerankScore`. That is fixed (`orderSemantic`), and `bench/run.js
--rerank` now passes the query (it used to pass the case object, so the harness
never measured the reranker correctly).

With the fix and the smaller chunks below, the reranker **hurts** on this corpus,
at both candidate and pack level:

`bench:rerank` on the real corpus (candidate ranking, `bge-small`):

| config | recall@10 | MRR |
|---|---|---|
| hybrid (no rerank) | 99.2% | **0.928** |
| rerank α=0.2 | 99.2% | 0.803 |
| rerank α=0.5 | 99.2% | 0.816 |
| rerank α=0.8 | 99.2% | 0.879 |

The earlier positive result came from the coarse 16 k-char chunks: once chunks
fit the model window, the semantic ranking is already strong and blending in
lexical coverage only adds noise (lexical evidence is already in the fused list).
It therefore ships **off** (`semanticRerankAlpha = 1`) and remains an opt-in knob.
It is applied to the semantic list before fusion in `main.js`.

## Chunk size

`main/embed/chunker.js` previously allowed 16 k-char chunks while the tokenizer
truncates to 512 tokens, so ~8% of chunks (the largest core modules) were embedded
from their head only. Budgeting chunks at ~800 chars fixes the truncation. Real
corpus (`main`, 64 queries, `bge-small`, budget 64 KB):

| `DEFAULT_MAX_CHARS` | recall@10 | precision@10 | MRR | extra |
|---|---|---|---|---|
| 16000 (old) | 96.1% | 62.8% | 0.83 | 2.95 |
| 2000 | 96.1% | 65.0% | 0.88 | 2.75 |
| 1200 | 96.1% | 65.2% | 0.89 | 2.73 |
| **800 (current)** | **97.7%** | **68.3%** | **0.92** | **2.53** |
| 600 | 96.1% | 66.7% | 0.88 | 2.72 |

800 chars is the knee: smaller fragments and starts losing recall; larger leaves
chunks beyond the window. Retune per model (the window is model-specific).

## Findings from the synthetic model run

Running with `bge-small-en-v1.5` (`--embedder both --model …`) exposed two real
issues, both fixed in `main/embed/model.js`:

1. **Missing `token_type_ids`** — the BERT-family export requires it; the
   embedder now supplies zeros when the tokenizer doesn't emit it.
2. **Padding diluted the vector** — `poolToVector` now mean-pools using the
   attention mask, ignoring padding tokens.

It also surfaced a **retrieval-quality** finding: real sentence models compress
cosine scores into a narrow band (~0.15–0.6 here), so unrelated files score
0.35–0.45 — overlapping the relevant range. A fixed absolute floor cannot
separate them, which is why `fuseSemantic` uses a **relative margin**
(`score >= top * margin`) in addition to the absolute floor.

Tuning on this corpus shows a clear trade-off (real model):

| `LIBREIDE_SEMANTIC_MIN` | recall@10 | precision@10 | extra |
|---|---|---|---|
| 0.05 (default) | 93.8% | 24.4% | 6.25 |
| 0.45 | 81.3% | 47.7% | 1.50 |
| 0.55 | 50.0% | 37.5% | 0.38 |

These are **model-dependent** and should be tuned per model. The defaults
(`MIN=0.05`, `MARGIN=0.80`) are conservative; the tunables are exposed as env
vars (`LIBREIDE_SEMANTIC_MIN`, `LIBREIDE_SEMANTIC_MARGIN`, `LIBREIDE_SEMANTIC_BOOST`,
`LIBREIDE_RRF_REFERENCE`).

> Note: the stub "outperforms" the real model on this suite because its
> near-binary scores are trivially clean. On a larger, more natural corpus the
> real model is expected to win — the harness is the tool for checking that.

## Caveats

- The corpus is small and synthetic. Treat these as a smoke baseline and a
  mechanism check, not a statistically meaningful benchmark.
- Precision@K is bounded by the pack budget: a large budget admits many chunks,
  which lowers precision@K even when ranking is correct. The `extra` column
  makes this explicit.
- Real-model results depend heavily on the score floor; see the tuning table.

## Extending

- Add cases to `bench/fixture.js` (`CASES`) with expected file lists, or point at
  a real repo with `--corpus`/`--queries`.
- Score new strategies by feeding `runSuite` a `buildPack(case, semantic)` that
  returns a pack.
- `bench/corpus.js` loads real suites; `bench/tune.js` sweeps the floor;
  `bench/rerank.js` + `bench/rerank-ab.js` A/B a reranker.
