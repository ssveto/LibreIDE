import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  isRelativeSpecifier,
  importBindings,
  clauseNames,
  resolveImport,
  findDeclarationLine,
} from '../../main/importResolver.js';

let root;
let srcDir;
let fileSet;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-import-'));
  srcDir = path.join(root, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'helper.js'), 'export function helper() { return 1; }\n');
  fs.mkdirSync(path.join(srcDir, 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'pkg', 'index.ts'), 'export const pkg = 1;\n');
  fileSet = new Set([
    path.resolve(path.join(srcDir, 'helper.js')),
    path.resolve(path.join(srcDir, 'pkg', 'index.ts')),
  ]);
});

afterAll(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

describe('isRelativeSpecifier', () => {
  it('accepts only ./ and ../ specifiers', () => {
    expect(isRelativeSpecifier('./a')).toBe(true);
    expect(isRelativeSpecifier('../a')).toBe(true);
    expect(isRelativeSpecifier('react')).toBe(false);
    expect(isRelativeSpecifier('@/lib/a')).toBe(false);
    expect(isRelativeSpecifier('/abs')).toBe(false);
  });
});

describe('importBindings', () => {
  it('parses ES default + named imports', () => {
    expect(importBindings("import Thing, { a, b as c } from './mod';"))
      .toEqual({ spec: './mod', names: ['Thing', 'a', 'b'] });
  });

  it('parses side-effect imports with no names', () => {
    expect(importBindings("import './styles.css';"))
      .toEqual({ spec: './styles.css', names: [] });
  });

  it('ignores namespace imports', () => {
    expect(importBindings("import * as ns from './mod';"))
      .toEqual({ spec: './mod', names: [] });
  });

  it('parses CommonJS require, destructured and default', () => {
    expect(importBindings("const { a, b } = require('./mod');"))
      .toEqual({ spec: './mod', names: ['a', 'b'] });
    expect(importBindings("const Thing = require('./mod');"))
      .toEqual({ spec: './mod', names: ['Thing'] });
  });

  it('parses Python from-imports', () => {
    expect(importBindings('from .mod import a, b as c'))
      .toEqual({ spec: '.mod', names: ['a', 'b'] });
  });

  it('returns null for non-import lines', () => {
    expect(importBindings('const x = 1;')).toBeNull();
    expect(importBindings('')).toBeNull();
  });
});

describe('clauseNames', () => {
  it('extracts default and named bindings', () => {
    expect(clauseNames('Thing, { a, b as c }')).toEqual(['Thing', 'a', 'b']);
    expect(clauseNames('{ a }')).toEqual(['a']);
    expect(clauseNames('Thing')).toEqual(['Thing']);
  });
});

describe('resolveImport', () => {
  it('probes extensions against the index', () => {
    const from = path.join(srcDir, 'consumer.js');
    expect(resolveImport('./helper', from, [root], fileSet))
      .toBe(path.resolve(path.join(srcDir, 'helper.js')));
  });

  it('resolves index files', () => {
    const from = path.join(srcDir, 'consumer.ts');
    expect(resolveImport('./pkg', from, [root], fileSet))
      .toBe(path.resolve(path.join(srcDir, 'pkg', 'index.ts')));
  });

  it('refuses to escape the source root', () => {
    const from = path.join(srcDir, 'consumer.js');
    // Even though /etc/passwd is in the candidate set, it is outside the root.
    const escaped = new Set(['/etc/passwd']);
    expect(resolveImport('../../../etc/passwd', from, [root], escaped)).toBeNull();
  });

  it('rejects non-relative specifiers', () => {
    const from = path.join(srcDir, 'consumer.js');
    expect(resolveImport('react', from, [root], fileSet)).toBeNull();
  });
});

describe('findDeclarationLine', () => {
  it('finds the line that declares a name', () => {
    const content = 'const a = 1;\nexport function helper() {\n}\n';
    expect(findDeclarationLine(content, 'helper')).toEqual({ line: 2, text: 'export function helper() {' });
    expect(findDeclarationLine(content, 'missing')).toBeNull();
  });
});
