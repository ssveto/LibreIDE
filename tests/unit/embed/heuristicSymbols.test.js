import { describe, it, expect } from 'vitest';

import { heuristicSymbols } from '../../../main/embed/heuristicSymbols.js';
import { chunkFile } from '../../../main/embed/chunker.js';

const names = (content, ext) => heuristicSymbols(content, ext).map((s) => s.name);
const lines = (content, ext) => heuristicSymbols(content, ext).map((s) => s.line);

describe('heuristicSymbols — brace languages', () => {
  it('emits top-level declarations and folds nested ones', () => {
    const src = [
      "import x from 'x';",
      'function alpha(a) {',
      '  function nested() { return 1; }',
      '  return nested();',
      '}',
      'const beta = () => {',
      '  return 2;',
      '};',
    ].join('\n');
    expect(names(src, '.js')).toEqual(['alpha', 'beta']);
    expect(lines(src, '.js')).toEqual([2, 6]);
  });

  it('finds declarations inside an IIFE wrapper (ui/renderer.js shape)', () => {
    const src = [
      '(() => {',
      '  function setStatus(msg) {',
      '    if (!msg) return;',
      '    function inner() {}',
      '  }',
      '  const helper = () => 1;',
      '})();',
    ].join('\n');
    expect(names(src, '.js')).toEqual(['setStatus', 'helper']);
    expect(lines(src, '.js')).toEqual([2, 6]);
  });

  it('accepts an extension without a leading dot', () => {
    expect(names('function foo() {}\n', 'js')).toEqual(['foo']);
  });
});

describe('heuristicSymbols — indent languages', () => {
  it('emits top-level def/class and folds methods', () => {
    const src = [
      'def top():',
      '    def inner():',
      '        pass',
      '    return inner',
      '',
      'class Widget:',
      '    def method(self):',
      '        pass',
    ].join('\n');
    expect(names(src, '.py')).toEqual(['top', 'Widget']);
    expect(lines(src, '.py')).toEqual([1, 6]);
  });
});

describe('heuristicSymbols — css / html / markdown', () => {
  it('emits CSS selectors that open a block', () => {
    const src = [
      '.home-status {',
      '  color: red;',
      '}',
      '.home-status.error {',
      '  color: blue;',
      '}',
    ].join('\n');
    expect(names(src, '.css')).toEqual(['.home-status', '.home-status.error']);
  });

  it('emits top-level HTML tags', () => {
    const src = ['<div class="a">', '  <span id="homeStatus"></span>', '</div>'].join('\n');
    expect(names(src, '.html')).toEqual(['div']);
  });

  it('emits markdown headings', () => {
    const src = ['# Title', 'text', '## Section', 'more'].join('\n');
    expect(names(src, '.md')).toEqual(['Title', 'Section']);
    expect(lines(src, '.md')).toEqual([1, 3]);
  });
});

describe('heuristicSymbols — unsupported', () => {
  it('returns [] for unknown extensions and empty input', () => {
    expect(heuristicSymbols('hello', '.txt')).toEqual([]);
    expect(heuristicSymbols('', '.js')).toEqual([]);
    expect(heuristicSymbols(null, '.js')).toEqual([]);
  });
});

describe('heuristicSymbols → chunker integration', () => {
  it('produces declaration-aligned chunks for an IIFE-wrapped file', () => {
    const src = [
      '(() => {',
      '  function alpha() {',
      '    return 1;',
      '  }',
      '  function beta() {',
      '    return 2;',
      '  }',
      '})();',
    ].join('\n');
    const chunks = chunkFile({
      path: 'iife.js',
      relPath: 'iife.js',
      content: src,
      symbols: heuristicSymbols(src, '.js'),
    });
    const decl = chunks.filter((c) => c.symbol);
    expect(decl.map((c) => c.symbol)).toEqual(['alpha', 'beta']);
    // alpha spans lines 2-4, beta 5-7 (not one 400-line window). The IIFE
    // opener becomes a small header chunk with no symbol.
    expect([decl[0].startLine, decl[0].endLine]).toEqual([2, 4]);
    // beta runs to EOF (it has no following symbol), so it includes the closer.
    expect([decl[1].startLine, decl[1].endLine]).toEqual([5, 8]);
    const header = chunks.find((c) => !c.symbol);
    expect(header.endLine).toBe(1);
  });
});
