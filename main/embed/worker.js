'use strict';

// Embedding worker entry point.
//
// Runs in a worker_threads thread (tests / non-Electron) or an Electron
// utilityProcess (production). It owns the vector store and embedder so that
// chunking + embedding never block the main process. The transport is resolved
// dynamically because the two runtimes expose different "parent port" shapes.

const fs = require('fs');
const path = require('path');
const { createStubEmbedder } = require('./stubEmbedder');
const { chunkFile } = require('./chunker');
const { VectorStore } = require('./vectorStore');
const { getFileSymbols } = require('../symbols');
const { heuristicSymbols } = require('./heuristicSymbols');
const treeSitter = require('./treeSitter');
const { MAX_FILE_BYTES, looksBinary } = require('../filePolicy');

// Symbol source order: caller-supplied -> Tree-sitter (when a grammar is
// available) -> ctags (when installed) -> built-in heuristic extractor. Each
// tier keeps chunk boundaries declaration-aligned; later tiers cover languages
// the earlier ones cannot parse. Runs in the worker so parsing/ctags' spawns
// stay off the main thread. See docs/semantic-search.md.
async function resolveSymbols(file, content) {
  if (Array.isArray(file.symbols)) return file.symbols;
  const ext = path.extname(file.path);
  try {
    const ts = await treeSitter.treeSitterSymbols(content, ext);
    if (ts && ts.length) return ts;
  } catch { /* fall through to the next tier */ }
  let ctags = [];
  try { ctags = getFileSymbols(file.path, file.mtimeMs); } catch { ctags = []; }
  if (ctags.length) return ctags;
  try { return heuristicSymbols(content, ext); } catch { return []; }
}

let store = null;
let embedder = null;
let storePath = null;

async function resolveEmbedder(kind, dim, modelPath, tokenizerPath) {
  if (kind === 'real') {
    // Fall back to the deterministic stub when the native addon or model is
    // unavailable, rather than failing the whole worker.
    try {
      const model = require('./model');
      if (model && typeof model.initEmbedder === 'function' && modelPath) {
        // Pass `dim` only when explicitly provided; otherwise the model probes
        // its own output width (models differ: 384, 768, …).
        const e = await model.initEmbedder({
          modelPath,
          tokenizerPath: tokenizerPath || undefined,
          dim: Number.isFinite(dim) && dim > 0 ? dim : undefined,
        });
        if (e && typeof e.embed === 'function') return e;
      }
    } catch {
      /* fall through to the stub */
    }
  }
  return createStubEmbedder({ dim: dim || 256 });
}

async function handleInit(msg = {}) {
  const kind = msg.embedderKind || 'stub';
  // For the real embedder leave dim unset so the model auto-detects it.
  const dim = kind === 'real' ? undefined : (Number(msg.dim) || 256);
  embedder = await resolveEmbedder(kind, dim, msg.modelPath, msg.tokenizerPath);
  storePath = msg.storePath || null;

  // Optional Tree-sitter symbol tier: main resolves the grammar/query dirs and
  // hands them over. Absent/empty dirs leave the ctags/heuristic tiers in play.
  if (msg.treeSitter && typeof msg.treeSitter === 'object') {
    treeSitter.configure({
      grammarDir: msg.treeSitter.grammarDir || null,
      queryDir: msg.treeSitter.queryDir || null,
      runtimeWasmPath: msg.treeSitter.runtimeWasmPath || undefined,
    });
  }

  let loaded = false;
  if (storePath) {
    const candidate = VectorStore.load(storePath, { expectedModelId: embedder.id });
    if (candidate) {
      store = candidate;
      loaded = true;
    }
  }
  if (!store) store = new VectorStore({ dim: embedder.dim, modelId: embedder.id });

  return {
    modelId: store.modelId || embedder.id,
    dim: store.dim || embedder.dim,
    size: store.size,
    loaded,
  };
}

async function handleEmbedFiles(files = [], force = false) {
  const results = [];
  for (const f of Array.isArray(files) ? files : []) {
    if (!f || !f.fileKey || !f.path) {
      results.push({ fileKey: (f && f.fileKey) || null, ok: false, error: 'invalid file record' });
      continue;
    }
    try {
      if (!force && store.mtimeFor(f.fileKey) === f.mtimeMs) {
        results.push({ fileKey: f.fileKey, ok: true, skipped: true, chunks: 0 });
        continue;
      }

      let content;
      try {
        const stat = fs.statSync(f.path);
        if (stat.size > MAX_FILE_BYTES) {
          results.push({ fileKey: f.fileKey, ok: true, skipped: true, chunks: 0, reason: 'too-large' });
          continue;
        }
        const buf = fs.readFileSync(f.path);
        if (looksBinary(buf)) {
          results.push({ fileKey: f.fileKey, ok: true, skipped: true, chunks: 0, reason: 'binary' });
          continue;
        }
        content = buf.toString('utf-8');
      } catch (err) {
        results.push({ fileKey: f.fileKey, ok: false, error: err.message });
        continue;
      }

      const chunks = chunkFile({
        path: f.path,
        relPath: f.relPath,
        content,
        symbols: await resolveSymbols(f, content),
      });

      if (chunks.length === 0) {
        store.upsert(f.fileKey, f.mtimeMs, [], []);
        results.push({ fileKey: f.fileKey, ok: true, chunks: 0 });
        continue;
      }

      const vectors = await embedder.embed(chunks.map((c) => c.embedText));
      store.upsert(f.fileKey, f.mtimeMs, chunks, vectors);
      results.push({ fileKey: f.fileKey, ok: true, chunks: chunks.length });
    } catch (err) {
      results.push({ fileKey: f.fileKey, ok: false, error: (err && err.message) || String(err) });
    }
  }
  return results;
}

async function handleQuery(text, topK) {
  const [vec] = await embedder.embed([String(text == null ? '' : text)]);
  return { results: store.search(vec, topK || 8) };
}

function handleRemove(fileKey) {
  return { removed: store.remove(fileKey) };
}

function handleSave(pathArg) {
  const target = pathArg || storePath;
  if (!target) return { ok: false, error: 'no store path' };
  const count = store.save(target);
  return { ok: true, count };
}

function handleStatus() {
  return {
    size: store ? store.size : 0,
    dim: store ? store.dim : ((embedder && embedder.dim) || 0),
    modelId: store ? store.modelId : null,
  };
}

// ---- Transport resolution --------------------------------------------------

function makePort() {
  try {
    const wt = require('worker_threads');
    if (wt && wt.parentPort) {
      return {
        post: (m) => wt.parentPort.postMessage(m),
        onMessage: (cb) => wt.parentPort.on('message', (m) => cb(m)),
      };
    }
  } catch {
    /* not a worker_threads context */
  }
  const pp = process.parentPort; // Electron utilityProcess
  if (pp && typeof pp.postMessage === 'function' && typeof pp.on === 'function') {
    return {
      post: (m) => pp.postMessage(m),
      // utilityProcess wraps payloads in a MessageEvent-like object.
      onMessage: (cb) => pp.on('message', (e) => cb(e && typeof e === 'object' && 'data' in e ? e.data : e)),
    };
  }
  return null;
}

const port = makePort();

function respond(id, data, ok = true) {
  if (!port) return;
  const payload = { ...(data || {}), ok };
  if (id != null) payload.id = id;
  try { port.post(payload); } catch { /* host may be gone */ }
}

async function onMessage(msg) {
  if (!msg || typeof msg.type !== 'string') return;
  try {
    let data;
    switch (msg.type) {
      case 'init':
        data = await handleInit(msg);
        break;
      case 'embedFiles':
        data = { results: await handleEmbedFiles(msg.files, Boolean(msg.force)) };
        break;
      case 'removeFile':
        data = handleRemove(msg.fileKey);
        break;
      case 'query':
        data = await handleQuery(msg.text, msg.topK);
        break;
      case 'save':
        data = handleSave(msg.storePath);
        break;
      case 'status':
        data = handleStatus();
        break;
      default:
        return respond(msg.id, { error: `unknown message type: ${msg.type}` }, false);
    }
    respond(msg.id, data, true);
  } catch (err) {
    respond(msg.id, { error: (err && err.message) || String(err) }, false);
  }
}

if (port) {
  port.onMessage((m) => { onMessage(m); });
}
