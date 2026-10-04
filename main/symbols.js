'use strict';

const { spawnSync } = require('child_process');

// Language-agnostic declaration heuristics. Phase 4 will add a ctags tier in
// front of these; callers should treat the results as best-effort.

const SIMPLE_IDENT_RE = /^[A-Za-z_$][\w$]*$/;

const DECL_KEYWORDS = [
  'function', 'def', 'func', 'fn', 'class', 'interface', 'type', 'enum',
  'struct', 'trait', 'impl', 'module', 'namespace', 'const', 'let', 'var',
];

const DECL_RE = new RegExp(
  '(?:^|[\\s;(])(?:export\\s+|default\\s+|public\\s+|private\\s+|protected\\s+' +
    '|static\\s+|async\\s+|abstract\\s+|final\\s+|pub\\s+|unsafe\\s+|extern\\s+)*' +
    '(?:' + DECL_KEYWORDS.join('|') + ')\\s+\\**\\s*([A-Za-z_$][\\w$]*)'
);

// Go receiver methods: `func (r *T) Name(...)`.
const GO_METHOD_RE = /^\s*func\s*\([^)]*\)\s*([A-Za-z_$][\w$]*)/;

// Bare method / function form: `name(...) {`, `name(a): T {`, `name = (..) =>`.
const METHOD_RE = /^\s*(?:async\s+|static\s+|public\s+|private\s+|protected\s+|final\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^={]+)?\s*(?:[{=]|=>)/;

// Object property method: `name: function ...`.
const FUNC_PROP_RE = /^\s*([A-Za-z_$][\w$]*)\s*:\s*(?:async\s+)?function\b/;

const CONTROL = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'delete',
  'typeof', 'await', 'throw', 'do', 'else', 'try', 'with', 'match', 'loop',
  'function', 'in', 'of', 'case', 'when', 'unless', 'until', 'yield',
  'super', 'this', 'import', 'export', 'from',
]);

function declaredName(line) {
  let m = line.match(DECL_RE);
  if (m) return m[1];
  m = line.match(GO_METHOD_RE);
  if (m) return m[1];
  m = line.match(METHOD_RE);
  if (m && !CONTROL.has(m[1])) return m[1];
  m = line.match(FUNC_PROP_RE);
  if (m) return m[1];
  return null;
}

function looksLikeDefinition(line, query) {
  if (!query || !SIMPLE_IDENT_RE.test(query)) return false;
  return declaredName(String(line)) === query;
}

// First declared name anywhere in a snippet body (used to give an item a
// stable symbol id).
function firstDeclaredName(text) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const name = declaredName(line);
    if (name) return name;
  }
  return null;
}

// ---------------------------------------------------------------------------
// ctags tier
//
// Mirrors search.js's ripgrep strategy: prefer universal-ctags when present,
// fall back to the heuristics above otherwise. ctags gives exact symbol names
// and definition lines across many languages.
// ---------------------------------------------------------------------------

let ctagsAvailable = null;

function isCtagsAvailable() {
  if (ctagsAvailable !== null) return ctagsAvailable;
  try {
    const r = spawnSync('ctags', ['--version'], { encoding: 'utf-8' });
    // Universal Ctags is required: exuberant ctags cannot emit JSON.
    ctagsAvailable = r.status === 0 && /Universal Ctags/i.test(r.stdout || '');
  } catch {
    ctagsAvailable = false;
  }
  return ctagsAvailable;
}

// Parse universal-ctags `--output-format=json` output into `{ name, line, kind }`.
function parseCtagsJson(stdout) {
  const out = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] !== '{') continue;
    let tag;
    try { tag = JSON.parse(trimmed); } catch { continue; }
    if (!tag || tag._type !== 'tag' || !tag.name) continue;
    const lineNo = Number(tag.line);
    if (!Number.isFinite(lineNo) || lineNo <= 0) continue;
    const kind = typeof tag.kind === 'string' ? tag.kind : (tag.kind && tag.kind.name) || '';
    out.push({ name: String(tag.name), line: lineNo, kind });
  }
  return out;
}

const fileSymbolCache = new Map(); // `${path}\0${mtimeMs}` -> symbols

/**
 * Symbols declared in `filePath`, via ctags. Returns [] when ctags is missing
 * or the file cannot be parsed. Cached by path + mtime.
 */
function getFileSymbols(filePath, mtimeMs) {
  if (!filePath || !isCtagsAvailable()) return [];
  const key = `${filePath}\0${mtimeMs == null ? '' : mtimeMs}`;
  if (fileSymbolCache.has(key)) return fileSymbolCache.get(key);

  let symbols = [];
  try {
    const r = spawnSync(
      'ctags',
      ['--output-format=json', '--fields=+n', '-f', '-', filePath],
      { encoding: 'utf-8', timeout: 5000, maxBuffer: 8 * 1024 * 1024 }
    );
    if (r.status === 0 && r.stdout) symbols = parseCtagsJson(r.stdout);
  } catch {
    symbols = [];
  }

  fileSymbolCache.set(key, symbols);
  return symbols;
}

module.exports = {
  SIMPLE_IDENT_RE,
  declaredName,
  looksLikeDefinition,
  firstDeclaredName,
  isCtagsAvailable,
  parseCtagsJson,
  getFileSymbols,
};
