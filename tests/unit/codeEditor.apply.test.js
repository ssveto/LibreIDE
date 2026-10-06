import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseEdits, validateEdits, applyEdits, applyContentOverride, previewEdits } from '../../main/codeEditor.js';

// The apply pipeline mutates the user's real source files. These tests cover
// uniqueness enforcement, backups, and the failure modes that must NOT write.

let ws;

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-apply-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  try { fs.rmSync(ws, { recursive: true, force: true }); } catch {}
});

function write(rel, content) {
  const abs = path.join(ws, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

describe('validateEdits', () => {
  it('accepts a unique match and records the absolute path', () => {
    write('a.js', 'const a = 1;\nconst b = 2;\n');
    const edits = parseEdits('a.js\n<<<<<<< SEARCH\nconst a = 1;\n=======\nconst a = 9;\n>>>>>>> REPLACE');
    const res = validateEdits(edits, [ws]);
    expect(res.ok).toBe(true);
    expect(res.edits[0].ok).toBe(true);
    expect(res.edits[0].absPath).toBe(path.join(ws, 'a.js'));
  });

  it('rejects a SEARCH block absent from the file', () => {
    write('a.js', 'const a = 1;\n');
    const edits = parseEdits('a.js\n<<<<<<< SEARCH\nnot present\n=======\nx\n>>>>>>> REPLACE');
    const res = validateEdits(edits, [ws]);
    expect(res.ok).toBe(false);
    expect(res.edits[0].error).toMatch(/not found/i);
  });

  it('rejects a non-unique SEARCH block', () => {
    write('a.js', 'let x = 0;\nlet x = 0;\n');
    const edits = parseEdits('a.js\n<<<<<<< SEARCH\nlet x = 0;\n=======\nlet x = 1;\n>>>>>>> REPLACE');
    const res = validateEdits(edits, [ws]);
    expect(res.ok).toBe(false);
    expect(res.edits[0].error).toMatch(/matches 2 times/);
  });

  it('rejects a missing file', () => {
    const edits = parseEdits('ghost.js\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE');
    const res = validateEdits(edits, [ws]);
    expect(res.ok).toBe(false);
    expect(res.edits[0].error).toMatch(/not found/i);
  });

  it('rejects a file outside the workspace even if it exists', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-out-'));
    fs.writeFileSync(path.join(outside, 'x.js'), 'old\n');
    try {
      const edits = parseEdits(path.join(outside, 'x.js') + '\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE');
      const res = validateEdits(edits, [ws]);
      expect(res.ok).toBe(false);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('rejects a relative traversal that escapes the workspace', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-parent-'));
    const inside = path.join(parent, 'ws');
    fs.mkdirSync(inside);
    fs.writeFileSync(path.join(parent, 'secret.js'), 'old\n');
    try {
      const edits = parseEdits('../secret.js\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE');
      const res = validateEdits(edits, [inside]);
      expect(res.ok).toBe(false);
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  });
});

describe('applyEdits', () => {
  it('replaces content once and writes a backup of the pre-edit content', () => {
    const abs = write('a.js', 'const a = 1;\nconst b = 2;\n');
    const edits = parseEdits('a.js\n<<<<<<< SEARCH\nconst a = 1;\n=======\nconst a = 9;\n>>>>>>> REPLACE');
    const validated = validateEdits(edits, [ws]);

    const results = applyEdits(validated.edits);
    expect(results[0].ok).toBe(true);
    expect(results[0].bakPath).toBeTruthy();
    expect(fs.readFileSync(abs, 'utf8')).toBe('const a = 9;\nconst b = 2;\n');
    expect(fs.readFileSync(results[0].bakPath, 'utf8')).toBe('const a = 1;\nconst b = 2;\n');
  });

  it('does not write anything for a failed validation entry', () => {
    const abs = write('a.js', 'const a = 1;\n');
    const edit = { file: 'a.js', oldText: 'nope', newText: 'x', absPath: abs, error: 'SEARCH block not found' };
    const results = applyEdits([edit]);
    expect(results[0].ok).toBe(false);
    expect(fs.readFileSync(abs, 'utf8')).toBe('const a = 1;\n');
    expect(fs.readdirSync(ws).some((f) => f.includes('.bak'))).toBe(false);
  });

  it('applies multiple edits to different files', () => {
    const a = write('a.js', 'one\n');
    const b = write('b.js', 'two\n');
    const validated = validateEdits([
      { file: 'a.js', oldText: 'one', newText: 'ONE' },
      { file: 'b.js', oldText: 'two', newText: 'TWO' },
    ], [ws]);
    const results = applyEdits(validated.edits);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(fs.readFileSync(a, 'utf8')).toBe('ONE\n');
    expect(fs.readFileSync(b, 'utf8')).toBe('TWO\n');
  });

  it('keeps distinct backups for same-millisecond edits', () => {
    const abs = write('a.js', 'v1\n');
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000);

    const first = applyEdits(validateEdits([{ file: 'a.js', oldText: 'v1', newText: 'v2' }], [ws]).edits);
    const second = applyEdits(validateEdits([{ file: 'a.js', oldText: 'v2', newText: 'v3' }], [ws]).edits);

    expect(second[0].bakPath).not.toBe(first[0].bakPath);
    expect(fs.existsSync(first[0].bakPath)).toBe(true);
    expect(fs.readFileSync(first[0].bakPath, 'utf8')).toBe('v1\n');
  });

  // Regression: a batch may contain two edits to the same file. Ops precomputed
  // at validation time are stale once the first block mutates the content; the
  // apply must re-resolve against the live file instead of splicing by offset.
  it('applies two edits to the same file without corrupting content in between', () => {
    const abs = write('a.js', 'AAAA\nBBBB\nCCCC\nDDDD\nEEEE\n');
    const edits = parseEdits([
      'FILE: a.js',
      '<<<<<<< SEARCH',
      'AAAA',
      '=======',
      'AAAA12',
      '>>>>>>> REPLACE',
      '',
      'FILE: a.js',
      '<<<<<<< SEARCH',
      'CCCC',
      '=======',
      'CCCC56',
      '>>>>>>> REPLACE',
    ].join('\n'));

    const validated = validateEdits(edits, [ws]);
    expect(validated.ok).toBe(true);

    const results = applyEdits(validated.edits);
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(true);
    expect(fs.readFileSync(abs, 'utf8')).toBe('AAAA12\nBBBB\nCCCC56\nDDDD\nEEEE\n');
  });

  it('fails a consumed-SEARCH second block cleanly, never splicing stale offsets', () => {
    const abs = write('a.js', 'one\ntwo\n');
    const edits = parseEdits([
      'FILE: a.js',
      '<<<<<<< SEARCH',
      'one',
      '=======',
      'ONE',
      '>>>>>>> REPLACE',
      '',
      'FILE: a.js',
      '<<<<<<< SEARCH',
      'one',
      '=======',
      'SNEAK',
      '>>>>>>> REPLACE',
    ].join('\n'));

    // The second block validated fine against the pre-mutation content...
    const validated = validateEdits(edits, [ws]);
    expect(validated.edits[0].ok).toBe(true);
    expect(validated.edits[1].ok).toBe(true);

    const results = applyEdits(validated.edits);
    expect(results[0].ok).toBe(true);
    // ...but at apply time its SEARCH is gone: the block must fail, and the
    // file must contain only the first edit (no stray splice products).
    expect(results[1].ok).toBe(false);
    expect(results[1].error).toMatch(/not found/i);
    expect(fs.readFileSync(abs, 'utf8')).toBe('ONE\ntwo\n');
  });

  it('applies edits to a CRLF file consistently with the preview', () => {
    const abs = write('a.js', 'first\r\nsecond\r\nthird\r\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nsecond\n=======\nTWO\n>>>>>>> REPLACE');

    // Validate once; use the same batch for both preview and apply.
    const validated = validateEdits(edits, [ws]);
    expect(validated.ok).toBe(true);

    // The rendered preview must agree with what is written to disk.
    const preview = previewEdits(validated.edits);
    expect(preview.previews[0].ok).toBe(true);
    expect(preview.previews[0].updated).toBe('first\nTWO\nthird\n');

    const results = applyEdits(validated.edits, [ws]);
    expect(results[0].ok).toBe(true);
    expect(fs.readFileSync(abs, 'utf8')).toBe('first\nTWO\nthird\n');
  });
});

describe('parse -> validate -> apply restore point', () => {
  it('restores the original file from the backup on demand', () => {
    const abs = write('a.js', 'before\n');
    const edits = parseEdits('a.js\n<<<<<<< SEARCH\nbefore\n=======\nafter\n>>>>>>> REPLACE');
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    fs.copyFileSync(results[0].bakPath, abs);
    expect(fs.readFileSync(abs, 'utf8')).toBe('before\n');
  });
});

describe('FILE: header + actions', () => {
  it('applies a FILE:-headed block', () => {
    const abs = write('a.js', 'const a = 1;\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> REPLACE');
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(fs.readFileSync(abs, 'utf8')).toBe('const a = 2;\n');
  });

  it('creates a new file from an empty SEARCH', () => {
    const edits = parseEdits('FILE: sub/new.js\n<<<<<<< SEARCH\n=======\nexport const x = 1;\n>>>>>>> REPLACE');
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(results[0].action).toBe('create');
    expect(fs.readFileSync(path.join(ws, 'sub', 'new.js'), 'utf8')).toBe('export const x = 1;');
  });

  it('refuses to create a file that already exists', () => {
    write('a.js', 'existing\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\n=======\nnew\n>>>>>>> REPLACE');
    const res = validateEdits(edits, [ws]);
    expect(res.ok).toBe(false);
    expect(res.edits[0].error).toMatch(/already exists/);
  });

  it('deletes a code span when REPLACE is empty', () => {
    const abs = write('a.js', 'keep();\nremoveMe();\nkeep2();\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nremoveMe();\n=======\n>>>>>>> REPLACE');
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(results[0].action).toBe('delete-code');
    expect(fs.readFileSync(abs, 'utf8')).toBe('keep();\n\nkeep2();\n');
  });

  it('deletes a whole file and keeps a backup', () => {
    const abs = write('a.js', 'bye\n');
    const edits = parseEdits('ACTION: DELETE FILE: a.js');
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(results[0].action).toBe('delete-file');
    expect(fs.existsSync(abs)).toBe(false);
    expect(fs.readFileSync(results[0].bakPath, 'utf8')).toBe('bye\n');
  });
});

describe('per-block independence', () => {
  it('applies valid blocks even when another block fails', () => {
    const a = write('a.js', 'one\n');
    const b = write('b.js', 'two\n');
    const edits = parseEdits([
      'FILE: a.js',
      '<<<<<<< SEARCH',
      'one',
      '=======',
      'ONE',
      '>>>>>>> REPLACE',
      '',
      'FILE: b.js',
      '<<<<<<< SEARCH',
      'absent',
      '=======',
      'X',
      '>>>>>>> REPLACE',
    ].join('\n'));

    const validated = validateEdits(edits, [ws]);
    const results = applyEdits(validated.edits);
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(fs.readFileSync(a, 'utf8')).toBe('ONE\n');
    expect(fs.readFileSync(b, 'utf8')).toBe('two\n');
  });

  it('applies a whitespace-drifted block and reports the tier', () => {
    const abs = write('a.js', 'function f() {\n        const a = 1;\n        return a;\n}\n');
    const edits = parseEdits(
      'FILE: a.js\n<<<<<<< SEARCH\n    const a = 1;\n    return a;\n=======\n    const a = 2;\n    return a;\n>>>>>>> REPLACE'
    );
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(results[0].tier).toBe('whitespace');
    const out = fs.readFileSync(abs, 'utf8');
    expect(out).toContain('        const a = 2;'); // depth preserved
    expect(out).toContain('        return a;');
  });
});

describe('match policies (ALL / #N / REGEX)', () => {
  it('REPLACE ALL rewrites every occurrence', () => {
    const abs = write('a.js', 'LibreIDE up\nLibreIDE down\nLibreIDE all around\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nLibreIDE\n=======\nWebChat Libre\n>>>>>>> REPLACE ALL');
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(fs.readFileSync(abs, 'utf8')).toBe(
      'WebChat Libre up\nWebChat Libre down\nWebChat Libre all around\n'
    );
  });

  it('REPLACE #2 targets only the second occurrence', () => {
    const abs = write('a.js', 'x();\ny();\nx();\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nx();\n=======\nX();\n>>>>>>> REPLACE #2');
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(fs.readFileSync(abs, 'utf8')).toBe('x();\ny();\nX();\n');
  });

  it('REPLACE REGEX ALL uses the pattern with capture groups', () => {
    const abs = write('a.js', 'name = "a";\nname = "b";\n');
    const edits = parseEdits(
      'FILE: a.js\n<<<<<<< SEARCH\nname = "(\\w)"\n=======\nname = "$1$1"\n>>>>>>> REPLACE REGEX ALL'
    );
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(fs.readFileSync(abs, 'utf8')).toBe('name = "aa";\nname = "bb";\n');
  });

  it('without a policy a multi-match still errors', () => {
    write('a.js', 'x();\nx();\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nx();\n=======\nX();\n>>>>>>> REPLACE');
    const res = validateEdits(edits, [ws]);
    expect(res.ok).toBe(false);
    expect(res.edits[0].error).toMatch(/matches 2 times/);
  });

  it('reports an out-of-range #N', () => {
    write('a.js', 'x();\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nx();\n=======\nX();\n>>>>>>> REPLACE #9');
    const res = validateEdits(edits, [ws]);
    expect(res.ok).toBe(false);
    expect(res.edits[0].error).toMatch(/occurrence #9 not found/);
  });

  it('REPLACE ALL reconciles indentation across fuzzy hits', () => {
    const abs = write('a.js', 'if (x) {\n        a();\n}\n');
    const edits = parseEdits(
      'FILE: a.js\n<<<<<<< SEARCH\n    a();\n=======\n    b();\n>>>>>>> REPLACE ALL'
    );
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].ok).toBe(true);
    expect(fs.readFileSync(abs, 'utf8')).toBe('if (x) {\n        b();\n}\n');
  });

  it('shows every replacement site in the preview', () => {
    write('a.js', 'LibreIDE one\nLibreIDE two\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nLibreIDE\n=======\nX\n>>>>>>> REPLACE ALL');
    const preview = previewEdits(validateEdits(edits, [ws]).edits);
    expect(preview.ok).toBe(true);
    expect(preview.previews[0].diff).toContain('-LibreIDE one');
    expect(preview.previews[0].diff).toContain('-LibreIDE two');
    expect(preview.previews[0].diff).toContain('+X one');
  });
});

describe('previewEdits', () => {
  it('produces a diff without writing', () => {
    const abs = write('a.js', 'const a = 1;\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> REPLACE');
    const preview = previewEdits(validateEdits(edits, [ws]).edits);
    expect(preview.ok).toBe(true);
    expect(preview.valid).toBe(1);
    expect(preview.previews[0].diff).toContain('-const a = 1;');
    expect(preview.previews[0].diff).toContain('+const a = 2;');
    expect(fs.readFileSync(abs, 'utf8')).toBe('const a = 1;\n');
  });

  it('marks invalid blocks without aborting the batch', () => {
    write('a.js', 'one\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nabsent\n=======\nX\n>>>>>>> REPLACE');
    const preview = previewEdits(validateEdits(edits, [ws]).edits);
    expect(preview.ok).toBe(false);
    expect(preview.invalid).toBe(1);
    expect(preview.previews[0].error).toMatch(/not found/);
  });

  it('diffs a create as an all-added block', () => {
    const edits = parseEdits('FILE: n.js\n<<<<<<< SEARCH\n=======\nhello\n>>>>>>> REPLACE');
    const preview = previewEdits(validateEdits(edits, [ws]).edits);
    expect(preview.previews[0].diff).toContain('+hello');
  });

  it('embeds original/updated for a merge view', () => {
    write('a.js', 'const a = 1;\nconst b = 2;\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nconst a = 1;\n=======\nconst a = 9;\n>>>>>>> REPLACE');
    const preview = previewEdits(validateEdits(edits, [ws]).edits);
    expect(preview.previews[0].original).toBe('const a = 1;\nconst b = 2;\n');
    expect(preview.previews[0].updated).toBe('const a = 9;\nconst b = 2;\n');
    expect(preview.previews[0].mergeDisabled).toBeUndefined();
  });

  it('omits the merge payload and flags mergeDisabled for huge files', () => {
    const big = 'x'.repeat(300 * 1024) + '\nEND\n';
    write('big.js', big);
    const edits = parseEdits('FILE: big.js\n<<<<<<< SEARCH\nEND\n=======\nDONE\n>>>>>>> REPLACE');
    const preview = previewEdits(validateEdits(edits, [ws]).edits);
    expect(preview.previews[0].ok).toBe(true);
    expect(preview.previews[0].original).toBeUndefined();
    expect(preview.previews[0].mergeDisabled).toBe(true);
    expect(preview.previews[0].diff).toContain('-END');
  });
});

describe('backup location', () => {
  it('routes restore points into .libreide/backups when inside a workspace', () => {
    const abs = write('src/a.js', 'before\n');
    const edits = parseEdits('FILE: src/a.js\n<<<<<<< SEARCH\nbefore\n=======\nafter\n>>>>>>> REPLACE');
    const results = applyEdits(validateEdits(edits, [ws]).edits, [ws]);
    expect(results[0].ok).toBe(true);
    expect(results[0].bakPath).toBe(
      path.join(ws, '.libreide', 'backups', 'src', results[0].bakPath.split(path.sep).pop())
    );
    expect(results[0].bakPath).toContain(path.join('.libreide', 'backups'));
    expect(fs.readFileSync(results[0].bakPath, 'utf8')).toBe('before\n');
    // The source tree itself stays clean.
    expect(fs.readdirSync(path.join(ws, 'src')).some((f) => f.includes('.libreIDE-'))).toBe(false);
  });

  it('falls back to a colocated backup without a workspace list', () => {
    const abs = write('a.js', 'before\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\nbefore\n=======\nafter\n>>>>>>> REPLACE');
    const results = applyEdits(validateEdits(edits, [ws]).edits);
    expect(results[0].bakPath.startsWith(`${abs}.libreIDE-`)).toBe(true);
  });
});

describe('applyContentOverride', () => {
  it('writes the supplied document and keeps a backup', () => {
    const abs = write('a.js', 'one\n');
    const edits = parseEdits('FILE: a.js\n<<<<<<< SEARCH\none\n=======\ntwo\n>>>>>>> REPLACE');
    const validated = validateEdits(edits, [ws]).edits;
    const res = applyContentOverride(validated[0], 'manually edited\n', [ws]);
    expect(res.ok).toBe(true);
    expect(res.edited).toBe(true);
    expect(fs.readFileSync(abs, 'utf8')).toBe('manually edited\n');
    expect(fs.readFileSync(res.bakPath, 'utf8')).toBe('one\n');
  });

  it('refuses an invalid entry without touching disk', () => {
    const abs = write('a.js', 'one\n');
    const res = applyContentOverride({ file: 'a.js', absPath: abs, error: 'bad' }, 'x', [ws]);
    expect(res.ok).toBe(false);
    expect(fs.readFileSync(abs, 'utf8')).toBe('one\n');
  });
});
