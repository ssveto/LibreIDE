import { describe, it, expect } from 'vitest';
import {
  DEFAULT_IGNORED_DIRS,
  isIgnoredPath,
  toRgIgnoreGlobs,
} from '../../main/ignore.js';

describe('ignore: hardcoded directory defaults', () => {
  it('skips dependency/build/virtualenv dirs at any depth', () => {
    for (const name of ['.venv', 'venv', 'env', 'vendor', '.tox', 'target', 'node_modules']) {
      expect(isIgnoredPath(`/ws/src/${name}/pkg/file.js`, '/ws')).toBe(true);
      expect(isIgnoredPath(`${name}/file.js`, '/ws')).toBe(true);
    }
  });

  it('matches segments, not substrings', () => {
    expect(isIgnoredPath('/ws/src/envelope.js', '/ws')).toBe(false);
    expect(isIgnoredPath('/ws/src/venvless.js', '/ws')).toBe(false);
    expect(isIgnoredPath('/ws/src/layout.js', '/ws')).toBe(false);
    expect(isIgnoredPath('/ws/src/rebuild.js', '/ws')).toBe(false);
    expect(isIgnoredPath('/ws/src/outside.js', '/ws')).toBe(false);
  });

  it('only applies to segments beneath the workspace root', () => {
    expect(isIgnoredPath('/home/me/out/myproject/src/app.js', '/home/me/out/myproject')).toBe(false);
    expect(isIgnoredPath('/home/me/out/myproject/node_modules/a.js', '/home/me/out/myproject')).toBe(true);
  });

  it('ignores LibreIDE restore points', () => {
    expect(isIgnoredPath('/ws/src/app.js.libreIDE-123.bak', '/ws')).toBe(true);
    expect(isIgnoredPath('/ws/.DS_Store', '/ws')).toBe(true);
  });
});

describe('ignore: ripgrep globs', () => {
  it('derives a top-level and any-depth exclusion for every default dir', () => {
    const set = new Set(toRgIgnoreGlobs());
    for (const dir of DEFAULT_IGNORED_DIRS) {
      expect(set.has(`!${dir}/**`)).toBe(true);
      expect(set.has(`!**/${dir}/**`)).toBe(true);
    }
    expect(set.has('!**/*.libreIDE-*.bak')).toBe(true);
  });
});
