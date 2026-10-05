'use strict';

// Pure helpers for the detachable code-editor window. Kept free of Electron so
// they can be unit-tested from plain Node (see tests/unit/editorWindow.test.js).
// The main process uses these to sanitize persisted window bounds and to
// validate the buffer state handed between the docked and detached editors.

const DEFAULT_WIDTH = 760;
const DEFAULT_HEIGHT = 800;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 320;

function positiveInt(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Sanitize persisted {x,y,width,height}. Returns null when there is nothing
// usable so the caller can fall back to Electron's default centering.
function clampEditorWindowBounds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const width = Math.max(MIN_WIDTH, positiveInt(raw.width) || DEFAULT_WIDTH);
  const height = Math.max(MIN_HEIGHT, positiveInt(raw.height) || DEFAULT_HEIGHT);
  const out = { width, height };
  const x = Math.round(Number(raw.x));
  const y = Math.round(Number(raw.y));
  if (Number.isFinite(x)) out.x = x;
  if (Number.isFinite(y)) out.y = y;
  return out;
}

function sanitizeCursor(raw) {
  return {
    line: positiveInt(raw && raw.line) || 1,
    col: positiveInt(raw && raw.col) || 1,
  };
}

function sanitizeScroll(raw) {
  const top = Math.round(Number(raw && raw.top));
  const left = Math.round(Number(raw && raw.left));
  return {
    top: Number.isFinite(top) && top > 0 ? top : 0,
    left: Number.isFinite(left) && left > 0 ? left : 0,
  };
}

// Normalize the {path, content, dirty, cursor, scroll} payload passed between
// the main renderer and the detached editor window.
function serializeEditorState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    path: typeof s.path === 'string' && s.path ? s.path : null,
    content: typeof s.content === 'string' ? s.content : '',
    dirty: s.dirty === true,
    cursor: sanitizeCursor(s.cursor),
    scroll: sanitizeScroll(s.scroll),
  };
}

module.exports = {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  MIN_WIDTH,
  MIN_HEIGHT,
  clampEditorWindowBounds,
  serializeEditorState,
};
