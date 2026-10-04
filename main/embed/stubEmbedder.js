'use strict';

// Deterministic, dependency-free embedding stub.
//
// Maps tokens into a fixed-dimension vector via FNV-1a hashing and L2
// normalizes the result. Identical text always yields an identical vector, so
// tests are hermetic and reproducible without a model or network access.

const DEFAULT_DIM = 256;

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function tokenize(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .split(/[^a-z0-9_$]+/)
    .filter(Boolean);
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

function embedOne(text, dim) {
  const vec = new Float32Array(dim);
  for (const token of tokenize(text)) {
    const bucket = fnv1a(token) % dim;
    const sign = (fnv1a(`${token}\u0000s`) & 1) ? 1 : -1;
    vec[bucket] += sign;
  }
  return l2normalize(vec);
}

function createStubEmbedder({ dim = DEFAULT_DIM } = {}) {
  const d = Number.isInteger(dim) && dim > 0 ? dim : DEFAULT_DIM;
  return {
    id: `stub-${d}`,
    dim: d,
    async embed(texts) {
      const list = Array.isArray(texts) ? texts : [texts];
      return list.map((t) => embedOne(t, d));
    },
  };
}

module.exports = { DEFAULT_DIM, createStubEmbedder, embedOne, fnv1a, tokenize, l2normalize };
