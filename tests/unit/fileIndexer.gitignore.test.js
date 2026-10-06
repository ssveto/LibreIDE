import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FileIndexer } from '../../main/fileIndexer.js';

let ws = null;

function makeWs() {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-gitignore-'));
  return ws;
}

function write(rel, content = 'x') {
  const p = path.join(ws, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

async function build() {
  const idx = new FileIndexer();
  idx.setWorkspaces([ws]);
  await idx.buildIndex();
  return idx;
}

function rels(idx) {
  return idx.index.map((f) => f.relPath.replace(/\\/g, '/'));
}

afterEach(() => {
  if (ws) { fs.rmSync(ws, { recursive: true, force: true }); ws = null; }
});

describe('FileIndexer: gitignore support', () => {
  it('honors a root .gitignore', async () => {
    makeWs();
    write('.gitignore', 'secret.txt\n');
    write('src/app.js');
    write('secret.txt');

    const idx = await build();
    const out = rels(idx);
    expect(out).toContain('src/app.js');
    expect(out).not.toContain('secret.txt');
  });

  it('scopes a nested .gitignore to its directory', async () => {
    makeWs();
    write('pkg/a/.gitignore', '*.log\n');
    write('pkg/a/keep.js');
    write('pkg/a/skip.log');
    write('pkg/b/keep.log');

    const idx = await build();
    const out = rels(idx);
    expect(out).toContain('pkg/a/keep.js');
    expect(out).not.toContain('pkg/a/skip.log');
    expect(out).toContain('pkg/b/keep.log');
  });

  it('supports negation re-includes', async () => {
    makeWs();
    write('.gitignore', '*.log\n!keep.log\n');
    write('drop.log');
    write('keep.log');

    const idx = await build();
    const out = rels(idx);
    expect(out).not.toContain('drop.log');
    expect(out).toContain('keep.log');
  });

  it('honors .ideignore independently of git rules', async () => {
    makeWs();
    write('.ideignore', 'generated/\n');
    write('generated/big.js');
    write('src/app.js');

    const idx = await build();
    const out = rels(idx);
    expect(out).toContain('src/app.js');
    expect(out).not.toContain('generated/big.js');
  });

  it('loads .gitignore from an enclosing git root', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-gitroot-'));
    ws = path.join(parent, 'repo', 'sub');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(path.join(parent, 'repo', '.git'), { recursive: true });
    fs.writeFileSync(path.join(parent, 'repo', '.gitignore'), 'ignored-by-root/\n');
    fs.writeFileSync(path.join(ws, 'app.js'), 'x');
    fs.mkdirSync(path.join(ws, 'ignored-by-root'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'ignored-by-root', 'x.js'), 'x');

    try {
      const idx = new FileIndexer();
      idx.setWorkspaces([ws]);
      await idx.buildIndex();
      const out = rels(idx);
      expect(out).toContain('app.js');
      expect(out).not.toContain('ignored-by-root/x.js');
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
      ws = null;
    }
  });
});
