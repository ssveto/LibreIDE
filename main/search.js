'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { extractSnippet } = require('./snippet');

const MAX_RESULTS = 200;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const RG_TIMEOUT_MS = 20000;
const RG_MAX_BUFFER = 64 * 1024 * 1024;

// Mirrors the FileIndexer ignore list so rg and the JS fallback agree.
const IGNORE_GLOBS = [
  '!node_modules/**', '!.git/**', '!.svn/**', '!.hg/**',
  '!dist/**', '!build/**', '!out/**', '!.next/**', '!.nuxt/**',
  '!coverage/**', '!.cache/**', '!.vscode/**', '!.idea/**',
  '!__pycache__/**', '!.pytest_cache/**', '!.mypy_cache/**',
  '!.ruff_cache/**', '!.gradle/**', '!.libreide/**', '!target/debug/**', '!target/release/**',
  '!**/*.libreIDE-*.bak',
];

let rgAvailable = null;
let rgPathCache = null;

// Resolve which `rg` to run: an explicit override, a binary bundled under
// `extraResources` (process.resourcesPath/rg/<platform>-<arch>/), or `rg` from
// PATH. Kept pure/injectable so it is unit-testable without Electron.
function resolveRipgrepPath({
  env = process.env,
  resourcesPath = process.resourcesPath || null,
  existsSync = fs.existsSync,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const override = env && env.LIBREIDE_RG;
  if (override) return String(override);

  if (resourcesPath) {
    const exe = platform === 'win32' ? 'rg.exe' : 'rg';
    const bundled = path.join(resourcesPath, 'rg', `${platform}-${arch}`, exe);
    if (existsSync(bundled)) return bundled;
  }
  return 'rg';
}

function ripgrepPath() {
  if (rgPathCache === null) rgPathCache = resolveRipgrepPath();
  return rgPathCache;
}

function isRipgrepAvailable() {
  if (rgAvailable !== null) return rgAvailable;
  try {
    const r = spawnSync(ripgrepPath(), ['--version'], { stdio: 'ignore' });
    rgAvailable = r.status === 0;
  } catch {
    rgAvailable = false;
  }
  return rgAvailable;
}

// Test seam: clear the memoized path/availability between cases.
function _resetRipgrepCache() {
  rgAvailable = null;
  rgPathCache = null;
}

function shellQuote(value) {
  const s = String(value);
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function buildFlags(opts) {
  const flags = ['-n', '--no-heading', '--color', 'never'];
  if (!opts.regex) flags.push('-F');
  if (!opts.caseSensitive) flags.push('-i');
  if (opts.wholeWord) flags.push('-w');
  return flags;
}

// Translate the user's unchecked Sources & files paths into ripgrep exclude
// globs. rg globs match relative to each search root, so absolute paths are
// converted to a suffix pattern (`!**/rel`); `**/rel` also excludes the
// contents when `rel` names a directory.
function buildExcludeGlobs(disabledPaths, roots) {
  const globs = [];
  const seen = new Set();
  for (const raw of disabledPaths || []) {
    if (!raw) continue;
    const abs = path.resolve(raw);
    for (const root of roots || []) {
      const rel = path.relative(root, abs);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
      const glob = '!**/' + rel.split(path.sep).join('/');
      if (!seen.has(glob)) {
        seen.add(glob);
        globs.push(glob);
      }
    }
  }
  return globs;
}

function buildRgArgs(opts, roots, excludeGlobs = []) {
  const args = ['--json', '--line-number', '--no-heading', '--no-messages',
    '--max-filesize', '2M'];
  if (!opts.regex) args.push('--fixed-strings');
  if (!opts.caseSensitive) args.push('--ignore-case');
  if (opts.wholeWord) args.push('--word-regexp');
  args.push('--regexp', opts.query);
  for (const g of IGNORE_GLOBS) args.push('--glob', g);
  for (const g of excludeGlobs) args.push('--glob', g);
  for (const r of roots) args.push(r);
  return args;
}

// Human-readable, copy-pasteable equivalent of what rg actually ran.
function buildDisplayCommand(opts, roots, excludeGlobs = []) {
  const parts = ['rg', ...buildFlags(opts)];
  for (const g of IGNORE_GLOBS) parts.push('--glob', shellQuote(g));
  for (const g of excludeGlobs) parts.push('--glob', shellQuote(g));
  parts.push('-e', shellQuote(opts.query));
  for (const r of roots) parts.push(shellQuote(r));
  return parts.join(' ');
}

function runRipgrep(opts, roots, excludeGlobs = []) {
  return new Promise((resolve) => {
    const args = buildRgArgs(opts, roots, excludeGlobs);
    let child;
    try {
      child = spawn(ripgrepPath(), args, { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (err) {
      return resolve({ hits: [], error: err.message });
    }

    const hits = [];
    let truncated = false;
    let buffer = '';
    let done = false;

    const timer = setTimeout(() => {
      if (done) return;
      truncated = true;
      try { child.kill('SIGKILL'); } catch {}
    }, RG_TIMEOUT_MS);

    const finish = (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ hits, truncated, error });
    };

    child.stdout.on('data', (chunk) => {
      // Stop consuming once finished or once the result cap is reached; a
      // SIGKILL can still be in flight, so further queued chunks may arrive.
      if (done || hits.length >= MAX_RESULTS) return;
      buffer += chunk.toString('utf8');

      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (!line) continue;

        let evt;
        try { evt = JSON.parse(line); } catch { continue; }
        if (evt.type !== 'match') continue;

        const d = evt.data || {};
        const filePath = d.path && (d.path.text || d.path.bytes);
        if (!filePath) continue;

        hits.push({
          path: filePath,
          line: d.line_number || 1,
          column: (d.submatches && d.submatches[0] && d.submatches[0].start + 1) || 1,
          text: ((d.lines && d.lines.text) || '').replace(/\r?\n$/, ''),
        });

        if (hits.length >= MAX_RESULTS) {
          truncated = true;
          try { child.kill('SIGKILL'); } catch {}
          return;
        }
      }
    });

    child.on('error', (err) => finish(err.message));
    child.on('close', (code) => {
      // rg exits 1 when there are simply no matches.
      if (code !== 0 && code !== 1 && hits.length === 0) {
        return finish(`rg exited with code ${code}`);
      }
      finish(null);
    });
  });
}

function buildJsPattern(opts) {
  if (opts.regex) {
    return new RegExp(opts.query, opts.caseSensitive ? 'g' : 'gi');
  }
  let esc = String(opts.query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (opts.wholeWord) esc = `\\b${esc}\\b`;
  return new RegExp(esc, opts.caseSensitive ? 'g' : 'gi');
}

// Fallback used only when ripgrep is not on PATH. Scans the in-memory index.
function scanWithIndex(files, opts) {
  let pattern;
  try {
    pattern = buildJsPattern(opts);
  } catch (err) {
    return { hits: [], error: 'Invalid pattern: ' + err.message };
  }

  const hits = [];
  for (const file of files || []) {
    if (!file || !file.isText) continue;
    if (file.size > MAX_FILE_BYTES) continue;
    if (hits.length >= MAX_RESULTS) break;

    let content;
    try {
      content = fs.readFileSync(file.path, 'utf-8');
    } catch {
      continue;
    }

    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      pattern.lastIndex = 0;
      const m = pattern.exec(lines[i]);
      if (!m) continue;
      hits.push({
        path: file.path,
        relPath: file.relPath,
        line: i + 1,
        column: m.index + 1,
        text: lines[i].slice(0, 400),
      });
      if (hits.length >= MAX_RESULTS) break;
    }
  }

  return { hits, truncated: hits.length >= MAX_RESULTS, error: null };
}

function relativeToRoots(filePath, roots) {
  for (const root of roots) {
    const rel = path.relative(root, filePath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
  }
  return filePath;
}

/**
 * Runs the search (ripgrep if available, else the JS index scan) and attaches
 * the enclosing-code snippet to every hit. `disabledPaths` are the paths the
 * user unchecked in Sources & files; they are excluded (and results are also
 * filtered to the indexed selection) so search and context packs only ever see
 * the files the user chose to include.
 */
async function searchWorkspace({ opts, roots, files, disabledPaths }) {
  const query = String(opts.query || '');
  if (!query.trim()) {
    return { ok: true, engine: 'rg', command: null, roots, results: [], truncated: false };
  }

  const validRoots = (roots || []).filter((r) => {
    try { return fs.statSync(r).isDirectory(); } catch { return false; }
  });

  if (validRoots.length === 0) {
    return { ok: true, engine: 'rg', command: null, roots: [], results: [], truncated: false,
      note: 'no workspace folders' };
  }

  const excludeGlobs = buildExcludeGlobs(disabledPaths, validRoots);
  const usingRg = isRipgrepAvailable();
  const command = buildDisplayCommand(opts, validRoots, excludeGlobs);

  const scan = usingRg
    ? await runRipgrep(opts, validRoots, excludeGlobs)
    : scanWithIndex(files, opts);

  if (scan.error && (!scan.hits || scan.hits.length === 0)) {
    return { ok: false, engine: usingRg ? 'rg' : 'js', command, roots: validRoots,
      results: [], truncated: false, error: scan.error };
  }

  // Authoritative selection: the file index already excludes disabled paths.
  // Filtering here keeps the rg engine consistent with the JS fallback even
  // when an exclude glob cannot be derived.
  const allowed = Array.isArray(files)
    ? new Set(files.map((f) => f && f.path && path.resolve(f.path)).filter(Boolean))
    : null;

  const contentCache = new Map();
  const snippetCache = new Map();
  const results = [];

  for (const hit of scan.hits) {
    if (allowed && !allowed.has(path.resolve(hit.path))) continue;
    const relPath = hit.relPath || relativeToRoots(hit.path, validRoots);
    const ext = path.extname(hit.path);

    let content = contentCache.get(hit.path);
    if (content === undefined) {
      try {
        const stat = await fs.promises.stat(hit.path);
        content = stat.size > MAX_FILE_BYTES
          ? null
          : await fs.promises.readFile(hit.path, 'utf-8');
      } catch {
        content = null;
      }
      contentCache.set(hit.path, content);
    }

    let snippet = null;
    if (content !== null) {
      try {
        snippet = extractSnippet(content, hit.line, ext);
      } catch {
        snippet = null;
      }
    }

    results.push({
      path: hit.path,
      relPath,
      line: hit.line,
      column: hit.column,
      text: hit.text,
      snippet,
    });
  }

  return {
    ok: true,
    engine: usingRg ? 'rg' : 'js',
    command,
    roots: validRoots,
    results,
    truncated: Boolean(scan.truncated) || results.length >= MAX_RESULTS,
    note: usingRg ? null : 'ripgrep not found — used JS engine',
  };
}

module.exports = {
  searchWorkspace,
  isRipgrepAvailable,
  resolveRipgrepPath,
  buildDisplayCommand,
  buildExcludeGlobs,
  MAX_RESULTS,
  _resetRipgrepCache,
};
