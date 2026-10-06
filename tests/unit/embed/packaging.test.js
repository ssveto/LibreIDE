import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  packagedResourcePath,
  resolveEffectiveModelPath,
  resolveEffectiveTokenizerPath,
  resolveModelDownload,
  unpackedPath,
  modelPaths,
  DEFAULT_MODEL,
  DEFAULT_MODEL_FILE,
  DEFAULT_TOKENIZER_FILE,
} from '../../../main/embed/model.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pack-'));

describe('packaging: unpackedPath', () => {
  it('redirects asar paths to app.asar.unpacked', () => {
    expect(unpackedPath('/opt/app/resources/app.asar/node_modules/onnxruntime-node/bin')).toBe(
      '/opt/app/resources/app.asar.unpacked/node_modules/onnxruntime-node/bin'
    );
  });

  it('leaves non-asar paths untouched', () => {
    expect(unpackedPath('/home/me/project/main.js')).toBe('/home/me/project/main.js');
    expect(unpackedPath(null)).toBe('');
  });
});

describe('packaging: packagedResourcePath', () => {
  it('returns null when process.resourcesPath is unset (dev/test)', () => {
    const original = process.resourcesPath;
    try {
      delete process.resourcesPath;
      expect(packagedResourcePath('models/x')).toBeNull();
    } finally {
      if (original !== undefined) process.resourcesPath = original;
    }
  });

  it('joins onto a provided resourcesPath', () => {
    const original = process.resourcesPath;
    try {
      process.resourcesPath = '/opt/app/resources';
      expect(packagedResourcePath('models/x')).toBe('/opt/app/resources/models/x');
    } finally {
      if (original !== undefined) process.resourcesPath = original;
      else delete process.resourcesPath;
    }
  });
});

describe('packaging: resolveEffectiveModelPath', () => {
  it('prefers a user-downloaded model', () => {
    const dir = tmpDir();
    try {
      const p = modelPaths(dir, DEFAULT_MODEL.id);
      fs.mkdirSync(p.dir, { recursive: true });
      fs.writeFileSync(p.model, 'fake');
      expect(resolveEffectiveModelPath(dir)).toBe(p.model);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to the bundled resource when no user model exists', () => {
    const userDir = tmpDir();
    const resDir = tmpDir();
    const original = process.resourcesPath;
    try {
      process.resourcesPath = resDir;
      const bundledDir = path.join(resDir, 'models', DEFAULT_MODEL.id);
      fs.mkdirSync(bundledDir, { recursive: true });
      fs.writeFileSync(path.join(bundledDir, DEFAULT_MODEL_FILE), 'fake');
      expect(resolveEffectiveModelPath(userDir)).toBe(
        path.join(bundledDir, DEFAULT_MODEL_FILE)
      );
    } finally {
      if (original !== undefined) process.resourcesPath = original;
      else delete process.resourcesPath;
      fs.rmSync(userDir, { recursive: true, force: true });
      fs.rmSync(resDir, { recursive: true, force: true });
    }
  });

  it('returns null when no model is present anywhere', () => {
    const dir = tmpDir();
    try {
      expect(resolveEffectiveModelPath(dir)).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('packaging: resolveEffectiveTokenizerPath', () => {
  it('prefers a user-downloaded tokenizer', () => {
    const dir = tmpDir();
    try {
      const p = modelPaths(dir, DEFAULT_MODEL.id);
      fs.mkdirSync(p.dir, { recursive: true });
      fs.writeFileSync(p.tokenizer, 'fake');
      expect(resolveEffectiveTokenizerPath(dir)).toBe(p.tokenizer);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to the bundled tokenizer when no user copy exists', () => {
    const userDir = tmpDir();
    const resDir = tmpDir();
    const original = process.resourcesPath;
    try {
      process.resourcesPath = resDir;
      const bundledDir = path.join(resDir, 'models', DEFAULT_MODEL.id);
      fs.mkdirSync(bundledDir, { recursive: true });
      fs.writeFileSync(path.join(bundledDir, DEFAULT_TOKENIZER_FILE), 'fake');
      expect(resolveEffectiveTokenizerPath(userDir)).toBe(
        path.join(bundledDir, DEFAULT_TOKENIZER_FILE)
      );
    } finally {
      if (original !== undefined) process.resourcesPath = original;
      else delete process.resourcesPath;
      fs.rmSync(userDir, { recursive: true, force: true });
      fs.rmSync(resDir, { recursive: true, force: true });
    }
  });

  it('returns null when no tokenizer is present', () => {
    const dir = tmpDir();
    try {
      expect(resolveEffectiveTokenizerPath(dir)).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('packaging: bundled manifest', () => {
  const manifestPath = path.resolve(__dirname, '../../../resources/models/manifest.json');

  it('matches DEFAULT_MODEL and pins an immutable URL + sha256', () => {
    const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    // Keep manifest id/bytes/sha256 in lockstep with the code constants.
    expect(m.id).toBe(DEFAULT_MODEL.id);
    expect(m.bytes).toBe(DEFAULT_MODEL.bytes);
    expect(m.sha256).toBe(DEFAULT_MODEL.sha256);
    expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(m.url).toContain('model_quantized.onnx');
    // Pinned to a commit SHA, never a mutable ref like `main`.
    expect(m.url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
    expect(m.url).not.toMatch(/\/resolve\/main\//);
    // The tokenizer is provisioned from the same immutable commit.
    expect(m.tokenizerBytes).toBe(DEFAULT_MODEL.tokenizerBytes);
    expect(m.tokenizerSha256).toBe(DEFAULT_MODEL.tokenizerSha256);
    expect(m.tokenizerSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(m.tokenizerUrl).toContain('tokenizer.json');
    expect(m.tokenizerUrl).toMatch(/\/resolve\/[0-9a-f]{40}\//);
    expect(m.tokenizerUrl).not.toMatch(/\/resolve\/main\//);
  });
});

describe('packaging: resolveModelDownload', () => {
  it('returns null when nothing is configured', () => {
    expect(resolveModelDownload({ env: {} })).toBeNull();
  });

  it('honours explicit args over env', () => {
    const r = resolveModelDownload({ url: 'https://a', env: { LIBREIDE_MODEL_URL: 'https://b' } });
    expect(r.url).toBe('https://a');
  });

  it('falls back to env overrides', () => {
    const r = resolveModelDownload({ env: { LIBREIDE_MODEL_URL: 'https://env', LIBREIDE_MODEL_SHA256: 'abc' } });
    expect(r.url).toBe('https://env');
    expect(r.sha256).toBe('abc');
  });

  it('reads url + sha256 from a bundled manifest', () => {
    const dir = tmpDir();
    const manifest = path.join(dir, 'manifest.json');
    try {
      fs.writeFileSync(manifest, JSON.stringify({ url: 'https://cdn/model.onnx', sha256: 'deadbeef', bytes: 123 }));
      const r = resolveModelDownload({ env: {}, manifestPaths: [manifest] });
      expect(r.url).toBe('https://cdn/model.onnx');
      expect(r.sha256).toBe('deadbeef');
      expect(r.bytes).toBe(123);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ignores a malformed manifest', () => {
    const dir = tmpDir();
    const manifest = path.join(dir, 'manifest.json');
    try {
      fs.writeFileSync(manifest, '{ not json');
      expect(resolveModelDownload({ env: {}, manifestPaths: [manifest] })).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('surfaces tokenizer url + checksum from a bundled manifest', () => {
    const dir = tmpDir();
    const manifest = path.join(dir, 'manifest.json');
    try {
      fs.writeFileSync(manifest, JSON.stringify({
        url: 'https://cdn/model.onnx',
        tokenizerUrl: 'https://cdn/tokenizer.json',
        tokenizerSha256: 'beef',
        tokenizerBytes: 456,
      }));
      const r = resolveModelDownload({ env: {}, manifestPaths: [manifest] });
      expect(r.tokenizerUrl).toBe('https://cdn/tokenizer.json');
      expect(r.tokenizerSha256).toBe('beef');
      expect(r.tokenizerBytes).toBe(456);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fills tokenizer byte size from DEFAULT_MODEL when unset', () => {
    const r = resolveModelDownload({
      url: 'https://cdn/model.onnx',
      env: {},
      manifestPaths: [],
    });
    expect(r.tokenizerBytes).toBe(DEFAULT_MODEL.tokenizerBytes);
    // No tokenizer URL/checksum is invented when none is configured.
    expect(r.tokenizerUrl).toBeNull();
    expect(r.tokenizerSha256).toBeNull();
  });

  it('does not download from an empty manifest url', () => {
    const dir = tmpDir();
    const manifest = path.join(dir, 'manifest.json');
    try {
      fs.writeFileSync(manifest, JSON.stringify({ url: '', sha256: '' }));
      expect(resolveModelDownload({ env: {}, manifestPaths: [manifest] })).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects model ids that carry path material', () => {
    for (const bad of ['../escape', 'a/b', 'a\\b', '.', '..', 'x/model.onnx', '/abs']) {
      expect(() => resolveModelDownload({ url: 'https://cdn/m.onnx', modelId: bad, env: {} }))
        .toThrow(/invalid model id/);
    }
    const r = resolveModelDownload({ url: 'https://cdn/m.onnx', modelId: 'my.model_v2-x', env: {} });
    expect(r.modelId).toBe('my.model_v2-x');
    // An omitted/empty id falls back to bundled defaults, not to junk.
    expect(resolveModelDownload({ url: 'https://cdn/m.onnx', env: {} }).modelId).toBe(DEFAULT_MODEL.id);
  });

  it('rejects non-https download sources unless explicitly allowed', () => {
    expect(() => resolveModelDownload({ url: 'http://cdn/model.onnx', env: {} }))
      .toThrow(/https/);
    const r = resolveModelDownload({ url: 'http://127.0.0.1:8080/model.onnx', env: {}, allowHttp: true });
    expect(r.url).toBe('http://127.0.0.1:8080/model.onnx');
  });
});
