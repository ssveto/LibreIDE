#!/usr/bin/env node
'use strict';

// Optional helper: download the ripgrep binary into resources/rg/ so it can be
// bundled by electron-builder (extraResources). Not run automatically.
//
//   npm run fetch:rg                       # uses the pinned manifest entry
//   RG_URL=https://.../ripgrep.tar.gz RG_SHA256=... npm run fetch:rg
//
// The URL/checksum come from resources/rg/manifest.json for the current
// `${process.platform}-${process.arch}`. When nothing is configured it prints
// instructions and exits 0, so `npm run dist` never fails on a missing binary.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { downloadModel } = require('../main/embed/model');

const RG_DIR = path.join(__dirname, '..', 'resources', 'rg');
const MANIFEST_PATH = path.join(RG_DIR, 'manifest.json');

function platformKey() {
  return `${process.platform}-${process.arch}`;
}

function loadManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch {
    return null;
  }
}

// Extract an archive into `destDir` using system tools (no npm dependency).
function extractArchive(archive, destDir) {
  const isZip = /\.zip$/i.test(archive);
  if (isZip) {
    let r = spawnSync('unzip', ['-o', '-q', archive, '-d', destDir], { stdio: 'inherit' });
    if (r.error || r.status !== 0) {
      // bsdtar (macOS, Windows 10+) can read zip archives.
      r = spawnSync('tar', ['-xf', archive, '-C', destDir], { stdio: 'inherit' });
    }
    if (r.error || r.status !== 0) {
      throw new Error(`failed to extract ${archive} (need unzip or bsdtar)`);
    }
    return;
  }
  const r = spawnSync('tar', ['-xzf', archive, '-C', destDir], { stdio: 'inherit' });
  if (r.error || r.status !== 0) {
    throw new Error(`failed to extract ${archive} (need tar)`);
  }
}

// Depth-first search for the extracted binary (archives wrap it in a versioned
// directory, e.g. ripgrep-15.2.0-x86_64-unknown-linux-musl/rg).
function findBinary(dir, name) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const found = findBinary(full, name);
      if (found) return found;
    } else if (e.name === name) {
      return full;
    }
  }
  return null;
}

async function main() {
  const key = platformKey();
  const manifest = loadManifest();
  const entry = (manifest && manifest.assets && manifest.assets[key]) || null;

  const url = process.env.RG_URL || (entry && entry.url) || null;
  const sha256 = process.env.RG_SHA256 || (entry && entry.sha256) || null;
  const archiveKind = (entry && entry.archive) || (url && /\.zip($|\?)/i.test(url) ? 'zip' : 'tar.gz');
  const binaryName = process.env.RG_BINARY || (entry && entry.binary) || (process.platform === 'win32' ? 'rg.exe' : 'rg');

  if (!url) {
    console.log(`[fetch:rg] No ripgrep URL configured for ${key} — skipping bundle download.`);
    console.log('  Add an entry to resources/rg/manifest.json, or set RG_URL (and RG_SHA256).');
    console.log(`  Target: resources/rg/${key}/${binaryName}`);
    return;
  }

  // The downloaded binary is executed by the app for every search. Installing
  // it without a verified checksum would make a compromised mirror (or stale
  // cache) indistinguishable from the real artifact.
  if (!sha256) {
    console.error(`[fetch:rg] refusing to install without a checksum: set RG_SHA256 for this URL.`);
    process.exit(1);
  }

  const outDir = path.join(RG_DIR, key);
  const outPath = path.join(outDir, binaryName);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-rg-'));
  const archive = path.join(tmpDir, `ripgrep.${archiveKind}`);

  try {
    console.log(`[fetch:rg] downloading ${url} -> ${archive}`);
    const res = await downloadModel({
      url,
      dest: archive,
      sha256: sha256 || null,
      expectedBytes: (entry && entry.bytes) || 0,
      onProgress: (received, total) => {
        if (total) process.stdout.write(`\r[fetch:rg] ${Math.round((received / total) * 100)}%`);
      },
    });
    process.stdout.write('\n');
    console.log(`[fetch:rg] downloaded (${res.bytes} bytes)`);

    const extracted = path.join(tmpDir, 'extract');
    fs.mkdirSync(extracted, { recursive: true });
    extractArchive(archive, extracted);

    const found = findBinary(extracted, binaryName);
    if (!found) throw new Error(`could not find ${binaryName} inside the archive`);

    fs.mkdirSync(outDir, { recursive: true });
    fs.copyFileSync(found, outPath);
    try { fs.chmodSync(outPath, 0o755); } catch { /* Windows has no +x bit */ }
    console.log(`[fetch:rg] done -> ${outPath}`);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('[fetch:rg] failed:', err.message);
  process.exit(1);
});
