import { describe, it, expect } from 'vitest';

import { locate } from '../../main/codeEditor.js';

// The matcher runs in strict tiers: exact, then whitespace-insensitive, then
// indent-reconciled. A tier only wins if the hit is unique.
describe('locate: match tiers', () => {
  it('tier 1 — exact substring', () => {
    const content = 'const a = 1;\nconst b = 2;\n';
    const hit = locate(content, 'const b = 2;');
    expect(hit.tier).toBe('exact');
    expect(content.slice(hit.start, hit.end)).toBe('const b = 2;');
  });

  it('tier 2 — trailing whitespace drift', () => {
    const content = 'const a = 1;   \nconst b = 2;\n';
    const hit = locate(content, 'const a = 1;\nconst b = 2;');
    expect(hit.tier).toBe('whitespace');
    expect(content.slice(hit.start, hit.end)).toBe('const a = 1;   \nconst b = 2;');
  });

  it('CRLF file against LF search still matches', () => {
    const content = 'const a = 1;\r\nconst b = 2;\r\n';
    const hit = locate(content, 'const a = 1;\nconst b = 2;');
    expect(hit.tier).toBe('exact');
  });

  it('tier 2 — uniform indentation shift on a multi-line block', () => {
    const content = 'if (x) {\n        a();\n        b();\n}\n';
    const hit = locate(content, '    a();\n    b();');
    expect(hit.tier).toBe('whitespace');
    expect(hit.indentWidth).toBe(8);
  });

  it('preserves relative indentation within the block', () => {
    const content = 'function f() {\n    if (x) {\n        g();\n    }\n}\n';
    const hit = locate(content, 'if (x) {\n    g();\n}');
    expect(hit.tier).toBe('whitespace');
    expect(hit.indentWidth).toBe(4);
  });

  it('does not match when relative indentation differs', () => {
    const content = 'function f() {\n    if (x) {\n    g();\n    }\n}\n';
    const hit = locate(content, 'if (x) {\n        g();\n    }');
    // The nested call is at the wrong depth relative to the `if`, so no tier
    // should accept it.
    expect(hit.error).toMatch(/not found/);
  });

  it('reports multiple exact matches as an error', () => {
    const content = 'x();\ny();\nx();\n';
    const hit = locate(content, 'x();');
    expect(hit.error).toMatch(/matches 2 times/);
  });

  it('errors when nothing matches', () => {
    const hit = locate('const a = 1;\n', 'const z = 9;');
    expect(hit.error).toMatch(/not found/);
  });

  it('errors on an empty SEARCH block', () => {
    expect(locate('anything', '').error).toMatch(/empty/);
  });

  it('does not fuzzy-match an ambiguous multi-line block', () => {
    const content = '  a();\n  b();\n  a();\n  b();\n';
    const hit = locate(content, 'a();\nb();');
    expect(hit.error).toMatch(/must be unique/);
  });
});
