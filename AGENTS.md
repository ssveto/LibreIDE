# AGENTS.md

Electron desktop app (no root README). It embeds AI chat sites in
`WebContentsView`s, injects local file context via `/` mentions, and adds an
inline code editor, terminal, and opt-in semantic search.

## Setup & run
- `npm ci` then `npm start` (use `npm run dev` for `--disable-gpu` in VMs/remote).
- `npm run build:editor` bundles `ui/editor.js` → `ui/editor.bundle.js` (esbuild,
  gitignored). `prestart`/`predev`/`pretest`/`predist*` run it automatically, so
  edit `ui/editor.js`, not the bundle.
- Packaging: `npm run dist:linux|win|mac` (output `dist/`); the macOS target only
  builds on macOS. `npm run fetch:model` / `fetch:rg` bundle offline extras and
  are optional — the app degrades without them. See `docs/BUILDING.md`.

## Tests
- `npm test` = `test:unit` + `test:ipc` + `test:e2e`, in that order.
- Single test: `npx vitest run tests/unit/fileIndexer.test.js` or
  `npx playwright test tests/e2e/editor.spec.js`.
- Test selection: for small, contained changes run only the relevant specs
  (e.g. `npx vitest run tests/ipc/prompts.ipc.test.js`, or the one affected
  Playwright file). Reserve the full `npm test` suite for broad or risky
  changes — do not run everything on every edit.
- Never test against live web pages. E2E stays hermetic on local fixtures; do
  not open real chat services or send requests to them (no spamming third-party
  sites).
- E2E drives the real Electron binary and MUST run serially (`workers: 1`) — the
  app holds a single-instance lock. `globalSetup` rebuilds the editor bundle.
- E2E is hermetic: `LIBREIDE_TEST=1` loads local fixtures
  (`tests/e2e/fixtures/chat/*.html`); no network or login.
- IPC tests boot the real `main.js` with `electron` mocked at Node's
  `Module._load` layer (`tests/ipc/helpers/`). Required because `main.js` ends with
  a CommonJS top-level `return` (single-instance guard) that ESM/Vite cannot
  parse — do not convert `main.js` to ESM.
- Tests force `LIBREIDE_EMBEDDER=stub`, `LIBREIDE_WORKER=thread`, and a throwaway
  `LIBREIDE_USER_DATA_DIR` so they never touch real settings/credentials.

## Layout
- `main.js` — main process and ALL `ipcMain` handlers; window/WebContentsView
  layout, tabs, terminal. Large; grep it, don't read it whole.
- `main/**` — Node-testable modules: `contextPack.js`, `search.js` (ripgrep with
  JS fallback), `fileIndexer.js`, `codeEditor.js` (SEARCH/REPLACE), `layout.js`,
  `attach/*` (one adapter per chat service), `embed/**` (semantic search).
- `ui/**` — renderer: `renderer.js` (shell), `editor.js` (CodeMirror, bundled),
  `terminal.js`, `format.js` (Prettier).
- Root preloads expose `window.api`: `preload.js`, `chat-preload.js`,
  `terminal-preload.js`.
- `bench/**` — offline retrieval harness, not a product feature (`bench/README.md`).

## Conventions & gotchas
- Services: `deepseek, gemini, glm, kimi, claude, chatgpt, qwen, mistral, minimax`.
  A new service needs an adapter in `main/attach/` + registration in
  `main/attach/index.js`, plus `main/serviceUrl.js`, the renderer `serviceOrder`
  list (`ui/renderer.js`), and `main/recents.js` labels.
- Semantic search is off by default (`settings.semanticEnabled`). Tuning
  precedence is env var > `main/embed/tuning.json` > built-in default; re-run
  `npm run bench:tune -- --write` after changing the model. See
  `docs/semantic-search.md`.
- `fileIndexer` ignore patterns match path SEGMENTS (a bare `/out/` must not match
  `layout.js`); `tests/unit/fileIndexer.test.js` guards this regression.
- App state lives under Electron `userData` (`settings.json`, `credentials.bin`,
  `vector-index.bin`), never in the repo. `main/attach/probe.js` is excluded from
  coverage.
