'use strict';

const { EventEmitter } = require('events');
const { createTaskWorker } = require('./taskWorker');

// Coordinates the background embedding worker for the main process.
//
// Responsibilities:
//   - own the worker lifecycle (init / dispose)
//   - batch files through `embedFiles` with progress + cancellation
//   - keep the vector store fresh from debounced per-path file events
//   - answer semantic queries
//
// It never touches the embedder or the store directly; everything runs in the
// worker so the main thread stays responsive.

const DEFAULT_BATCH_SIZE = 16;
const DEFAULT_DEBOUNCE_MS = 300;
const DEFAULT_SAVE_DEBOUNCE_MS = 500;
// A request must cap the wait: a wedged worker (deadlocked session.run, hung
// fs on a stale mount) otherwise leaves pending calls and "Indexing…" hanging
// forever with no way to recover. Values are generous ceilings, not busy SLAs.
const DEFAULT_REQUEST_TIMEOUT_MS = 120000;
const REQUEST_TIMEOUT_MS = {
  init: 180000,
  embedFiles: 600000,
  save: 180000,
  removeFile: 30000,
  query: 30000,
};

function toWorkerFile(f) {
  return {
    fileKey: f.path || f.fileKey,
    path: f.path,
    relPath: f.relPath || null,
    mtimeMs: f.mtime != null ? f.mtime : f.mtimeMs,
    symbols: f.symbols || undefined,
  };
}

class SemanticIndexer extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.workerKind = opts.workerKind || 'auto';
    this.workerModule = opts.workerModule || undefined;
    this.storePath = opts.storePath || null;
    this.modelId = opts.modelId || null;
    this.modelPath = opts.modelPath || null;
    this.tokenizerPath = opts.tokenizerPath || null;
    // Optional { grammarDir, queryDir, runtimeWasmPath } for the Tree-sitter
    // symbol tier; null falls back to ctags/heuristics in the worker.
    this.treeSitter = opts.treeSitter || null;
    this.dim = opts.dim || 256;
    this.embedderKind = opts.embedderKind || 'stub';
    this.batchSize = Number(opts.batchSize) > 0 ? Math.floor(opts.batchSize) : DEFAULT_BATCH_SIZE;
    this.debounceMs = opts.debounceMs != null ? opts.debounceMs : DEFAULT_DEBOUNCE_MS;
    this.saveDebounceMs = opts.saveDebounceMs != null ? opts.saveDebounceMs : DEFAULT_SAVE_DEBOUNCE_MS;
    this.requestTimeoutMs = opts.requestTimeoutMs != null ? Number(opts.requestTimeoutMs) : null;

    this._worker = null;
    this._ready = false;
    this._storeLoaded = false;
    this._seq = 0;
    this._pending = new Map();
    this._cancelled = false;
    this._indexing = false;
    this._total = 0;
    this._done = 0;
    this._chunks = 0;
    this._skipped = 0;
    this._resolvedModelId = null;
    this._resolvedDim = this.dim;
    this._debounce = new Map();
    this._saveTimer = null;
  }

  status() {
    return {
      available: Boolean(this._worker),
      ready: this._ready,
      loaded: this._storeLoaded,
      indexing: this._indexing,
      modelId: this._resolvedModelId,
      dim: this._resolvedDim,
      total: this._total,
      done: this._done,
      chunks: this._chunks,
      skipped: this._skipped,
      pending: this._pending.size,
    };
  }

  async init() {
    if (this._worker) return this.status();

    const worker = createTaskWorker(this.workerKind, { modulePath: this.workerModule });
    this._worker = worker;
    worker.on('message', (m) => this._onMessage(m));
    worker.on('error', (e) => this._onWorkerError(e));
    worker.on('exit', (c) => this._onWorkerExit(c));

    try {
      const res = await this._request('init', {
        storePath: this.storePath,
        embedderKind: this.embedderKind,
        dim: this.dim,
        modelId: this.modelId,
        modelPath: this.modelPath,
        tokenizerPath: this.tokenizerPath,
        treeSitter: this.treeSitter,
      });

      this._ready = true;
      this._storeLoaded = Boolean(res.loaded);
      this._resolvedModelId = res.modelId || null;
      this._resolvedDim = res.dim || this.dim;
      this._emitStatus();
      return this.status();
    } catch (err) {
      // A failed handshake must not leave a half-initialized worker that
      // claims availability and blocks re-init (which short-circuits on
      // `this._worker`). Tear it down so a later init() starts fresh.
      this._worker = null;
      this._ready = false;
      this._rejectPending(err);
      try { await worker.terminate(); } catch { /* already gone */ }
      this._emitStatus();
      throw err;
    }
  }

  /**
   * Full (or resuming) indexing pass over `files`. Unchanged files are skipped
   * unless `force` is set. Cancellable via `cancel()`.
   */
  async indexFiles(files = [], { force = false } = {}) {
    this._cancelled = false;
    this._indexing = true;
    const list = (Array.isArray(files) ? files : []).filter(
      (f) => f && f.path && f.isText !== false
    );
    this._total = list.length;
    this._done = 0;
    this._chunks = 0;
    this._skipped = 0;
    this._emitStatus();
    this._emitProgress();

    try {
      for (let i = 0; i < list.length; i += this.batchSize) {
        if (this._cancelled) break;
        const batch = list.slice(i, i + this.batchSize).map(toWorkerFile);
        const res = await this._request('embedFiles', { files: batch, force });
        this._done += batch.length;
        for (const r of (res && res.results) || []) {
          this._chunks += (r && r.chunks) || 0;
          if (r && r.skipped) this._skipped += 1;
        }
        this._emitProgress();
      }
      await this.save();
    } finally {
      this._indexing = false;
      this._emitStatus();
    }
    return { ok: !this._cancelled, done: this._done, chunks: this._chunks, skipped: this._skipped };
  }

  cancel() {
    this._cancelled = true;
  }

  /** Debounce rapid edits to the same path before re-embedding the final state. */
  scheduleFileChange(file) {
    if (!file || !file.path) return;
    const key = file.path;
    const existing = this._debounce.get(key);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this._debounce.delete(key);
      this.applyFileChange(file).catch(() => {});
    }, this.debounceMs);
    if (timer.unref) timer.unref();
    this._debounce.set(key, timer);
  }

  async applyFileChange(file) {
    if (!this._ready || !file || !file.path) return null;
    const res = await this._request('embedFiles', { files: [toWorkerFile(file)], force: true });
    this._scheduleSave();
    const result = (res && res.results && res.results[0]) || null;
    if (result && result.chunks) {
      this._chunks += result.chunks;
      this._emitProgress();
    }
    return result;
  }

  async removeFile(fileKey) {
    if (!this._ready || !fileKey) return 0;
    const res = await this._request('removeFile', { fileKey });
    this._scheduleSave();
    return (res && res.removed) || 0;
  }

  async query(text, topK = 8) {
    if (!this._ready) return [];
    const q = String(text == null ? '' : text);
    if (!q.trim()) return [];
    const res = await this._request('query', { text: q, topK });
    return (res && res.results) || [];
  }

  async save() {
    if (!this._ready) return { ok: false };
    const res = await this._request('save', { storePath: this.storePath });
    if (res && res.ok !== false) this._storeLoaded = true;
    return res;
  }

  async dispose() {
    this._cancelled = true;
    this._clearTimers();

    try { if (this._ready) await this.save(); } catch { /* best effort */ }

    const worker = this._worker;
    this._worker = null;
    this._ready = false;
    this._rejectPending(new Error('indexer disposed'));
    if (worker) {
      try { await worker.terminate(); } catch { /* already gone */ }
    }
    this._emitStatus();
  }

  // ---- internals -----------------------------------------------------------

  _request(type, payload = {}) {
    if (!this._worker) return Promise.reject(new Error('worker not started'));
    const id = ++this._seq;
    const timeoutMs = Number(
      this.requestTimeoutMs != null ? this.requestTimeoutMs : REQUEST_TIMEOUT_MS[type]
    );
    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_REQUEST_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, timer: null };
      if (Number.isFinite(effectiveTimeout) && effectiveTimeout > 0) {
        entry.timer = setTimeout(() => {
          if (!this._pending.has(id)) return;
          this._pending.delete(id);
          const err = new Error(`worker request timed out: ${type}`);
          // Treat the worker as wedged: reject every other pending call and
          // mark the indexer not ready so ensureSemanticIndexer recreates it.
          this._onWorkerError(err);
          reject(err);
        }, timeoutMs);
        if (entry.timer.unref) entry.timer.unref();
      }
      this._pending.set(id, entry);
      try {
        this._worker.postMessage({ id, type, ...payload });
      } catch (err) {
        if (entry.timer) clearTimeout(entry.timer);
        this._pending.delete(id);
        reject(err);
      }
    });
  }

  _onMessage(msg) {
    if (!msg || msg.type === 'event') return;
    const entry = this._pending.get(msg.id);
    if (!entry) return;
    this._pending.delete(msg.id);
    if (entry.timer) clearTimeout(entry.timer);
    if (msg.ok === false) entry.reject(new Error(msg.error || 'worker error'));
    else entry.resolve(msg);
  }

  // Reject every pending request at once (worker crash / exit / wedged).
  _rejectPending(err) {
    const pending = this._pending;
    this._pending = new Map();
    for (const entry of pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      try { entry.reject(err); } catch { /* rejecting is infallible */ }
    }
  }

  _onWorkerError(err) {
    this._rejectPending(err);
    this._ready = false;
    if (this.listenerCount('error') > 0) this.emit('error', err);
    this._emitStatus();
  }

  _onWorkerExit(code) {
    if (!this._worker) return; // expected teardown
    this._rejectPending(new Error(`worker exited (${code})`));
    this._ready = false;
    this._worker = null;
    this._emitStatus();
  }

  _scheduleSave() {
    if (this.saveDebounceMs <= 0) {
      this.save().catch(() => {});
      return;
    }
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.save().catch(() => {});
    }, this.saveDebounceMs);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }

  _clearTimers() {
    clearTimeout(this._saveTimer);
    this._saveTimer = null;
    for (const t of this._debounce.values()) clearTimeout(t);
    this._debounce.clear();
  }

  _emitStatus() {
    this.emit('status', this.status());
  }

  _emitProgress() {
    this.emit('progress', this.status());
  }
}

module.exports = { SemanticIndexer, DEFAULT_BATCH_SIZE, DEFAULT_DEBOUNCE_MS, DEFAULT_SAVE_DEBOUNCE_MS };
