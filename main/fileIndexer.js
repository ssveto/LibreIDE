const fs = require('fs');
const path = require('path');
const chokidar = require('chokidar');
const { EventEmitter } = require('events');

const IGNORE_PATTERNS = [
  /node_modules/,
  /\.git/,
  /\.svn/,
  /\.hg/,
  /dist/,
  /build/,
  /out/,
  /\.next/,
  /\.nuxt/,
  /coverage/,
  /\.cache/,
  /\.vscode/,
  /\.idea/,
  /__pycache__/,
  /\.pytest_cache/,
  /\.mypy_cache/,
  /\.ruff_cache/,
  /\.gradle/,
  /target\/debug/,
  /target\/release/,
  /\.DS_Store/,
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

class FileIndexer extends EventEmitter{
  constructor() {
    super();
    this.workspaces = [];
    this.index = [];
    this.watchers = [];
    this.onUpdate = null;
  }

  setWorkspaces(paths) {
    this.workspaces = (paths || []).filter((p) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    });
  }

  async buildIndex() {
    this.index = [];
    for (const root of this.workspaces) {
      await this._walk(root, root);
    }
    this._notifyUpdate();
  }

  async _walk(dir, root) {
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
        await this._walk(fullPath, root);
      } else if (entry.isFile()) {
        try {
          const stat = await fs.promises.stat(fullPath);
          if (stat.size > MAX_FILE_SIZE) continue;
          const ext = path.extname(entry.name).toLowerCase();
          this.index.push({
            path: fullPath,
            relPath: path.relative(root, fullPath),
            root,
            size: stat.size,
            mtime: stat.mtimeMs,
            isText: TEXT_EXTENSIONS.has(ext),
          });
        } catch {
          // ignore unreadable files
        }
      }
    }
  }

  startWatching() {
    this.stopWatching();
    for (const root of this.workspaces) {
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
        });
      watcher.on('unlink', (p) => { 
        this._onFileRemoved(p),   
        this.emit('index-updated', this.index.length);
});
      watcher.on('change', (p) => { 
        this._onFileChanged(p),
        this.emit('index-updated', this.index.length)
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
    if (!query) {
      return this.index
        .slice()
        .sort((a, b) => b.mtime - a.mtime)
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
      .sort((a, b) => b.score - a.score)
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