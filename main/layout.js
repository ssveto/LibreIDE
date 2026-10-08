'use strict';

// Side-panel width math, shared by the main process (native view reservation)
// and exercised directly by tests/unit/layout.test.js. `width` is the window's
// content width in CSS pixels.

const SIDE_PANEL_MIN = 280;
const SIDE_PANEL_MAX = 480;              // absolute floor for small windows
const SIDE_PANEL_MAX_FRACTION = 0.5;     // never more than half the window

function sidePanelMaxFor(width) {
  const w = Number.isFinite(width) ? width : 0;
  return Math.max(SIDE_PANEL_MAX, Math.round(w * SIDE_PANEL_MAX_FRACTION));
}

function clampSidePanelWidth(px, width) {
  const n = Number(px);
  if (!Number.isFinite(n)) return SIDE_PANEL_MIN;
  return Math.min(Math.max(Math.round(n), SIDE_PANEL_MIN), sidePanelMaxFor(width));
}

// A user-dragged width persists; otherwise reserve 20% of the window.
function sidePanelWidthFor(storedWidth, width) {
  const stored = Number(storedWidth);
  if (Number.isFinite(stored) && stored > 0) return clampSidePanelWidth(stored, width);
  return clampSidePanelWidth(width * 0.2, width);
}

// The terminal is a native overlay view: it spans the chat area at a
// user-resizable height, with an opaque status bar above the terminal. When
// closed the view is detached entirely (there is no floating pill). These
// constants/size helpers are shared by the main process and
// tests/unit/layout.test.js.
const TERMINAL_BAR_HEIGHT = 40;   // status bar above the terminal grid
const TERMINAL_MIN = 120;
const TERMINAL_MAX_FRACTION = 0.7; // never more than 70% of the window height

function terminalMaxFor(height) {
  const h = Number.isFinite(height) ? height : 0;
  return Math.max(TERMINAL_MIN, Math.round(h * TERMINAL_MAX_FRACTION));
}

function clampTerminalHeight(px, height) {
  const n = Number(px);
  if (!Number.isFinite(n)) return TERMINAL_MIN;
  return Math.min(Math.max(Math.round(n), TERMINAL_MIN), terminalMaxFor(height));
}

// A user-dragged height persists; otherwise reserve 40% of the window.
function terminalHeightFor(storedHeight, height) {
  const stored = Number(storedHeight);
  if (Number.isFinite(stored) && stored > 0) return clampTerminalHeight(stored, height);
  const h = Number.isFinite(height) ? height : 860;
  return clampTerminalHeight(h * 0.4, height);
}

module.exports = {
  SIDE_PANEL_MIN,
  SIDE_PANEL_MAX,
  SIDE_PANEL_MAX_FRACTION,
  sidePanelMaxFor,
  clampSidePanelWidth,
  sidePanelWidthFor,
  TERMINAL_BAR_HEIGHT,
  TERMINAL_MIN,
  TERMINAL_MAX_FRACTION,
  terminalMaxFor,
  clampTerminalHeight,
  terminalHeightFor,
};
