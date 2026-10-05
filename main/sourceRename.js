const fs = require('fs');
const path = require('path');

const { resolveMatches } = require('./codeEditor');

// Directories and artifacts a workspace-wide rename should never touch by
// default. Callers can still opt a file in via an explicit INCLUDE glob only if
// it is not one of these hard exclusions.
const DEFAULT_EXCLUDES = [
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)\.git(\/|$)/,
  /(^|\/)\.libreide(\/|$)/,
  /(^|\/)tests?(\/|$)/,
  /\.libreIDE-\d+[^/]*\.bak$/,
];

// Translate a small, dependency-free glob (`*`, `**`, `?`) into a RegExp that
// matches a POSIX-style relative path.
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  return new RegExp('^' + re + '$');
}

function matchesInclude(relPath, base, include) {
  if (!include || include.length === 0) return true;
  return include.some((glob) => {
    const re = globToRegExp(glob);
    if (re.test(relPath)) return true;
    // A bare filename pattern (no slash) may match any directory.
    if (!glob.includes('/') && re.test(base)) return true;
    return false;
  });
}

function isExcluded(relPath) {
  return DEFAULT_EXCLUDES.some((re) => re.test(relPath));
}

// Expand a parsed `replace-in-sources` edit into ordinary per-file edits, one
// per indexed file that actually contains a match. The returned edits are not
// trusted: the normal validate/preview/apply pipeline re-resolves each of them.
//
// opts.files     — fileIndexer.index entries ({ path, relPath, isText })
// opts.onlyPaths — when set (e.g. the current edit-tagged set), restrict to it
function expandSourceRename(edit, opts = {}) {
  const files = Array.isArray(opts.files) ? opts.files : [];
  const only = opts.onlyPaths ? new Set(opts.onlyPaths) : null;
  const include = Array.isArray(edit.include) ? edit.include : [];

  // The `IN SOURCES` action is inherently a replace-all, regardless of any
  // modifier written on the REPLACE line.
  const effective = {
    ...edit,
    policy: { ...(edit.policy || {}), all: true, index: 0 },
  };

  const out = [];
  for (const f of files) {
    const abs = f && f.path;
    if (!abs) continue;
    if (f.isText === false) continue;
    if (only && !only.has(abs)) continue;

    const rel = (f.relPath || path.basename(abs)).split(path.sep).join('/');
    const base = path.basename(abs);
    if (isExcluded(rel)) continue;
    if (!matchesInclude(rel, base, include)) continue;

    let content;
    try {
      content = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }

    const resolved = resolveMatches(content, effective);
    if (resolved.error || !resolved.ops) continue;

    const target = {
      file: abs,
      oldText: edit.oldText,
      newText: edit.newText,
      action: edit.newText.trim() === '' ? 'delete-code' : 'replace',
      policy: effective.policy,
    };
    out.push(target);
  }

  if (out.length === 0) {
    return { error: 'No files matched the source rename (check INCLUDE / SEARCH)' };
  }
  return { edits: out };
}

module.exports = {
  expandSourceRename,
  globToRegExp,
  matchesInclude,
  isExcluded,
  DEFAULT_EXCLUDES,
};
