'use strict';

const path = require('path');

const MAX_SNIPPET_LINES = 400;
const MAX_IMPORT_LINES = 40;
const FALLBACK_CONTEXT = 10;
const MAX_SIGNATURE_EXTEND = 12;

const EXT_LANGUAGE = {
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'jsx',
  '.ts': 'ts', '.tsx': 'tsx',
  '.py': 'py', '.rb': 'rb', '.go': 'go', '.rs': 'rs',
  '.java': 'java', '.kt': 'kt', '.kts': 'kt', '.swift': 'swift',
  '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp',
  '.hpp': 'cpp', '.cs': 'cs', '.php': 'php',
  '.css': 'css', '.scss': 'scss', '.less': 'less', '.sass': 'sass',
  '.html': 'html', '.htm': 'html', '.vue': 'vue', '.svelte': 'svelte',
  '.md': 'md', '.mdx': 'md', '.markdown': 'md',
  '.json': 'json', '.xml': 'xml', '.yaml': 'yaml', '.yml': 'yaml',
  '.toml': 'toml', '.ini': 'ini', '.cfg': 'ini', '.conf': 'ini',
  '.sh': 'sh', '.bash': 'sh', '.zsh': 'sh', '.fish': 'sh',
  '.ps1': 'sh', '.bat': 'sh', '.sql': 'sql', '.graphql': 'graphql', '.gql': 'graphql',
};

const BRACE_LANGS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'java', 'kt', 'swift', 'c', 'cpp', 'cs',
  'php', 'go', 'rs', 'css', 'scss', 'less', 'sass', 'vue', 'svelte', 'json',
]);
const INDENT_LANGS = new Set(['py', 'yaml', 'rb', 'sh', 'toml', 'ini']);

// Generic header recognition: imports/requires/includes plus the bare quoted
// paths that Go's `import ( ... )` block uses. Only ever applied to the top of
// the file, before the first real statement.
const IMPORT_RE = new RegExp(
  '^\\s*(' +
    'import\\b|from\\b|export\\s+\\{?|' +
    'use\\b|using\\b|require\\b|' +
    '#\\s*(include|import)\\b|' +
    'package\\b|mod\\b|pub\\s+(use|mod)\\b|extern\\s+crate\\b|' +
    'source\\b|' +
    '@(import|use|forward|charset|require)\\b|' +
    'const\\s+[^=]+=\\s*require\\(|' +
    '["\'][\\w./@-]+["\']' +
  ')'
);

const COMMENT_RE = /^\s*(\/\/|\/\*|\*|--|<!--)/;
const PY_COMMENT_RE = /^\s*#(?!\s*include)/;

function languageFor(ext) {
  return EXT_LANGUAGE[(ext || '').toLowerCase()] || 'text';
}

function familyFor(language) {
  if (BRACE_LANGS.has(language)) return 'brace';
  if (INDENT_LANGS.has(language)) return 'indent';
  return 'other';
}

// Quote/comment-aware brace tokens for a single line. Multi-line block
// comments and template-literal interpolations are not tracked across lines —
// this is a best-effort heuristic, not a parser.
function braceTokens(line) {
  const toks = [];
  let quote = null;
  let esc = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '/' && line[i + 1] === '/') break;
    if (ch === '{') toks.push('{');
    else if (ch === '}') toks.push('}');
  }
  return toks;
}

function findOpener(lines, from) {
  let need = 0;
  for (let j = from; j >= 0; j--) {
    const toks = braceTokens(lines[j]);
    for (let c = toks.length - 1; c >= 0; c--) {
      if (toks[c] === '}') {
        need++;
      } else {
        need--;
        if (need < 0) return j;
      }
    }
  }
  return -1;
}

const CONTROL_RE = /^\s*(if|for|while|switch|catch|do|else|with|match|loop|try|finally)\b/;

function looksLikeDeclaration(trimmed, language) {
  if (!trimmed) return false;
  if (CONTROL_RE.test(trimmed)) return false;
  if (/^\s*return\b/.test(trimmed)) return false;

  if (language === 'css' || language === 'scss' || language === 'less' || language === 'sass') {
    // Selectors / at-rules: any non-control line that opens a block.
    return /^\s*[.#@&:\[*]?[^{};]*\{\s*$/.test(trimmed) && !trimmed.startsWith('//');
  }

  if (/^\s*(export|default|public|private|protected|static|async|abstract|declare)\b/.test(trimmed)) return true;
  if (/\b(function|class|interface|enum|namespace|struct|impl|trait|def|func|fn|constructor)\b/.test(trimmed)) return true;
  if (/=>/.test(trimmed)) return true;
  if (/^\s*(const|let|var)\s+[\w$]+\s*=/.test(trimmed)) return true;
  if (/^\s*[\w$]+\s*\([^)]*\)\s*(:\s*[^{}]+)?\{\s*$/.test(trimmed)) return true;
  if (/^\s*[\w$]+\s*:\s*(async\s+)?function\b/.test(trimmed)) return true;
  return false;
}

// Innermost enclosing *declaration* (function/class/type/selector) rather than
// the innermost block, so a hit inside `if` still yields the surrounding
// function. Falls back to the innermost block when no declaration is found.
function findDeclarationOpener(lines, from, language) {
  let fallback = -1;
  let cursor = from;
  while (cursor >= 0) {
    const opener = findOpener(lines, cursor);
    if (opener === -1) break;
    if (looksLikeDeclaration(lines[opener].trim(), language)) return opener;
    if (fallback === -1) fallback = opener;
    cursor = opener - 1;
  }
  return fallback;
}

function findCloser(lines, opener) {
  let bal = 0;
  for (let k = opener; k < lines.length; k++) {
    for (const t of braceTokens(lines[k])) bal += t === '{' ? 1 : -1;
    if (bal <= 0) return k;
  }
  return lines.length - 1;
}

function continuesSignature(prevTrim) {
  if (!prevTrim) return false;
  if (COMMENT_RE.test(prevTrim) || PY_COMMENT_RE.test(prevTrim)) return true;
  if (/^[@#]/.test(prevTrim)) return true;
  if (/[,(]$/.test(prevTrim)) return true;
  if (/[=:>]$/.test(prevTrim)) return true;
  if (/^(export|default|public|private|protected|static|async|abstract|declare)\b/.test(prevTrim)) return true;
  if (/\(/.test(prevTrim) && /\)\s*:?\s*[\w<>[\]]*\s*$/.test(prevTrim)) return true;
  return false;
}

function extendStart(lines, opener) {
  let start = opener;
  for (let k = opener - 1; k >= 0 && opener - k <= MAX_SIGNATURE_EXTEND; k--) {
    const t = lines[k].trim();
    if (t === '') break;
    if (continuesSignature(t)) { start = k; continue; }
    break;
  }
  return start;
}

function indentWidth(line) {
  const m = line.match(/^[ \t]*/)[0];
  let w = 0;
  for (const ch of m) w += ch === '\t' ? 4 : 1;
  return w;
}

function findIndentDecl(lines, from) {
  const matchIndent = indentWidth(lines[from]);
  for (let j = from; j >= 0; j--) {
    if (!/^\s*(async\s+)?(def|class)\s+\w+/.test(lines[j])) continue;
    const ind = indentWidth(lines[j]);
    if (j === from || ind < matchIndent) return j;
  }
  return -1;
}

function findIndentEnd(lines, decl) {
  const declIndent = indentWidth(lines[decl]);
  let end = decl;
  for (let k = decl + 1; k < lines.length; k++) {
    const t = lines[k];
    if (t.trim() === '') continue;
    if (indentWidth(t) > declIndent) { end = k; continue; }
    break;
  }
  return end;
}

function fallbackWindow(lines, i) {
  return {
    start: Math.max(0, i - FALLBACK_CONTEXT),
    end: Math.min(lines.length - 1, i + FALLBACK_CONTEXT),
  };
}

function isImportLine(trimmed, language) {
  if (COMMENT_RE.test(trimmed)) return true;
  if (language !== 'py' && PY_COMMENT_RE.test(trimmed)) return true;
  if (trimmed.startsWith('#!')) return true;
  return IMPORT_RE.test(trimmed);
}

function extractImports(lines, language) {
  const out = [];
  for (let i = 0; i < lines.length && out.length < MAX_IMPORT_LINES; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === '') {
      if (out.length) break;
      continue;
    }
    if (isImportLine(trimmed, language)) { out.push(lines[i]); continue; }
    break;
  }
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  return out.join('\n');
}

/**
 * Best-effort extraction of the declaration enclosing `matchLine` (1-based),
 * plus the file's leading imports.
 */
function extractSnippet(content, matchLine, ext) {
  const lines = String(content).split(/\r?\n/);
  if (lines.length === 0) {
    return { startLine: 1, endLine: 1, imports: '', body: '', language: 'text', heuristic: 'empty' };
  }

  const i = Math.max(0, Math.min(lines.length - 1, matchLine - 1));
  const language = languageFor(ext);
  const family = familyFor(language);

  let start = -1;
  let end = -1;
  let heuristic = 'fallback';

  if (family === 'brace') {
    const opener = findDeclarationOpener(lines, i, language);
    if (opener !== -1) {
      start = extendStart(lines, opener);
      end = findCloser(lines, opener);
      heuristic = 'brace';
    }
  } else if (family === 'indent') {
    const decl = findIndentDecl(lines, i);
    if (decl !== -1) {
      start = decl;
      end = findIndentEnd(lines, decl);
      heuristic = 'indent';
    }
  }

  if (start === -1 || end < start) {
    const w = fallbackWindow(lines, i);
    start = w.start;
    end = w.end;
    heuristic = 'fallback';
  }

  if (end - start + 1 > MAX_SNIPPET_LINES) {
    const half = Math.floor(MAX_SNIPPET_LINES / 2);
    start = Math.max(0, i - half);
    end = Math.min(lines.length - 1, start + MAX_SNIPPET_LINES - 1);
    heuristic = 'clamped';
  }

  return {
    startLine: start + 1,
    endLine: end + 1,
    imports: extractImports(lines, language),
    body: lines.slice(start, end + 1).join('\n'),
    language,
    heuristic,
  };
}

module.exports = {
  extractSnippet,
  languageFor,
  familyFor,
  MAX_SNIPPET_LINES,
};
