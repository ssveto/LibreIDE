import { describe, it, expect, afterEach } from 'vitest';

import { launchMain } from './helpers/harness.mjs';

let app = null;

async function boot() {
  app = await launchMain({
    settings: { workspaces: [], activeService: 'deepseek', sidePanelWidth: null },
  });
  return app;
}

afterEach(() => {
  if (app) app.cleanup();
  app = null;
});

describe('IPC: list-prompts', () => {
  it('lists built-ins for the requested scope', async () => {
    await boot();
    const edit = await app.invoke('list-prompts', 'edit');
    expect(edit.ok).toBe(true);
    expect(edit.prompts.some((p) => p.id === 'edit-default' && p.builtin)).toBe(true);
    expect(edit.prompts.every((p) => p.scope === 'edit')).toBe(true);

    const pack = await app.invoke('list-prompts', 'pack');
    expect(pack.prompts.some((p) => p.id === 'pack-explain' && p.builtin)).toBe(true);
    // The restored general-purpose prompts are pack built-ins.
    expect(pack.prompts.some((p) => p.id === 'pack-plan' && p.builtin)).toBe(true);
    expect(pack.prompts.some((p) => p.id === 'pack-teach' && p.builtin)).toBe(true);
    expect(pack.prompts.every((p) => p.scope === 'pack')).toBe(true);
    // They never leak into the Edit list.
    expect(edit.prompts.some((p) => p.id === 'pack-plan')).toBe(false);

    // The retired 'general' scope is no longer recognised, so it lists all
    // prompts rather than erroring.
    const general = await app.invoke('list-prompts', 'general');
    expect(general.ok).toBe(true);
    expect(general.prompts.some((p) => p.id === 'edit-default')).toBe(true);
    expect(general.prompts.some((p) => p.id === 'pack-explain')).toBe(true);
  });
});

describe('IPC: save-prompt', () => {
  it('creates a user prompt', async () => {
    await boot();
    const res = await app.invoke('save-prompt', {
      scope: 'edit',
      name: '  My prompt  ',
      text: 'hello',
    });
    expect(res.ok).toBe(true);
    expect(res.prompt.id).toMatch(/^p-/);
    expect(res.prompt.name).toBe('My prompt');
    expect(res.prompt.scope).toBe('edit');

    const list = await app.invoke('list-prompts', 'edit');
    expect(list.prompts.some((p) => p.id === res.prompt.id)).toBe(true);
  });

  it('creates a pack-scope prompt', async () => {
    await boot();
    const res = await app.invoke('save-prompt', {
      scope: 'pack',
      name: 'Explain my way',
      text: 'explain it',
    });
    expect(res.ok).toBe(true);
    expect(res.prompt.scope).toBe('pack');

    const list = await app.invoke('list-prompts', 'pack');
    expect(list.prompts.some((p) => p.id === res.prompt.id)).toBe(true);
  });

  it('coerces the retired general scope to edit', async () => {
    await boot();
    const res = await app.invoke('save-prompt', {
      scope: 'general',
      name: 'Legacy',
      text: 'legacy text',
    });
    expect(res.ok).toBe(true);
    expect(res.prompt.scope).toBe('edit');
  });

  it('updates an existing prompt by id', async () => {
    await boot();
    const created = await app.invoke('save-prompt', {
      scope: 'edit',
      name: 'First',
      text: 'one',
    });

    const updated = await app.invoke('save-prompt', {
      id: created.prompt.id,
      scope: 'edit',
      name: 'Renamed',
      text: 'two',
    });
    expect(updated.ok).toBe(true);
    expect(updated.prompt.id).toBe(created.prompt.id);
    expect(updated.prompt.name).toBe('Renamed');
    expect(updated.prompt.text).toBe('two');

    const list = await app.invoke('list-prompts', 'edit');
    const matches = list.prompts.filter((p) => p.name === 'Renamed');
    expect(matches).toHaveLength(1);
  });

  it('rejects editing a built-in prompt', async () => {
    await boot();
    const res = await app.invoke('save-prompt', {
      id: 'edit-default',
      scope: 'edit',
      name: 'Hijack',
      text: 'nope',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/built-in/i);
  });

  it('rejects an unknown id', async () => {
    await boot();
    const res = await app.invoke('save-prompt', {
      id: 'p-does-not-exist',
      scope: 'edit',
      name: 'x',
      text: 'y',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/not found/i);
  });

  it('rejects a scope mismatch', async () => {
    await boot();
    const created = await app.invoke('save-prompt', {
      scope: 'edit',
      name: 'Edit only',
      text: 'one',
    });
    const res = await app.invoke('save-prompt', {
      id: created.prompt.id,
      scope: 'pack',
      name: 'Cross scope',
      text: 'two',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/scope/i);
  });
});

describe('IPC: delete-prompt', () => {
  it('deletes a user prompt', async () => {
    await boot();
    const created = await app.invoke('save-prompt', {
      scope: 'edit',
      name: 'Temp',
      text: 'temp',
    });
    const res = await app.invoke('delete-prompt', created.prompt.id);
    expect(res.ok).toBe(true);
    expect(res.deleted).toBe(true);

    const list = await app.invoke('list-prompts', 'edit');
    expect(list.prompts.some((p) => p.id === created.prompt.id)).toBe(false);
  });

  it('refuses to delete a built-in', async () => {
    await boot();
    const res = await app.invoke('delete-prompt', 'edit-default');
    expect(res.ok).toBe(false);
    expect(res.deleted).toBe(false);

    const list = await app.invoke('list-prompts', 'edit');
    expect(list.prompts.some((p) => p.id === 'edit-default')).toBe(true);
  });
});

describe('IPC: prompt scope migration', () => {
  it('folds a stored general-scope prompt into pack on load', async () => {
    app = await launchMain({
      settings: {
        activeService: 'deepseek',
        promptLibrary: [
          { id: 'p-legacy', scope: 'general', name: 'Legacy', text: 'legacy text' },
        ],
      },
    });

    const pack = await app.invoke('list-prompts', 'pack');
    const legacy = pack.prompts.find((p) => p.id === 'p-legacy');
    expect(legacy).toBeTruthy();
    expect(legacy.scope).toBe('pack');

    const edit = await app.invoke('list-prompts', 'edit');
    expect(edit.prompts.some((p) => p.id === 'p-legacy')).toBe(false);
  });
});

describe('IPC: pack prompt', () => {
  it('round-trips the saved pack prompt', async () => {
    await boot();
    expect(await app.invoke('get-pack-prompt')).toBe('');
    expect(await app.invoke('set-pack-prompt', 'EXPLAIN_42')).toBe('EXPLAIN_42');
    expect(await app.invoke('get-pack-prompt')).toBe('EXPLAIN_42');
    expect(app.readSettings().packPrompt).toBe('EXPLAIN_42');
  });
});
