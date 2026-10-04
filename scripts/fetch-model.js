#!/usr/bin/env node
'use strict';

// Optional helper: download the embedding model into resources/models/ so it
// can be bundled by electron-builder (extraResources). Not run automatically.
//
//   npm run fetch:model                       # uses the pinned manifest URL
//   MODEL_URL=https://.../model.onnx MODEL_SHA256=... npm run fetch:model
//
// The URL/checksum come from resources/models/manifest.json unless MODEL_URL /
// MODEL_SHA256 override them. When nothing is configured it prints instructions
// and exits 0, so `npm run dist` never fails on a missing model.

const path = require('path');
const {
  downloadModel,
  resolveModelDownload,
  DEFAULT_MODEL,
} = require('../main/embed/model');

const MANIFEST_PATH = path.join(__dirname, '..', 'resources', 'models', 'manifest.json');

async function main() {
  const explicitUrl = process.env.MODEL_URL || process.argv[2] || undefined;
  const explicitSha = process.env.MODEL_SHA256 || undefined;

  const resolved = resolveModelDownload({
    url: explicitUrl,
    sha256: explicitSha,
    // Only fall back to the pinned manifest when the caller did not override
    // the URL, so a custom MODEL_URL is not paired with the manifest checksum.
    manifestPaths: explicitUrl ? [] : [MANIFEST_PATH],
    env: process.env,
  });

  if (!resolved) {
    console.log('[fetch:model] No model URL configured — skipping bundle download.');
    console.log('  Set MODEL_URL (and MODEL_SHA256), or add a `url` to resources/models/manifest.json.');
    console.log(`  Target: resources/models/${DEFAULT_MODEL.id}/model.onnx`);
    return;
  }

  const modelId = resolved.modelId || DEFAULT_MODEL.id;
  const dest = path.join(__dirname, '..', 'resources', 'models', modelId, 'model.onnx');

  console.log(`[fetch:model] downloading ${resolved.url} -> ${dest}`);
  const res = await downloadModel({
    url: resolved.url,
    dest,
    sha256: resolved.sha256 || null,
    expectedBytes: Number(process.env.MODEL_BYTES) || resolved.bytes || DEFAULT_MODEL.bytes,
    onProgress: (received, total) => {
      if (total) process.stdout.write(`\r[fetch:model] ${Math.round((received / total) * 100)}%`);
    },
  });
  process.stdout.write('\n');
  console.log(`[fetch:model] done (${res.bytes} bytes)`);
}

main().catch((err) => {
  console.error('[fetch:model] failed:', err.message);
  process.exit(1);
});
