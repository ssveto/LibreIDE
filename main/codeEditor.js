const path = require('path');
const fs = require('fs');

// Optional ```lang before the path, anything trailing on the REPLACE line.
const BLOCK_RE = /^(?:```[^\n]*\r?\n)?(.+?)\r?\n<<<<<<< SEARCH\r?\n([\s\S]*?)\r?\n?=======\r?\n([\s\S]*?)\r?\n?>>>>>>> REPLACE[^\n]*$/gm;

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

function normalizePath(p) {
  if (!p) return '';
  return path.resolve(p);
}

function isInsideWorkspace(filePath, workspaces = []) {
  if (!filePath) return false;
  const abs = normalizePath(filePath);
  return workspaces.some((ws) => {
    const wsAbs = normalizePath(ws);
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
  const edits = [];
  let match;
  BLOCK_RE.lastIndex = 0;
  while ((match = BLOCK_RE.exec(text)) !== null) {
    const file = match[1].trim();
    const oldText = match[2];
    const newText = match[3];
    edits.push({ file, oldText, newText });
  }
  return edits;
}

function validateEdits(edits, workspaces = []) {
  let ok = true;
  const validated = edits.map((e) => {
    const absPath = resolveInWorkspace(e.file, workspaces);
    if (!absPath || !fs.existsSync(absPath)) {
      ok = false;
      return { ...e, error: `File not found: ${e.file}` };
    }
    if (!isInsideWorkspace(absPath, workspaces)) {
      ok = false;
      return { ...e, absPath, error: `File outside workspaces: ${e.file}` };
    }
    try {
      const content = fs.readFileSync(absPath, 'utf8');
      const count = countOccurrences(content, e.oldText);
      if (count === 0) {
        ok = false;
        return { ...e, absPath, error: 'SEARCH block not found in target file' };
      }
      if (count > 1) {
        ok = false;
        return { ...e, absPath, error: `SEARCH block matches ${count} times; must be unique` };
      }
      return { ...e, absPath, ok: true };
    } catch (err) {
      ok = false;
      return { ...e, absPath, error: err.message };
    }
  });

  return { ok, edits: validated };
}

function applyEdits(validatedEdits) {
  return validatedEdits.map((e) => {
    if (e.error || !e.absPath) {
      return { file: e.file, ok: false, error: e.error || 'Invalid edit' };
    }
    try {
      const content = fs.readFileSync(e.absPath, 'utf8');
      const stamp = Date.now();
      const bakPath = `${e.absPath}.Aide-${stamp}.bak`;
      fs.writeFileSync(bakPath, content, 'utf8');

      const updated = content.replace(e.oldText, e.newText);
      fs.writeFileSync(e.absPath, updated, 'utf8');
      return { file: e.file, absPath: e.absPath, ok: true, bakPath };
    } catch (err) {
      return { file: e.file, absPath: e.absPath, ok: false, error: err.message };
    }
  });
}

function buildEditPrompt(instruction, loadedFiles, opts = {}) {
  let prompt = `You are editing existing code. Below are the files to edit, followed by instructions.\n\n`;
  if (opts.fromPlan) {
    prompt += `Goal: Apply the plan discussed previously according to the user instruction below.\n`;
  }

  prompt += `User Instructions:\n${instruction}\n\n`;
  prompt += `For each modification required, output EXACT SEARCH/REPLACE blocks using this format:

<relative-file-path>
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
  countOccurrences,
  isInsideWorkspace,
  resolveInWorkspace,
  relativeToAnyWorkspace,
  parseEdits,
  validateEdits,
  applyEdits,
  buildEditPrompt,
};