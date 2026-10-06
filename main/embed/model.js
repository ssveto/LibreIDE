'use strict';

// Real (ONNX) embedding backend.
//
// This is the ONLY module that touches the native `onnxruntime-node` addon.
// It is lazy-required so unit/IPC tests (and installs without the model) never
// load a native binary. Every entry point degrades to "unavailable" rather than
// throwing, so callers can fall back to the deterministic stub.

const fs = require('fs');
const path = require('path');

// Default to a small, permissively licensed (MIT) sentence model. We ship the
// INT8-quantized ONNX export (~34 MB, vs ~133 MB FP32): roughly 4x smaller and
// faster on CPU, with a retrieval-quality delta that is negligible once fused
// with lexical search. The `id` here is the authority for both the on-disk
// directory and the vector store's `modelId`; bump it whenever the weights
// change so stale indexes are rejected.
const DEFAULT_MODEL = {
  id: 'bge-small-en-v1.5-int8',
  dim: 384,
  bytes: 34014426,
  sha256: '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4',
  tokenizerBytes: 711396,
  tokenizerSha256: 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66',
  files: ['model.onnx', 'tokenizer.json'],
};

// Kept in one place so the packaging step (M6) and the downloader agree.
const DEFAULT_MODEL_DIR = 'models';
const DEFAULT_MODEL_FILE = 'model.onnx';
const DEFAULT_TOKENIZER_FILE = 'tokenizer.json';

let ortModule = null;
let ortLoadError = null;

// Lazily load the native addon. Returns null (never throws) when unavailable.
function loadOrt() {
  if (ortModule || ortLoadError) return ortModule;
  try {
    // eslint-disable-next-line global-require
    ortModule = require('onnxruntime-node');
  } catch (err) {
    ortLoadError = err;
    ortModule = null;
  }
  return ortModule;
}

function isOrtAvailable() {
  return Boolean(loadOrt());
}

// Bounded ONNX session options. Defaults let onnxruntime spawn a thread per
// core, which can peg the machine during a first full-repo index.
function sessionOptions(overrides = {}) {
  return {
    executionMode: 'sequential',
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    ...overrides,
  };
}

function md5Hex(str) {
  const crypto = require('crypto');
  return crypto.createHash('md5').update(str).digest('hex');
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const crypto = require('crypto');
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function normalizeTexts(texts) {
  return (Array.isArray(texts) ? texts : [texts]).map((t) => String(t == null ? '' : t));
}

function l2normalize(vec) {
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) vec[i] /= norm;
  }
  return vec;
}

/**
 * Wrap a loaded ONNX session in the shared embedder interface.
 *
 * bge-style models emit a sentence embedding either directly (output `[1, dim]`)
 * or, for BERT-like heads, a token-level tensor that is mean-pooled using the
 * attention mask (so padding does not dilute the vector). We support both by
 * inspecting the output rank.
 */
function makeOnnxEmbedder({ session, tokenizer, id, dim }) {
  const inputNames = new Set(session.inputNames || []);
  // onnxruntime-node requires real Tensor instances, not plain {data,dims}.
  const ort = loadOrt();
  const toTensor = (input) => {
    if (!input) return input;
    if (ort && ort.Tensor && !(input instanceof ort.Tensor)) {
      return new ort.Tensor(input.type || 'int64', input.data, input.dims);
    }
    return input;
  };
  return {
    id,
    dim,
    async embed(texts) {
      const out = [];
      for (const text of normalizeTexts(texts)) {
        const encoded = await tokenizer.encode(text);
        const feeds = {};
        for (const [name, input] of Object.entries(encoded)) {
          if (inputNames.has(name)) feeds[name] = toTensor(input);
        }
        // Some BERT-family exports require token_type_ids. Provide zeros sized
        // to input_ids when the tokenizer did not emit them.
        if (inputNames.has('token_type_ids') && !feeds.token_type_ids) {
          const ids = encoded.input_ids;
          feeds.token_type_ids = toTensor({
            data: new BigInt64Array(ids.data.length),
            dims: ids.dims,
            type: 'int64',
          });
        }
        const results = await session.run(feeds);
        const output = results[session.outputNames[0]];
        const vec = poolToVector(output, dim, encoded.attention_mask);
        out.push(l2normalize(vec));
      }
      return out;
    },
  };
}

// Reduce an ONNX output tensor to a single L2-normalizable vector. When a token
// mask is supplied, token-level outputs are mean-pooled over real tokens only.
function poolToVector(tensor, dim, attentionMask) {
  const data = tensor && tensor.data ? tensor.data : tensor;
  const dims = (tensor && tensor.dims) || [];
  // Sentence-embedding output: [1, dim].
  if (dims.length === 2) {
    const out = new Float32Array(dim);
    for (let i = 0; i < dim; i++) out[i] = Number(data[i]) || 0;
    return out;
  }
  // Token-level output: [1, seq, dim] -> masked mean pool over the sequence.
  // The real stride is the tensor's own last dimension; pooling with a stale
  // expected dim silently mixes token rows into a unit-norm noise vector that
  // would be persisted into the index, so refuse the mismatch outright.
  if (dims.length === 3) {
    const stride = Number(dims[2]) || 0;
    if (stride && stride !== dim) {
      throw new Error(`embedder output dim mismatch: got ${stride}, expected ${dim}`);
    }
    const seq = dims[1];
    const out = new Float32Array(dim);
    const maskData = attentionMask && attentionMask.data;
    let weight = 0;
    for (let s = 0; s < seq; s++) {
      const keep = maskData ? Number(maskData[s]) : 1;
      if (!keep) continue;
      weight += keep;
      for (let d = 0; d < dim; d++) out[d] += (Number(data[s * dim + d]) || 0) * keep;
    }
    const denom = weight || seq || 1;
    for (let d = 0; d < dim; d++) out[d] /= denom;
    return out;
  }
  // Fallback: copy as much as fits.
  const out = new Float32Array(dim);
  for (let i = 0; i < dim && i < data.length; i++) out[i] = Number(data[i]) || 0;
  return out;
}

// A tiny word/subword tokenizer good enough for the fallback path. The real
// model ships a `tokenizer.json`; when present we defer to the `tokenizers`
// package if installed, otherwise we use this.
function fallbackTokenizer(dim) {
  return {
    encode(text) {
      const ids = new Int32Array(64);
      const mask = BigInt64Array.from([0n]); // placeholder; replaced below
      const tokens = String(text).toLowerCase().split(/[^a-z0-9_$]+/).filter(Boolean).slice(0, 64);
      const len = Math.max(1, tokens.length);
      const inputIds = new BigInt64Array(len);
      const attention = new BigInt64Array(len);
      for (let i = 0; i < len; i++) {
        const token = tokens[i] || '';
        inputIds[i] = BigInt((hashToken(token, dim) % 30000) + 1);
        attention[i] = 1n;
      }
      return {
        input_ids: { data: inputIds, dims: [1, len], type: 'int64' },
        attention_mask: { data: attention, dims: [1, len], type: 'int64' },
      };
    },
  };
}

function hashToken(token, dim) {
  const s = String(token == null ? '' : token);
  const d = Number(dim) || 256;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) + d;
}

/**
 * Create an embedder backed by a local ONNX model.
 * @param {{ modelPath: string, tokenizerPath?: string, id?: string, dim?: number, options?: object }} opts
 */
async function createOnnxEmbedder(opts = {}) {
  const ort = loadOrt();
  if (!ort) {
    throw new Error(
      'onnxruntime-node is not installed' +
        (ortLoadError ? `: ${ortLoadError.message}` : '')
    );
  }
  const modelPath = opts.modelPath;
  if (!modelPath || !fs.existsSync(modelPath)) {
    throw new Error(`model file not found: ${modelPath}`);
  }

  const id = opts.id || DEFAULT_MODEL.id;
  const session = await ort.InferenceSession.create(modelPath, sessionOptions(opts.options));
  // Auto-detect the output dimension from the model unless the caller forces
  // one. Embedding models differ (384, 768, …); guessing wrong truncates or
  // zero-pads every vector, so probe with a tiny input first.
  let dim = Number(opts.dim) || 0;
  if (!dim) {
    dim = await probeDim(session, ort) || DEFAULT_MODEL.dim;
  }
  const tokenizer = opts.tokenizer || loadTokenizer(opts.tokenizerPath, dim);
  return makeOnnxEmbedder({ session, tokenizer, id, dim });
}

// Run one tiny inference using raw token ids (no tokenizer needed) to learn the
// embedding width from the first output tensor.
async function probeDim(session, ort) {
  try {
    const inputNames = new Set(session.inputNames || []);
    const feeds = {};
    if (inputNames.has('input_ids')) {
      feeds.input_ids = new ort.Tensor('int64', BigInt64Array.from([1n, 2n, 3n, 4n]), [1, 4]);
    }
    if (inputNames.has('attention_mask')) {
      feeds.attention_mask = new ort.Tensor('int64', BigInt64Array.from([1n, 1n, 1n, 1n]), [1, 4]);
    }
    if (inputNames.has('token_type_ids')) {
      feeds.token_type_ids = new ort.Tensor('int64', BigInt64Array.from([0n, 0n, 0n, 0n]), [1, 4]);
    }
    if (Object.keys(feeds).length === 0) return 0;
    const results = await session.run(feeds);
    const output = results[session.outputNames[0]];
    const dims = (output && output.dims) || [];
    const last = dims[dims.length - 1];
    return Number.isFinite(last) && last > 0 ? last : 0;
  } catch {
    return 0;
  }
}

// Prefer a real tokenizer.json via the optional `tokenizers` package; fall back
// to the crude hashing tokenizer when the package (or file) is unavailable.
// The returned `encode` is async in both cases so callers can `await` uniformly.
function loadTokenizer(tokenizerPath, dim) {
  if (tokenizerPath && fs.existsSync(tokenizerPath)) {
    try {
      const { Tokenizer } = require('tokenizers');
      const tok = Tokenizer.fromFile(tokenizerPath);
      // Cap the sequence length: models like jina/bge have a fixed position
      // embedding (often 512) and overflow on longer inputs. 512 is a safe
      // ceiling shared by most sentence models.
      try { tok.setTruncation(512); } catch { /* optional */ }
      return {
        async encode(text) {
          // Modern `tokenizers` returns a Promise from encode().
          const enc = await tok.encode(String(text));
          const ids = enc.getIds();
          const mask = typeof enc.getAttentionMask === 'function'
            ? enc.getAttentionMask()
            : null;
          const types = typeof enc.getTypeIds === 'function' ? enc.getTypeIds() : null;
          const n = Math.max(1, ids.length);
          const inputIds = new BigInt64Array(n);
          const attention = new BigInt64Array(n);
          const typeIds = new BigInt64Array(n);
          for (let i = 0; i < n; i++) {
            inputIds[i] = BigInt(ids[i] || 0);
            attention[i] = mask ? BigInt(mask[i] || 0) : 1n;
            typeIds[i] = types ? BigInt(types[i] || 0) : 0n;
          }
          return {
            input_ids: { data: inputIds, dims: [1, n], type: 'int64' },
            attention_mask: { data: attention, dims: [1, n], type: 'int64' },
            token_type_ids: { data: typeIds, dims: [1, n], type: 'int64' },
          };
        },
      };
    } catch {
      // `tokenizers` not installed or file unreadable — use the fallback.
    }
  }
  return fallbackTokenizer(dim);
}

/**
 * Synchronous-friendly accessor used by the worker: returns a ready embedder or
 * null. The worker resolves the async build in its `init` handshake.
 */
let cachedEmbedder = null;
function getEmbedder() {
  return cachedEmbedder;
}

async function initEmbedder(opts = {}) {
  cachedEmbedder = await createOnnxEmbedder(opts);
  return cachedEmbedder;
}

// ---------------------------------------------------------------------------
// Model download + verification
// ---------------------------------------------------------------------------

function defaultModelDir(userDataPath) {
  return path.join(userDataPath, DEFAULT_MODEL_DIR);
}

// Packaged builds ship models under `extraResources` (process.resourcesPath).
// Resolve that location without requiring Electron so unit tests stay plain.
function packagedResourcePath(rel) {
  const root = process.resourcesPath || null;
  return root ? path.join(root, rel) : null;
}

function resolveEffectiveModelPath(userDataPath, modelId = DEFAULT_MODEL.id) {
  // 1) A user-downloaded model wins (allows upgrading without a rebuild).
  const user = modelPaths(userDataPath, modelId).model;
  if (user && fs.existsSync(user)) return user;
  // 2) Otherwise use the bundled model from extraResources, if present.
  const bundled = packagedResourcePath(path.join(DEFAULT_MODEL_DIR, modelId, DEFAULT_MODEL_FILE));
  if (bundled && fs.existsSync(bundled)) return bundled;
  return null;
}

// Companion to `resolveEffectiveModelPath` for the tokenizer. The model can run
// without it (falling back to a coarse hashing tokenizer), so this returns null
// when neither a user copy nor a bundled copy exists.
function resolveEffectiveTokenizerPath(userDataPath, modelId = DEFAULT_MODEL.id) {
  const user = modelPaths(userDataPath, modelId).tokenizer;
  if (user && fs.existsSync(user)) return user;
  const bundled = packagedResourcePath(
    path.join(DEFAULT_MODEL_DIR, modelId, DEFAULT_TOKENIZER_FILE)
  );
  if (bundled && fs.existsSync(bundled)) return bundled;
  return null;
}

// Directory that holds the extractable native `.node` binaries. In a packaged
// asar these live in the sibling `app.asar.unpacked` tree.
function unpackedPath(p) {
  const s = String(p || '');
  if (s.includes('app.asar')) return s.replace('app.asar', 'app.asar.unpacked');
  return s;
}

/**
 * Resolve where to download the embedding model from: explicit args, then env
 * overrides, then a bundled `manifest.json` shipped alongside the app. Returns
 * null when nothing is configured — callers then rely on a bundled model.
 *
 * @param {{ url?: string, modelId?: string, sha256?: string, tokenizerUrl?: string, tokenizerSha256?: string, manifestPaths?: string[], env?: object, defaults?: object }} [opts]
 */
function resolveModelDownload(opts = {}) {
  const env = opts.env || process.env;
  const defaults = opts.defaults || DEFAULT_MODEL;
  // Model ids can arrive from app settings/UI. Strip anything that could be a
  // path (separators, `..`) — only a safe single directory name is accepted.
  const renderedId = sanitizeModelId(opts.modelId || defaults.id);
  const resolved = {
    modelId: renderedId,
    url: opts.url || env.LIBREIDE_MODEL_URL || null,
    sha256: opts.sha256 || env.LIBREIDE_MODEL_SHA256 || null,
    bytes: defaults.bytes,
    tokenizerUrl: opts.tokenizerUrl || env.LIBREIDE_TOKENIZER_URL || null,
    tokenizerSha256: opts.tokenizerSha256 || env.LIBREIDE_TOKENIZER_SHA256 || null,
    tokenizerBytes: defaults.tokenizerBytes || 0,
  };
  const manifestPaths = (opts.manifestPaths || []).filter(Boolean);
  for (const p of manifestPaths) {
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { continue; }
    if (!parsed || typeof parsed !== 'object') continue;
    if (!resolved.url && parsed.url) resolved.url = String(parsed.url);
    if (!resolved.sha256 && parsed.sha256) resolved.sha256 = String(parsed.sha256);
    if (parsed.bytes) resolved.bytes = Number(parsed.bytes) || resolved.bytes;
    if (!resolved.tokenizerUrl && parsed.tokenizerUrl) {
      resolved.tokenizerUrl = String(parsed.tokenizerUrl);
    }
    if (!resolved.tokenizerSha256 && parsed.tokenizerSha256) {
      resolved.tokenizerSha256 = String(parsed.tokenizerSha256);
    }
    if (parsed.tokenizerBytes) {
      resolved.tokenizerBytes = Number(parsed.tokenizerBytes) || resolved.tokenizerBytes;
    }
    break;
  }
  // Downloads become executable/native inputs, so non-https sources (centered
  // MITM poisoning) are refused unless a caller explicitly opts in for dev.
  if (resolved.url) {
    let parsedUrl;
    try { parsedUrl = new URL(resolved.url); } catch {
      throw new Error(`invalid model URL: ${resolved.url}`);
    }
    if (parsedUrl.protocol !== 'https:' && opts.allowHttp !== true) {
      throw new Error('model downloads require https');
    }
    return resolved;
  }
  return null;
}

const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// Reject model ids that could carry path material, separators, or `..`.
function sanitizeModelId(modelId) {
  const s = String(modelId == null ? '' : modelId).trim();
  if (!MODEL_ID_RE.test(s)) {
    throw new Error(`invalid model id: ${JSON.stringify(modelId)}`);
  }
  return s;
}

function modelPaths(userDataPath, modelId = DEFAULT_MODEL.id) {
  // Defense in depth: modelIds may arrive from app settings/UI, so clamp to
  // bundled defaults when anything path-like slips through.
  const safeId = MODEL_ID_RE.test(String(modelId || '').trim())
    ? String(modelId).trim()
    : DEFAULT_MODEL.id;
  const dir = path.join(defaultModelDir(userDataPath), safeId);
  return {
    dir,
    model: path.join(dir, DEFAULT_MODEL_FILE),
    tokenizer: path.join(dir, DEFAULT_TOKENIZER_FILE),
  };
}

function isModelInstalled(userDataPath, modelId) {
  const p = modelPaths(userDataPath, modelId);
  return fs.existsSync(p.model);
}

/**
 * Download a model file to `dest`, reporting progress and verifying SHA-256.
 * @param {{ url: string, dest: string, sha256?: string|null, expectedBytes?: number, onProgress?: (received:number,total:number)=>void, fetchImpl?: Function }} opts
 */
async function downloadModel(opts = {}) {
  const fetchImpl = 'fetchImpl' in opts ? opts.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('no fetch implementation available for model download');
  }

  fs.mkdirSync(path.dirname(opts.dest), { recursive: true });
  const tmp = `${opts.dest}.part-${process.pid}`;

  const res = await fetchImpl(opts.url);
  if (!res || !res.ok) {
    throw new Error(`model download failed: HTTP ${res && res.status}`);
  }
  const total = Number(res.headers && res.headers.get && res.headers.get('content-length')) ||
    Number(opts.expectedBytes) || 0;

  const body = res.body;
  const out = fs.createWriteStream(tmp);
  let received = 0;
  const notify = () => {
    if (typeof opts.onProgress === 'function') {
      try { opts.onProgress(received, total); } catch { /* ignore */ }
    }
  };

  await new Promise((resolve, reject) => {
    // Node streams (production utilityProcess / fetch polyfill).
    if (body && typeof body.pipe === 'function') {
      body.on('data', (chunk) => { received += chunk.length; notify(); });
      body.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      body.pipe(out);
      return;
    }
    // Web ReadableStream (undici fetch).
    if (body && typeof body.getReader === 'function') {
      const reader = body.getReader();
      const pump = () => reader.read().then(({ done, value }) => {
        if (done) { out.end(); return; }
        received += value.length;
        notify();
        if (!out.write(Buffer.from(value))) return out.once('drain', pump);
        return pump();
      }).catch(reject);
      out.on('error', reject);
      out.on('finish', resolve);
      pump();
      return;
    }
    reject(new Error('unsupported response body'));
  });

  if (opts.sha256) {
    const actual = await sha256File(tmp);
    if (actual.toLowerCase() !== String(opts.sha256).toLowerCase()) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw new Error(`model checksum mismatch: expected ${opts.sha256}, got ${actual}`);
    }
  }

  fs.renameSync(tmp, opts.dest);
  return { path: opts.dest, bytes: received };
}

module.exports = {
  DEFAULT_MODEL,
  DEFAULT_MODEL_DIR,
  DEFAULT_MODEL_FILE,
  DEFAULT_TOKENIZER_FILE,
  loadOrt,
  isOrtAvailable,
  sessionOptions,
  createOnnxEmbedder,
  probeDim,
  getEmbedder,
  initEmbedder,
  defaultModelDir,
  modelPaths,
  isModelInstalled,
  packagedResourcePath,
  resolveEffectiveModelPath,
  resolveEffectiveTokenizerPath,
  resolveModelDownload,
  unpackedPath,
  downloadModel,
  sha256File,
  poolToVector,
  fallbackTokenizer,
};
