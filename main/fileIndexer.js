const fs = require('fs');
const path = require('path');
const chokidar = require('chokidar');
const { EventEmitter } = require('events');

// Directory names are matched as path SEGMENTS (bounded by `/`), not as raw
// substrings. A bare `/out/` would also match `layout.js`, `layout/`, or
// `router/` — silently excluding unrelated files. `.DS_Store` and the LibreIDE
// restore points are the only file-name patterns.
const IGNORE_PATTERNS = [
  /(^|\/)(node_modules|\.git|\.svn|\.hg|dist|build|out|\.next|\.nuxt|coverage|\.cache|\.vscode|\.idea|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.gradle|\.libreide)(\/|$)/,
  /(^|\/)target\/(debug|release)(\/|$)/,
  /(^|\/)\.DS_Store$/,
  // LibreIDE's own SEARCH/REPLACE restore points must never be indexed or offered
  // as `/` mentions.
  /\.libreIDE-[\w.-]*\.bak$/,
];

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

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

function isUnder(parent, child) {
  if (parent === child) return true;
  const rel = path.relative(parent, child);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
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

  async buildIndex() {
    this.index = [];
    for (const root of this.enabledRoots()) {
      await this._walk(root, root);
    }
    this._notifyUpdate();
  }

  async _walk(dir, root) {
    await this._walkDir(dir, root, (rec) => {
      if (!this.isDisabled(rec.path)) this.index.push(rec);
    });
  }

  async _walkDir(dir, root, onFile) {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (IGNORE_PATTERNS.some((p) => p.test(fullPath))) continue;

      if (entry.isDirectory()) {
        await this._walkDir(fullPath, root, onFile);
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
            isText: TEXT_EXTENSIONS.has(ext),
            pinned: this.pinnedFiles.has(fullPath),
          });
        } catch {
          // ignore unreadable files
        }
      }
    }
  }

  // On-demand directory listing for the sources tree. Unlike buildIndex this
  // includes disabled files (flagged) so the UI can render unchecked rows.
  async scanDirectory(root) {
    const out = [];
    await this._walkDir(root, root, (rec) => {
      out.push({ ...rec, enabled: !this.isDisabled(rec.path) });
    });
    out.sort((a, b) => a.relPath.localeCompare(b.relPath));
    return out;
  }

  startWatching() {
    this.stopWatching();
    for (const root of this.enabledRoots()) {
      const watcher = chokidar.watch(root, {
        ignored: (p) => IGNORE_PATTERNS.some((pattern) => pattern.test(p)),
        ignoreInitial: true,
        persistent: true,
        depth: 12,
        awaitWriteFinish: {
          stabilityThreshold: 300,
          pollInterval: 100,
        },
      });

      watcher.on('add', (p) => {
        this._onFileAdded(p, root);
        this.emit('index-updated', this.index.length);
        this.emit('file-changed', { type: 'add', path: p });
        });
      watcher.on('unlink', (p) => {
        this._onFileRemoved(p),
        this.emit('index-updated', this.index.length);
        this.emit('file-changed', { type: 'unlink', path: p });
});
      watcher.on('change', (p) => {
        this._onFileChanged(p),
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

  async _onFileAdded(fullPath, root) {
    if (IGNORE_PATTERNS.some((p) => p.test(fullPath))) return;
    if (this.isDisabled(fullPath)) return;
    try {
      const stat = await fs.promises.stat(fullPath);
      if (!stat.isFile() || stat.size > MAX_FILE_SIZE) return;
      if (this.index.some((f) => f.path === fullPath)) return;

      const ext = path.extname(fullPath).toLowerCase();
      this.index.push({
        path: fullPath,
        relPath: path.relative(root, fullPath),
        root,
        size: stat.size,
        mtime: stat.mtimeMs,
        isText: TEXT_EXTENSIONS.has(ext),
        pinned: this.pinnedFiles.has(fullPath),
      });
      this._notifyUpdate();
    } catch {}
  }

  _onFileRemoved(fullPath) {
    const before = this.index.length;
    this.index = this.index.filter((f) => f.path !== fullPath);
    if (this.index.length !== before) this._notifyUpdate();
  }

  async _onFileChanged(fullPath) {
    const existing = this.index.find((f) => f.path === fullPath);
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
      const fileName = path.basename(f.path).toLowerCase();
      const rel = f.relPath.toLowerCase();
      let score = -1;

      if (fileName === q) score = 1000;
      else if (fileName.startsWith(q)) score = 800;
      else if (fileName.includes(q)) score = 600;
      else if (rel.includes(q)) score = 400;

      if (score > 0) {
        // Recently modified as tiebreaker
        const recencyBonus = Math.min(f.mtime / 1e13, 50);
        scored.push({ file: f, score: score + recencyBonus });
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
}

module.exports = { FileIndexer };
