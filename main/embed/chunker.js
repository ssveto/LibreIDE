'use strict';

// Symbol-aware code chunking.
//
// Splits a file into declaration-sized chunks. Prefers ctags symbols (passed in
// by the caller) for exact boundaries; falls back to column-0 declaration
// heuristics; then enforces line/char budgets so no chunk overflows the
// embedding model's input window.

const DEFAULT_MAX_LINES = 400;
// Keep chunks close to the embedding model's 512-token window: the tokenizer
// truncates `embedText`, so a chunk far larger than the window is embedded from
// only its first ~512 tokens and its tail is invisible to retrieval. ~2k chars
// is a conservative ceiling that still splits oversized classes/functions into
// consecutive pieces (id suffix `#n`) instead of one head-only vector.
const DEFAULT_MAX_CHARS = 800;

// A line that plausibly opens a top-level declaration. Anchored at column 0 so
// indented method bodies stay inside their enclosing chunk.
const DECL_START_RE =
  /^(?:export\s+|default\s+|public\s+|private\s+|protected\s+|static\s+|async\s+|abstract\s+|final\s+|pub\s+|unsafe\s+|extern\s+)*(?:function|def|func|fn|class|interface|type|enum|struct|trait|impl|module|namespace|const|let|var)\b/;

function looksBinary(content) {
  const s = String(content == null ? '' : content);
  if (s.includes('\u0000')) return true;
  const sample = s.slice(0, 4096);
  if (!sample) return false;
  let suspicious = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13) continue;
    if (c < 32 || c === 0xfffd) suspicious++;
  }
  return suspicious / sample.length > 0.1;
}

/** Segments derived from ctags symbols. Returns null when none are usable. */
function symbolSegments(lines, symbols) {
  const total = lines.length;
  const valid = (Array.isArray(symbols) ? symbols : [])
    .map((s) => ({
      name: s && s.name ? String(s.name) : null,
      kind: s && s.kind ? String(s.kind) : null,
      line: Number(s && s.line),
    }))
    .filter((s) => Number.isFinite(s.line) && s.line >= 1 && s.line <= total)
    .sort((a, b) => a.line - b.line || String(a.name || '').localeCompare(String(b.name || '')));

  if (valid.length === 0) return null;

  const segs = [];
  if (valid[0].line > 1) {
    segs.push({ start: 1, end: valid[0].line - 1, symbol: null, kind: 'header' });
  }
  for (let i = 0; i < valid.length; i++) {
    const start = valid[i].line;
    const end = i + 1 < valid.length ? Math.max(start, valid[i + 1].line - 1) : total;
    segs.push({ start, end, symbol: valid[i].name, kind: 'symbol' });
  }
  return segs;
}

/** Column-0 declaration boundaries; a single segment when nothing matches. */
function heuristicSegments(lines) {
  const segs = [];
  let start = 1;
  for (let i = 1; i <= lines.length; i++) {
    if (i > 1 && DECL_START_RE.test(lines[i - 1])) {
      segs.push({ start, end: i - 1, symbol: null, kind: 'window' });
      start = i;
    }
  }
  segs.push({ start, end: lines.length, symbol: null, kind: 'window' });
  return segs;
}

function trimSegment(lines, start, end) {
  let s = start;
  let e = end;
  while (s <= e && !String(lines[s - 1]).trim()) s++;
  while (e >= s && !String(lines[e - 1]).trim()) e--;
  return s > e ? null : { start: s, end: e };
}

/** Split [start,end] into pieces that respect the line and char budgets. */
function splitByBudget(lines, start, end, maxLines, maxChars) {
  const maxL = Number.isFinite(maxLines) && maxLines > 0 ? Math.floor(maxLines) : DEFAULT_MAX_LINES;
  const maxC = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : DEFAULT_MAX_CHARS;

  const pieces = [];
  let s = start;
  while (s <= end) {
    let e = s;
    let chars = 0;
    while (e <= end) {
      const len = String(lines[e - 1]).length + 1;
      const count = e - s + 1;
      // Always take at least one line; otherwise stop before the budget trips.
      if (count > 1 && (count > maxL || chars + len > maxC)) break;
      chars += len;
      e++;
    }
    pieces.push([s, e - 1]);
    s = e;
  }
  return pieces;
}

/**
 * @param {{ path?: string, relPath?: string, content: string, ext?: string, symbols?: Array<{name:string,line:number,kind?:string}>, maxLines?: number, maxChars?: number }} opts
 * @returns {Array<{ id, path, relPath, symbol, kind, startLine, endLine, text, embedText }>}
 */
function chunkFile({
  path,
  relPath,
  content,
  symbols,
  maxLines = DEFAULT_MAX_LINES,
  maxChars = DEFAULT_MAX_CHARS,
} = {}) {
  const text = String(content == null ? '' : content);
  if (!text.trim() || looksBinary(text)) return [];

  const lines = text.split(/\r?\n/);
  const rel = relPath ? String(relPath) : (path ? String(path) : '');
  const segs = symbolSegments(lines, symbols) || heuristicSegments(lines);

  const chunks = [];
  for (const seg of segs) {
    const trimmed = trimSegment(lines, seg.start, seg.end);
    if (!trimmed) continue;

    const pieces = splitByBudget(lines, trimmed.start, trimmed.end, maxLines, maxChars);
    pieces.forEach(([s, e], idx) => {
      const base = seg.symbol ? seg.symbol : `${s}-${e}`;
      const id = `${rel}::${base}${pieces.length > 1 ? `#${idx + 1}` : ''}`;
      const body = lines.slice(s - 1, e).join('\n');
      chunks.push({
        id,
        path: path || null,
        relPath: relPath || null,
        symbol: seg.symbol || null,
        kind: seg.kind || 'window',
        startLine: s,
        endLine: e,
        text: body,
        embedText: `${rel}${seg.symbol ? ` · ${seg.symbol}` : ''}\n${body}`,
      });
    });
  }
  return chunks;
}

module.exports = {
  DEFAULT_MAX_LINES,
  DEFAULT_MAX_CHARS,
  DECL_START_RE,
  looksBinary,
  symbolSegments,
  heuristicSegments,
  trimSegment,
  splitByBudget,
  chunkFile,
};
