import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { launchMain } from './helpers/harness.mjs';

let app = null;

function makeWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-ws-'));
  fs.mkdirSync(path.join(ws, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'a.js'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(ws, 'sub', 'b.txt'), 'hello\n');
  return ws;
}

afterEach(() => {
  if (app) app.cleanup();
  app = null;
});

describe('IPC: get-file-content workspace confinement (Risk 1)', () => {
  it('reads a file inside a workspace', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('get-file-content', path.join(ws, 'a.js'));
    expect(res.content).toBe('export const a = 1;\n');
  });

  it('rejects a file outside every workspace', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('get-file-content', '/etc/hostname');
    expect(res.error).toBe('Path outside workspace');
    expect(res.content).toBeUndefined();
  });

  it('rejects traversal out of the workspace', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('get-file-content', path.join(ws, '..', '..', 'etc', 'hostname'));
    expect(res.error).toBe('Path outside workspace');
  });

  it('rejects files larger than 10 MB', async () => {
    const ws = makeWorkspace();
    const big = path.join(ws, 'big.txt');
    fs.writeFileSync(big, Buffer.alloc(10 * 1024 * 1024 + 1, 0x41));
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('get-file-content', big);
    expect(res.error).toMatch(/too large/i);
  });

  it('reports a missing file as an error rather than throwing', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('get-file-content', path.join(ws, 'nope.js'));
    expect(res.error).toBeTruthy();
  });
});

describe('IPC: save-file validation (Risk 1/5)', () => {
  it('rejects a non-string payload', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    expect((await app.invoke('save-file', { filePath: 1, content: 2 })).error).toBe('Invalid payload');
    expect((await app.invoke('save-file', {})).error).toBe('Invalid payload');
    expect((await app.invoke('save-file')).error).toBe('Invalid payload');
  });

  it('refuses to write outside the workspace', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('save-file', { filePath: '/tmp/libreide-escape.txt', content: 'x' });
    expect(res.error).toBe('Path outside workspace');
    expect(fs.existsSync('/tmp/libreide-escape.txt')).toBe(false);
  });

  it('refuses to write when the target is a directory', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('save-file', { filePath: ws, content: 'x' });
    expect(res.error).toBe('Target is not a file');
  });

  it('rejects content over 10 MB', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('save-file', {
      filePath: path.join(ws, 'a.js'),
      content: 'x'.repeat(10 * 1024 * 1024 + 1),
    });
    expect(res.error).toMatch(/too large/i);
  });

  it('round-trips a valid write', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null } });

    const target = path.join(ws, 'a.js');
    expect(await app.invoke('save-file', { filePath: target, content: 'export const a = 2;\n' }))
      .toEqual({ ok: true });
    expect(fs.readFileSync(target, 'utf8')).toBe('export const a = 2;\n');
  });
});

describe('IPC: create-file / create-folder (Risk 1)', () => {
  it('creates a new empty file inside the workspace', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null } });

    const target = path.join(ws, 'new.js');
    const res = await app.invoke('create-file', { filePath: target });
    expect(res).toEqual({ ok: true, path: target });
    expect(fs.readFileSync(target, 'utf8')).toBe('');
  });

  it('creates missing parent folders for a nested file name', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null } });

    const target = path.join(ws, 'components', 'ui', 'Button.jsx');
    expect(await app.invoke('create-file', { filePath: target })).toEqual({ ok: true, path: target });
    expect(fs.existsSync(target)).toBe(true);
  });

  it('refuses to overwrite an existing file', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null } });

    const target = path.join(ws, 'a.js');
    const res = await app.invoke('create-file', { filePath: target });
    expect(res.error).toBe('File already exists');
    expect(fs.readFileSync(target, 'utf8')).toBe('export const a = 1;\n');
  });

  it('refuses a file outside the workspace', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('create-file', { filePath: '/tmp/libreide-escape.txt' });
    expect(res.error).toBe('Path outside workspace');
    expect(fs.existsSync('/tmp/libreide-escape.txt')).toBe(false);
  });

  it('rejects an invalid file payload', async () => {
    app = await launchMain({ settings: { sources: [], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null } });
    expect((await app.invoke('create-file', {})).error).toBe('Invalid path');
    expect((await app.invoke('create-file', { filePath: '   ' })).error).toBe('Invalid path');
  });

  it('creates a folder (and nested parents) inside the workspace', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null } });

    const folder = path.join(ws, 'src', 'components');
    expect(await app.invoke('create-folder', { folderPath: folder })).toEqual({ ok: true, path: folder });
    expect(fs.statSync(folder).isDirectory()).toBe(true);
  });

  it('refuses a folder outside the workspace', async () => {
    const ws = makeWorkspace();
    app = await launchMain({ settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null } });

    const res = await app.invoke('create-folder', { folderPath: '/tmp/libreide-escape-dir' });
    expect(res.error).toBe('Path outside workspace');
    expect(fs.existsSync('/tmp/libreide-escape-dir')).toBe(false);
  });
});

describe('IPC: source management', () => {
  it('migrates legacy workspaces into enabled sources', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null },
    });
    const sources = await app.invoke('get-sources');
    expect(sources).toEqual([
      expect.objectContaining({ path: ws, enabled: true }),
    ]);
  });

  it('adds a source chosen via the dialog and persists it', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: { sources: [], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null },
      openDialogResult: { canceled: false, filePaths: [ws] },
    });

    const list = await app.invoke('add-source');
    expect(list.map((s) => s.path)).toContain(ws);
    expect(app.readSettings().sources.map((s) => s.path)).toContain(ws);
    expect(app.readSettings().workspaces).toBeUndefined();
  });

  it('does not duplicate an already-present source', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null },
      openDialogResult: { canceled: false, filePaths: [ws] },
    });

    const list = await app.invoke('add-source');
    expect(list.filter((s) => s.path === ws)).toHaveLength(1);
  });

  it('leaves the list unchanged when the dialog is cancelled', async () => {
    app = await launchMain({
      settings: { sources: [], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null },
      openDialogResult: { canceled: true, filePaths: [] },
    });

    expect(await app.invoke('add-source')).toEqual([]);
  });

  it('removes a source and prunes its disabled/pinned state', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: {
        sources: [{ path: ws, enabled: true }],
        disabledPaths: [path.join(ws, 'a.js')],
        pinnedFiles: [path.join(ws, 'sub', 'b.txt')],
        activeService: 'deepseek',
        sidePanelWidth: null,
      },
    });

    expect(await app.invoke('remove-source', ws)).toEqual([]);
    const saved = app.readSettings();
    expect(saved.sources).toEqual([]);
    expect(saved.disabledPaths).toEqual([]);
    expect(saved.pinnedFiles).toEqual([]);
  });

  it('disables a source: excluded from the index but still readable', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null },
    });
    await waitForIndex(2);

    await app.invoke('set-source-enabled', ws, false);
    expect(await app.invoke('get-index-size')).toBe(0);
    const read = await app.invoke('get-file-content', path.join(ws, 'a.js'));
    expect(read.content).toBe('export const a = 1;\n');

    await app.invoke('set-source-enabled', ws, true);
    expect(await app.invoke('get-index-size')).toBe(2);
  });

  it('toggles individual files and folders via set-path-enabled', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null },
    });
    await waitForIndex(2);

    await app.invoke('set-path-enabled', path.join(ws, 'sub'), false);
    expect(await app.invoke('get-index-size')).toBe(1);
    expect((await app.invoke('search-files', 'b')).length).toBe(0);

    const nodes = await app.invoke('list-source-files', ws);
    expect(nodes.find((n) => n.relPath === 'sub/b.txt')).toMatchObject({ enabled: false });
    expect(nodes.find((n) => n.relPath === 'a.js')).toMatchObject({ enabled: true });
  });

  it('pins a file and surfaces it first in search', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null },
    });
    await waitForIndex(2);

    const target = path.join(ws, 'sub', 'b.txt');
    await app.invoke('set-file-pinned', target, true);

    const files = await app.invoke('list-indexed-files');
    expect(files.find((f) => f.path === target)).toMatchObject({ pinned: true });

    const first = (await app.invoke('search-files', ''))[0];
    expect(first.path).toBe(target);
  });

  it('rejects scanning a directory that is not a configured source', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: { sources: [{ path: ws, enabled: true }], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null },
    });
    expect(await app.invoke('list-source-files', '/etc')).toEqual([]);
  });
});

async function waitForIndex(expected, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await app.invoke('get-index-size')) >= expected) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('IPC: legacy workspace shims', () => {
  it('add-workspace still works and returns source paths', async () => {
    const ws = makeWorkspace();
    app = await launchMain({
      settings: { sources: [], disabledPaths: [], pinnedFiles: [], activeService: 'deepseek', sidePanelWidth: null },
      openDialogResult: { canceled: false, filePaths: [ws] },
    });

    const list = await app.invoke('add-workspace');
    expect(list).toContain(ws);
    expect(app.readSettings().sources.map((s) => s.path)).toContain(ws);

    expect(await app.invoke('get-workspaces')).toEqual([ws]);
    expect(await app.invoke('remove-workspace', ws)).toEqual([]);
  });
});
