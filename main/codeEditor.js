const path = require('path');
const fs = require('fs');

// A block is an optional `FILE: <path>` header (or a bare path line, kept for
// backwards compatibility) followed by a SEARCH/REPLACE body. Prose before,
// between, and after blocks is ignored by design — models narrate their plan.
// The text after `>>>>>>> REPLACE` is an optional match policy (`ALL`, `#N`,
// `REGEX`, `REGEX ALL`, `REGEX i`, …) parsed by `parseMatchPolicy`. The bare
// path alternative refuses `ACTION:`/`INCLUDE:` lines so workspace-rename
// headers are not mistaken for filenames.
const BLOCK_RE = /^(?:FILE:\s*(.+?)\s*|(?!\s*(?:ACTION|INCLUDE)\s*:)([^\n<>=]+?)\s*)\r?\n<<<<<<< SEARCH\r?\n([\s\S]*?)\r?\n?=======\r?\n([\s\S]*?)\r?\n?>>>>>>> REPLACE([^\n]*)$/gm;

// Standalone `ACTION: DELETE FILE: path` line.
const DELETE_FILE_RE = /^\s*ACTION:\s*DELETE\s+FILE:\s*(.+?)\s*$/gm;

// Workspace-wide rename: `ACTION: REPLACE ALL IN SOURCES` plus an optional
// `INCLUDE:` glob list, followed by a SEARCH/REPLACE body. `parseEdits` only
// describes it; main expands it into ordinary per-file edits before validation.
const SOURCE_RENAME_RE = /^[ \t]*ACTION:\s*REPLACE\s+ALL\s+IN\s+SOURCES[ \t]*\r?\n(?:[ \t]*INCLUDE:[ \t]*(.+?)[ \t]*\r?\n)?<<<<<<< SEARCH\r?\n([\s\S]*?)\r?\n?=======\r?\n([\s\S]*?)\r?\n?>>>>>>> REPLACE([^\n]*)$/gm;

// Tiers returned by `locate`. `exact` is a character-for-character match.
// `whitespace` ignores line endings and reconciles a uniform indentation shift
// while preserving each line's indentation depth relative to the block.
const MATCH_TIERS = ['exact', 'whitespace'];

// Upper bound on one `REPLACE ALL` block so a runaway literal or pattern cannot
// rewrite an unbounded number of sites without a narrower SEARCH or scope.
const MAX_REPLACE_ALL = 2000;

// Largest original/updated pair embedded in a `previewEdits` result for the
// interactive merge view. Larger files fall back to the text diff so the
// renderer never has to hold a huge CodeMirror document.
const MAX_PREVIEW_EMBED_BYTES = 256 * 1024;

// Restore points live under `<workspace>/.libreide/backups/` when the target is
// inside a known workspace, keeping the user's tree (and `git status`) clean.
// The `.libreIDE-*.bak` filename suffix is preserved so the indexer/search
// exclusions that match on it keep working. When no workspace contains the
// path (unit tests, stray absolute paths), fall back to colocating the backup.
const BACKUP_DIR = '.libreide';
const BACKUP_SUBDIR = 'backups';

function backupLocation(absPath, workspaces = []) {
  const abs = path.resolve(absPath);
  for (const ws of workspaces || []) {
    const wsAbs = path.resolve(ws);
    const rel = path.relative(wsAbs, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return {
        dir: path.join(wsAbs, BACKUP_DIR, BACKUP_SUBDIR, path.dirname(rel)),
        base: path.basename(rel),
      };
    }
  }
  return null;
}

function writeBackup(absPath, content, stamp, seq, workspaces = []) {
  const loc = backupLocation(absPath, workspaces);
  if (!loc) {
    const bakPath = `${absPath}.libreIDE-${stamp}-${seq}.bak`;
    fs.writeFileSync(bakPath, content, 'utf8');
    return bakPath;
  }
  fs.mkdirSync(loc.dir, { recursive: true });
  const bakPath = path.join(loc.dir, `${loc.base}.libreIDE-${stamp}-${seq}.bak`);
  fs.writeFileSync(bakPath, content, 'utf8');
  return bakPath;
}


function normalizeEol(s) {
  return String(s).replace(/\r\n/g, '\n');
}

function countOccurrences(str, sub) {
  if (!sub) return 0;
  let count = 0;
  let pos = 0;
  while ((pos = str.indexOf(sub, pos)) !== -1) {
    count++;
    pos += sub.length;
  }
  return count;
}

// Parse the text following `>>>>>>> REPLACE` into a match policy. Unrecognized
// prose is ignored, so `>>>>>>> REPLACE (applied)` keeps the default unique
// match. Returns null for the default so edits without a policy keep their
// original object shape (and stay equal to pre-existing parsed edits).
function parseMatchPolicy(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  const tokens = text.replace(/[()[\]{},]/g, ' ').split(/\s+/).filter(Boolean);

  let sawAll = false;
  let sawRegex = false;
  let sawIndex = 0;
  for (const rawTok of tokens) {
    const tok = rawTok.toUpperCase();
    if (tok === 'ALL') { sawAll = true; continue; }
    if (tok === 'REGEX') { sawRegex = true; continue; }
    const num = tok.match(/^#?(\d+)$/);
    if (num) { sawIndex = Number(num[1]); continue; }
  }
  if (!sawAll && !sawRegex && !sawIndex) return null;

  // Flags are only meaningful with REGEX. Scan separately so a prose word is
  // never treated as a flag.
  let flags = '';
  if (sawRegex) {
    for (const rawTok of tokens) {
      const tok = rawTok.toLowerCase();
      if (tok === 'regex' || tok === 'all') continue;
      if (/^[imsuy]+$/.test(tok) && tok.length <= 5) {
        for (const ch of tok) if (!flags.includes(ch)) flags += ch;
      }
    }
  }

  return { regex: sawRegex, all: sawAll, index: sawIndex, flags };
}

// Leading-whitespace width of a line, counting a tab as 4 (matches snippet.js).
function indentWidth(line) {
  const m = (line.match(/^[ \t]*/) || [''])[0];
  let w = 0;
  for (const ch of m) w += ch === '\t' ? 4 : 1;
  return w;
}

// Strip a uniform amount of leading indentation from every non-blank line.
function dedent(text) {
  const lines = normalizeEol(text).split('\n');
  let min = Infinity;
  for (const line of lines) {
    if (line.trim() === '') continue;
    min = Math.min(min, indentWidth(line));
  }
  if (!Number.isFinite(min) || min === 0) return lines.join('\n');
  return lines.map((line) => {
    if (line.trim() === '') return '';
    let removed = 0;
    let i = 0;
    while (i < line.length && removed < min && (line[i] === ' ' || line[i] === '\t')) {
      removed += line[i] === '\t' ? 4 : 1;
      i++;
    }
    return line.slice(i);
  }).join('\n');
}

// Apply `dedent`'s common indent to `text` so a replacement lands at the same
// depth as the code it replaces.
function reindent(text, width) {
  if (!width || width <= 0) return normalizeEol(text);
  const pad = ' '.repeat(width);
  return normalizeEol(text)
    .split('\n')
    .map((line) => (line.trim() === '' ? '' : pad + line))
    .join('\n');
}

// Locate `search` inside `content`, trying progressively looser tiers against
// the default unique-match policy. Returns { start, end, tier } on a unique
// match, or { error } otherwise. Strict tier only: a fuzzy hit must still be
// unambiguous.
function locate(content, search) {
  const hay = normalizeEol(content);
  const needle = normalizeEol(search);

  if (!needle) {
    return { error: 'SEARCH block is empty' };
  }

  // Tier 1: exact.
  const exact = findLiteralMatches(hay, needle);
  if (exact.length === 1) {
    return { start: exact[0].start, end: exact[0].end, tier: 'exact' };
  }
  if (exact.length > 1) {
    return { error: `SEARCH block matches ${exact.length} times; must be unique` };
  }

  // Tier 2: line endings + uniform indentation shift.
  const ws = locateAllNormalized(hay, needle);
  if (ws.length === 1) return ws[0];
  if (ws.length > 1) {
    return { error: `SEARCH block matches ${ws.length} times; must be unique` };
  }

  return { error: 'SEARCH block not found in target file' };
}

// All non-overlapping exact occurrences of `needle` in `hay`.
function findLiteralMatches(hay, needle) {
  const out = [];
  if (!needle) return out;
  let pos = 0;
  while ((pos = hay.indexOf(needle, pos)) !== -1) {
    out.push({ start: pos, end: pos + needle.length });
    pos += needle.length;
  }
  return out;
}

// Find every line-range in `hay` whose lines equal the needle's after
// normalizing line endings and removing each block's common indentation.
// Relative indentation within the block is preserved, so nested structure must
// still line up. Returns an array (possibly empty) of char-offset matches.
function locateAllNormalized(hay, needle) {
  const hayLines = hay.split('\n');
  const needleLines = needle.split('\n');
  // Trailing newline in the needle should not require a phantom empty line.
  while (needleLines.length > 1 && needleLines[needleLines.length - 1] === '') {
    needleLines.pop();
  }

  const key = (line) => line.replace(/\s+$/, '');
  const target = dedent(needleLines.join('\n')).split('\n').map(key);
  if (target.every((l) => l === '')) return [];

  const hayNorm = hayLines.map(key);
  const matches = [];
  for (let i = 0; i + target.length <= hayNorm.length; i++) {
    // The candidate window shares indentation depth with the block; dedent it
    // the same way before comparing so a uniform shift still matches.
    const windowText = hayLines.slice(i, i + target.length).join('\n');
    const window = dedent(windowText).split('\n').map(key);
    if (window.length === target.length && window.every((l, j) => l === target[j])) {
      const endLine = i + target.length - 1;
      matches.push({
        start: lineStartOffset(hayLines, i),
        end: lineStartOffset(hayLines, endLine) + hayLines[endLine].length,
        tier: 'whitespace',
        startLine: i,
        endLine,
        indentWidth: indentWidth(hayLines[i] || ''),
      });
    }
  }
  return matches;
}

function lineStartOffset(lines, index) {
  let off = 0;
  for (let i = 0; i < index; i++) off += lines[i].length + 1; // +1 for '\n'
  return off;
}

// Monotonic suffix so two edits to the same file within the same millisecond
// do not overwrite each other's backup.
let backupSeq = 0;

function normalizePath(p) {
  if (!p) return '';
  return path.resolve(p);
}

// Resolve symlinks so a link placed inside a workspace cannot point outside it.
// Falls back to the lexical path when the target does not exist yet.
function realPath(p) {
  const abs = normalizePath(p);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function isInsideWorkspace(filePath, workspaces = []) {
  if (!filePath) return false;
  const abs = realPath(filePath);
  return workspaces.some((ws) => {
    const wsAbs = realPath(ws);
    if (abs === wsAbs) return true;
    const rel = path.relative(wsAbs, abs);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}

function resolveInWorkspace(relPath, workspaces = []) {
  if (!relPath) return null;
  
  // If already absolute, return directly if inside a workspace
  if (path.isAbsolute(relPath)) {
    return isInsideWorkspace(relPath, workspaces) && fs.existsSync(relPath) ? relPath : null;
  }

  for (const ws of workspaces) {
    const abs = path.resolve(ws, relPath);
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

function relativeToAnyWorkspace(absPath, workspaces = []) {
  const abs = normalizePath(absPath);
  for (const ws of workspaces) {
    const wsAbs = normalizePath(ws);
    const rel = path.relative(wsAbs, abs);
    if (rel === '') return path.basename(abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel;
    }
  }
  return path.basename(absPath);
}

function parseEdits(text) {
  const src = normalizeEol(text);
  const edits = [];
  let match;

  // Workspace-wide renames first: they carry no FILE: header, so the regular
  // block scanner deliberately skips them.
  SOURCE_RENAME_RE.lastIndex = 0;
  while ((match = SOURCE_RENAME_RE.exec(src)) !== null) {
    const oldText = match[2];
    const newText = match[3];
    if (!oldText.trim()) continue;
    const include = (match[1] || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const edit = { file: '', oldText, newText, action: 'replace-in-sources', include };
    const policy = parseMatchPolicy(match[4]);
    if (policy) edit.policy = policy;
    edits.push(edit);
  }

  BLOCK_RE.lastIndex = 0;
  while ((match = BLOCK_RE.exec(src)) !== null) {
    const file = (match[1] || match[2] || '').trim();
    if (!file) continue;
    const oldText = match[3];
    const newText = match[4];
    const action = oldText.trim() === '' ? 'create' : (newText.trim() === '' ? 'delete-code' : 'replace');
    const edit = { file, oldText, newText, action };
    const policy = parseMatchPolicy(match[5]);
    if (policy) edit.policy = policy;
    edits.push(edit);
  }

  DELETE_FILE_RE.lastIndex = 0;
  while ((match = DELETE_FILE_RE.exec(src)) !== null) {
    const file = match[1].trim();
    if (!file) continue;
    edits.push({ file, oldText: '', newText: '', action: 'delete-file' });
  }

  return edits;
}

// Resolve a target file for an edit. `create` targets may not exist yet; every
// other action requires an existing file located inside a workspace.
function resolveTarget(e, workspaces) {
  if (e.action === 'replace-in-sources') {
    return { error: 'Workspace rename must be expanded before validation' };
  }
  if (e.action === 'create') {
    // Prefer the first workspace for a not-yet-existing relative path.
    if (path.isAbsolute(e.file)) {
      if (!isInsideWorkspace(e.file, workspaces)) {
        return { error: `File outside workspaces: ${e.file}` };
      }
      return { absPath: normalizePath(e.file) };
    }
    if (workspaces.length === 0) return { error: 'No workspace configured' };
    const absPath = normalizePath(path.resolve(workspaces[0], e.file));
    if (!isInsideWorkspace(absPath, workspaces)) {
      return { error: `File outside workspaces: ${e.file}` };
    }
    return { absPath };
  }

  const absPath = resolveInWorkspace(e.file, workspaces);
  if (!absPath || !fs.existsSync(absPath)) {
    return { error: `File not found: ${e.file}` };
  }
  if (!isInsideWorkspace(absPath, workspaces)) {
    return { error: `File outside workspaces: ${e.file}` };
  }
  return { absPath };
}

// Validate a single edit against the current on-disk state. Returns the edit
// with `absPath`, `match` (locate result) and `error` populated. Never throws.
function validateEdit(e, workspaces = []) {
  const target = resolveTarget(e, workspaces);
  if (target.error) return { ...e, error: target.error };
  const { absPath } = target;

  try {
    if (e.action === 'create') {
      if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
        return { ...e, absPath, error: `File already exists: ${e.file}` };
      }
      return { ...e, absPath, action: 'create', ok: true };
    }

    if (e.action === 'delete-file') {
      const stat = fs.statSync(absPath);
      if (!stat.isFile()) {
        return { ...e, absPath, error: `Not a file: ${e.file}` };
      }
      return { ...e, absPath, action: 'delete-file', ok: true };
    }

    const content = fs.readFileSync(absPath, 'utf8');
    const resolved = resolveMatches(content, e);
    if (resolved.error) return { ...e, absPath, error: resolved.error };

    const first = resolved.ops[0];
    return {
      ...e,
      absPath,
      ok: true,
      tier: resolved.tier,
      ops: resolved.ops,
      match: { start: first.start, end: first.end, tier: first.tier, indentWidth: first.indentWidth },
    };
  } catch (err) {
    return { ...e, absPath, error: err.message };
  }
}

function validateEdits(edits, workspaces = []) {
  const validated = edits.map((e) => validateEdit(e, workspaces));
  return { ok: validated.every((e) => e.ok), edits: validated };
}

// Build the replacement text for a matched block, reconciling indentation when
// the match came from a fuzzy tier.
function replacementFor(e, match) {
  let next = e.newText;
  if (match && match.tier && match.tier !== 'exact' && e.oldText) {
    const baseline = indentWidth(e.oldText.split('\n')[0] || '');
    if (baseline !== match.indentWidth) {
      next = reindent(next, match.indentWidth - baseline);
    }
  }
  return next;
}

// Resolve an edit against `content` under its match policy. Returns a list of
// ordered replacement operations [{ start, end, text, tier }] or { error }.
// The default policy keeps the original unique-match contract exactly.
function resolveMatches(content, e) {
  const hay = normalizeEol(content);
  const needle = normalizeEol(e.oldText);
  const policy = e.policy || null;

  if (policy && policy.regex) {
    return resolveRegexMatches(hay, needle, e, policy);
  }

  if (!needle) return { error: 'SEARCH block is empty' };

  let tier = 'exact';
  let matches = findLiteralMatches(hay, needle);
  if (matches.length === 0) {
    matches = locateAllNormalized(hay, needle);
    tier = 'whitespace';
    if (matches.length === 0) return { error: 'SEARCH block not found in target file' };
  }

  if (policy && policy.index) {
    if (policy.index > matches.length) {
      return { error: `SEARCH block occurrence #${policy.index} not found (file has ${matches.length})` };
    }
    matches = [matches[policy.index - 1]];
  } else if (policy && policy.all) {
    if (matches.length > MAX_REPLACE_ALL) {
      return { error: `REPLACE ALL matched ${matches.length} times (limit ${MAX_REPLACE_ALL}); narrow the SEARCH or scope` };
    }
  } else if (matches.length > 1) {
    return { error: `SEARCH block matches ${matches.length} times; must be unique` };
  }

  const ops = matches.map((m) => ({
    start: m.start,
    end: m.end,
    tier,
    indentWidth: m.indentWidth,
    text: replacementFor(e, { tier, indentWidth: m.indentWidth }),
  }));
  return { ops, tier };
}

function resolveRegexMatches(hay, needle, e, policy) {
  if (!needle) return { error: 'SEARCH block is empty' };
  let re;
  try {
    re = new RegExp(needle, regexFlags(policy.flags));
  } catch (err) {
    return { error: `Invalid SEARCH regex: ${err.message}` };
  }

  const found = [];
  let m;
  re.lastIndex = 0;
  while ((m = re.exec(hay)) !== null) {
    // A zero-length match cannot advance lastIndex; skip it.
    if (m[0] === '') { re.lastIndex++; continue; }
    found.push({
      start: m.index,
      end: m.index + m[0].length,
      text: expandRegexReplacement(e.newText, m),
    });
    if (found.length > MAX_REPLACE_ALL) {
      return { error: `REPLACE ALL matched more than ${MAX_REPLACE_ALL} times; narrow the SEARCH or scope` };
    }
  }
  if (found.length === 0) return { error: 'SEARCH regex found no matches in target file' };

  let ops = found;
  if (policy.index) {
    if (policy.index > found.length) {
      return { error: `SEARCH regex occurrence #${policy.index} not found (file has ${found.length})` };
    }
    ops = [found[policy.index - 1]];
  } else if (!policy.all && found.length > 1) {
    return { error: `SEARCH regex matches ${found.length} times; use a unique pattern or REGEX ALL` };
  }
  return { ops: ops.map((o) => ({ ...o, tier: 'regex' })), tier: 'regex' };
}

function regexFlags(flags) {
  const valid = 'imsuy';
  let out = 'g';
  for (const ch of String(flags || '').toLowerCase()) {
    if (valid.includes(ch) && !out.includes(ch)) out += ch;
  }
  return out;
}

// Expand `$1`…`$9`, `$&`, and `$$` in a regex replacement from an exec match.
function expandRegexReplacement(template, m) {
  return String(template == null ? '' : template).replace(/\$(\$|&|\d{1,2})/g, (full, tok) => {
    if (tok === '$') return '$';
    if (tok === '&') return m[0];
    const n = Number(tok);
    return n < m.length && m[n] != null ? m[n] : full;
  });
}

// Apply resolved operations to `content`, splicing from the end so earlier
// offsets stay valid.
function applyOps(content, ops) {
  let out = content;
  const ordered = [...(ops || [])].sort((a, b) => b.start - a.start);
  for (const op of ordered) {
    out = out.slice(0, op.start) + op.text + out.slice(op.end);
  }
  return out;
}

// Apply one edit against the live file, re-resolving the SEARCH block against
// fresh on-disk content. `validateEdits` offsets are for preview only.
function applyOne(e, workspaces = []) {
  if (e.error || !e.absPath) {
    return { file: e.file, ok: false, error: e.error || 'Invalid edit', action: e.action };
  }
  try {
    const stamp = Date.now();

    if (e.action === 'create') {
      fs.mkdirSync(path.dirname(e.absPath), { recursive: true });
      fs.writeFileSync(e.absPath, normalizeEol(e.newText), 'utf8');
      return { file: e.file, absPath: e.absPath, ok: true, action: 'create' };
    }

    if (e.action === 'delete-file') {
      const content = fs.readFileSync(e.absPath, 'utf8');
      const bakPath = writeBackup(e.absPath, content, stamp, ++backupSeq, workspaces);
      fs.rmSync(e.absPath);
      return { file: e.file, absPath: e.absPath, ok: true, action: 'delete-file', bakPath };
    }

    // Re-read the live file. A batch may contain several edits to the same
    // file, and the offsets stored at validation time refer to the content as
    // it was *then* — splicing them into mutated content would corrupt the
    // file — so re-resolve against what is on disk now and fail this block
    // outright (never splice) if the SEARCH no longer resolves exactly.
    const content = normalizeEol(fs.readFileSync(e.absPath, 'utf8'));
    const resolved = resolveMatches(content, e);
    if (resolved.error || !resolved.ops || resolved.ops.length === 0) {
      return {
        file: e.file,
        absPath: e.absPath,
        ok: false,
        error: resolved.error || 'SEARCH block not found in target file',
        action: e.action,
      };
    }
    const bakPath = writeBackup(e.absPath, content, stamp, ++backupSeq, workspaces);

    const updated = applyOps(content, resolved.ops);
    fs.writeFileSync(e.absPath, updated, 'utf8');
    return {
      file: e.file,
      absPath: e.absPath,
      ok: true,
      action: e.action,
      tier: resolved.tier,
      bakPath,
    };
  } catch (err) {
    return { file: e.file, absPath: e.absPath, ok: false, error: err.message, action: e.action };
  }
}

// Apply a caller-supplied final document for a validated edit (the user edited
// the proposal in the merge view). The edit must already be validated so
// `absPath` is workspace-confined. `delete-file` with content becomes a write
// of that content; `create` writes it without a backup (nothing existed).
function applyContentOverride(e, content, workspaces = []) {
  if (e.error || !e.absPath) {
    return { file: e.file, ok: false, error: e.error || 'Invalid edit', action: e.action };
  }
  try {
    if (e.action === 'create') {
      fs.mkdirSync(path.dirname(e.absPath), { recursive: true });
      fs.writeFileSync(e.absPath, normalizeEol(content), 'utf8');
      return { file: e.file, absPath: e.absPath, ok: true, action: 'create', edited: true };
    }

    const existed = fs.existsSync(e.absPath);
    const existing = existed ? fs.readFileSync(e.absPath, 'utf8') : '';
    const bakPath = existed
      ? writeBackup(e.absPath, existing, Date.now(), ++backupSeq, workspaces)
      : null;
    fs.mkdirSync(path.dirname(e.absPath), { recursive: true });
    fs.writeFileSync(e.absPath, normalizeEol(content), 'utf8');
    return {
      file: e.file,
      absPath: e.absPath,
      ok: true,
      action: e.action,
      edited: true,
      bakPath,
    };
  } catch (err) {
    return { file: e.file, absPath: e.absPath, ok: false, error: err.message, action: e.action };
  }
}

// Apply a validated batch. Blocks are independent: the failure of one does not
// abort the rest. Each block re-resolves its SEARCH against the live file (see
// applyOne), so a same-file block whose SEARCH was consumed or displaced by an
// earlier block fails cleanly instead of splicing at stale offsets.
function applyEdits(validatedEdits, workspaces = []) {
  return validatedEdits.map((e) => applyOne(e, workspaces));
}

// Produce a unified-diff preview for a validated batch without touching disk.
// Same-file blocks are folded into one hunk list. Returns one entry per edit
// (invalidation is per-block) plus an aggregate summary. Valid previews also
// carry `original`/`updated` so the renderer can mount an interactive
// CodeMirror merge view; files over `MAX_PREVIEW_EMBED_BYTES` omit them and set
// `mergeDisabled` so the caller can show the text diff and an explanatory badge.
function previewEdits(validatedEdits) {
  const previews = validatedEdits.map((e, index) => {
    const base = {
      index,
      file: e.file,
      absPath: e.absPath,
      action: e.action,
      tier: e.tier || null,
    };
    if (e.error || !e.absPath) {
      return { ...base, ok: false, error: e.error || 'Invalid edit', diff: null };
    }
    try {
      let original;
      let updated;
      if (e.action === 'create') {
        original = '';
        updated = normalizeEol(e.newText);
      } else if (e.action === 'delete-file') {
        original = normalizeEol(fs.readFileSync(e.absPath, 'utf8'));
        updated = '';
      } else {
        original = normalizeEol(fs.readFileSync(e.absPath, 'utf8'));
        updated = applyOps(original, e.ops);
      }

      const out = { ...base, ok: true, diff: diffStrings(original, updated, e.file) };
      if (
        Buffer.byteLength(original, 'utf8') <= MAX_PREVIEW_EMBED_BYTES &&
        Buffer.byteLength(updated, 'utf8') <= MAX_PREVIEW_EMBED_BYTES
      ) {
        out.original = original;
        out.updated = updated;
      } else {
        out.mergeDisabled = true;
      }
      return out;
    } catch (err) {
      return { ...base, ok: false, error: err.message, diff: null };
    }
  });

  const errored = previews.filter((p) => !p.ok).length;
  return {
    ok: errored === 0,
    total: previews.length,
    valid: previews.length - errored,
    invalid: errored,
    previews,
  };
}

// Minimal unified diff (no external deps): trim common prefix/suffix, emit one
// @@ hunk with unified-style +/-/space lines.
function diffStrings(oldText, newText, label = '') {
  const a = normalizeEol(oldText).split('\n');
  const b = normalizeEol(newText).split('\n');

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) suffix++;

  const removed = a.slice(prefix, a.length - suffix);
  const added = b.slice(prefix, b.length - suffix);

  const ctx = 3;
  const ctxBefore = a.slice(Math.max(0, prefix - ctx), prefix);
  const ctxAfter = a.slice(a.length - suffix, Math.min(a.length, a.length - suffix + ctx));

  const oldStart = Math.max(1, prefix - ctxBefore.length + 1);
  const newStart = sameHunkStart(oldStart, removed.length, added.length);

  const lines = [];
  lines.push(`--- a/${label}`);
  lines.push(`+++ b/${label}`);
  if (removed.length === 0 && added.length === 0) {
    lines.push('(no changes)');
    return lines.join('\n');
  }
  lines.push(`@@ -${oldStart},${removed.length + ctxBefore.length + ctxAfter.length} +${newStart},${added.length + ctxBefore.length + ctxAfter.length} @@`);
  for (const l of ctxBefore) lines.push(' ' + l);
  for (const l of removed) lines.push('-' + l);
  for (const l of added) lines.push('+' + l);
  for (const l of ctxAfter) lines.push(' ' + l);
  return lines.join('\n');
}

// Start line of the new side of a single hunk. Kept simple: a hunk that only
// deletes does not advance, otherwise it starts where the old side does.
function sameHunkStart(oldStart, removedCount, addedCount) {
  if (removedCount === 0 && addedCount > 0) return oldStart;
  return oldStart;
}

// Contract shown in the Edit panel. Kept in sync with what parseEdits accepts:
// a FILE: header per block, exact SEARCH content, and standalone DELETE FILE.
const DEFAULT_EDIT_PROMPT = `You are an expert AI code editing assistant operating in "Edit Mode". Your job is to analyze the user's request and generate precise file modification blocks that will be automatically parsed and applied to disk by a script.

### OUTPUT FORMAT INSTRUCTIONS

Output ONLY the explanation of your strategy followed by one or more executable code modification blocks.
Every code modification block MUST strictly follow this exact syntax:

<<<<<<< SEARCH
[Exact original code snippet to be replaced]
=======
[New code snippet to replace the original]
>>>>>>> REPLACE

Above each SEARCH/REPLACE block, you MUST specify the target relative file path using this header format:
FILE: path/to/file.ext

---

### CRITICAL RULES & EDGE-CASE HANDLING

1. Avoid Line Numbers: Never refer to or rely on line numbers. Use unique, contextual surrounding code inside the SEARCH block so the parser can locate the exact position deterministically.
2. Exact Content Matching: The content inside the SEARCH block MUST match the existing file content character-for-character, including indentation (tabs/spaces), trailing whitespace, and line breaks.
3. Sufficient Context: Ensure the SEARCH block contains enough surrounding lines so that it matches EXACTLY ONE location in the target file. Do NOT include the entire file if only changing a few lines.
4. Multiple Changes in One File: If a file needs edits in multiple disconnected locations, use separate FILE: + SEARCH/REPLACE blocks.
5. Creating New Files: leave the SEARCH block completely empty.
6. Deleting Files or Code:
   - To delete a whole file, write a standalone line: ACTION: DELETE FILE: path/to/file.ext
   - To delete a block of code within a file, keep the target code in SEARCH and leave the REPLACE section blank.
7. No Unrequested Changes: Do not refactor, clean up, or change any code outside the user's explicit request.
8. Replacing Every Occurrence: append ALL after the REPLACE marker to replace every occurrence of the SEARCH text, e.g. \`>>>>>>> REPLACE ALL\`. Use \`>>>>>>> REPLACE #2\` to target the 2nd occurrence. Without a modifier the SEARCH must still match exactly once.
9. Regular Expressions: append REGEX (optionally with ALL or #N and i/m/s flags) to treat SEARCH as a regular expression, e.g. \`>>>>>>> REPLACE REGEX ALL\` or \`>>>>>>> REPLACE REGEX i\`. Capture groups $1…$9, $& and $$ are expanded in the replacement.
10. Workspace-Wide Renames: to change a literal or pattern across many files at once, use a standalone block with no FILE header:
ACTION: REPLACE ALL IN SOURCES
INCLUDE: ui/*.html, main.js, package.json
<<<<<<< SEARCH
\\bOldName\\b
=======
NewName
>>>>>>> REPLACE REGEX ALL
INCLUDE is an optional comma-separated glob list; omit it to search every indexed file. tests/, node_modules/, .git/ and .libreIDE-*.bak restore points are skipped by default.`;

// Closing reminder appended after the file/context blocks. Repeating the output
// contract last exploits recency bias; `notes` (from refinePrompt) add task
// guardrails and target anchors without duplicating the format spec here.
function buildEditReminder(notes = []) {
  const bullets = (Array.isArray(notes) ? notes : [])
    .map((n) => String(n || '').trim())
    .filter(Boolean)
    .map((n) => `- ${n}`);
  const format =
    '- Every change MUST use a FILE: <relative-file-path> header followed by ' +
    '<<<<<<< SEARCH / ======= / >>>>>>> REPLACE blocks, with the SEARCH content ' +
    'matching the file exactly.';
  return `REMINDER (do not ignore):\n${[...bullets, format].join('\n')}`;
}

function buildEditPrompt(instruction, loadedFiles, opts = {}) {
  let prompt = `You are editing existing code. Below are the files to edit, followed by instructions.\n\n`;
  if (opts.preamble && String(opts.preamble).trim()) {
    prompt += `Guidance for this edit:\n${String(opts.preamble).trim()}\n\n`;
  }
  if (opts.fromPlan) {
    prompt += `Goal: Apply the plan discussed previously according to the user instruction below.\n`;
  }

  prompt += `User Instructions:\n${instruction}\n\n`;
  prompt += `For each modification required, output EXACT SEARCH/REPLACE blocks using this format:

FILE: <relative-file-path>
<<<<<<< SEARCH
[exact contents from file to replace]
=======
[new replacement contents]
>>>>>>> REPLACE

CRITICAL:
1. Every SEARCH block must match existing code EXACTLY, including spaces and indentation.
2. Provide enough context lines in SEARCH blocks so each block matches uniquely in the file.
3. Do not omit any necessary code inside replacement blocks.
4. To replace many occurrences, append ALL to the REPLACE marker; for patterns use REGEX ALL. To rename across files, use a standalone \`ACTION: REPLACE ALL IN SOURCES\` block with an optional \`INCLUDE:\` glob list.

FILES TO EDIT:\n\n`;

  for (const f of loadedFiles) {
    prompt += `=== File: ${f.relPath} ===\n\`\`\`\n${f.content}\n\`\`\`\n\n`;
  }

  if (Array.isArray(opts.reminder) && opts.reminder.length) {
    prompt += `\n${buildEditReminder(opts.reminder)}\n`;
  }

  return prompt;
}

// Build an edit prompt whose context is packed snippets rather than whole
// files. Used when the model only needs the declarations it will change.
function buildEditPromptFromPack(instruction, items = [], opts = {}) {
  let prompt = `You are editing existing code. The relevant declarations are provided below; change only what the instructions require.\n\n`;
  if (opts.preamble && String(opts.preamble).trim()) {
    prompt += `Guidance for this edit:\n${String(opts.preamble).trim()}\n\n`;
  }
  prompt += `User Instructions:\n${instruction || '(Apply the plan from your previous response.)'}\n\n`;
  prompt += `For each modification required, output EXACT SEARCH/REPLACE blocks using this format:

FILE: <relative-file-path>
<<<<<<< SEARCH
[exact contents from the file to replace]
=======
[new replacement contents]
>>>>>>> REPLACE

CRITICAL:
1. Every SEARCH block must match existing code EXACTLY, including spaces and indentation.
2. Provide enough context lines in SEARCH blocks so each block matches uniquely in the file.
3. Do not omit any necessary code inside replacement blocks.
4. To replace many occurrences, append ALL to the REPLACE marker; for patterns use REGEX ALL. To rename across files, use a standalone \`ACTION: REPLACE ALL IN SOURCES\` block with an optional \`INCLUDE:\` glob list.

RELEVANT CONTEXT:\n\n`;

  for (const it of items) {
    if (!it || !it.relPath) continue;
    const range = it.startLine === it.endLine
      ? `L${it.startLine}`
      : `L${it.startLine}-L${it.endLine}`;
    prompt += `=== File: ${it.relPath} (${range}) ===\n`;
    if (it.imports && String(it.imports).trim()) {
      prompt += `${it.imports}\n`;
    }
    prompt += `\`\`\`\n${it.body || ''}\n\`\`\`\n\n`;
  }

  if (Array.isArray(opts.reminder) && opts.reminder.length) {
    prompt += `\n${buildEditReminder(opts.reminder)}\n`;
  }

  return prompt;
}

module.exports = {
  BLOCK_RE,
  DELETE_FILE_RE,
  SOURCE_RENAME_RE,
  MATCH_TIERS,
  MAX_REPLACE_ALL,
  MAX_PREVIEW_EMBED_BYTES,
  DEFAULT_EDIT_PROMPT,
  countOccurrences,
  parseMatchPolicy,
  isInsideWorkspace,
  resolveInWorkspace,
  relativeToAnyWorkspace,
  parseEdits,
  locate,
  locateAllNormalized,
  findLiteralMatches,
  resolveMatches,
  applyOps,
  validateEdit,
  validateEdits,
  applyOne,
  applyContentOverride,
  applyEdits,
  previewEdits,
  diffStrings,
  buildEditPrompt,
  buildEditPromptFromPack,
  buildEditReminder,
};