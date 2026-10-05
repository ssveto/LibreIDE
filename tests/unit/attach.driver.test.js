import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { attachFileToService } from '../../main/attach/attach-driver.js';

// The attach driver is the most fragile part of the app. These tests pin down
// the Tier1/Tier2 contract — especially the "never double-attach" guarantee.

let tmpFile;

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-attach-'));
  tmpFile = path.join(dir, 'note.txt');
  fs.writeFileSync(tmpFile, 'hello attach');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ATTACH_FORCE_LEGACY;
  try { fs.rmSync(path.dirname(tmpFile), { recursive: true, force: true }); } catch {}
});

/**
 * Minimal WebContents fake. `cmd` records every CDP command. `dropCenter` makes
 * Runtime.evaluate answer the getDropCenter probe; `success` controls the
 * existsDeep verification probe; otherwise Runtime.evaluate yields an objectId.
 */
function makeWc({ dropCenter = null, success = false, attachThrows = false } = {}) {
  const cmd = [];
  const listeners = new Map();
  const debuggerApi = {
    _attached: false,
    _detachCalls: 0,
    isAttached() { return this._attached; },
    attach() { if (attachThrows) throw new Error('boom'); this._attached = true; },
    detach() { this._detachCalls++; this._attached = false; },
    on(ev, fn) { listeners.set(ev, fn); },
    removeListener(ev) { listeners.delete(ev); },
    sendCommand: vi.fn(async (method, params = {}) => {
      cmd.push({ method, params });
      if (method === 'Runtime.evaluate') {
        const expr = params.expression || '';
        if (expr.includes('existsDeep')) return { result: { value: success } };
        // Gemini's upload-DOM inspector: pretend the menu is already open.
        if (expr.includes('fileInputs')) {
          return { result: { value: { url: '', fileInputs: [], controls: [
            { label: 'x', visible: true, scopeAttributes: [],
              html: 'data-test-id="local-images-files-uploader-button"' },
          ] } } };
        }
        if (expr.includes('getBoundingClientRect') && expr.includes('sels')) {
          return { result: { value: dropCenter } };
        }
        return { result: { objectId: 'obj-1' } };
      }
      if (method === 'Runtime.callFunctionOn') {
        return { result: { value: {
          count: 1, names: ['note.txt'], tag: 'INPUT', type: 'file', disabled: false, dispatched: true,
        } } };
      }
      if (method === 'DOM.resolveNode') return { object: { objectId: 'obj-1' } };
      return {};
    }),
  };
  return { debugger: debuggerApi, executeJavaScript: vi.fn(async () => true), _cmd: cmd };
}

const methods = (wc) => wc._cmd.map((c) => c.method);

describe('attachFileToService: guards', () => {
  it('rejects an unreadable/missing file before touching CDP', async () => {
    const wc = makeWc();
    const res = await attachFileToService(wc, 'deepseek', '/no/such/file.txt');
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/not readable/i);
    expect(wc._cmd).toHaveLength(0);
  });

  it('returns an error for an unknown service', async () => {
    const wc = makeWc();
    const res = await attachFileToService(wc, 'nope', tmpFile);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/No adapter/);
  });

  it('surfaces a debugger attach failure', async () => {
    const wc = makeWc({ attachThrows: true });
    const res = await attachFileToService(wc, 'deepseek', tmpFile);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Debugger attach failed/);
  });
});

describe('attachFileToService: Tier 1 (trusted drag)', () => {
  it('attaches Gemini via a trusted drop when the target is visible', async () => {
    const wc = makeWc({ dropCenter: { x: 10, y: 20, sel: 'rich-textarea' } });
    const res = await attachFileToService(wc, 'gemini', tmpFile);

    expect(res.success).toBe(true);
    expect(res.method).toBe('gemini-trusted-drag');
    const sent = methods(wc);
    expect(sent.filter((m) => m === 'Input.dispatchDragEvent')).toHaveLength(3);
    // Must not fall through to the legacy ladder.
    expect(sent).not.toContain('DOM.setFileInputFiles');
    expect(sent).not.toContain('Page.setInterceptFileChooserDialog');
  });

  it('does NOT run Tier 2 when a verifyDrop dispatch could not be verified', async () => {
    const wc = makeWc({ dropCenter: { x: 5, y: 5, sel: 'div.ProseMirror' }, success: false });
    const res = await attachFileToService(wc, 'chatgpt', tmpFile);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/successSelector never appeared/);
    const sent = methods(wc);
    expect(sent).not.toContain('DOM.setFileInputFiles');
    expect(sent).not.toContain('Page.setInterceptFileChooserDialog');
  });
});

describe('attachFileToService: Tier 2 (legacy direct CDP)', () => {
  it('sets files directly on DeepSeek and releases the remote object', async () => {
    const wc = makeWc();
    const res = await attachFileToService(wc, 'deepseek', tmpFile);

    expect(res.success).toBe(true);
    expect(res.method).toBe('deepseek-direct');
    const sent = methods(wc);
    expect(sent).toContain('DOM.setFileInputFiles');
    expect(sent).toContain('Runtime.releaseObject');
    // The debugger session we opened must be closed again.
    expect(wc.debugger._detachCalls).toBe(1);
    expect(wc.debugger.isAttached()).toBe(false);
  });

  it('leaves a pre-existing debugger session attached', async () => {
    const wc = makeWc();
    wc.debugger._attached = true; // someone else is already using CDP
    const res = await attachFileToService(wc, 'deepseek', tmpFile);

    expect(res.success).toBe(true);
    expect(wc.debugger._detachCalls).toBe(0);
    expect(wc.debugger.isAttached()).toBe(true);
  });

  it('skips Tier 1 entirely under ATTACH_FORCE_LEGACY=1', async () => {
    process.env.ATTACH_FORCE_LEGACY = '1';
    // Provide a visible drop target: if Tier 1 ran it would succeed, so a
    // legacy-only result proves the flag short-circuited it.
    const wc = makeWc({ dropCenter: { x: 1, y: 1, sel: 'rich-textarea' } });
    const res = await attachFileToService(wc, 'gemini', tmpFile);

    expect(res.success).toBe(true);
    expect(res.method).toBe('gemini-direct');
    expect(methods(wc)).not.toContain('Input.dispatchDragEvent');
  });
});
