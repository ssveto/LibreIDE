import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  parseCtagsJson,
  isCtagsAvailable,
  getFileSymbols,
  declaredName,
  looksLikeDefinition,
  firstDeclaredName,
} from '../../main/symbols.js';

describe('heuristics', () => {
  it('declares across common languages', () => {
    expect(declaredName('export function foo() {')).toBe('foo');
    expect(declaredName('def foo(x):')).toBe('foo');
    expect(declaredName('func (r *T) foo() {}')).toBe('foo');
    expect(declaredName('  explicit Foo(int) {}')).toBeNull();
    expect(looksLikeDefinition('class Foo {', 'Foo')).toBe(true);
    expect(looksLikeDefinition('  return foo(1);', 'foo')).toBe(false);
  });

  it('firstDeclaredName scans a body', () => {
    expect(firstDeclaredName('const a = 1;\nfunction bar() {}')).toBe('a');
    expect(firstDeclaredName('\n\nfunction bar() {}')).toBe('bar');
    expect(firstDeclaredName('// just a comment')).toBeNull();
    expect(firstDeclaredName('')).toBeNull();
  });
});

describe('parseCtagsJson', () => {
  it('parses tag records and ignores malformed/non-tag lines', () => {
    const stdout = [
      '{ this is not json',
      JSON.stringify({ _type: 'tag', name: 'foo', line: 3, kind: 'function', path: 'a.js' }),
      JSON.stringify({ _type: 'ptag', name: 'x', line: 1 }),
      JSON.stringify({ _type: 'tag', name: 'Bar', line: 10, kind: 'class' }),
      JSON.stringify({ _type: 'tag', name: 'noLine', kind: 'function' }),
      '',
    ].join('\n');

    expect(parseCtagsJson(stdout)).toEqual([
      { name: 'foo', line: 3, kind: 'function' },
      { name: 'Bar', line: 10, kind: 'class' },
    ]);
  });
});

describe('ctags tier', () => {
  it('reports availability as a boolean', () => {
    expect(typeof isCtagsAvailable()).toBe('boolean');
  });

  it('returns no symbols and never throws when ctags is unavailable', async () => {
    const prevPath = process.env.PATH;
    process.env.PATH = '';
    vi.resetModules();

    const mod = await import('../../main/symbols.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-sym-'));
    try {
      expect(mod.isCtagsAvailable()).toBe(false);
      const f = path.join(dir, 'a.js');
      fs.writeFileSync(f, 'export function foo() {}\n');
      expect(mod.getFileSymbols(f, fs.statSync(f).mtimeMs)).toEqual([]);
    } finally {
      process.env.PATH = prevPath;
      vi.resetModules();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('extracts symbols with universal-ctags when it is installed', () => {
    if (!isCtagsAvailable()) return; // environment without universal-ctags
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-sym-ok-'));
    try {
      const f = path.join(dir, 'a.js');
      fs.writeFileSync(f, 'export function foo() {}\nclass Bar {}\n');
      const symbols = getFileSymbols(f, fs.statSync(f).mtimeMs);
      expect(symbols.some((s) => s.name === 'foo')).toBe(true);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });
});
