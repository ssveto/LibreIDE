'use strict';

// Coherent Chrome identity for the third-party chat views.
//
// Everything is derived from the Chromium build Electron actually ships. A
// hard-coded version would drift on every Electron upgrade and — worse — make
// the User-Agent and the Client Hints disagree with the engine's real
// capabilities, exactly the kind of self-contradiction bot detectors key on.
//
// Three layers must agree:
//   1. `navigator.userAgent`          -> app.userAgentFallback / webPreferences
//   2. HTTP `Sec-CH-UA*` headers      -> applyClientHintsToSession()
//   3. JS `navigator.userAgentData`   -> buildUserAgentDataScript()
//
// This module is intentionally dependency-free (only Node's `os`/`process`) so
// both the main process and the chat preload can require it.

const os = require('os');

// --- Chromium version -------------------------------------------------------

function chromeFullVersion() {
  return process.versions.chrome || '0.0.0.0';
}

function chromeMajor() {
  return chromeFullVersion().split('.')[0] || '0';
}

// Chromium's GREASE brand. Real browsers inject one so servers cannot assume
// the brand list has a fixed shape; a spoof without it stands out.
const GREASE_BRAND = 'Not A;Brand';
const GREASE_VERSION = '99';
const GREASE_FULL_VERSION = '99.0.0.0';

function brandList() {
  const major = chromeMajor();
  return [
    { brand: GREASE_BRAND, version: GREASE_VERSION },
    { brand: 'Chromium', version: major },
    { brand: 'Google Chrome', version: major },
  ];
}

function fullVersionList() {
  const full = chromeFullVersion();
  return [
    { brand: GREASE_BRAND, version: GREASE_FULL_VERSION },
    { brand: 'Chromium', version: full },
    { brand: 'Google Chrome', version: full },
  ];
}

function headerValueBrands(list) {
  return list.map((b) => `"${b.brand}";v="${b.version}"`).join(', ');
}

// --- Platform ---------------------------------------------------------------

function platformProfile() {
  const arch = process.arch === 'arm64' ? 'arm' : 'x86';
  switch (process.platform) {
    case 'darwin':
      return {
        uaPlatform: 'Macintosh; Intel Mac OS X 10_15_7',
        chPlatform: 'macOS',
        platformVersion: (os.release() || '').split('.').slice(0, 2).join('.') || '14.0.0',
        architecture: arch,
        bitness: '64',
      };
    case 'win32':
      return {
        uaPlatform: 'Windows NT 10.0; Win64; x64',
        chPlatform: 'Windows',
        platformVersion: '10.0.0',
        architecture: arch,
        bitness: '64',
      };
    default:
      return {
        uaPlatform: 'X11; Linux x86_64',
        chPlatform: 'Linux',
        platformVersion: (os.release() || '').split('-')[0] || '0.0.0',
        architecture: arch,
        bitness: '64',
      };
  }
}

// --- Public API -------------------------------------------------------------

function buildUserAgent() {
  const { uaPlatform } = platformProfile();
  return (
    `Mozilla/5.0 (${uaPlatform}) AppleWebKit/537.36 (KHTML, like Gecko) ` +
    `Chrome/${chromeFullVersion()} Safari/537.36`
  );
}

function buildClientHints() {
  const { chPlatform } = platformProfile();
  return {
    'sec-ch-ua': headerValueBrands(brandList()),
    'sec-ch-ua-full-version-list': headerValueBrands(fullVersionList()),
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': `"${chPlatform}"`,
  };
}

// Main-world script that repairs `navigator.userAgentData` to match the wire
// hints. Injected through the preload before any page script runs, so the two
// layers cannot be played off against each other.
function buildUserAgentDataScript() {
  const { chPlatform, platformVersion, architecture, bitness } = platformProfile();
  const data = {
    brands: brandList(),
    mobile: false,
    platform: chPlatform,
    fullVersionList: fullVersionList(),
    fullVersion: chromeFullVersion(),
    platformVersion,
    architecture,
    bitness,
  };
  return `(() => {
    const DATA = ${JSON.stringify(data)};
    try {
      const uaData = {
        brands: DATA.brands,
        mobile: DATA.mobile,
        platform: DATA.platform,
        toJSON() {
          return { brands: this.brands, mobile: this.mobile, platform: this.platform };
        },
        getHighEntropyValues(hints) {
          const out = { brands: DATA.brands, mobile: DATA.mobile, platform: DATA.platform };
          const h = Array.isArray(hints) ? hints : [];
          if (h.indexOf('architecture') !== -1) out.architecture = DATA.architecture;
          if (h.indexOf('bitness') !== -1) out.bitness = DATA.bitness;
          if (h.indexOf('fullVersionList') !== -1) out.fullVersionList = DATA.fullVersionList;
          if (h.indexOf('fullVersion') !== -1) out.fullVersion = DATA.fullVersion;
          if (h.indexOf('model') !== -1) out.model = '';
          if (h.indexOf('platformVersion') !== -1) out.platformVersion = DATA.platformVersion;
          if (h.indexOf('uaFullVersion') !== -1) out.uaFullVersion = DATA.fullVersion;
          return Promise.resolve(out);
        },
      };
      Object.defineProperty(Navigator.prototype, 'userAgentData', {
        configurable: true,
        enumerable: false,
        get() { return uaData; },
      });
    } catch (err) {}
  })();`;
}

function setHeader(headers, name, value) {
  const existing = Object.keys(headers).find((k) => k.toLowerCase() === name);
  headers[existing || name] = value;
}

// Rewrite the outgoing Client Hints on a session. Chromium sends these by
// default; we overwrite them so they name the same Chrome/Chromium build as the
// UA string instead of leaking Electron-specific values.
function applyClientHintsToSession(ses) {
  if (!ses || !ses.webRequest || typeof ses.webRequest.onBeforeSendHeaders !== 'function') {
    return;
  }
  const hints = buildClientHints();
  try {
    ses.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, callback) => {
      const requestHeaders = { ...details.requestHeaders };
      for (const [name, value] of Object.entries(hints)) setHeader(requestHeaders, name, value);
      callback({ requestHeaders });
    });
  } catch (err) {
    // A session can only carry one onBeforeSendHeaders listener; a re-created
    // view simply replaces the previous one. Never let this break view setup.
  }
}

module.exports = {
  buildUserAgent,
  buildClientHints,
  buildUserAgentDataScript,
  applyClientHintsToSession,
  _internal: { brandList, fullVersionList, platformProfile, chromeMajor, chromeFullVersion },
};
