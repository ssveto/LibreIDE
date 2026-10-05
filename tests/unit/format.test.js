import { describe, it, expect } from 'vitest';

import {
  extensionOf,
  isFormatSupported,
  detectIndent,
  formatSource,
} from '../../ui/format.js';

describe('isFormatSupported', () => {
  it('recognizes the broad Prettier language set', () => {
    for (const name of [
      'a.js', 'a.jsx', 'a.ts', 'a.tsx', 'a.json',
      'a.css', 'a.scss', 'a.less', 'a.html', 'a.vue',
      'a.md', 'a.mdx', 'a.yaml', 'a.yml', 'a.graphql',
    ]) {
      expect(isFormatSupported(name), name).toBe(true);
    }
  });

  it('skips unsupported or extensionless files', () => {
    for (const name of ['a.svelte', 'a.txt', 'Makefile', '', null, 'a']) {
      expect(isFormatSupported(name), String(name)).toBe(false);
    }
  });

  it('is case-insensitive and works on full paths', () => {
    expect(extensionOf('/home/me/Repo/App.TSX')).toBe('tsx');
    expect(isFormatSupported('/home/me/Repo/App.TSX')).toBe(true);
  });
});

describe('detectIndent', () => {
  it('defaults to two spaces when there is no indentation', () => {
    expect(detectIndent('const a = 1;\nconst b = 2;\n')).toEqual({
      useTabs: false,
      tabWidth: 2,
    });
  });

  it('detects four-space indentation', () => {
    const code = 'if (x) {\n    a();\n    if (y) {\n        b();\n    }\n}\n';
    expect(detectIndent(code)).toEqual({ useTabs: false, tabWidth: 4 });
  });

  it('detects two-space indentation', () => {
    const code = 'if (x) {\n  a();\n  if (y) {\n    b();\n  }\n}\n';
    expect(detectIndent(code)).toEqual({ useTabs: false, tabWidth: 2 });
  });

  it('detects tab indentation', () => {
    const code = 'if (x) {\n\ta();\n\tif (y) {\n\t\tb();\n\t}\n}\n';
    expect(detectIndent(code).useTabs).toBe(true);
  });

  it('ignores blank lines and clamps odd widths', () => {
    expect(detectIndent('\n\n   \n')).toEqual({ useTabs: false, tabWidth: 2 });
    expect(detectIndent('x\n   y\n').tabWidth).toBe(3);
  });
});

describe('formatSource', () => {
  it('formats JavaScript with fixed indentation and spacing', async () => {
    const out = await formatSource('const x=1;\n      const y   =2;\n', 'a.js');
    expect(out).toBe('const x = 1;\nconst y = 2;\n');
  });

  it('honors the detected tab width', async () => {
    const out = await formatSource('if (x) {\na();\n}\n', 'a.js', {
      tabWidth: 4,
      useTabs: false,
    });
    expect(out).toBe('if (x) {\n    a();\n}\n');
  });

  it('formats JSON', async () => {
    const out = await formatSource('{"a":1,"b":  2}', 'a.json');
    expect(out).toContain('"a": 1');
  });

  it('preserves the file line endings', async () => {
    const out = await formatSource('const x=1;\r\nconst y=2;\r\n', 'a.js');
    expect(out).toBe('const x = 1;\r\nconst y = 2;\r\n');
  });

  it('returns null for unsupported types', async () => {
    expect(await formatSource('whatever', 'a.txt')).toBeNull();
  });

  it('rejects unparsable input', async () => {
    await expect(formatSource('const = ;', 'a.js')).rejects.toBeTruthy();
  });
});
