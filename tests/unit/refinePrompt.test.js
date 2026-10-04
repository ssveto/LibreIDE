import { describe, it, expect } from 'vitest';

import {
  refineInstruction,
  normalizeInstruction,
  classifyTask,
  stripGreeting,
  buildNotes,
} from '../../main/refinePrompt.js';

describe('classifyTask', () => {
  it('classifies common task verbs', () => {
    expect(classifyTask('fix the login bug')).toBe('fix');
    expect(classifyTask('add a retry option')).toBe('add');
    expect(classifyTask('rename fooBar to baz')).toBe('rename');
    expect(classifyTask('remove the old helper')).toBe('delete');
    expect(classifyTask('refactor this function')).toBe('refactor');
    expect(classifyTask('add unit tests')).toBe('test');
    expect(classifyTask('update the README')).toBe('docs');
  });

  it('falls back to general when nothing matches', () => {
    expect(classifyTask('make it nicer')).toBe('general');
    expect(classifyTask('')).toBe('general');
  });

  it('uses word boundaries so substrings do not false-positive', () => {
    // "address" contains "add"; "prefix"/"suffix" contain "fix".
    expect(classifyTask('update the address field')).toBe('general');
    expect(classifyTask('rename the prefix variable')).toBe('rename');
    expect(classifyTask('the suffix is wrong')).toBe('fix');
  });

  it('applies a stable priority when multiple tasks match', () => {
    expect(classifyTask('delete and add tests')).toBe('delete');
  });
});

describe('stripGreeting', () => {
  it('removes stacked filler', () => {
    expect(stripGreeting('Please, can you fix it')).toBe('fix it');
    expect(stripGreeting('Hey! Could you add a test?')).toBe('add a test?');
    expect(stripGreeting('I need you to update this')).toBe('update this');
  });

  it('leaves non-greetings alone', () => {
    expect(stripGreeting('Fix the bug')).toBe('Fix the bug');
  });
});

describe('normalizeInstruction', () => {
  it('trims and collapses blank-line runs', () => {
    expect(normalizeInstruction('  fix   it  \n\n\n\nnow  ')).toBe('fix it\n\nnow');
  });

  it('preserves fenced code blocks byte-for-byte', () => {
    const input = 'fix this\n\n```js\nconst x = 1;   \n  indented();\n```\n';
    expect(normalizeInstruction(input)).toBe(
      'fix this\n\n```js\nconst x = 1;   \n  indented();\n```'
    );
  });

  it('leaves inline code spans intact', () => {
    expect(normalizeInstruction('call `a  b()` now')).toBe('call `a  b()` now');
  });
});

describe('refineInstruction', () => {
  it('classifies and injects a task guardrail', () => {
    const res = refineInstruction('Please fix the login bug');
    expect(res.bypassed).toBe(false);
    expect(res.task).toBe('fix');
    expect(res.instruction).toMatch(/^fix the login bug/);
    expect(res.instruction).toContain('Constraints:');
    expect(res.instruction).toMatch(/root cause/i);
    expect(res.directive).toMatch(/root cause/i);
  });

  it('bypasses raw: and ! instructions untouched', () => {
    const raw = refineInstruction('raw: fix it however you like');
    expect(raw.bypassed).toBe(true);
    expect(raw.task).toBe('raw');
    expect(raw.instruction).toBe('raw: fix it however you like');

    const bang = refineInstruction('!do not touch this');
    expect(bang.bypassed).toBe(true);
    expect(bang.instruction).toBe('!do not touch this');
  });

  it('returns empty instructions as a no-op', () => {
    const res = refineInstruction('   ');
    expect(res.bypassed).toBe(true);
    expect(res.task).toBe('raw');
    expect(res.notes).toEqual([]);
  });

  it('adds target anchors and an ambiguity note to notes', () => {
    const res = refineInstruction('fix it', { targets: ['src/a.js', 'src/b.js'] });
    expect(res.notes.some((n) => n.includes('src/a.js'))).toBe(true);
    expect(res.notes.some((n) => /ambiguous/i.test(n))).toBe(true);
  });

  it('dedupes targets and caps the displayed list', () => {
    const targets = Array.from({ length: 12 }, (_, i) => `f${i}.js`);
    const res = refineInstruction('fix it', { targets: [...targets, 'f0.js'] });
    const focus = res.notes.find((n) => n.startsWith('Focus only on:'));
    expect(focus).toContain('(+4 more)');
  });

  it('adds a snippets-specific note', () => {
    const res = refineInstruction('fix it', { mode: 'snippets' });
    expect(res.notes.some((n) => /provided declarations/i.test(n))).toBe(true);
  });
});

describe('buildNotes', () => {
  it('always includes the ambiguity guard, even with no targets', () => {
    const notes = buildNotes([], 'files');
    expect(notes.some((n) => /ambiguous/i.test(n))).toBe(true);
  });
});
