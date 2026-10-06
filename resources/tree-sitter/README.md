This directory holds the optional Tree-sitter symbol tier used by semantic
search. The query files (committed) are the source of truth for how definitions
are captured; the grammar wasms (fetched, NOT committed) are the parsers.

Layout expected by `main/embed/treeSitter.js`:

    resources/tree-sitter/
      manifest.json            pinned grammar package + per-file SHA-256s
      queries/<grammar>.scm    committed definition queries (one per grammar)
      grammars/<grammar>.wasm  fetched prebuilt grammars (gitignored)

`<grammar>` is the id in `GRAMMAR_BY_EXT` (e.g. `javascript`, `typescript`,
`tsx`, `python`, `go`, `rust`, `java`, `php`, `ruby`, `css`, `bash`). TSX reuses
`queries/typescript.scm`; every other grammar uses `queries/<grammar>.scm`.

Provision the wasms with:

    npm run fetch:treesitter

It downloads the curated set from the `@vscode/tree-sitter-wasm` package (MIT)
listed in `manifest.json`, verifying each SHA-256, into `grammars/`.
electron-builder ships `resources/tree-sitter/` via `extraResources`. The
runtime itself is the `web-tree-sitter` npm dependency (also MIT).

The app degrades rather than failing: when no grammar is present it falls back
to ctags (if installed) and then to the built-in heuristic symbol extractor in
`main/embed/heuristicSymbols.js`. Unsupported languages always take that path.

`npm run fetch:treesitter` honours `LIBREIDE_TS_BASE_URL` (override the manifest
base URL) and `LIBREIDE_TS_GRAMMARS` (comma-separated subset to fetch). At
runtime `LIBREIDE_TS_DIR` overrides the resource root and `LIBREIDE_TS_RUNTIME`
overrides the runtime wasm path (both useful for tests).

To add a language, add an entry to `GRAMMAR_BY_EXT` and `QUERY_FILE_BY_GRAMMAR`
in `main/embed/treeSitter.js`, drop a query in `queries/`, and add the grammar's
pinned file/sha256 to `manifest.json`. `LIBREIDE_TS_DIR` overrides the resource
root at runtime (useful for tests); `LIBREIDE_TS_RUNTIME` overrides the runtime
wasm path.
