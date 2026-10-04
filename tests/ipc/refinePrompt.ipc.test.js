import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, write, rm } from './helpers/fixtures.mjs';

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

function readPromptFile() {
  return fs.readFileSync(path.join(app.userData, 'edit-prompt.md'), 'utf8');
}

describe('IPC: refine-instruction', () => {
  it('refines by default and reports the classified task', async () => {
    await boot();
    const res = await app.invoke('refine-instruction', { instruction: 'please fix the bug' });
    expect(res.ok).toBe(true);
    expect(res.task).toBe('fix');
    expect(res.instruction).toMatch(/^fix the bug/);
    expect(res.instruction).toContain('Constraints:');
    expect(res.notes.some((n) => /ambiguous/i.test(n))).toBe(true);
  });

  it('does not modify instructions that opt out with raw:', async () => {
    await boot();
    const res = await app.invoke('refine-instruction', { instruction: 'raw: leave me alone' });
    expect(res.bypassed).toBe(true);
    expect(res.instruction).toBe('raw: leave me alone');
  });

  it('passes the instruction through untouched when disabled', async () => {
    await boot();
    await app.invoke('set-refine-prompts', false);
    const res = await app.invoke('refine-instruction', { instruction: 'please fix the bug' });
    expect(res.disabled).toBe(true);
    expect(res.instruction).toBe('please fix the bug');
  });
});

describe('IPC: refine toggle persistence', () => {
  it('defaults to enabled', async () => {
    await boot();
    expect(await app.invoke('get-refine-prompts')).toBe(true);
  });

  it('persists the toggle to settings.json', async () => {
    await boot();
    expect(await app.invoke('set-refine-prompts', false)).toBe(false);
    expect(app.readSettings().refinePrompts).toBe(false);
    expect(await app.invoke('get-refine-prompts')).toBe(false);
  });
});

describe('IPC: write-edit-instructions refinement', () => {
  it('writes an enriched instruction plus a closing reminder', async () => {
    await boot();
    await app.invoke('set-edit-mode', true);
    await app.send('tag-file', path.join(ws, 'a.js'));

    const res = await app.invoke('write-edit-instructions', { instruction: 'please fix the bug' });
    expect(res.ok).toBe(true);

    const prompt = readPromptFile();
    expect(prompt).toMatch(/fix the bug/);
    expect(prompt).toContain('Constraints:');
    expect(prompt).toContain('REMINDER');
    expect(prompt.trimEnd().endsWith('matching the file exactly.')).toBe(true);
  });

  it('leaves the instruction alone when refinement is disabled', async () => {
    await boot();
    await app.invoke('set-refine-prompts', false);
    await app.invoke('set-edit-mode', true);
    await app.send('tag-file', path.join(ws, 'a.js'));

    await app.invoke('write-edit-instructions', { instruction: 'please fix the bug' });
    const prompt = readPromptFile();
    expect(prompt).toContain('please fix the bug');
    expect(prompt).not.toContain('Constraints:');
    expect(prompt).not.toContain('REMINDER');
  });

  it('honors the raw: escape hatch', async () => {
    await boot();
    await app.invoke('set-edit-mode', true);
    await app.send('tag-file', path.join(ws, 'a.js'));

    await app.invoke('write-edit-instructions', { instruction: 'raw: fix it' });
    const prompt = readPromptFile();
    expect(prompt).toContain('raw: fix it');
    expect(prompt).not.toContain('Constraints:');
  });
});
