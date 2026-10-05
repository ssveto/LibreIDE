import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  isInsideWorkspace,
  resolveInWorkspace,
  relativeToAnyWorkspace,
} from '../../main/codeEditor.js';

// Workspace confinement is THE security invariant of the app: every
// read/write/tag path funnels through these helpers. A regression lets an
// AI-authored edit instruction touch arbitrary files.

let ws;
let sibling;
let outside;

beforeAll(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-ws-root-'));
  // A prefix sibling: /tmp/.../libreide-ws-root-XXX-other. Must not be accepted.
  sibling = `${ws}-other`;
  fs.mkdirSync(sibling, { recursive: true });
  fs.mkdirSync(path.join(ws, 'src', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'a.js'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(ws, 'src', 'deep', 'b.js'), 'export const b = 2;\n');
  fs.writeFileSync(path.join(sibling, 'evil.js'), 'nope\n');
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-outside-'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret\n');
});

afterAll(() => {
  for (const d of [ws, sibling, outside]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
});

describe('isInsideWorkspace', () => {
  it('accepts the workspace root itself', () => {
    expect(isInsideWorkspace(ws, [ws])).toBe(true);
  });

  it('accepts nested files', () => {
    expect(isInsideWorkspace(path.join(ws, 'src', 'deep', 'b.js'), [ws])).toBe(true);
  });

  it('rejects a prefix sibling directory', () => {
    expect(isInsideWorkspace(path.join(sibling, 'evil.js'), [ws])).toBe(false);
  });

  it('rejects a relative traversal that escapes the workspace', () => {
    expect(isInsideWorkspace(path.join(ws, '..', path.basename(sibling), 'evil.js'), [ws])).toBe(false);
  });

  it('rejects absolute paths outside all workspaces', () => {
    expect(isInsideWorkspace(path.join(outside, 'secret.txt'), [ws])).toBe(false);
  });

  it('accepts when one of several workspaces matches', () => {
    expect(isInsideWorkspace(path.join(outside, 'secret.txt'), [ws, outside])).toBe(true);
  });

  it('handles empty / falsy input safely', () => {
    expect(isInsideWorkspace('', [ws])).toBe(false);
    expect(isInsideWorkspace(null, [ws])).toBe(false);
    expect(isInsideWorkspace(path.join(ws, 'a.js'), [])).toBe(false);
    expect(isInsideWorkspace(path.join(ws, 'a.js'))).toBe(false);
  });

  it('normalizes trailing separators on the workspace', () => {
    expect(isInsideWorkspace(path.join(ws, 'a.js'), [ws + path.sep])).toBe(true);
  });

  it('rejects a symlink inside the workspace that escapes it', () => {
    const link = path.join(ws, 'escape-link');
    if (!fs.existsSync(link)) fs.symlinkSync(outside, link, 'dir');
    expect(isInsideWorkspace(path.join(link, 'secret.txt'), [ws])).toBe(false);
  });
});

describe('resolveInWorkspace', () => {
  it('resolves a relative path against a workspace root', () => {
    expect(resolveInWorkspace('a.js', [ws])).toBe(path.join(ws, 'a.js'));
  });

  it('returns null for a relative path that exists in no workspace', () => {
    expect(resolveInWorkspace('missing.js', [ws])).toBeNull();
  });

  it('returns an absolute path only when it is inside a workspace and exists', () => {
    expect(resolveInWorkspace(path.join(ws, 'a.js'), [ws])).toBe(path.join(ws, 'a.js'));
    expect(resolveInWorkspace(path.join(outside, 'secret.txt'), [ws])).toBeNull();
  });

  it('resolves a relative traversal to an existing sibling (resolver is not a guard)', () => {
    // resolveInWorkspace only checks existence; the actual confinement check
    // is validateEdits' subsequent isInsideWorkspace call (covered in
    // codeEditor.apply.test.js). Documenting the resolver's true contract.
    expect(resolveInWorkspace(path.join('..', path.basename(outside), 'secret.txt'), [ws]))
      .toBe(path.join(outside, 'secret.txt'));
  });

  it('returns null for falsy input', () => {
    expect(resolveInWorkspace('', [ws])).toBeNull();
    expect(resolveInWorkspace(null, [ws])).toBeNull();
  });
});

describe('relativeToAnyWorkspace', () => {
  it('returns the basename for a file at the workspace root', () => {
    expect(relativeToAnyWorkspace(path.join(ws, 'a.js'), [ws])).toBe('a.js');
  });

  it('returns the nested relative path for a nested file', () => {
    expect(relativeToAnyWorkspace(path.join(ws, 'src', 'deep', 'b.js'), [ws]))
      .toBe(path.join('src', 'deep', 'b.js'));
  });

  it('falls back to the basename for files outside every workspace', () => {
    expect(relativeToAnyWorkspace(path.join(outside, 'secret.txt'), [ws])).toBe('secret.txt');
  });
});
