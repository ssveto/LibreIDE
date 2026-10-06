import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import {
  isOrtAvailable,
  sessionOptions,
  poolToVector,
  modelPaths,
  defaultModelDir,
  isModelInstalled,
  downloadModel,
  sha256File,
  fallbackTokenizer,
  probeDim,
  DEFAULT_MODEL,
} from '../../../main/embed/model.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'model-'));

describe('model: availability', () => {
  it('reports onnxruntime availability without throwing', () => {
    expect(typeof isOrtAvailable()).toBe('boolean');
  });
});

describe('model: session options', () => {
  it('caps ONNX threading by default', () => {
    const o = sessionOptions();
    expect(o.executionMode).toBe('sequential');
    expect(o.intraOpNumThreads).toBe(1);
    expect(o.interOpNumThreads).toBe(1);
  });

  it('allows overrides and preserves unrelated keys', () => {
    const o = sessionOptions({ intraOpNumThreads: 4 });
    expect(o.intraOpNumThreads).toBe(4);
    expect(o.executionMode).toBe('sequential');
  });
});

describe('model: poolToVector', () => {
  it('copies a sentence-embedding output [1, dim]', () => {
    const t = { data: Float32Array.from([1, 2, 3, 4]), dims: [1, 4] };
    expect(Array.from(poolToVector(t, 4))).toEqual([1, 2, 3, 4]);
  });

  it('mean-pools a token-level output [1, seq, dim]', () => {
    const t = { data: Float32Array.from([1, 3, 2, 4]), dims: [1, 2, 2] };
    expect(Array.from(poolToVector(t, 2))).toEqual([1.5, 3.5]);
  });

  it('ignores masked (padding) tokens when a mask is supplied', () => {
    // seq=2, dim=2, second token masked out -> pool equals the first token.
    const t = { data: Float32Array.from([1, 3, 9, 9]), dims: [1, 2, 2] };
    const mask = { data: BigInt64Array.from([1n, 0n]) };
    expect(Array.from(poolToVector(t, 2, mask))).toEqual([1, 3]);
  });

  it('zero-pads short data', () => {
    const t = { data: Float32Array.from([5]), dims: [1, 1] };
    expect(Array.from(poolToVector(t, 3))).toEqual([5, 0, 0]);
  });

  it('refuses to pool a token-level tensor whose width differs from the expected dim', () => {
    // A 768-wide model pooled with a stale 384-dim stride would otherwise
    // persist a unit-norm noise vector into the index.
    const t = { data: Float32Array.from({ length: 2 * 768 }, () => 1), dims: [1, 2, 768] };
    expect(() => poolToVector(t, 384)).toThrow(/dim mismatch/);
  });
});

describe('model: paths', () => {
  it('derives model paths under userData', () => {
    const dir = defaultModelDir('/ud');
    expect(dir).toBe(path.join('/ud', 'models'));
    const p = modelPaths('/ud', 'x-model');
    expect(p.model).toBe(path.join('/ud', 'models', 'x-model', 'model.onnx'));
  });

  it('clamps path-traversal model ids back into the models dir', () => {
    const dir = defaultModelDir('/ud');
    for (const evil of ['../../etc', 'lambda/../../escape', '../..', 'a\\b']) {
      const p = modelPaths('/ud', evil);
      expect(p.model.startsWith(path.join(dir, DEFAULT_MODEL.id))).toBe(true);
    }
  });

  it('detects installation', () => {
    const dir = tmpDir();
    try {
      expect(isModelInstalled(dir, DEFAULT_MODEL.id)).toBe(false);
      const p = modelPaths(dir, DEFAULT_MODEL.id);
      fs.mkdirSync(p.dir, { recursive: true });
      fs.writeFileSync(p.model, 'fake');
      expect(isModelInstalled(dir, DEFAULT_MODEL.id)).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('model: downloadModel', () => {
  const payload = Buffer.from('hello onnx model bytes');
  const sha = crypto.createHash('sha256').update(payload).digest('hex');

  const makeFetch = (body) => async () => ({
    ok: true,
    status: 200,
    headers: { get: () => String(body.length) },
    body: (() => {
      let sent = false;
      return {
        getReader() {
          return {
            read: async () => {
              if (sent) return { done: true, value: undefined };
              sent = true;
              return { done: false, value: new Uint8Array(body) };
            },
          };
        },
      };
    })(),
  });

  it('downloads, verifies, and writes the file', async () => {
    const dir = tmpDir();
    const dest = path.join(dir, 'model.onnx');
    try {
      const progress = [];
      const res = await downloadModel({
        url: 'https://example.invalid/model.onnx',
        dest,
        sha256: sha,
        fetchImpl: makeFetch(payload),
        onProgress: (r) => progress.push(r),
      });
      expect(res.bytes).toBe(payload.length);
      expect(fs.readFileSync(dest)).toEqual(payload);
      expect(progress.length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects on checksum mismatch and leaves no file', async () => {
    const dir = tmpDir();
    const dest = path.join(dir, 'model.onnx');
    try {
      await expect(
        downloadModel({
          url: 'https://example.invalid/model.onnx',
          dest,
          sha256: 'deadbeef',
          fetchImpl: makeFetch(payload),
        })
      ).rejects.toThrow(/checksum mismatch/);
      expect(fs.existsSync(dest)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('throws on a non-OK response and without fetch', async () => {
    const dir = tmpDir();
    try {
      await expect(
        downloadModel({
          url: 'x',
          dest: path.join(dir, 'm'),
          fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null } }),
        })
      ).rejects.toThrow(/HTTP 404/);

      await expect(
        downloadModel({ url: 'x', dest: path.join(dir, 'm'), fetchImpl: null })
      ).rejects.toThrow(/fetch/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('model: sha256File', () => {
  it('hashes a file', async () => {
    const dir = tmpDir();
    const f = path.join(dir, 'x.bin');
    try {
      fs.writeFileSync(f, 'abc');
      expect(await sha256File(f)).toBe(crypto.createHash('sha256').update('abc').digest('hex'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('model: fallbackTokenizer', () => {
  it('encodes synchronously into int64 feeds with a matching mask', async () => {
    const tok = fallbackTokenizer(64);
    const enc = await tok.encode('renewAuth refresh the session');
    expect(enc.input_ids.type).toBe('int64');
    expect(enc.input_ids.dims).toEqual([1, enc.input_ids.data.length]);
    expect(enc.attention_mask.data.length).toBe(enc.input_ids.data.length);
    expect(enc.input_ids.data.every((id) => typeof id === 'bigint' && id >= 0n)).toBe(true);
  });

  it('still produces a value for empty input (one padded token)', async () => {
    const enc = await fallbackTokenizer(16).encode('');
    expect(enc.input_ids.data.length).toBeGreaterThanOrEqual(1);
  });

  it('is deterministic', async () => {
    const a = await fallbackTokenizer(32).encode('foo bar');
    const b = await fallbackTokenizer(32).encode('foo bar');
    expect(Array.from(a.input_ids.data)).toEqual(Array.from(b.input_ids.data));
  });
});

describe('model: probeDim', () => {
  it('returns 0 when the session cannot run the probe', async () => {
    const badSession = { inputNames: ['input_ids'], outputNames: ['o'], run: async () => { throw new Error('boom'); } };
    const fakeOrt = { Tensor: class { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } } };
    expect(await probeDim(badSession, fakeOrt)).toBe(0);
  });

  it('returns the last output dimension on success', async () => {
    const session = {
      inputNames: ['input_ids', 'attention_mask'],
      outputNames: ['last_hidden_state'],
      run: async () => ({ last_hidden_state: { dims: [1, 4, 768], data: new Float32Array(1) } }),
    };
    const fakeOrt = { Tensor: class { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } } };
    expect(await probeDim(session, fakeOrt)).toBe(768);
  });

  it('returns 0 when no known input names are present', async () => {
    const session = { inputNames: ['mystery'], outputNames: ['o'], run: async () => ({ o: { dims: [1, 384] } }) };
    const fakeOrt = { Tensor: class {} };
    expect(await probeDim(session, fakeOrt)).toBe(0);
  });
});
