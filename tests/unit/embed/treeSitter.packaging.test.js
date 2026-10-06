import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { GRAMMAR_BY_EXT } from '../../../main/embed/treeSitter.js';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const TS_DIR = path.join(REPO_ROOT, 'resources', 'tree-sitter');
const manifest = JSON.parse(fs.readFileSync(path.join(TS_DIR, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));

describe('tree-sitter packaging: manifest', () => {
  it('pins a versioned https baseUrl', () => {
    expect(manifest.package).toBe('@vscode/tree-sitter-wasm');
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(manifest.baseUrl).toBe(
      `https://unpkg.com/${manifest.package}@${manifest.version}/wasm/`
    );
  });

  it('lists a checksum, size and unique file for every grammar', () => {
    const files = new Set();
    for (const [id, entry] of Object.entries(manifest.grammars)) {
      expect(entry.file, id).toMatch(/^tree-sitter-.+\.wasm$/);
      expect(entry.sha256, id).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.bytes, id).toBeGreaterThan(0);
      expect(files.has(entry.file), `${id} duplicates ${entry.file}`).toBe(false);
      files.add(entry.file);
    }
  });

  it('covers exactly the grammars the runtime maps extensions to', () => {
    const mapped = new Set(Object.values(GRAMMAR_BY_EXT));
    const bundled = new Set(Object.keys(manifest.grammars));
    expect([...mapped].sort()).toEqual([...bundled].sort());
  });

  it('has a committed query for every mapped grammar', () => {
    for (const id of new Set(Object.values(GRAMMAR_BY_EXT))) {
      const query = id === 'tsx' ? 'typescript' : id;
      expect(fs.existsSync(path.join(TS_DIR, 'queries', `${query}.scm`)), `${query}.scm`).toBe(true);
    }
  });
});

describe('tree-sitter packaging: electron-builder', () => {
  it('ships resources/tree-sitter via extraResources', () => {
    const extras = pkg.build.extraResources || [];
    const entry = extras.find((e) => e.from === 'resources/tree-sitter');
    expect(entry).toBeTruthy();
    expect(entry.to).toBe('tree-sitter');
  });

  it('ignores fetched grammar wasms but keeps queries+manifest committed', () => {
    const ignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
    expect(ignore).toContain('resources/tree-sitter/grammars/');
  });

  it('exposes the fetch:treesitter script', () => {
    expect(pkg.scripts['fetch:treesitter']).toMatch(/scripts\/fetch-treesitter\.js/);
  });
});
