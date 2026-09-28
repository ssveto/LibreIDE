import { describe, it, expect } from 'vitest';

import { DEFAULT_EDIT_PROMPT, buildEditPrompt } from '../../main/codeEditor.js';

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
