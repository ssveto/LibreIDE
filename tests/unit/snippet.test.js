import { describe, it, expect } from 'vitest';

import {
  extractSnippet,
  languageFor,
  familyFor,
  MAX_SNIPPET_LINES,
} from '../../main/snippet.js';

describe('languageFor / familyFor', () => {
  it('maps extensions to language ids (case-insensitive)', () => {
    expect(languageFor('.JS')).toBe('js');
    expect(languageFor('.py')).toBe('py');
    expect(languageFor('.tsx')).toBe('tsx');
    expect(languageFor('.unknown')).toBe('text');
    expect(languageFor('')).toBe('text');
  });

  it('classifies brace vs indent languages', () => {
    expect(familyFor('js')).toBe('brace');
    expect(familyFor('go')).toBe('brace');
    expect(familyFor('css')).toBe('brace');
    expect(familyFor('py')).toBe('indent');
    expect(familyFor('yaml')).toBe('indent');
    expect(familyFor('md')).toBe('other');
  });
});

const JS_SOURCE = [
  'import x from "x";',            // 1
  'import y from "y";',            // 2
  '',                               // 3
  'function outer() {',            // 4
  '  if (x) {',                    // 5
  '    const hit = 1;',            // 6 <-- match
  '  }',                           // 7
  '}',                             // 8
  '',                               // 9
  'export default outer;',         // 10
].join('\n');

describe('extractSnippet (brace languages)', () => {
  it('returns the innermost enclosing declaration, not the inner if-block', () => {
    const sn = extractSnippet(JS_SOURCE, 6, '.js');
    expect(sn.language).toBe('js');
    expect(sn.heuristic).toBe('brace');
    expect(sn.startLine).toBe(4);
    expect(sn.body).toContain('function outer() {');
    expect(sn.body).toContain('const hit = 1;');
    expect(sn.body).not.toContain('export default');
  });

  it('extracts the leading import block', () => {
    const sn = extractSnippet(JS_SOURCE, 6, '.js');
    expect(sn.imports).toBe('import x from "x";\nimport y from "y";');
  });

  it('falls back to a context window when no declaration is found', () => {
    const src = Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n');
    const sn = extractSnippet(src, 30, '.js');
    expect(sn.heuristic).toBe('fallback');
    expect(sn.body.split('\n').length).toBeLessThanOrEqual(21);
  });
});

const PY_SOURCE = [
  'import os',                       // 1
  '',                                // 2
  'def outer():',                    // 3
  '    x = 1',                       // 4
  '    def inner():',                // 5
  '        return 2',                // 6 <-- match
  '    return inner',                // 7
  '',                                // 8
  'print(outer())',                  // 9
].join('\n');

describe('extractSnippet (indent languages)', () => {
  it('returns the innermost enclosing def by indentation', () => {
    const sn = extractSnippet(PY_SOURCE, 6, '.py');
    expect(sn.language).toBe('py');
    expect(sn.heuristic).toBe('indent');
    expect(sn.startLine).toBe(5);
    expect(sn.body).toContain('def inner():');
    expect(sn.body).not.toContain('def outer():');
    expect(sn.body).not.toContain('print(outer())');
  });

  it('extracts python imports', () => {
    const sn = extractSnippet(PY_SOURCE, 6, '.py');
    expect(sn.imports).toBe('import os');
  });
});

describe('extractSnippet (edge cases)', () => {
  it('clamps enormous declarations to MAX_SNIPPET_LINES', () => {
    const lines = ['function big() {'];
    for (let i = 0; i < MAX_SNIPPET_LINES * 2; i++) lines.push('  x();');
    lines.push('}');
    const sn = extractSnippet(lines.join('\n'), 5, '.js');
    expect(sn.body.split('\n').length).toBeLessThanOrEqual(MAX_SNIPPET_LINES);
  });

  it('handles an empty file without throwing', () => {
    const sn = extractSnippet('', 1, '.js');
    expect(sn.language).toBe('js');
    expect(sn.body).toBe('');
  });

  it('clamps an out-of-range match line', () => {
    const sn = extractSnippet('a\nb\nc', 999, '.js');
    expect(sn.endLine).toBeLessThanOrEqual(3);
    expect(sn.body.length).toBeGreaterThan(0);
  });

  it('treats unknown extensions as plain text fallback', () => {
    const sn = extractSnippet('a\nb\nc', 2, '.wat');
    expect(sn.language).toBe('text');
    expect(sn.heuristic).toBe('fallback');
  });
});
