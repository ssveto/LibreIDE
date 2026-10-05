import { describe, it, expect } from 'vitest';

import {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  MIN_WIDTH,
  MIN_HEIGHT,
  clampEditorWindowBounds,
  serializeEditorState,
} from '../../main/editorWindow.js';

// The detached editor window hands its buffer through main.js; these helpers
// sanitize both the persisted window bounds and the handoff payload.

describe('clampEditorWindowBounds', () => {
  it('returns null for missing/invalid input', () => {
    expect(clampEditorWindowBounds(null)).toBeNull();
    expect(clampEditorWindowBounds(undefined)).toBeNull();
    expect(clampEditorWindowBounds('nope')).toBeNull();
  });

  it('fills default size when width/height are absent', () => {
    expect(clampEditorWindowBounds({})).toEqual({
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
    });
  });

  it('enforces the minimum size', () => {
    const b = clampEditorWindowBounds({ width: 10, height: 10, x: 0, y: 0 });
    expect(b.width).toBe(MIN_WIDTH);
    expect(b.height).toBe(MIN_HEIGHT);
  });

  it('keeps a finite position', () => {
    expect(clampEditorWindowBounds({ x: 40, y: 60, width: 800, height: 700 })).toEqual({
      x: 40,
      y: 60,
      width: 800,
      height: 700,
    });
  });

  it('drops a non-finite position', () => {
    const b = clampEditorWindowBounds({ x: NaN, y: Infinity, width: 800, height: 700 });
    expect(b).not.toHaveProperty('x');
    expect(b).not.toHaveProperty('y');
  });
});

describe('serializeEditorState', () => {
  it('normalizes an empty payload', () => {
    expect(serializeEditorState()).toEqual({
      path: null,
      content: '',
      dirty: false,
      cursor: { line: 1, col: 1 },
      scroll: { top: 0, left: 0 },
    });
  });

  it('preserves a full payload', () => {
    expect(
      serializeEditorState({
        path: '/ws/a.js',
        content: 'x',
        dirty: true,
        cursor: { line: 4, col: 2 },
        scroll: { top: 120, left: 0 },
      })
    ).toEqual({
      path: '/ws/a.js',
      content: 'x',
      dirty: true,
      cursor: { line: 4, col: 2 },
      scroll: { top: 120, left: 0 },
    });
  });

  it('coerces bad field types to safe defaults', () => {
    const s = serializeEditorState({
      path: 42,
      content: null,
      dirty: 'yes',
      cursor: { line: -3, col: 0 },
      scroll: { top: -10, left: 'x' },
    });
    expect(s.path).toBeNull();
    expect(s.content).toBe('');
    expect(s.dirty).toBe(false);
    expect(s.cursor).toEqual({ line: 1, col: 1 });
    expect(s.scroll).toEqual({ top: 0, left: 0 });
  });
});
