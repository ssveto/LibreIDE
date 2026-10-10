'use strict';

const fs = require('fs');

// Flat, in-memory vector store with mtime-keyed files and disk persistence.
//
// Vectors are L2-normalized on upsert, so similarity is a plain dot product.
// The on-disk format is versioned by model id + dim so a model or chunker
// change forces a rebuild instead of silently mixing incompatible vectors.

const MAGIC = 'AVEC';
// Bump when the chunker or stored metadata changes so a stale on-disk store is
// discarded and rebuilt instead of silently mixing incompatible chunks.
const STORE_VERSION = 4;
const HEADER_BYTES = 8; // 4-byte magic + 4-byte big-endian header length

function l2normalize(vec) {
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) vec[i] /= norm;
  }
  return vec;
}

function dot(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

function asFloat32(v) {
  if (v instanceof Float32Array) return v;
  return Float32Array.from(v || []);
}

class VectorStore {
  constructor({ dim = 0, modelId = 'unknown', version = STORE_VERSION } = {}) {
    this.dim = Number(dim) || 0;
    this.modelId = String(modelId || 'unknown');
    this.version = Number(version) || STORE_VERSION;
    this.items = new Map(); // id -> item { ..., vector: Float32Array }
  }

  get size() {
    return this.items.size;
  }

  /** Replace every entry belonging to `fileKey` with the given chunks+vectors. */
  upsert(fileKey, mtimeMs, chunks = [], vectors = []) {
    if (!fileKey) return 0;
    this.remove(fileKey);

    let added = 0;
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const raw = vectors[i];
      if (!chunk || !chunk.id || !raw) continue;
      const vector = l2normalize(asFloat32(raw));
      if (!vector.length) continue;
      if (!this.dim) this.dim = vector.length;
      if (vector.length !== this.dim) continue;

      this.items.set(chunk.id, {
        id: chunk.id,
        path: chunk.path || null,
        relPath: chunk.relPath || null,
        symbol: chunk.symbol || null,
        kind: chunk.kind || null,
        startLine: Number(chunk.startLine) || 1,
        endLine: Number(chunk.endLine) || Number(chunk.startLine) || 1,
        // Short preview kept for reranking / debugging. Persisted to disk (see
        // `toJSON`) so the lexical reranker still has chunk text after a restart.
        text: String(chunk.text || '').slice(0, 400),
        fileKey,
        mtimeMs: mtimeMs == null ? null : Number(mtimeMs),
        vector,
      });
      added++;
    }
    return added;
  }

  remove(fileKey) {
    if (!fileKey) return 0;
    let removed = 0;
    for (const [id, item] of this.items) {
      if (item.fileKey === fileKey) { this.items.delete(id); removed++; }
    }
    return removed;
  }

  hasFile(fileKey) {
    for (const item of this.items.values()) {
      if (item.fileKey === fileKey) return true;
    }
    return false;
  }

  mtimeFor(fileKey) {
    for (const item of this.items.values()) {
      if (item.fileKey === fileKey) return item.mtimeMs;
    }
    return null;
  }

  /** Top-K by similarity. `queryVec` must match `dim` and be normalized. */
  search(queryVec, topK = 8) {
    const q = asFloat32(queryVec);
    if (!q.length || !this.dim || q.length !== this.dim) return [];
    const limit = Number.isFinite(topK) && topK > 0 ? Math.floor(topK) : 8;

    const scored = [];
    for (const item of this.items.values()) {
      scored.push({ item, score: dot(q, item.vector) });
    }
    scored.sort(
      (a, b) => b.score - a.score || String(a.item.id).localeCompare(String(b.item.id))
    );

    return scored.slice(0, limit).map(({ item, score }) => ({
      id: item.id,
      path: item.path,
      relPath: item.relPath,
      symbol: item.symbol,
      kind: item.kind,
      startLine: item.startLine,
      endLine: item.endLine,
      text: item.text || '',
      fileKey: item.fileKey,
      mtimeMs: item.mtimeMs,
      score,
    }));
  }

  toJSON() {
    return {
      dim: this.dim,
      modelId: this.modelId,
      version: this.version,
      items: Array.from(this.items.values()).map((it) => ({
        id: it.id,
        path: it.path,
        relPath: it.relPath,
        symbol: it.symbol,
        kind: it.kind,
        startLine: it.startLine,
        endLine: it.endLine,
        fileKey: it.fileKey,
        mtimeMs: it.mtimeMs,
        text: it.text || '',
      })),
    };
  }

  save(filePath) {
    const meta = this.toJSON();
    const headerBuf = Buffer.from(JSON.stringify(meta), 'utf8');
    const dataBuf = Buffer.alloc(meta.items.length * this.dim * 4);

    let off = 0;
    for (const item of this.items.values()) {
      for (let i = 0; i < this.dim; i++) {
        dataBuf.writeFloatLE(item.vector[i] || 0, off);
        off += 4;
      }
    }

    const magic = Buffer.from(MAGIC, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(headerBuf.length, 0);
    // Write to a temp file and rename: a crash mid-save must never truncate
    // the live index (a truncated file costs a full re-embed on every boot).
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, Buffer.concat([magic, lenBuf, headerBuf, dataBuf]));
    try {
      fs.renameSync(tmp, filePath);
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw err;
    }
    return meta.items.length;
  }

  static load(filePath, { expectedModelId = null } = {}) {
    let buf;
    try {
      buf = fs.readFileSync(filePath);
    } catch {
      return null;
    }
    if (buf.length < HEADER_BYTES) return null;
    if (buf.toString('ascii', 0, 4) !== MAGIC) return null;

    const headerLen = buf.readUInt32BE(4);
    if (buf.length < HEADER_BYTES + headerLen) return null;

    let meta;
    try {
      meta = JSON.parse(buf.toString('utf8', HEADER_BYTES, HEADER_BYTES + headerLen));
    } catch {
      return null;
    }
    if (!meta || !Array.isArray(meta.items)) return null;
    if (Number(meta.version) !== STORE_VERSION) return null;
    if (expectedModelId != null && meta.modelId !== expectedModelId) return null;

    const dim = Number(meta.dim) || 0;
    const itemMetas = meta.items;
    const dataStart = HEADER_BYTES + headerLen;
    const need = itemMetas.length * dim * 4;
    if (dim <= 0 && itemMetas.length > 0) return null;
    if (buf.length < dataStart + need) return null;

    const store = new VectorStore({ dim, modelId: meta.modelId, version: meta.version });
    const dv = new DataView(buf.buffer, buf.byteOffset + dataStart, need);

    for (let i = 0; i < itemMetas.length; i++) {
      const vector = new Float32Array(dim);
      for (let j = 0; j < dim; j++) {
        vector[j] = dv.getFloat32((i * dim + j) * 4, true);
      }
      const m = itemMetas[i];
      store.items.set(m.id, {
        id: m.id,
        path: m.path || null,
        relPath: m.relPath || null,
        symbol: m.symbol || null,
        kind: m.kind || null,
        startLine: Number(m.startLine) || 1,
        endLine: Number(m.endLine) || 1,
        fileKey: m.fileKey || m.relPath || null,
        mtimeMs: m.mtimeMs == null ? null : Number(m.mtimeMs),
        text: m.text || '',
        vector,
      });
    }
    return store;
  }
}

module.exports = { VectorStore, STORE_VERSION, MAGIC, l2normalize, dot };
