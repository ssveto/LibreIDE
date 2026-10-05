'use strict';

// Built-in, dependency-free symbol extraction for chunking.
//
// The semantic index wants declaration-sized chunks. ctags gives exact symbols
// when installed, but it is optional; this module is the always-available
// fallback so chunk boundaries follow real declarations instead of arbitrary
// column-0 / 400-line windows (which mangle IIFE-wrapped files and give CSS/HTML
// a single giant chunk).
//
// Output matches main/symbols.js ctags output: [{ name, line, kind }], 1-based
// `line`, so main/embed/chunker.js's symbolSegments consumes it unchanged.

const { declaredName } = require('../symbols');
const { languageFor, familyFor } = require('../snippet');

function extOf(ext) {
  const e = String(ext || '').toLowerCase();
  if (!e) return '';
  return e.startsWith('.') ? e : `.${e}`;
}

function indentWidth(line) {
  const m = String(line).match(/^[ \t]*/)[0];
  let w = 0;
  for (const ch of m) w += ch === '\t' ? 4 : 1;
  return w;
}

// Quote/comment-aware brace delta for one line. Block comments and template
// interpolations are not tracked across lines — best-effort, like snippet.js.
function braceDelta(line) {
  let delta = 0;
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
    if (ch === '{') delta++;
    else if (ch === '}') delta--;
  }
  return delta;
}

// Brace languages (js/ts/java/c/cpp/cs/go/rs/php/...). Emits the outermost
// declaration at each nesting level: a line is a symbol when declaredName()
// recognizes it and no declaration is already open. This handles both normal
// files and IIFE-wrapped ones (ui/renderer.js) without emitting nested
// functions as separate top-level chunks.
function braceSymbols(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let depth = 0;
  let active = null; // depth of the innermost open declaration

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (active !== null && depth <= active) active = null;

    if (trimmed) {
      const name = declaredName(trimmed);
      if (name && active === null) {
        out.push({ name, line: i + 1, kind: 'declaration' });
        active = depth;
      }
    }

    depth += braceDelta(raw);
    if (depth < 0) depth = 0;
  }
  return out;
}

// Indent languages (python/ruby/...): declarations at the file's minimum
// indentation, so nested methods are folded into their class.
function indentSymbols(text) {
  const lines = text.split(/\r?\n/);
  let minIndent = Infinity;
  for (const l of lines) {
    if (l.trim()) minIndent = Math.min(minIndent, indentWidth(l));
  }
  if (!Number.isFinite(minIndent)) return [];

  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim() || indentWidth(l) !== minIndent) continue;
    const name = declaredName(l.trim());
    if (name) out.push({ name, line: i + 1, kind: 'declaration' });
  }
  return out;
}

// CSS/SCSS/LESS/SASS: selector / at-rule lines that open a block.
function cssSymbols(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
    if (!trimmed.endsWith('{')) continue;
    const name = trimmed.slice(0, -1).trim();
    if (!name) continue;
    out.push({ name, line: i + 1, kind: 'declaration' });
  }
  return out;
}

// HTML/Vue/Svelte: opening tags at the shallowest indentation.
function htmlSymbols(text) {
  const lines = text.split(/\r?\n/);
  let minIndent = Infinity;
  for (const l of lines) {
    if (/^\s*<[a-zA-Z]/.test(l) && !/^\s*<\//.test(l)) {
      minIndent = Math.min(minIndent, indentWidth(l));
    }
  }
  if (!Number.isFinite(minIndent)) return [];

  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (indentWidth(lines[i]) !== minIndent) continue;
    const m = lines[i].match(/^\s*<([a-zA-Z][\w-]*)/);
    if (m) out.push({ name: m[1], line: i + 1, kind: 'declaration' });
  }
  return out;
}

// Markdown: headings become section boundaries.
function markdownSymbols(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (m) out.push({ name: m[2].trim(), line: i + 1, kind: 'declaration' });
  }
  return out;
}

/**
 * Best-effort symbols for `content`. Returns [] for unsupported languages.
 * @param {string} content
 * @param {string} ext file extension, with or without the leading dot
 * @returns {Array<{ name: string, line: number, kind: string }>}
 */
function heuristicSymbols(content, ext) {
  const text = String(content == null ? '' : content);
  if (!text.trim()) return [];
  const language = languageFor(extOf(ext));

  if (language === 'css' || language === 'scss' || language === 'less' || language === 'sass') {
    return cssSymbols(text);
  }
  if (language === 'html' || language === 'vue' || language === 'svelte') {
    return htmlSymbols(text);
  }
  if (language === 'md') return markdownSymbols(text);

  const family = familyFor(language);
  if (family === 'indent') return indentSymbols(text);
  if (family === 'brace') return braceSymbols(text);
  return [];
}

module.exports = { heuristicSymbols };
