const fs = require('fs');
const path = require('path');
const chokidar = require('chokidar');
const { EventEmitter } = require('events');
const ignore = require('ignore');
const { isIgnoredPath } = require('./ignore');
const { MAX_FILE_BYTES: MAX_FILE_SIZE, isTextName } = require('./filePolicy');

const TEXT_EXTENSIONS = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.swift',
  '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp', '.cs', '.php',
  '.html', '.htm', '.css', '.scss', '.less', '.sass',
  '.json', '.xml', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
  '.md', '.mdx', '.txt', '.csv', '.tsv', '.log', '.sql', '.graphql', '.gql',
  '.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat',
  '.env', '.gitignore', '.dockerignore', '.editorconfig', '.npmrc',
  '.dockerfile', '.makefile', '.vue', '.svelte',
]);

// Project-local ignore files, applied with git semantics on top of the
// hardcoded defaults. `.ideignore` is the escape hatch for "hide this from my
// IDE but keep it in git".
const IGNORE_FILE_NAMES = ['.gitignore', '.ignore', '.ideignore'];
const IGNORE_FILE_SET = new Set(IGNORE_FILE_NAMES);

function readIgnoreMatchers(dir) {
  const layers = [];
  for (const name of IGNORE_FILE_NAMES) {
    let content;
    try {
      content = fs.readFileSync(path.join(dir, name), 'utf8');
    } catch {
      continue;
    }
    if (!content || !content.trim()) continue;
    try {
      const ig = ignore();
      ig.add(content);
      layers.push({ dir, ig });
    } catch {
      // A malformed ignore file contributes no rules.
    }
  }
  return layers;
}

function findGitRoot(start) {
  let dir = path.resolve(start);
  for (;;) {
    try {
      if (fs.existsSync(path.join(dir, '.git'))) return dir;
    } catch {
      return null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// Rules from a `.gitignore` above the selected folder still apply (matches how
// `rg` and git behave when you open a subdirectory of a repository).
function loadAncestorIgnoreLayers(root) {
  const gitRoot = findGitRoot(root);
  if (!gitRoot) return [];
  const dirs = [];
  let dir = path.resolve(root);
  while (dir !== gitRoot) {
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
    dirs.push(dir);
  }
  dirs.reverse(); // shallow -> deep so nested rules win
  const layers = [];
  for (const d of dirs) {
    for (const layer of readIgnoreMatchers(d)) layers.push(layer);
  }
  return layers;
}

function relPosix(from, to) {
  const rel = path.relative(from, to);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

// Last-match-wins across the layer stack, so a nested `!` re-include overrides
// an outer rule. `isDir === undefined` tests both the file and directory form
// (the watcher cannot always tell).
function testLayer(layer, absPath, isDir) {
  const rel = relPosix(layer.dir, absPath);
  if (rel == null) return null;
  const subjects = isDir === true
    ? [rel + '/']
    : isDir === false
      ? [rel]
      : [rel, rel + '/'];
  let ignored = false;
  let unignored = false;
  for (const subject of subjects) {
    let res;
    try {
      res = layer.ig.test(subject);
    } catch {
      continue;
    }
    if (res.ignored) ignored = true;
    if (res.unignored) unignored = true;
  }
  if (ignored) return 'ignored';
  if (unignored) return 'unignored';
  return null;
}

function layeredIgnored(layers, absPath, isDir) {
  let ignored = false;
  for (const layer of layers) {
    const verdict = testLayer(layer, absPath, isDir);
    if (verdict === 'ignored') ignored = true;
    else if (verdict === 'unignored') ignored = false;
  }
  return ignored;
}

function isUnder(parent, child) {
  if (parent === child) return true;
  const rel = path.relative(parent, child);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// Case-insensitive compare would matter on win32/mac, separator normalizing
// does too — chokidar and path.join can disagree (see _onFileRemoved).
function sameIndexPath(a, b) {
  const norm = (v) => String(v == null ? '' : v).replace(/\\/g, '/');
  return norm(a && a.path) === norm(b);
}

// ---------------------------------------------------------------------------
// Filename ranking helpers
//
// The mention dropdown, IDE quick-open and the search panel's "name" rows all
// share this. Tiers stay substring-first (exact > startsWith > name > path) so
// literal matches keep winning; additive bonuses (word/camelCase boundaries,
// path segments, recency) break ties within a tier, and a low fuzzy-subsequence
// tier catches abbreviations like "ctx" -> "context" without outranking any
// literal match.
// ---------------------------------------------------------------------------

// Split a string into lowercase word tokens at separators and camelCase /
// acronym / digit boundaries: "contextPack" -> ["context","pack"],
// "getURL2" -> ["get","url","2"].
function wordTokens(s) {
  const out = [];
  for (const part of String(s == null ? '' : s).split(/[^A-Za-z0-9]+/)) {
    if (!part) continue;
    const m = part.match(/[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z0-9]+|[A-Z]+|[0-9]+/g);
    if (m) for (const t of m) out.push(t.toLowerCase());
    else out.push(part.toLowerCase());
  }
  return out;
}

// True when `needle` appears in `haystack` as an ordered subsequence.
function isSubsequence(needle, haystack) {
  if (!needle || !haystack || needle.length > haystack.length) return false;
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j++) {
    if (haystack[j] === needle[i]) i++;
  }
  return i === needle.length;
}

// 0..60: reward queries whose tokens are word prefixes, or whose letters form
// the initialism of successive words ("cp" -> context Pack).
function boundaryBonus(query, base) {
  const qTokens = wordTokens(query);
  if (qTokens.length === 0) return 0;
  const fileTokens = wordTokens(base);
  if (fileTokens.length === 0) return 0;

  let hit = 0;
  for (const qt of qTokens) {
    if (fileTokens.some((ft) => ft.startsWith(qt))) hit++;
  }
  const coverage = hit / qTokens.length;

  const letters = String(query).toLowerCase().replace(/[^a-z0-9]/g, '');
  let initialism = false;
  if (letters.length >= 2 && letters.length <= fileTokens.length) {
    initialism = true;
    for (let i = 0; i < letters.length; i++) {
      if (!fileTokens[i] || fileTokens[i][0] !== letters[i]) { initialism = false; break; }
    }
  }
  return Math.max(Math.round(coverage * 60), initialism ? 50 : 0);
}

// 0..30: prefer a whole path segment match over a prefix, over a substring.
function segmentBonus(q, relLower) {
  let best = 0;
  for (const seg of relLower.split('/')) {
    if (!seg) continue;
    if (seg === q) return 30;
    if (seg.startsWith(q)) best = Math.max(best, 20);
    else if (seg.includes(q)) best = Math.max(best, 10);
  }
  return best;
}

class FileIndexer extends EventEmitter{
  constructor() {
    super();
    this.sources = [];
    // Kept in sync with the source paths for backwards compatibility with
    // callers that only ever think in terms of directory roots.
    this.workspaces = [];
    this.disabledPaths = new Set();
    this.pinnedFiles = new Set();
    this.index = [];
    this.watchers = [];
    this.onUpdate = null;
    // root path -> flat list of { dir, ig } layers from gitignore-style files.
    this._ignoreLayers = new Map();
  }

  setSources(sources) {
    const next = [];
    for (const src of sources || []) {
      const p = typeof src === 'string' ? src : src && src.path;
      if (!p) continue;
      const abs = path.resolve(p);
      let stat;
      try {
        stat = fs.statSync(abs);
      } catch {
        continue;
      }
      if (!stat.isDirectory()) continue;
      next.push({ path: abs, enabled: src && src.enabled === false ? false : true });
    }
    this.sources = next;
    this.workspaces = next.map((s) => s.path);
  }

  // Backwards-compatible alias: a plain list of roots is treated as enabled.
  setWorkspaces(paths) {
    this.setSources((paths || []).map((p) => ({ path: p, enabled: true })));
  }

  setFileSelection({ disabledPaths, pinnedFiles } = {}) {
    if (Array.isArray(disabledPaths)) {
      this.disabledPaths = new Set(disabledPaths.map((p) => path.resolve(p)));
    }
    if (Array.isArray(pinnedFiles)) {
      this.pinnedFiles = new Set(pinnedFiles.map((p) => path.resolve(p)));
    }
    for (const f of this.index) {
      f.pinned = this.pinnedFiles.has(f.path);
    }
    this._notifyUpdate();
  }

  isDisabled(absPath) {
    const abs = path.resolve(absPath);
    for (const d of this.disabledPaths) {
      if (isUnder(d, abs)) return true;
    }
    return false;
  }

  enabledRoots() {
    return this.sources.filter((s) => s.enabled).map((s) => s.path);
  }

  // Combined hardcoded + gitignore judgment, shared by the walk and the watcher.
  isIgnoredForRoot(root, absPath, isDir) {
    if (isIgnoredPath(absPath, root)) return true;
    const layers = this._ignoreLayers && this._ignoreLayers.get(root);
    if (!layers || layers.length === 0) return false;
    return layeredIgnored(layers, absPath, isDir);
  }

  async buildIndex() {
    this.index = [];
    this._ignoreLayers = new Map();
    for (const root of this.enabledRoots()) {
      const ancestors = loadAncestorIgnoreLayers(root);
      const collected = [];
      await this._walkDir(root, root, (rec) => {
        if (!this.isDisabled(rec.path)) this.index.push(rec);
      }, ancestors.slice(), collected);
      this._ignoreLayers.set(root, ancestors.concat(collected));
    }
    this._notifyUpdate();
  }

  async _walkDir(dir, root, onFile, layers = [], collected = null, onDir = null) {
    // Load this directory's own ignore rules first so they apply to its entries.
    const own = readIgnoreMatchers(dir);
    let active = layers;
    if (own.length) {
      active = layers.concat(own);
      if (collected) for (const layer of own) collected.push(layer);
    }

    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (isIgnoredPath(fullPath, root)) continue;
      const isDir = entry.isDirectory();
      if (layeredIgnored(active, fullPath, isDir)) continue;

      if (isDir) {
        if (onDir) {
          onDir({ path: fullPath, relPath: path.relative(root, fullPath), root, isDir: true });
        }
        await this._walkDir(fullPath, root, onFile, active, collected, onDir);
      } else if (entry.isFile()) {
        try {
          const stat = await fs.promises.stat(fullPath);
          if (stat.size > MAX_FILE_SIZE) continue;
          const ext = path.extname(entry.name).toLowerCase();
          onFile({
            path: fullPath,
            relPath: path.relative(root, fullPath),
            root,
            size: stat.size,
            mtime: stat.mtimeMs,
            isText: TEXT_EXTENSIONS.has(ext) || isTextName(entry.name),
            pinned: this.pinnedFiles.has(fullPath),
          });
        } catch {
          // ignore unreadable files
        }
      }
    }
  }

  // On-demand directory listing for the sources tree. Unlike buildIndex this
  // includes disabled files (flagged) and directories (so empty folders render).
  async scanDirectory(root) {
    const out = [];
    const ancestors = loadAncestorIgnoreLayers(root);
    const collected = [];
    const emit = (rec) => out.push({ ...rec, enabled: !this.isDisabled(rec.path) });
    await this._walkDir(root, root, emit, ancestors.slice(), collected, emit);
    this._ignoreLayers.set(root, ancestors.concat(collected));
    out.sort((a, b) => a.relPath.localeCompare(b.relPath));
    return out;
  }

  startWatching() {
    this.stopWatching();
    for (const root of this.enabledRoots()) {
      const watcher = chokidar.watch(root, {
        // chokidar paths use backslashes on Windows; isIgnoredForRoot normalizes.
        ignored: (p, stats) =>
          this.isIgnoredForRoot(root, p, stats ? stats.isDirectory() : undefined),
        ignoreInitial: true,
        persistent: true,
        depth: 12,
        awaitWriteFinish: {
          stabilityThreshold: 300,
          pollInterval: 100,
        },
      });

      // Handlers await the async index update before broadcasting, so the
      // `index-updated` count reflects the entry actually being added.
      watcher.on('add', async (p) => {
        await this._onFileAdded(p, root);
        this.emit('index-updated', this.index.length);
        this.emit('file-changed', { type: 'add', path: p });
      });
      watcher.on('unlink', (p) => {
        this._onFileRemoved(p);
        this.emit('index-updated', this.index.length);
        this.emit('file-changed', { type: 'unlink', path: p });
      });
      watcher.on('change', (p) => {
        this._onFileChanged(p);
        this.emit('index-updated', this.index.length);
        this.emit('file-changed', { type: 'change', path: p });
      });

      this.watchers.push(watcher);
    }
  }

  stopWatching() {
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {}
    }
    this.watchers = [];
  }

  _maybeEmitIgnoreChange(fullPath) {
    if (IGNORE_FILE_SET.has(path.basename(fullPath))) {
      this.emit('ignore-rules-changed', fullPath);
    }
  }

  async _onFileAdded(fullPath, root) {
    this._maybeEmitIgnoreChange(fullPath);
    if (this.isIgnoredForRoot(root, fullPath, false)) return;
    if (this.isDisabled(fullPath)) return;
    try {
      const stat = await fs.promises.stat(fullPath);
      if (!stat.isFile() || stat.size > MAX_FILE_SIZE) return;
      if (this.index.some((f) => sameIndexPath(f, fullPath))) return;

      const ext = path.extname(fullPath).toLowerCase();
      this.index.push({
        path: fullPath,
        relPath: path.relative(root, fullPath),
        root,
        size: stat.size,
        mtime: stat.mtimeMs,
        isText: TEXT_EXTENSIONS.has(ext) || isTextName(path.basename(fullPath)),
        pinned: this.pinnedFiles.has(fullPath),
      });
      this._notifyUpdate();
    } catch {}
  }

  _onFileRemoved(fullPath) {
    this._maybeEmitIgnoreChange(fullPath);
    const before = this.index.length;
    // chokidar emits Windows paths with backslashes while index entries were
    // built through path.join as well — compare normalized, not raw.
    this.index = this.index.filter((f) => !sameIndexPath(f, fullPath));
    if (this.index.length !== before) this._notifyUpdate();
  }

  async _onFileChanged(fullPath) {
    this._maybeEmitIgnoreChange(fullPath);
    const existing = this.index.find((f) => sameIndexPath(f, fullPath));
    if (!existing) return;
    try {
      const stat = await fs.promises.stat(fullPath);
      existing.size = stat.size;
      existing.mtime = stat.mtimeMs;
      this._notifyUpdate();
    } catch {}
  }

  search(query, limit = 30) {
    const pinned = this.pinnedFiles;
    if (!query) {
      return this.index
        .slice()
        .sort((a, b) => {
          const ap = pinned.has(a.path) ? 1 : 0;
          const bp = pinned.has(b.path) ? 1 : 0;
          if (ap !== bp) return bp - ap;
          return b.mtime - a.mtime;
        })
        .slice(0, limit);
    }

    const q = query.toLowerCase();
    const scored = [];

    for (const f of this.index) {
      const base = path.basename(f.path);
      const fileName = base.toLowerCase();
      const rel = String(f.relPath || '').toLowerCase();
      let score = -1;

      if (fileName === q) score = 1000;
      else if (fileName.startsWith(q)) score = 800;
      else if (fileName.includes(q)) score = 600;
      else if (rel.includes(q)) score = 400;
      // Low fuzzy tier for abbreviations ("ctx" -> context). Gated to >= 3
      // chars so single/double letters don't drag in the whole corpus.
      else if (q.length >= 3 && isSubsequence(q, fileName)) score = 220;
      else if (q.length >= 3 && isSubsequence(q, rel)) score = 180;

      if (score > 0) {
        // Recently modified as a tiebreaker: 50 points for files changed in the
        // last hour bucket, decaying linearly to 0 at 30 days. Quantized to
        // hours so sub-second mtime jitter can't reorder equal-name matches.
        const ageHours = Math.max(0, (Date.now() - Number(f.mtime || 0)) / 3600000);
        const ageHoursFloor = Math.floor(ageHours);
        const recencyBonus = ageHoursFloor >= 720
          ? 0
          : Math.max(0, Math.min(50, 50 * (1 - ageHoursFloor / 720)));
        // Bonuses stay under the 200-point tier gap so they only break ties.
        const boundary = boundaryBonus(query, base);
        const segment = segmentBonus(q, rel);
        scored.push({ file: f, score: score + boundary + segment + recencyBonus });
      }
    }

    return scored
      .sort((a, b) => {
        const ap = pinned.has(a.file.path) ? 1 : 0;
        const bp = pinned.has(b.file.path) ? 1 : 0;
        if (ap !== bp) return bp - ap;
        return b.score - a.score;
      })
      .slice(0, limit)
      .map((s) => s.file);
  }

  _notifyUpdate() {
    if (typeof this.onUpdate === 'function') {
      try {
        this.onUpdate(this.index.length);
      } catch {}
    }
  }

  // Test seam so the module-level matcher (true helper, not exported) can be
  // asserted directly, including Windows-style backslash inputs.
  isIgnoredPathForTest(p, root = null) {
    return isIgnoredPath(p, root);
  }
}

module.exports = { FileIndexer };
