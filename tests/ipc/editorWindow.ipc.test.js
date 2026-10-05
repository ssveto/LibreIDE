import { describe, it, expect, afterEach } from 'vitest';
import path from 'node:path';

import { launchMain } from './helpers/harness.mjs';
import { makeWorkspace, write, rm } from './helpers/fixtures.mjs';

let app = null;
let ws = null;

async function boot() {
  ws = makeWorkspace();
  write(ws, 'a.js', 'export const a = 1;\nconst keep = true;\n');
  app = await launchMain({
    settings: {
      sources: [{ path: ws, enabled: true }],
      disabledPaths: [],
      pinnedFiles: [],
      activeService: 'deepseek',
      sidePanelWidth: null,
    },
  });
  return app;
}

// state.windows[0] is the main window; the detached editor is added last.
function lastWindow() {
  return app.state.windows[app.state.windows.length - 1];
}

function sent(channel) {
  return app.state.sentChannels.filter((m) => m.ch === channel);
}

afterEach(() => {
  if (app) app.cleanup();
  app = null;
  if (ws) rm(ws);
  ws = null;
});

describe('IPC: detached code editor', () => {
  it('stashes the buffer and opens a second window on pop-out', async () => {
    await boot();
    const file = path.join(ws, 'a.js');
    const res = await app.invoke('editor-popout', {
      path: file,
      content: 'hello',
      dirty: true,
      cursor: { line: 2, col: 3 },
      scroll: { top: 10, left: 0 },
    });
    expect(res.ok).toBe(true);
    expect(app.state.windows.length).toBe(2);

    const initial = await app.invoke('editor-window-initial-state');
    expect(initial).toMatchObject({
      path: file,
      content: 'hello',
      dirty: true,
      cursor: { line: 2, col: 3 },
    });
  });

  it('acks the main renderer only once the window reports ready', async () => {
    await boot();
    await app.invoke('editor-popout', { path: path.join(ws, 'a.js'), content: 'x', dirty: false });
    expect(sent('editor-popout-ack')).toHaveLength(0);
    await app.invoke('editor-window-ready');
    expect(sent('editor-popout-ack')).toHaveLength(1);
  });

  it('routes an open-file request to the detached window', async () => {
    await boot();
    await app.invoke('editor-popout', { path: null, content: '', dirty: false });
    await app.invoke('editor-window-ready');

    const res = await app.invoke('editor-open-file', path.join(ws, 'a.js'), 2);
    expect(res.ok).toBe(true);

    const load = sent('editor-window-load')[0];
    expect(load).toBeTruthy();
    expect(load.args[0].path).toBe(path.join(ws, 'a.js'));
    expect(load.args[0].content).toContain('export const a');
    // The requested line is carried through so the window can jump to it.
    expect(load.args[0].cursor).toMatchObject({ line: 2, col: 1 });
  });

  it('refuses to open files outside the configured sources', async () => {
    await boot();
    await app.invoke('editor-popout', { path: null, content: '', dirty: false });
    await app.invoke('editor-window-ready');

    const res = await app.invoke('editor-open-file', '/etc/passwd');
    expect(res.ok).toBe(false);
  });

  it('hands the buffer back to the renderer, then closes the window on ack', async () => {
    await boot();
    await app.invoke('editor-popout', { path: path.join(ws, 'a.js'), content: 'x', dirty: false });
    await app.invoke('editor-window-ready');

    await app.invoke('editor-dock', {
      path: path.join(ws, 'a.js'),
      content: 'edited',
      dirty: true,
    });
    const reattach = sent('editor-reattach')[0];
    expect(reattach).toBeTruthy();
    expect(reattach.args[0]).toMatchObject({ content: 'edited', dirty: true });

    await app.invoke('editor-dock-ack');
    expect(lastWindow().isDestroyed()).toBe(true);
    // Docking must not clear the inline editor via editor-closed.
    expect(sent('editor-closed')).toHaveLength(0);
  });
});
