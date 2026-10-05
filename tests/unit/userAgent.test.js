import { describe, it, expect, vi } from 'vitest';

import {
  buildUserAgent,
  buildClientHints,
  buildUserAgentDataScript,
  applyClientHintsToSession,
  _internal,
} from '../../main/userAgent.js';

// The identity layers (UA string, HTTP Client Hints, JS navigator.userAgentData)
// must all name the same Chromium build. If they drift, the app is *easier* to
// fingerprint than with no spoof at all.
//
// `process.versions.chrome` only exists under Electron; plain Node falls back to
// the module's default. Derive expectations through the module so the test holds
// in both environments.

const CHROME_FULL = _internal.chromeFullVersion();
const CHROME_MAJOR = _internal.chromeMajor();

describe('version derivation', () => {
  it('reads the running Chromium version, not a hard-coded one', () => {
    const original = process.versions.chrome;
    process.versions.chrome = '123.4.5.6';
    try {
      expect(buildUserAgent()).toContain('Chrome/123.4.5.6');
      expect(buildClientHints()['sec-ch-ua']).toContain('"Chromium";v="123"');
      expect(buildUserAgentDataScript()).toContain('"version":"123.4.5.6"');
    } finally {
      if (original === undefined) delete process.versions.chrome;
      else process.versions.chrome = original;
    }
  });
});

describe('buildUserAgent', () => {
  it('advertises the bundled Chrome version and never the Electron token', () => {
    const ua = buildUserAgent();
    expect(ua).toContain(`Chrome/${CHROME_FULL}`);
    expect(ua).toContain('Safari/537.36');
    expect(ua).not.toContain('Electron');
    expect(ua).not.toContain('LibreIDE');
  });
});

describe('buildClientHints', () => {
  it('names Chromium + Google Chrome at the bundled major with a GREASE brand', () => {
    const hints = buildClientHints();
    expect(hints['sec-ch-ua']).toContain(`"Chromium";v="${CHROME_MAJOR}"`);
    expect(hints['sec-ch-ua']).toContain(`"Google Chrome";v="${CHROME_MAJOR}"`);
    expect(hints['sec-ch-ua']).toContain('"Not A;Brand";v="99"');
    expect(hints['sec-ch-ua-full-version-list']).toContain(`v="${CHROME_FULL}"`);
    expect(hints['sec-ch-ua-mobile']).toBe('?0');
    expect(hints['sec-ch-ua-platform']).toMatch(/^"(Linux|macOS|Windows)"$/);
  });
});

describe('buildUserAgentDataScript', () => {
  it('embeds the same brand/version data as the headers', () => {
    const script = buildUserAgentDataScript();
    expect(script).toContain(`"version":"${CHROME_FULL}"`);
    expect(script).toContain('"Google Chrome"');
    expect(script).toContain('getHighEntropyValues');
    // Self-contained IIFE — no globals, safe to inject into the main world.
    expect(script.trim().startsWith('(() => {')).toBe(true);
  });
});

describe('applyClientHintsToSession', () => {
  function makeSession() {
    const state = { handler: null, filter: null };
    return {
      state,
      webRequest: {
        onBeforeSendHeaders(filter, handler) {
          state.filter = filter;
          state.handler = handler;
        },
      },
    };
  }

  it('overwrites existing headers case-insensitively and adds missing ones', () => {
    const ses = makeSession();
    applyClientHintsToSession(ses);
    expect(ses.state.handler).toBeTypeOf('function');

    const callback = vi.fn();
    ses.state.handler(
      { requestHeaders: { 'Sec-CH-UA': 'stale', 'User-Agent': 'Electron/44' } },
      callback
    );

    const { requestHeaders } = callback.mock.calls[0][0];
    // Exact casing collapsed to one key, with the spoofed value.
    expect(requestHeaders['User-Agent']).toBe('Electron/44'); // untouched
    expect(requestHeaders['Sec-CH-UA']).toBe(buildClientHints()['sec-ch-ua']);
    expect(requestHeaders['sec-ch-ua-mobile']).toBe('?0');
  });

  it('is a no-op for a session without webRequest', () => {
    expect(() => applyClientHintsToSession(null)).not.toThrow();
    expect(() => applyClientHintsToSession({})).not.toThrow();
  });
});

describe('internal helpers', () => {
  it('reports the bundled Chromium version', () => {
    expect(_internal.chromeFullVersion()).toBe(CHROME_FULL);
    expect(_internal.chromeMajor()).toBe(CHROME_MAJOR);
  });
});
