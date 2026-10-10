# Semantic Search (Stage 2) — Architecture

Opt-in hybrid retrieval: ripgrep (lexical) and local embeddings (semantic) are
fused with Reciprocal Rank Fusion and fed into the existing byte-budget context
packer. It is **off by default** and degrades to keyword-only when anything is
missing.

> Stage 1 (deterministic instruction refinement) is separate and documented in
> `main/refinePrompt.js`. Stage 2 changes *what code is retrieved*; Stage 1
> changes *how the instruction is phrased*.

## Data flow

```
INDEXING (background, off the main thread)
  FileIndexer ──file-changed {add|change|unlink}──► SemanticIndexer
    └─ 300ms per-path debounce
       └─ worker: chunkFile() ─► embedder ─► VectorStore (userData/vector-index.bin)

QUERY (per search, only when enabled)
  query ──┬─► rg (searchWorkspace) ─► line hits ─────────┐
          └─► SemanticIndexer.query ─► chunk hits ───────┤
                                                          ▼
                                    mapHits + rrf fuse ─► candidates
                                                          ▼
                              contextPack.rankAndSelect (existing budget/scoring)
```

## Modules

| File | Responsibility |
|---|---|
| `main/embed/chunker.js` | Symbol-aware chunking. Tree-sitter/ctags/heuristic symbols → column-0 heuristic → line/char budget splitting. Skips binary/empty. |
| `main/embed/treeSitter.js` | Primary symbol tier: lazy `web-tree-sitter` parse driven by per-language `tags.scm`-style queries (`resources/tree-sitter/queries/`), pruned to outermost declarations. Degrades to null when the runtime/grammar/query is absent. |
| `main/embed/heuristicSymbols.js` | Built-in fallback symbol extractor (no ctags/grammar needed): brace/indent languages, CSS, HTML, Markdown. |
| `main/embed/stubEmbedder.js` | Deterministic FNV-1a hashing embedder. Test/fallback stand-in; no deps. |
| `main/embed/vectorStore.js` | Flat in-memory store, similarity search, mtime-keyed files, versioned disk persistence. |
| `main/embed/rrf.js` | Reciprocal Rank Fusion: `1/(k+rank)`, best-rank dedup per list. |
| `main/embed/mapHits.js` | Maps rg line hits → chunk ids so lexical + semantic lists share a document key. |
| `main/embed/reranker.js` | Cheap lexical reranker (query-term coverage over path/symbol/text) applied before fusion. |
| `main/embed/taskWorker.js` | Unified transport: **utilityProcess** in Electron, **worker_threads** in tests. |
| `main/embed/worker.js` | Worker entry. Owns chunker + embedder + store; handles init/embedFiles/query/removeFile/save. |
| `main/embed/indexer.js` | `SemanticIndexer` coordinator: batched + cancellable indexing, debounced changes, status/progress events. |
| `main/embed/model.js` | Real ONNX backend (lazy `onnxruntime-node`), bounded session options, SHA-256 model download. |

Integration points: `main.js` (orchestration + IPC), `main/contextPack.js`
(`fuseSemantic`, `fuseSearchResults`, semantic boost), `preload.js`, `ui/*`
(banner + toggles). The search panel's `search-contents` handler shares the same
`querySemantic` + `fuseSemantic` path as the pack builder, so meaning-based hits
also surface in the panel (badged `✦`, `origin: 'semantic'`).

## Retrieval semantics

- **Lexical** hits are line-level. `rankLexicalHits` collapses all hits inside a
  chunk to **one candidate**, ranked by its top-most line.
- **Semantic** hits are already chunk-level.
- `rrf` fuses the two ranked lists: `score(d) = Σ 1/(60 + rank_i(d))`, omitting a
  list the candidate is absent from.
- Lexical hits that fall **outside** every chunk are kept as small "gap" windows
  so they are not dropped.
- `rankAndSelect` applies a **capped** semantic boost (≤1.35×) so meaning-based
  matches survive budget competition without overwhelming lexical heuristics.

## Configuration

- **Toggle:** `settings.semanticEnabled` (default `false`). UI checkbox +
  onboarding banner in the Context Pack composer.
- **Reranker:** `settings.semanticRerankAlpha` (default `1` = off). The lexical
  reranker is only applied to the semantic candidate list, and measured against
  this repo's corpus it *lowered* MRR at both candidate and pack level once
  chunking was fixed, so it ships disabled and is an opt-in knob. `1` disables
  it; lower values blend in query-term coverage (`main/embed/reranker.js`). When
  enabled, ordering is honoured by `fuseSemantic` (`orderSemantic`).
- **Chunk size:** `main/embed/chunker.js` budgets chunks at ~800 chars so their
  `embedText` stays inside the model's 512-token window; oversized declarations
  split into consecutive `#n` pieces instead of being embedded head-only. This
  is model-window-specific — retune alongside the model.
- **Tuning:** `main/embed/tuning.json` holds the measured defaults
  (`minSemanticScore` 0.35, `semanticRelMargin` 0.95, `lexicalWeight` 0.7,
  `semanticWeight` 0.3, …). Env vars (`LIBREIDE_SEMANTIC_MIN`, …) override it; the
  file is written by `bench:tune --write`.
- **Transport:** `LIBREIDE_WORKER=thread|auto`. Tests force `thread`.
- **Embedder:** `LIBREIDE_EMBEDDER=stub|real`. Tests force `stub`; `LIBREIDE_TEST=1`
  always implies `stub`.
- **Tokenizer:** real tokenization uses the `tokenizers` package (optional dep),
  reading the model's `tokenizer.json`. The tokenizer is provisioned alongside
  the model (bundled via `npm run fetch:model`, or downloaded on first enable);
  when the package or file is absent it falls back to a crude hashing tokenizer
  that measurably degrades quality — install `tokenizers` for real runs.
  Sequence length is truncated to 512 tokens.
- **Store:** `userData/vector-index.bin`, versioned by `{ modelId, dim }`.
- **Symbols:** Tree-sitter is the preferred declaration source, with the tier
  order caller-supplied → Tree-sitter → ctags → heuristic. Grammars are the
  curated `@vscode/tree-sitter-wasm` wasms fetched by
  `npm run fetch:treesitter` into `resources/tree-sitter/grammars/` (gitignored,
  shipped via `extraResources`); the committed queries live in
  `resources/tree-sitter/queries/`. `web-tree-sitter` is the runtime. When a
  grammar/query is missing the tier returns null and ctags/heuristics take over,
  so no grammar bundle is required.

## Model provisioning

The default is the **INT8-quantized** `bge-small-en-v1.5` export
(`onnx/model_quantized.onnx`, ~34 MB vs ~133 MB FP32), shipped together with its
`tokenizer.json` (~695 KB) for real tokenization. The pinned commit URLs and
SHA-256s live in `resources/models/manifest.json`; bumping `DEFAULT_MODEL.id`
(kept in sync with the manifest) forces a rebuild of stale indexes.

Two supported paths (see `resources/models/README.md`):

1. **Bundled:** `npm run fetch:model` caches the model + tokenizer in
   `resources/models/<id>/` (using the pinned manifest URLs, or `MODEL_URL` /
   `MODEL_SHA256` / `TOKENIZER_URL` / `TOKENIZER_SHA256` overrides);
   electron-builder ships it via `extraResources`.
2. **First-run download:** the app auto-downloads on first enable, verifying
   SHA-256, into `userData/models/<id>/`. The tokenizer is downloaded too, but is
   best-effort (a failure leaves the model usable with the fallback tokenizer).
   URL/checksums resolve from `resolveModelDownload`: args → env
   (`LIBREIDE_MODEL_URL`/`LIBREIDE_MODEL_SHA256`,
   `LIBREIDE_TOKENIZER_URL`/`LIBREIDE_TOKENIZER_SHA256`) →
   `resources/models/manifest.json`.

The model is **never committed to git**. Native `.node` binaries are unpacked
from the asar via `asarUnpack`; model weights live outside it.

## Failure behavior

Every layer degrades rather than throwing:

- Native addon or model missing → worker falls back to the stub embedder.
- Tree-sitter runtime, grammar, or query missing → symbol extraction falls
  through to ctags (if installed) then the heuristic extractor.
- Semantic query throws → `build-context-pack` returns lexical-only.
- Index missing/stale → versioned store forces a rebuild.
- No download URL configured → auto-download is skipped; indexing proceeds.

The pack is always produced; semantic search only ever adds candidates.

## Testing

All tests are hermetic: `LIBREIDE_EMBEDDER=stub`, `LIBREIDE_WORKER=thread`, and e2e runs
against `tests/e2e/fixtures/chat/*.html` via `launchApp`. **No test downloads a
model or touches a live site.**

- Unit: `tests/unit/embed/*` (chunker, rrf, vectorStore, mapHits, stubEmbedder,
  indexer, taskWorker, model, treeSitter, packaging) and
  `tests/unit/contextPack.semantic.test.js`. The Tree-sitter real-grammar tests
  load wasms from the `@vscode/tree-sitter-wasm` dev dependency and skip cleanly
  when the optional runtime is not installed.
- IPC: `tests/ipc/semantic.ipc.test.js` (toggle, status, hybrid build, fallback,
  model management).
- E2E: `tests/e2e/semantic.spec.js` (onboarding, enable→index→ready, fallback,
  relaunch persistence).

## Roadmap / follow-ups

- **Tree-sitter symbol extraction — shipped (worker seam).**
  `main/embed/treeSitter.js` lazily loads `web-tree-sitter` (MIT) and a curated
  set of grammar wasms (~10 MB, fetched via `npm run fetch:treesitter`; do **not**
  ship the ~49 MB all-languages bundle), parses one grammar per extension in the
  worker, and derives symbols from per-language queries
  (`resources/tree-sitter/queries/*.scm`, `@definition.*` / `@name`). It slots
  into the same `[{name,line,kind}]` seam (`resolveSymbols` in
  `main/embed/worker.js`) with the tier order caller → Tree-sitter → ctags →
  heuristic, so the chunker/indexer need no changes and a missing grammar falls
  back. Nested definitions are pruned to outermost declarations.
  Note: **`rg` and Tree-sitter are orthogonal** — `rg` is corpus-wide text
  search (search panel, reference expansion, the lexical half of the pack);
  Tree-sitter is single-file parsing. Tree-sitter does not replace `rg`.
  - **Follow-on (wider blast radius):** Tree-sitter could also replace
    `getFileSymbols` in `main/symbols.js`, which `contextPack.js` uses for
    definition classification (`classifyHit` / `looksLikeDefinition`) and
    `firstDeclaredName`. Keep that swap separate, since it changes pack
    classification and symbol naming across the whole app.

## Non-goals (deferred)

Reranking, LLM-based context compression, dependency-graph selection, and
generative prompt rewriting are intentionally out of scope.
