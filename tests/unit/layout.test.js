import { describe, it, expect } from 'vitest';

import {
  SIDE_PANEL_MIN,
  SIDE_PANEL_MAX,
  SIDE_PANEL_MAX_FRACTION,
  sidePanelMaxFor,
  clampSidePanelWidth,
  sidePanelWidthFor,
  TERMINAL_MIN,
  TERMINAL_MAX_FRACTION,
  terminalMaxFor,
  clampTerminalHeight,
  terminalHeightFor,
} from '../../main/layout.js';

// The native chat view is sized against the reserved side-panel strip. If this
// math drifts from ui/renderer.js the panel and the view overlap or leave a gap.

describe('sidePanelMaxFor', () => {
  it('has a 480px absolute floor for small windows', () => {
    expect(SIDE_PANEL_MAX).toBe(480);
    expect(sidePanelMaxFor(800)).toBe(480);
  });

  it('allows half the window once it exceeds the floor', () => {
    expect(sidePanelMaxFor(2000)).toBe(1000);
    expect(SIDE_PANEL_MAX_FRACTION).toBe(0.5);
  });

  it('treats non-finite width as zero', () => {
    expect(sidePanelMaxFor(undefined)).toBe(480);
    expect(sidePanelMaxFor(NaN)).toBe(480);
  });
});

describe('clampSidePanelWidth', () => {
  it('clamps below the minimum', () => {
    expect(clampSidePanelWidth(10, 1280)).toBe(SIDE_PANEL_MIN);
    expect(clampSidePanelWidth(-5, 1280)).toBe(SIDE_PANEL_MIN);
  });

  it('clamps above the maximum', () => {
    expect(clampSidePanelWidth(9999, 1280)).toBe(640);
  });

  it('rounds fractional widths', () => {
    expect(clampSidePanelWidth(320.6, 1280)).toBe(321);
  });

  it('falls back to the minimum for non-numeric input', () => {
    expect(clampSidePanelWidth('abc', 1280)).toBe(SIDE_PANEL_MIN);
    expect(clampSidePanelWidth(null, 1280)).toBe(SIDE_PANEL_MIN);
    expect(clampSidePanelWidth(undefined, 1280)).toBe(SIDE_PANEL_MIN);
  });
});

describe('sidePanelWidthFor', () => {
  it('defaults to 20% of the window when nothing is persisted', () => {
    expect(sidePanelWidthFor(null, 1280)).toBe(280); // clamp(256) -> min
    expect(sidePanelWidthFor(undefined, 2000)).toBe(400);
  });

  it('honors a persisted width within range', () => {
    expect(sidePanelWidthFor(360, 2000)).toBe(360);
  });

  it('clamps a persisted width that is out of range', () => {
    expect(sidePanelWidthFor(10000, 2000)).toBe(1000);
    expect(sidePanelWidthFor(1, 2000)).toBe(SIDE_PANEL_MIN);
  });

  it('ignores zero/negative persisted values', () => {
    expect(sidePanelWidthFor(0, 2000)).toBe(400);
    expect(sidePanelWidthFor(-50, 2000)).toBe(400);
  });
});

// Terminal panel height math (native overlay view at the bottom of the window).
describe('terminalMaxFor', () => {
  it('has a 120px absolute floor for small windows', () => {
    expect(TERMINAL_MIN).toBe(120);
    expect(terminalMaxFor(100)).toBe(120);
  });

  it('allows 70% of the window once it exceeds the floor', () => {
    expect(terminalMaxFor(1000)).toBe(700);
    expect(TERMINAL_MAX_FRACTION).toBe(0.7);
  });

  it('treats non-finite height as zero', () => {
    expect(terminalMaxFor(undefined)).toBe(TERMINAL_MIN);
    expect(terminalMaxFor(NaN)).toBe(TERMINAL_MIN);
  });
});

describe('clampTerminalHeight', () => {
  it('clamps below the minimum', () => {
    expect(clampTerminalHeight(10, 860)).toBe(TERMINAL_MIN);
    expect(clampTerminalHeight(-5, 860)).toBe(TERMINAL_MIN);
  });

  it('clamps above the maximum', () => {
    expect(clampTerminalHeight(9999, 1000)).toBe(700);
  });

  it('rounds fractional heights', () => {
    expect(clampTerminalHeight(240.6, 860)).toBe(241);
  });

  it('falls back to the minimum for non-numeric input', () => {
    expect(clampTerminalHeight('abc', 860)).toBe(TERMINAL_MIN);
    expect(clampTerminalHeight(null, 860)).toBe(TERMINAL_MIN);
    expect(clampTerminalHeight(undefined, 860)).toBe(TERMINAL_MIN);
  });
});

describe('terminalHeightFor', () => {
  it('defaults to 40% of the window when nothing is persisted', () => {
    expect(terminalHeightFor(null, 1000)).toBe(400);
    expect(terminalHeightFor(undefined, 2000)).toBe(800); // 40%, under the 70% cap
  });

  it('honors a persisted height within range', () => {
    expect(terminalHeightFor(300, 2000)).toBe(300);
  });

  it('clamps a persisted height that is out of range', () => {
    expect(terminalHeightFor(10000, 1000)).toBe(700);
    expect(terminalHeightFor(1, 1000)).toBe(TERMINAL_MIN);
  });

  it('ignores zero/negative persisted values', () => {
    expect(terminalHeightFor(0, 1000)).toBe(400);
    expect(terminalHeightFor(-50, 1000)).toBe(400);
  });
});
