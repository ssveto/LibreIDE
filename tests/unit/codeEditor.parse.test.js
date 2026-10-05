import { describe, it, expect } from 'vitest';

import { parseEdits, countOccurrences } from '../../main/codeEditor.js';

// The SEARCH/REPLACE parser decides what gets written to the user's source.
// These cases pin down the block grammar and its known ambiguities.

function block(file, oldText, newText) {
  return `${file}\n<<<<<<< SEARCH\n${oldText}\n=======\n${newText}\n>>>>>>> REPLACE`;
}

describe('parseEdits', () => {
  it('parses a single bare block', () => {
    const edits = parseEdits(block('src/a.js', 'const a = 1;', 'const a = 2;'));
    expect(edits).toEqual([
      { file: 'src/a.js', oldText: 'const a = 1;', newText: 'const a = 2;', action: 'replace' },
    ]);
  });

  it('parses a fenced block with a language tag', () => {
    const edits = parseEdits('```js\nsrc/a.js\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE\n```');
    expect(edits).toHaveLength(1);
    expect(edits[0]).toEqual({ file: 'src/a.js', oldText: 'old', newText: 'new', action: 'replace' });
  });

  it('parses multiple blocks separated by prose', () => {
    const text = [
      'Here is the change:',
      block('src/a.js', 'one', 'ONE'),
      'And another:',
      block('src/b.js', 'two', 'TWO'),
    ].join('\n\n');
    const edits = parseEdits(text);
    expect(edits.map((e) => e.file)).toEqual(['src/a.js', 'src/b.js']);
  });

  it('parses CRLF blocks', () => {
    const text = 'src/a.js\r\n<<<<<<< SEARCH\r\nold\r\n=======\r\nnew\r\n>>>>>>> REPLACE';
    const edits = parseEdits(text);
    expect(edits).toHaveLength(1);
    expect(edits[0].oldText).toBe('old');
    expect(edits[0].newText).toBe('new');
  });

  it('allows trailing text after the REPLACE marker', () => {
    const text = 'src/a.js\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE (applied)';
    const edits = parseEdits(text);
    expect(edits).toHaveLength(1);
    // Unrecognized prose keeps the default unique-match policy (no `policy`).
    expect(edits[0].policy).toBeUndefined();
  });

  it('parses a REPLACE ALL match policy', () => {
    const text = 'FILE: a.js\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE ALL';
    const edits = parseEdits(text);
    expect(edits[0].policy).toMatchObject({ all: true, regex: false, index: 0 });
  });

  it('parses an indexed REPLACE #N policy', () => {
    const text = 'FILE: a.js\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE #3';
    expect(parseEdits(text)[0].policy).toMatchObject({ index: 3, all: false, regex: false });
  });

  it('parses a REGEX ALL policy with flags', () => {
    const text = 'FILE: a.js\n<<<<<<< SEARCH\n\\bfoo\\b\n=======\nbar\n>>>>>>> REPLACE REGEX i ALL';
    expect(parseEdits(text)[0].policy).toMatchObject({ regex: true, all: true, flags: 'i' });
  });

  it('parses a workspace-wide REPLACE ALL IN SOURCES block', () => {
    const text = [
      'ACTION: REPLACE ALL IN SOURCES',
      'INCLUDE: ui/*.html, main.js',
      '<<<<<<< SEARCH',
      '\\bLibreIDE\\b',
      '=======',
      'WebChat Libre',
      '>>>>>>> REPLACE REGEX ALL',
    ].join('\n');
    const edits = parseEdits(text);
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({
      action: 'replace-in-sources',
      include: ['ui/*.html', 'main.js'],
      oldText: '\\bLibreIDE\\b',
      newText: 'WebChat Libre',
    });
    expect(edits[0].policy).toMatchObject({ regex: true, all: true });
  });

  it('preserves multi-line SEARCH and REPLACE content', () => {
    const oldT = 'function f() {\n  return 1;\n}';
    const newT = 'function f() {\n  return 2;\n}';
    const edits = parseEdits(block('src/f.js', oldT, newT));
    expect(edits[0].oldText).toBe(oldT);
    expect(edits[0].newText).toBe(newT);
  });

  it('does not confuse backticks inside the replacement', () => {
    const edits = parseEdits(block('src/a.js', 'old', 'const s = `a`;'));
    expect(edits[0].newText).toBe('const s = `a`;');
  });

  it('returns an empty array when markers are missing', () => {
    expect(parseEdits('just some prose')).toEqual([]);
    expect(parseEdits('src/a.js\nconst a = 1;')).toEqual([]);
    expect(parseEdits('')).toEqual([]);
  });

  it('parses an empty SEARCH block (caller validates it later)', () => {
    const text = 'src/a.js\n<<<<<<< SEARCH\n=======\nnew\n>>>>>>> REPLACE';
    const edits = parseEdits(text);
    expect(edits).toHaveLength(1);
    expect(edits[0].oldText).toBe('');
  });

  it('is re-entrant (global regex lastIndex is reset between calls)', () => {
    const text = block('src/a.js', 'old', 'new');
    expect(parseEdits(text)).toHaveLength(1);
    expect(parseEdits(text)).toHaveLength(1);
  });

  it('parses a FILE: header instead of a bare path', () => {
    const text = 'FILE: src/a.js\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE';
    const edits = parseEdits(text);
    expect(edits).toHaveLength(1);
    expect(edits[0].file).toBe('src/a.js');
    expect(edits[0].action).toBe('replace');
  });

  it('ignores prose before, between, and after blocks', () => {
    const text = [
      'Here is my strategy. First I will change a, then b.',
      '',
      'FILE: a.js',
      '<<<<<<< SEARCH',
      'one',
      '=======',
      'ONE',
      '>>>>>>> REPLACE',
      '',
      'Now the second file:',
      'FILE: b.js',
      '<<<<<<< SEARCH',
      'two',
      '=======',
      'TWO',
      '>>>>>>> REPLACE',
      '',
      'That should do it.',
    ].join('\n');
    const edits = parseEdits(text);
    expect(edits.map((e) => e.file)).toEqual(['a.js', 'b.js']);
  });

  it('marks an empty SEARCH as a create action', () => {
    const text = 'FILE: n.js\n<<<<<<< SEARCH\n=======\nexport const x = 1;\n>>>>>>> REPLACE';
    const edits = parseEdits(text);
    expect(edits[0].action).toBe('create');
    expect(edits[0].oldText).toBe('');
  });

  it('marks an empty REPLACE as a delete-code action', () => {
    const text = 'FILE: a.js\n<<<<<<< SEARCH\nremoveMe();\n=======\n>>>>>>> REPLACE';
    const edits = parseEdits(text);
    expect(edits[0].action).toBe('delete-code');
    expect(edits[0].newText).toBe('');
  });

  it('parses a standalone ACTION: DELETE FILE line', () => {
    const edits = parseEdits('Some plan.\n\nACTION: DELETE FILE: lib/old.js\n');
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ file: 'lib/old.js', action: 'delete-file' });
  });

  it('parses a mix of blocks and delete-file actions', () => {
    const text = [
      'FILE: a.js',
      '<<<<<<< SEARCH',
      'old',
      '=======',
      'new',
      '>>>>>>> REPLACE',
      '',
      'ACTION: DELETE FILE: b.js',
    ].join('\n');
    const edits = parseEdits(text);
    expect(edits.map((e) => e.action)).toEqual(['replace', 'delete-file']);
  });
});

describe('countOccurrences', () => {
  it('counts non-overlapping occurrences', () => {
    expect(countOccurrences('aaaa', 'aa')).toBe(2);
    expect(countOccurrences('abcabc', 'abc')).toBe(2);
  });

  it('returns 0 for empty needles and empty haystacks', () => {
    expect(countOccurrences('abc', '')).toBe(0);
    expect(countOccurrences('', 'a')).toBe(0);
  });
});
