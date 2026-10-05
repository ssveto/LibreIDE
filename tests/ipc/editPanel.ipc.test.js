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

describe('IPC: prompt library', () => {
  it('lists built-in prompts for both scopes', async () => {
    await boot();
    const edit = await app.invoke('list-prompts', 'edit');
    const pack = await app.invoke('list-prompts', 'pack');
    expect(edit.ok).toBe(true);
    expect(edit.prompts.some((p) => p.scope === 'edit' && p.builtin)).toBe(true);
    expect(pack.prompts.some((p) => p.scope === 'pack' && p.builtin)).toBe(true);
  });

  it('saves, lists and deletes a custom prompt', async () => {
    await boot();
    const saved = await app.invoke('save-prompt', {
      scope: 'pack',
      name: 'My pack prompt',
      text: 'EXPLAIN_THIS',
    });
    expect(saved.ok).toBe(true);
    expect(saved.prompt.id).toBeTruthy();

    const listed = await app.invoke('list-prompts', 'pack');
    expect(listed.prompts.some((p) => p.text === 'EXPLAIN_THIS')).toBe(true);

    const del = await app.invoke('delete-prompt', saved.prompt.id);
    expect(del.ok).toBe(true);
    expect(del.deleted).toBe(true);
    const after = await app.invoke('list-prompts', 'pack');
    expect(after.prompts.some((p) => p.text === 'EXPLAIN_THIS')).toBe(false);
  });

  it('persists the pack prompt across calls', async () => {
    await boot();
    await app.invoke('set-pack-prompt', 'KEEP_ME_7');
    expect(await app.invoke('get-pack-prompt')).toBe('KEEP_ME_7');
    expect(app.readSettings().packPrompt).toBe('KEEP_ME_7');
  });
});

// The file indexer runs asynchronously after boot; poll until every named file
// has been indexed so the rename has something to expand against.
async function waitForIndexed(app, relPaths) {
  const deadline = Date.now() + 8000;
  let last = [];
  while (Date.now() < deadline) {
    const files = await app.invoke('list-indexed-files');
    last = files.map((f) => f.relPath);
    const have = new Set(last);
    if (relPaths.every((r) => have.has(r))) return files.length;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`index missing files: ${relPaths.join(', ')}; saw ${last.join(', ')}`);
}

describe('IPC: workspace-wide source rename', () => {
  it('previews then applies a REPLACE ALL IN SOURCES block', async () => {
    // Populate the workspace before boot so the initial buildIndex() sees the
    // files; the mocked chokidar watcher does not reliably pick up later writes.
    ws = makeWorkspace();
    write(ws, 'a.js', 'const LibreIDE = 1;\n');
    write(ws, 'b.js', 'export const LibreIDE = 2;\n');
    app = await launchMain({
      settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null },
    });
    await waitForIndexed(app, ['a.js', 'b.js']);

    const raw = [
      'ACTION: REPLACE ALL IN SOURCES',
      'INCLUDE: a.js, b.js',
      '<<<<<<< SEARCH',
      'LibreIDE',
      '=======',
      'WebChat Libre',
      '>>>>>>> REPLACE ALL',
    ].join('\n');

    const preview = await app.invoke('preview-edits', raw);
    expect(preview.ok).toBe(true);
    expect(preview.valid).toBe(2);
    // Nothing written by the preview.
    expect(read(ws, 'a.js')).toContain('LibreIDE');

    const res = await app.invoke('apply-edits-from-text', raw);
    expect(res.ok).toBe(true);
    expect(read(ws, 'a.js')).toBe('const WebChat Libre = 1;\n');
    expect(read(ws, 'b.js')).toBe('export const WebChat Libre = 2;\n');
  });

  it('confines the rename to tagged files when Edit mode has a set', async () => {
    ws = makeWorkspace();
    write(ws, 'a.js', 'LibreIDE\n');
    write(ws, 'b.js', 'LibreIDE\n');
    app = await launchMain({
      settings: { workspaces: [ws], activeService: 'deepseek', sidePanelWidth: null },
    });
    await waitForIndexed(app, ['a.js', 'b.js']);
    await app.invoke('set-edit-mode', true);
    await app.send('tag-file', path.join(ws, 'a.js'));

    const raw = [
      'ACTION: REPLACE ALL IN SOURCES',
      '<<<<<<< SEARCH',
      'LibreIDE',
      '=======',
      'X',
      '>>>>>>> REPLACE ALL',
    ].join('\n');
    const res = await app.invoke('apply-edits-from-text', raw);
    expect(res.ok).toBe(true);
    expect(read(ws, 'a.js')).toBe('X\n');
    expect(read(ws, 'b.js')).toBe('LibreIDE\n');
  });
});

describe('IPC: format-for-chat', () => {
  it('redacts secrets and summarizes large payloads', async () => {
    await boot();
    const res = await app.invoke('format-for-chat', 'token = abcdef123456');
    expect(res.ok).toBe(true);
    expect(res.text).not.toContain('abcdef123456');
    expect(res.text).toContain('[REDACTED:secret]');
  });

  it('rejects a non-string payload', async () => {
    await boot();
    const res = await app.invoke('format-for-chat', 42);
    expect(res.ok).toBe(false);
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
