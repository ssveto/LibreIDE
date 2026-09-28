const path = require('path');
const fs = require('fs');

// A block is an optional `FILE: <path>` header (or a bare path line, kept for
// backwards compatibility) followed by a SEARCH/REPLACE body. Prose before,
// between, and after blocks is ignored by design — models narrate their plan.
const BLOCK_RE = /^(?:FILE:\s*(.+?)\s*|([^\n<>=]+?)\s*)\r?\n<<<<<<< SEARCH\r?\n([\s\S]*?)\r?\n?=======\r?\n([\s\S]*?)\r?\n?>>>>>>> REPLACE[^\n]*$/gm;

// Standalone `ACTION: DELETE FILE: path` line.
const DELETE_FILE_RE = /^\s*ACTION:\s*DELETE\s+FILE:\s*(.+?)\s*$/gm;

// Tiers returned by `locate`. `exact` is a character-for-character match.
// `whitespace` ignores line endings and reconciles a uniform indentation shift
// while preserving each line's indentation depth relative to the block.
const MATCH_TIERS = ['exact', 'whitespace'];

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

// Locate `search` inside `content`, trying progressively looser tiers. Returns
// { start, end, tier } on a unique match, or { error } otherwise. Strict tier
// only: a fuzzy hit must still be unambiguous.
function locate(content, search) {
  const hay = normalizeEol(content);
  const needle = normalizeEol(search);

  if (!needle) {
    return { error: 'SEARCH block is empty' };
  }

  // Tier 1: exact.
  const exactCount = countOccurrences(hay, needle);
  if (exactCount === 1) {
    const start = hay.indexOf(needle);
    return { start, end: start + needle.length, tier: 'exact' };
  }
  if (exactCount > 1) {
    return { error: `SEARCH block matches ${exactCount} times; must be unique` };
  }

  // Tier 2: line endings + uniform indentation shift.
  const ws = locateNormalized(hay, needle);
  if (ws && !ws.ambiguous) return ws;
  if (ws && ws.ambiguous) {
    return { error: `SEARCH block matches ${ws.count} times; must be unique` };
  }

  return { error: 'SEARCH block not found in target file' };
}

// Find the line-range in `hay` whose lines equal the needle's after normalizing
// line endings and removing each block's common indentation. Relative
// indentation within the block is preserved, so nested structure must still
// line up. Returns char offsets into the normalized `hay`.
function locateNormalized(hay, needle) {
  const hayLines = hay.split('\n');
  const needleLines = needle.split('\n');
  // Trailing newline in the needle should not require a phantom empty line.
  while (needleLines.length > 1 && needleLines[needleLines.length - 1] === '') {
    needleLines.pop();
  }

  const key = (line) => line.replace(/\s+$/, '');
  const target = dedent(needleLines.join('\n')).split('\n').map(key);
  if (target.every((l) => l === '')) return null;

  const hayNorm = hayLines.map(key);
  const matches = [];
  for (let i = 0; i + target.length <= hayNorm.length; i++) {
    // The candidate window shares indentation depth with the block; dedent it
    // the same way before comparing so a uniform shift still matches.
    const windowText = hayLines.slice(i, i + target.length).join('\n');
    const window = dedent(windowText).split('\n').map(key);
    if (window.length === target.length && window.every((l, j) => l === target[j])) {
      matches.push(i);
    }
  }
  if (matches.length === 0) return null;
  if (matches.length > 1) return { ambiguous: true, count: matches.length };

  const startLine = matches[0];
  const endLine = startLine + target.length - 1;
  return {
    start: lineStartOffset(hayLines, startLine),
    end: lineStartOffset(hayLines, endLine) + hayLines[endLine].length,
    tier: 'whitespace',
    startLine,
    endLine,
    indentWidth: indentWidth(hayLines[startLine] || ''),
  };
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
  BLOCK_RE.lastIndex = 0;
  while ((match = BLOCK_RE.exec(src)) !== null) {
    const file = (match[1] || match[2] || '').trim();
    if (!file) continue;
    const oldText = match[3];
    const newText = match[4];
    const action = oldText.trim() === '' ? 'create' : (newText.trim() === '' ? 'delete-code' : 'replace');
    edits.push({ file, oldText, newText, action });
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
    const match = locate(content, e.oldText);
    if (match.error) return { ...e, absPath, error: match.error };

    return {
      ...e,
      absPath,
      ok: true,
      tier: match.tier,
      match: { start: match.start, end: match.end, tier: match.tier, indentWidth: match.indentWidth },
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

// Apply one validated edit. Does not re-validate; callers pass the result of
// validateEdits so preview and apply agree on the match.
function applyOne(e) {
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
      const bakPath = `${e.absPath}.Aide-${stamp}-${++backupSeq}.bak`;
      fs.writeFileSync(bakPath, content, 'utf8');
      fs.rmSync(e.absPath);
      return { file: e.file, absPath: e.absPath, ok: true, action: 'delete-file', bakPath };
    }

    const content = fs.readFileSync(e.absPath, 'utf8');
    const bakPath = `${e.absPath}.Aide-${stamp}-${++backupSeq}.bak`;
    fs.writeFileSync(bakPath, content, 'utf8');

    const start = e.match.start;
    const end = e.match.end;
    const updated = content.slice(0, start) + replacementFor(e, e.match) + content.slice(end);
    fs.writeFileSync(e.absPath, updated, 'utf8');
    return {
      file: e.file,
      absPath: e.absPath,
      ok: true,
      action: e.action,
      tier: e.match.tier,
      bakPath,
    };
  } catch (err) {
    return { file: e.file, absPath: e.absPath, ok: false, error: err.message, action: e.action };
  }
}

// Apply a validated batch. Blocks are independent: the failure of one does not
// abort the rest. Same-file blocks are applied in order against the live file,
// so a block whose SEARCH was already consumed by an earlier block fails on its
// own rather than corrupting the file.
function applyEdits(validatedEdits) {
  return validatedEdits.map((e) => applyOne(e));
}

// Produce a unified-diff preview for a validated batch without touching disk.
// Same-file blocks are folded into one hunk list. Returns one entry per edit
// (invalidation is per-block) plus an aggregate summary.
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
      if (e.action === 'create') {
        return {
          ...base,
          ok: true,
          diff: diffStrings('', normalizeEol(e.newText), e.file),
        };
      }
      if (e.action === 'delete-file') {
        const content = normalizeEol(fs.readFileSync(e.absPath, 'utf8'));
        return { ...base, ok: true, diff: diffStrings(content, '', e.file) };
      }
      const content = fs.readFileSync(e.absPath, 'utf8');
      const updated =
        content.slice(0, e.match.start) + replacementFor(e, e.match) + content.slice(e.match.end);
      return { ...base, ok: true, diff: diffStrings(content, updated, e.file) };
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
7. No Unrequested Changes: Do not refactor, clean up, or change any code outside the user's explicit request.`;

function buildEditPrompt(instruction, loadedFiles, opts = {}) {
  let prompt = `You are editing existing code. Below are the files to edit, followed by instructions.\n\n`;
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

FILES TO EDIT:\n\n`;

  for (const f of loadedFiles) {
    prompt += `=== File: ${f.relPath} ===\n\`\`\`\n${f.content}\n\`\`\`\n\n`;
  }

  return prompt;
}

module.exports = {
  BLOCK_RE,
  DELETE_FILE_RE,
  MATCH_TIERS,
  DEFAULT_EDIT_PROMPT,
  countOccurrences,
  isInsideWorkspace,
  resolveInWorkspace,
  relativeToAnyWorkspace,
  parseEdits,
  locate,
  validateEdit,
  validateEdits,
  applyOne,
  applyEdits,
  previewEdits,
  diffStrings,
  buildEditPrompt,
};