import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, write, read, rm } from './helpers/fixtures.mjs';

let app = null;
let ws = null;

async function boot(overrides = {}) {
  ws = makeWorkspace();
  write(ws, 'a.js', 'export const a = 1;\nconst keep = true;\n');
  write(ws, 'b.js', 'export const b = 2;\n');
  app = await launchMain({
    settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null },
    ...overrides,
  });
  return app;
}

afterEach(() => {
  if (app) app.cleanup();
  app = null;
  if (ws) rm(ws);
  ws = null;
});

describe('IPC: edit-mode state', () => {
  it('toggles edit mode', async () => {
    await boot();
    expect(await app.invoke('get-edit-mode')).toBe(false);
    expect(await app.invoke('set-edit-mode', true)).toBe(true);
    expect(await app.invoke('get-edit-mode')).toBe(true);
    expect(await app.invoke('set-edit-mode', 0)).toBe(false);
  });

  it('ignores tag-file while edit mode is off', async () => {
    await boot();
    await app.send('tag-file', path.join(ws, 'a.js'));
    expect(await app.invoke('get-edit-set')).toEqual([]);
  });

  it('ignores tag-file for a file outside the workspace', async () => {
    const outside = fs.mkdtempSync('/tmp/libreide-outside-');
    fs.writeFileSync(path.join(outside, 'evil.js'), 'x');
    try {
      await boot();
      await app.invoke('set-edit-mode', true);
      await app.send('tag-file', path.join(outside, 'evil.js'));
      expect(await app.invoke('get-edit-set')).toEqual([]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('tags an in-workspace file and broadcasts the set', async () => {
    await boot();
    await app.invoke('set-edit-mode', true);
    const abs = path.join(ws, 'a.js');

    await app.send('tag-file', abs);
    expect(await app.invoke('get-edit-set')).toEqual([abs]);
    expect(app.state.sentChannels.some((s) => s.ch === 'edit-set-changed')).toBe(true);
  });

  it('removes and clears tagged files', async () => {
    await boot();
    await app.invoke('set-edit-mode', true);
    const a = path.join(ws, 'a.js');
    const b = path.join(ws, 'b.js');
    await app.send('tag-file', a);
    await app.send('tag-file', b);

    expect(await app.invoke('remove-edit-tag', a)).toEqual([b]);
    expect(await app.invoke('clear-edit-set')).toEqual([]);
  });

  it('ignores a tag-file with no path', async () => {
    await boot();
    await app.invoke('set-edit-mode', true);
    await app.send('tag-file', undefined);
    expect(await app.invoke('get-edit-set')).toEqual([]);
  });
});

describe('IPC: write-edit-instructions', () => {
  it('errors when nothing is tagged', async () => {
    await boot();
    const res = await app.invoke('write-edit-instructions', { instruction: 'do it' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/No files tagged/);
  });

  it('writes the prompt file for tagged targets', async () => {
    await boot();
    await app.invoke('set-edit-mode', true);
    const a = path.join(ws, 'a.js');
    await app.send('tag-file', a);

    const res = await app.invoke('write-edit-instructions', { instruction: 'change a' });
    expect(res.ok).toBe(true);
    expect(res.relPath).toBe('edit-prompt.md');
    expect(res.fileCount).toBe(1);
    expect(fs.existsSync(path.join(app.userData, 'edit-prompt.md'))).toBe(true);
    const prompt = fs.readFileSync(path.join(app.userData, 'edit-prompt.md'), 'utf8');
    expect(prompt).toContain('change a');
    expect(prompt).toContain('export const a = 1;');
  });

  it('accepts an explicit files list and rejects one outside the workspace', async () => {
    await boot();
    const res = await app.invoke('write-edit-instructions', {
      instruction: 'x',
      files: [path.join(ws, 'a.js')],
    });
    expect(res.ok).toBe(true);

    const bad = await app.invoke('write-edit-instructions', {
      instruction: 'x',
      files: ['/etc/hostname'],
    });
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/outside workspace/i);
  });

  it('rejects a target larger than 100 KB', async () => {
    await boot();
    write(ws, 'big.js', 'x'.repeat(100 * 1024 + 1));
    const res = await app.invoke('write-edit-instructions', {
      instruction: 'x',
      files: [path.join(ws, 'big.js')],
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/too large/i);
  });
});

describe('IPC: apply-edits', () => {
  it('applies a validated edit and writes a backup', async () => {
    await boot();
    const res = await app.invoke('apply-edits', {
      edits: [{ file: 'a.js', oldText: 'export const a = 1;', newText: 'export const a = 9;' }],
    });
    expect(res.ok).toBe(true);
    expect(res.results[0].ok).toBe(true);
    expect(read(ws, 'a.js')).toContain('export const a = 9;');
    expect(fs.existsSync(res.results[0].bakPath)).toBe(true);
  });

  it('reports an edit whose SEARCH block does not match without writing', async () => {
    await boot();
    const res = await app.invoke('apply-edits', {
      edits: [{ file: 'a.js', oldText: 'not here', newText: 'x' }],
    });
    expect(res.ok).toBe(false);
    expect(res.results[0].ok).toBe(false);
    expect(res.results[0].error).toMatch(/not found/);
    expect(read(ws, 'a.js')).toContain('export const a = 1;');
  });

  it('removes an applied file from the edit set', async () => {
    await boot();
    await app.invoke('set-edit-mode', true);
    const a = path.join(ws, 'a.js');
    await app.send('tag-file', a);

    await app.invoke('apply-edits', {
      edits: [{ file: 'a.js', oldText: 'export const a = 1;', newText: 'export const a = 9;' }],
    });
    expect(await app.invoke('get-edit-set')).toEqual([]);
  });
});
