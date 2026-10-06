'use strict';

// Tree-sitter symbol extraction (optional, lazy).
//
// The semantic index wants declaration-sized chunks. This module is the
// preferred symbol tier when a grammar is available: `web-tree-sitter` parses
// the file and a per-language `tags.scm` query (see
// `resources/tree-sitter/queries/`) captures definition names. It slots into
// the same `[{ name, line, kind }]` seam as the ctags and heuristic tiers, so
// the chunker needs no changes.
//
// Everything degrades rather than throwing: when the runtime, a grammar, or a
// query is missing the caller (`resolveSymbols` in worker.js) falls through to
// ctags/heuristics. The runtime and grammars are pure wasm; no native build.
//
// `rg` and Tree-sitter are orthogonal: `rg` stays the corpus-wide text search
// (search panel, reference expansion, lexical half of the pack); this module is
// single-file parsing and does not replace `rg`.

const fs = require('fs');
const path = require('path');

const RESOURCE_DIR_NAME = 'tree-sitter';

// File extensions -> grammar id. The grammar wasm is `<id>.wasm` and the query
// is `<queryFile(id)>.scm` (TSX reuses the TypeScript query).
const GRAMMAR_BY_EXT = {
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.py': 'python',
  '.pyi': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.php': 'php',
  '.phtml': 'php',
  '.rb': 'ruby',
  '.css': 'css',
  '.sh': 'bash',
  '.bash': 'bash',
};

// Grammar id -> query file basename when it differs from the grammar id.
const QUERY_FILE_BY_GRAMMAR = {
  tsx: 'typescript',
};

const config = {
  grammarDir: null,
  queryDir: null,
  runtimeWasmPath: null,
};

let runtime = null; // { mod, ready: Promise<boolean> } | null
let runtimeTried = false;
// grammar id -> Promise<{ language, query } | null>; caches failures too so a
// missing grammar is not retried for every file.
const grammars = new Map();

function extOf(ext) {
  const e = String(ext || '').toLowerCase();
  if (!e) return '';
  return e.startsWith('.') ? e : `.${e}`;
}

function grammarIdForExt(ext) {
  return GRAMMAR_BY_EXT[extOf(ext)] || null;
}

function exists(p) {
  try {
    return Boolean(p) && fs.existsSync(p);
  } catch {
    return false;
  }
}

/**
 * Point the module at a grammar/query directory. Passing a new `grammarDir` or
 * `queryDir` drops the per-grammar cache so changed files are picked up.
 */
function configure(opts = {}) {
  const grammarDir = opts.grammarDir !== undefined ? opts.grammarDir : config.grammarDir;
  const queryDir = opts.queryDir !== undefined ? opts.queryDir : config.queryDir;
  const changed = grammarDir !== config.grammarDir || queryDir !== config.queryDir;
  config.grammarDir = grammarDir || null;
  config.queryDir = queryDir || null;
  if (opts.runtimeWasmPath) config.runtimeWasmPath = opts.runtimeWasmPath;
  if (changed) grammars.clear();
  return { ...config };
}

/**
 * Resolve the default grammar/query directories. Precedence: explicit env
 * override, then a user-downloaded copy, then the packaged `extraResources`
 * tree, then the repo checkout (dev). Returns `{ grammarDir, queryDir }`; a
 * directory may be absent (the caller then falls back to ctags/heuristics).
 *
 * @param {string} [userDataPath]
 */
function resolveDefaultDirs(userDataPath) {
  const roots = [];
  if (process.env.LIBREIDE_TS_DIR) roots.push(process.env.LIBREIDE_TS_DIR);
  if (userDataPath) roots.push(path.join(userDataPath, RESOURCE_DIR_NAME));
  if (process.resourcesPath) roots.push(path.join(process.resourcesPath, RESOURCE_DIR_NAME));
  roots.push(path.join(__dirname, '..', '..', 'resources', RESOURCE_DIR_NAME));

  for (const root of roots) {
    const grammarDir = path.join(root, 'grammars');
    const queryDir = path.join(root, 'queries');
    if (exists(grammarDir) || exists(queryDir)) return { grammarDir, queryDir };
  }
  return { grammarDir: null, queryDir: null };
}

// Resolve the runtime wasm. In a packaged asar Electron's patched fs reads it
// transparently, so no unpacking is required. Returns null when unavailable.
function resolveRuntimeWasm() {
  if (config.runtimeWasmPath) return config.runtimeWasmPath;
  if (process.env.LIBREIDE_TS_RUNTIME) return process.env.LIBREIDE_TS_RUNTIME;
  try {
    return require.resolve('web-tree-sitter/web-tree-sitter.wasm');
  } catch {
    return null;
  }
}

// Lazily require + init the wasm runtime. Returns null (never throws) when the
// optional dependency is absent.
function loadRuntime() {
  if (runtimeTried) return runtime;
  runtimeTried = true;
  try {
    // eslint-disable-next-line global-require
    const mod = require('web-tree-sitter');
    const wasmPath = resolveRuntimeWasm();
    if (!mod || typeof mod.Parser !== 'function' || !wasmPath || !exists(wasmPath)) {
      runtime = null;
      return null;
    }
    const ready = mod.Parser.init({ locateFile: () => wasmPath })
      .then(() => true)
      .catch(() => false);
    runtime = { mod, ready };
  } catch {
    runtime = null;
  }
  return runtime;
}

function isAvailable() {
  return Boolean(loadRuntime());
}

// Locate a grammar wasm. Bundles fetched by `scripts/fetch-treesitter.js` use
// the normalized `<id>.wasm`; the upstream `@vscode/tree-sitter-wasm` prebuilt
// set (used as a dev dependency for tests) uses `tree-sitter-<id>.wasm`.
function findGrammarPath(grammarId) {
  if (!config.grammarDir) return null;
  for (const name of [`${grammarId}.wasm`, `tree-sitter-${grammarId}.wasm`]) {
    const candidate = path.join(config.grammarDir, name);
    if (exists(candidate)) return candidate;
  }
  return null;
}

// Load (and cache) a grammar + its compiled query. Resolves to null when the
// grammar/query is missing, the runtime is unavailable, or compilation fails.
function ensureGrammar(grammarId) {
  if (grammars.has(grammarId)) return grammars.get(grammarId);
  const p = (async () => {
    const rt = loadRuntime();
    if (!rt) return null;
    const grammarPath = findGrammarPath(grammarId);
    const queryName = QUERY_FILE_BY_GRAMMAR[grammarId] || grammarId;
    const queryPath = path.join(config.queryDir || '', `${queryName}.scm`);
    if (!grammarPath || !exists(queryPath)) return null;
    if (!(await rt.ready)) return null;
    const { Language, Query } = rt.mod;
    const language = await Language.load(grammarPath);
    const query = new Query(language, fs.readFileSync(queryPath, 'utf8'));
    return { language, query };
  })().catch(() => null);
  grammars.set(grammarId, p);
  return p;
}

/**
 * Extract `{ name, line, kind }` symbols from tree-sitter query matches.
 *
 * Each match must expose a `name` capture and a `definition.<kind>` capture.
 * Definitions nested inside another captured definition are pruned so a class
 * yields one chunk (not one per method), mirroring the heuristic tier's
 * outermost-declaration behavior.
 *
 * Exposed for unit testing with a fake `query` (`{ matches(root) }`).
 */
function extractSymbols(query, root) {
  const found = [];
  for (const match of query.matches(root)) {
    let nameNode = null;
    let defNode = null;
    let kind = '';
    for (const cap of match.captures || []) {
      if (cap.name === 'name') nameNode = cap.node;
      else if (cap.name && cap.name.startsWith('definition.')) {
        kind = cap.name.slice('definition.'.length);
        defNode = cap.node;
      }
    }
    if (!nameNode || !defNode) continue;
    const name = String(nameNode.text || '').trim();
    if (!name) continue;
    const line = Number(nameNode.startPosition && nameNode.startPosition.row) + 1;
    if (!Number.isFinite(line) || line < 1) continue;
    found.push({
      name,
      line,
      kind: kind || 'declaration',
      _start: Number(defNode.startPosition && defNode.startPosition.row),
      _end: Number(defNode.endPosition && defNode.endPosition.row),
    });
  }

  // Outermost-first: sort by start, then widest, and drop anything that begins
  // before the previous kept definition ends (i.e. is nested inside it).
  found.sort((a, b) => a._start - b._start || b._end - a._end ||
    String(a.name).localeCompare(String(b.name)));

  const out = [];
  const seen = new Set();
  let lastEnd = -1;
  for (const s of found) {
    if (s._start <= lastEnd) continue;
    lastEnd = s._end;
    const key = `${s.line}\u0000${s.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: s.name, line: s.line, kind: s.kind });
  }
  out.sort((a, b) => a.line - b.line || a.name.localeCompare(b.name));
  return out;
}

/**
 * Symbols for `content` via Tree-sitter, or null when no grammar applies or the
 * tier is unavailable. Called from the embedding worker (never throws).
 *
 * @param {string} content
 * @param {string} ext file extension, with or without the leading dot
 * @returns {Promise<Array<{ name: string, line: number, kind: string }> | null>}
 */
async function treeSitterSymbols(content, ext) {
  const grammarId = grammarIdForExt(ext);
  if (!grammarId) return null;
  const text = String(content == null ? '' : content);
  if (!text.trim()) return null;

  const grammar = await ensureGrammar(grammarId);
  if (!grammar) return null;

  try {
    const { Parser } = loadRuntime().mod;
    const parser = new Parser();
    parser.setLanguage(grammar.language);
    const tree = parser.parse(text);
    if (!tree || !tree.rootNode) return null;
    try {
      // chunker's symbolSegments marks every symbol segment `kind: 'symbol'`,
      // so the derived @definition.* kind is informational here.
      return extractSymbols(grammar.query, tree.rootNode);
    } finally {
      try { tree.delete(); } catch { /* older builds */ }
      try { parser.delete(); } catch { /* older builds */ }
    }
  } catch {
    return null;
  }
}

// Test helper: drop all caches and configuration.
function __reset() {
  config.grammarDir = null;
  config.queryDir = null;
  config.runtimeWasmPath = null;
  grammars.clear();
  runtime = null;
  runtimeTried = false;
}

module.exports = {
  GRAMMAR_BY_EXT,
  configure,
  resolveDefaultDirs,
  grammarIdForExt,
  treeSitterSymbols,
  extractSymbols,
  isAvailable,
  __reset,
};
