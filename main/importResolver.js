'use strict';

const path = require('path');
const { isInsideWorkspace } = require('./codeEditor');
const { SIMPLE_IDENT_RE, declaredName } = require('./symbols');

// Extensions probed when a relative specifier omits one. Order matters:
// TypeScript/JavaScript first, then other common source files.
const REL_EXTENSIONS = [
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.vue', '.svelte', '.py', '.rb', '.go', '.rs',
  '.java', '.kt', '.php', '.cs', '.c', '.cpp', '.h', '.hpp',
];

function isRelativeSpecifier(spec) {
  return typeof spec === 'string' && (spec.startsWith('./') || spec.startsWith('../'));
}

// Split an import clause into the binding names we can look up in the target.
function clauseNames(clause) {
  const names = [];
  const c = String(clause || '').trim();

  // Default binding: `Thing`, `Thing, { a }`, `Thing from` (clause excludes from).
  const def = c.match(/^([A-Za-z_$][\w$]*)\s*(?:,|$)/);
  if (def) names.push(def[1]);

  // Named bindings: `{ a, b as c }` → [a, b].
  const brace = c.match(/\{([^}]*)\}/);
  if (brace) {
    for (const part of brace[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (SIMPLE_IDENT_RE.test(name)) names.push(name);
    }
  }

  return names;
}

/**
 * Parse a single import/require line into `{ spec, names }`, or null.
 * Handles ES imports, side-effect imports, CommonJS require, and Python
 * `from ... import ...`.
 */
function importBindings(line) {
  const src = String(line || '').trim();
  if (!src) return null;

  let m = src.match(/^import\s+(.+?)\s+from\s+['"]([^'"]+)['"]/);
  if (m) return { spec: m[2], names: clauseNames(m[1]) };

  m = src.match(/^import\s+['"]([^'"]+)['"]/);
  if (m) return { spec: m[1], names: [] };

  m = src.match(/^(?:const|let|var)\s+(.+?)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/);
  if (m) return { spec: m[2], names: clauseNames(m[1]) };

  m = src.match(/^from\s+([.\w/]+)\s+import\s+(.+)$/);
  if (m) {
    return {
      spec: m[1],
      names: m[2]
        .split(',')
        .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
        .filter((s) => SIMPLE_IDENT_RE.test(s)),
    };
  }

  return null;
}

/**
 * Resolve a relative specifier against the index, probing extensions and
 * `index.*`. Only returns paths that are inside an enabled root (symlink-safe).
 */
function resolveImport(spec, fromFile, roots, fileSet) {
  if (!isRelativeSpecifier(spec) || !fromFile) return null;
  const base = path.resolve(path.dirname(fromFile), spec);

  const candidates = [base];
  for (const ext of REL_EXTENSIONS) candidates.push(base + ext);
  for (const ext of REL_EXTENSIONS) candidates.push(path.join(base, 'index' + ext));

  for (const cand of candidates) {
    const abs = path.resolve(cand);
    if (!fileSet.has(abs)) continue;
    // Confinement: the resolved path must stay inside an enabled source root.
    if (!isInsideWorkspace(abs, roots)) continue;
    return abs;
  }
  return null;
}

// First line in `content` that declares `name`, or null.
function findDeclarationLine(content, name) {
  if (!name) return null;
  const lines = String(content).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (declaredName(lines[i]) === name) return { line: i + 1, text: lines[i] };
  }
  return null;
}

module.exports = {
  REL_EXTENSIONS,
  isRelativeSpecifier,
  clauseNames,
  importBindings,
  resolveImport,
  findDeclarationLine,
};
