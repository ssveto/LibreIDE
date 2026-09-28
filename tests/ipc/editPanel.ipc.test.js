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

describe('IPC: edit prompt template', () => {
  it('returns a default prompt when none is stored', async () => {
    await boot();
    const prompt = await app.invoke('get-edit-prompt');
    expect(typeof prompt).toBe('string');
    expect(prompt.length).toBeGreaterThan(0);
    expect(prompt).toMatch(/SEARCH/);
  });

  it('persists a custom prompt to settings.json', async () => {
    await boot();
    const saved = await app.invoke('set-edit-prompt', 'custom instructions');
    expect(saved).toBe('custom instructions');
    expect(app.readSettings().editPrompt).toBe('custom instructions');
    expect(await app.invoke('get-edit-prompt')).toBe('custom instructions');
  });

  it('ignores non-string input', async () => {
    await boot();
    const before = await app.invoke('get-edit-prompt');
    await app.invoke('set-edit-prompt', 123);
    expect(await app.invoke('get-edit-prompt')).toBe(before);
  });

  it('resets to the default prompt', async () => {
    await boot();
    const def = await app.invoke('get-edit-prompt');
    await app.invoke('set-edit-prompt', 'something else');
    const reset = await app.invoke('reset-edit-prompt');
    expect(reset).toBe(def);
    expect(app.readSettings().editPrompt).toBe(def);
  });
});

describe('IPC: apply-edits-from-text', () => {
  const block = (file, oldText, newText) =>
    `${file}\n<<<<<<< SEARCH\n${oldText}\n=======\n${newText}\n>>>>>>> REPLACE`;

  it('parses and applies a valid block', async () => {
    await boot();
    const res = await app.invoke(
      'apply-edits-from-text',
      block('a.js', 'export const a = 1;', 'export const a = 9;')
    );
    expect(res.ok).toBe(true);
    expect(res.results[0].ok).toBe(true);
    expect(read(ws, 'a.js')).toContain('export const a = 9;');
    expect(fs.existsSync(res.results[0].bakPath)).toBe(true);
  });

  it('reports when no SEARCH/REPLACE blocks are present', async () => {
    await boot();
    const res = await app.invoke('apply-edits-from-text', 'just prose, no blocks');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/No SEARCH\/REPLACE blocks or DELETE FILE/);
  });

  it('applies valid blocks even when another block fails', async () => {
    await boot();
    write(ws, 'b.js', 'two\n');
    const raw = [
      'FILE: a.js',
      '<<<<<<< SEARCH',
      'export const a = 1;',
      '=======',
      'export const a = 5;',
      '>>>>>>> REPLACE',
      '',
      'FILE: b.js',
      '<<<<<<< SEARCH',
      'absent',
      '=======',
      'X',
      '>>>>>>> REPLACE',
    ].join('\n');

    const res = await app.invoke('apply-edits-from-text', raw);
    expect(res.ok).toBe(false);
    expect(res.applied).toBe(1);
    expect(res.failed).toBe(1);
    expect(read(ws, 'a.js')).toContain('export const a = 5;');
    expect(read(ws, 'b.js')).toBe('two\n');
  });

  it('creates a new file from an empty SEARCH', async () => {
    await boot();
    const raw = 'FILE: made/new.js\n<<<<<<< SEARCH\n=======\nexport const n = 1;\n>>>>>>> REPLACE';
    const res = await app.invoke('apply-edits-from-text', raw);
    expect(res.ok).toBe(true);
    expect(res.results[0].action).toBe('create');
    expect(fs.readFileSync(path.join(ws, 'made', 'new.js'), 'utf8')).toBe('export const n = 1;');
  });

  it('deletes a file listed via ACTION: DELETE FILE, keeping a backup', async () => {
    await boot();
    const res = await app.invoke('apply-edits-from-text', 'ACTION: DELETE FILE: a.js');
    expect(res.ok).toBe(true);
    expect(res.results[0].action).toBe('delete-file');
    expect(fs.existsSync(path.join(ws, 'a.js'))).toBe(false);
    expect(fs.existsSync(res.results[0].bakPath)).toBe(true);
  });
});

describe('IPC: preview-edits', () => {
  const block = (file, oldText, newText) =>
    `${file}\n<<<<<<< SEARCH\n${oldText}\n=======\n${newText}\n>>>>>>> REPLACE`;

  it('returns a diff and writes nothing', async () => {
    await boot();
    const res = await app.invoke(
      'preview-edits',
      'FILE: a.js\n' + block('a.js', 'export const a = 1;', 'export const a = 2;')
    );
    expect(res.ok).toBe(true);
    expect(res.valid).toBe(1);
    expect(res.previews[0].diff).toContain('+export const a = 2;');
    expect(read(ws, 'a.js')).toContain('export const a = 1;');
  });

  it('surfaces invalid blocks without aborting the batch', async () => {
    await boot();
    const res = await app.invoke(
      'preview-edits',
      'FILE: a.js\n' + block('a.js', 'absent', 'x')
    );
    expect(res.ok).toBe(false);
    expect(res.invalid).toBe(1);
    expect(res.previews[0].error).toMatch(/not found/);
  });

  it('errors on empty input', async () => {
    await boot();
    expect((await app.invoke('preview-edits', '')).ok).toBe(false);
  });

  it('rejects empty input', async () => {
    await boot();
    expect((await app.invoke('apply-edits-from-text', '')).ok).toBe(false);
    expect((await app.invoke('apply-edits-from-text', 42)).ok).toBe(false);
  });

  it('rejects a SEARCH block that does not match', async () => {
    await boot();
    const res = await app.invoke(
      'apply-edits-from-text',
      block('a.js', 'this text is absent', 'x')
    );
    expect(res.ok).toBe(false);
    expect(read(ws, 'a.js')).toContain('export const a = 1;');
  });
});

describe('IPC: insert-into-chat', () => {
  it('errors when the active service has no chat view', async () => {
    await boot({
      settings: { workspaces: [ws], activeService: 'bogus', sidePanelWidth: null },
    });
    const res = await app.invoke('insert-into-chat', 'hello');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Chat view not available/);
  });

  it('errors on empty text', async () => {
    await boot();
    const res = await app.invoke('insert-into-chat', '   ');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Nothing to insert/);
  });

  it('runs the injection script against the active chat view', async () => {
    await boot();
    // The mocked webContents cannot host a real DOM, so executeJavaScript is a
    // no-op; the handler must still resolve without throwing.
    const res = await app.invoke('insert-into-chat', 'hello');
    expect(res).toBeTruthy();
    expect(typeof res).toBe('object');
  });
});
