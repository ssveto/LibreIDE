#!/usr/bin/env node
'use strict';

// Optional helper: download the curated Tree-sitter grammar wasms into
// resources/tree-sitter/grammars/ so electron-builder can bundle them
// (extraResources). Not run automatically.
//
//   npm run fetch:treesitter                 # uses the pinned manifest URLs
//   LIBREIDE_TS_BASE_URL=https://... npm run fetch:treesitter
//   LIBREIDE_TS_GRAMMARS=javascript,python npm run fetch:treesitter
//
// The URL/checksum per grammar come from resources/tree-sitter/manifest.json.
// When the manifest is missing it prints instructions and exits 0, so
// `npm run dist` never fails on missing grammars. The app falls back to
// ctags/heuristics when the wasms are absent.

const fs = require('fs');
const path = require('path');

const { downloadModel } = require('../main/embed/model');

const TS_DIR = path.join(__dirname, '..', 'resources', 'tree-sitter');
const MANIFEST_PATH = path.join(TS_DIR, 'manifest.json');
const GRAMMAR_DIR = path.join(TS_DIR, 'grammars');

function loadManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function joinBase(baseUrl, file) {
  if (!baseUrl) return null;
  return `${baseUrl.replace(/\/?$/, '/')}${file}`;
}

async function fetchOne(id, entry, baseUrl) {
  const url = joinBase(baseUrl, entry.file);
  if (!url) return { id, skipped: true, reason: 'no-url' };

  const dest = path.join(GRAMMAR_DIR, `${id}.wasm`);
  if (fs.existsSync(dest) && entry.sha256) {
    try {
      const { sha256File } = require('../main/embed/model');
      const actual = await sha256File(dest);
      if (actual.toLowerCase() === String(entry.sha256).toLowerCase()) {
        return { id, skipped: true, reason: 'up-to-date' };
      }
    } catch { /* re-download below */ }
  }

  console.log(`[fetch:treesitter] downloading ${url} -> ${dest}`);
  const res = await downloadModel({
    url,
    dest,
    sha256: entry.sha256 || null,
    expectedBytes: entry.bytes || 0,
    onProgress: (received, total) => {
      if (total) process.stdout.write(`\r[fetch:treesitter] ${id} ${Math.round((received / total) * 100)}%`);
    },
  });
  process.stdout.write('\n');
  return { id, skipped: false, bytes: res.bytes };
}

async function main() {
  const manifest = loadManifest();
  const grammars = manifest && manifest.grammars;
  if (!grammars || Object.keys(grammars).length === 0) {
    console.log('[fetch:treesitter] No grammars configured — skipping bundle download.');
    console.log('  Add entries to resources/tree-sitter/manifest.json.');
    console.log(`  Target: resources/tree-sitter/grammars/<grammar>.wasm`);
    return;
  }

  const baseUrl = process.env.LIBREIDE_TS_BASE_URL || manifest.baseUrl || null;
  const only = (process.env.LIBREIDE_TS_GRAMMARS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const ids = Object.keys(grammars).filter((id) => only.length === 0 || only.includes(id));
  if (ids.length === 0) {
    console.log(`[fetch:treesitter] LIBREIDE_TS_GRAMMARS matched no known grammar: ${only.join(', ')}`);
    return;
  }

  fs.mkdirSync(GRAMMAR_DIR, { recursive: true });

  let downloaded = 0;
  let skipped = 0;
  for (const id of ids) {
    const entry = grammars[id];
    if (!entry || !entry.file) {
      console.warn(`[fetch:treesitter] skipping ${id}: no file configured`);
      continue;
    }
    // A grammar wasm is executed (wasm-compiled) by the app, so refuse to
    // install one without a checksum: a corrupted or tampered artifact would
    // otherwise be indistinguishable from the pinned build.
    if (!entry.sha256) {
      console.error(`[fetch:treesitter] refusing to install ${id} without a sha256.`);
      process.exit(1);
    }
    const r = await fetchOne(id, entry, baseUrl);
    if (r.skipped) {
      skipped += 1;
      console.log(`[fetch:treesitter] ${id}: skipped (${r.reason})`);
    } else {
      downloaded += 1;
      console.log(`[fetch:treesitter] ${id}: done (${r.bytes} bytes)`);
    }
  }
  console.log(`[fetch:treesitter] complete: ${downloaded} downloaded, ${skipped} skipped -> ${GRAMMAR_DIR}`);
}

main().catch((err) => {
  console.error('[fetch:treesitter] failed:', err.message);
  process.exit(1);
});
