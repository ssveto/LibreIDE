import { describe, it, expect } from 'vitest';

import { submitShortcut, SUBMIT_SHORTCUT } from '../../main/submit.js';

// Auto-submit presses Enter by default; a service that differs declares a chord
// here. These tests pin the shape so main.js can rely on `null` == default.
describe('submitShortcut', () => {
  it('returns null for services without an override (caller uses Return)', () => {
    expect(submitShortcut('deepseek')).toBeNull();
    expect(submitShortcut('gemini')).toBeNull();
    expect(submitShortcut('unknown-service')).toBeNull();
  });

  it('exposes the override table for extension', () => {
    expect(SUBMIT_SHORTCUT).toBeTypeOf('object');
  });
});
