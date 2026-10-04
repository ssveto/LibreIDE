import { describe, it, expect } from 'vitest';

import { DEFAULT_EDIT_PROMPT, buildEditPrompt, buildEditPromptFromPack, buildEditReminder } from '../../main/codeEditor.js';

describe('DEFAULT_EDIT_PROMPT', () => {
  it('is a non-empty string that asks for SEARCH/REPLACE output', () => {
    expect(typeof DEFAULT_EDIT_PROMPT).toBe('string');
    expect(DEFAULT_EDIT_PROMPT.trim().length).toBeGreaterThan(0);
    expect(DEFAULT_EDIT_PROMPT).toMatch(/SEARCH\/REPLACE/);
  });
});

describe('buildEditPrompt', () => {
  it('includes the instruction and each file body', () => {
    const prompt = buildEditPrompt('rename foo', [
      { relPath: 'src/a.js', content: 'const foo = 1;' },
    ]);
    expect(prompt).toContain('rename foo');
    expect(prompt).toContain('src/a.js');
    expect(prompt).toContain('const foo = 1;');
  });

  it('notes the fromPlan mode when requested', () => {
    const prompt = buildEditPrompt('do it', [], { fromPlan: true });
    expect(prompt).toMatch(/Apply the plan/);
  });
});

describe('buildEditPromptFromPack', () => {
  it('includes the instruction and packed declarations with ranges', () => {
    const prompt = buildEditPromptFromPack('rename foo', [
      {
        relPath: 'src/a.js',
        startLine: 3,
        endLine: 5,
        imports: "import x from 'x';",
        body: 'function foo() {\n}',
      },
    ]);
    expect(prompt).toContain('rename foo');
    expect(prompt).toContain('=== File: src/a.js (L3-L5) ===');
    expect(prompt).toContain("import x from 'x';");
    expect(prompt).toContain('function foo() {');
    expect(prompt).toMatch(/SEARCH/);
  });

  it('uses the default instruction when none is supplied', () => {
    const prompt = buildEditPromptFromPack('', []);
    expect(prompt).toMatch(/Apply the plan/);
  });
});

describe('buildEditReminder', () => {
  it('always restates the SEARCH/REPLACE output contract', () => {
    const reminder = buildEditReminder();
    expect(reminder).toMatch(/REMINDER/);
    expect(reminder).toMatch(/SEARCH \/ ======= \/ >>>>>>> REPLACE/);
  });

  it('lists refinement notes as bullets', () => {
    const reminder = buildEditReminder(['Focus only on: a.js.', 'State assumptions.']);
    expect(reminder).toContain('- Focus only on: a.js.');
    expect(reminder).toContain('- State assumptions.');
  });
});

describe('buildEditPrompt reminder option', () => {
  it('appends the reminder at the very end when notes are supplied', () => {
    const prompt = buildEditPrompt('fix it', [
      { relPath: 'a.js', content: 'const a = 1;' },
    ], { reminder: ['Focus only on: a.js.'] });
    expect(prompt).toContain('REMINDER');
    expect(prompt.trimEnd().endsWith('matching the file exactly.')).toBe(true);
  });

  it('omits the reminder when no notes are supplied', () => {
    const prompt = buildEditPrompt('fix it', [{ relPath: 'a.js', content: 'x' }]);
    expect(prompt).not.toContain('REMINDER');
  });

  it('appends the reminder to pack prompts too', () => {
    const prompt = buildEditPromptFromPack('fix it', [{
      relPath: 'a.js', startLine: 1, endLine: 1, body: 'x',
    }], { reminder: ['Focus only on: a.js.'] });
    expect(prompt).toContain('REMINDER');
  });
});
