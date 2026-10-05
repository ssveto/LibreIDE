import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { tuningNumber, loadConfig, TUNING_PATH } from '../../../main/embed/tuning.js';

// Keep a copy of the real env keys so we can restore them.
const ENV_KEYS = ['LIBREIDE_SEMANTIC_MIN', 'LIBREIDE_SEMANTIC_MARGIN', 'LIBREIDE_LEXICAL_WEIGHT', 'LIBREIDE_SEMANTIC_BOOST'];

let saved;
beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('tuning: loadConfig', () => {
  it('reads the shipped tuning.json', () => {
    const cfg = loadConfig();
    expect(cfg._comment).toBeUndefined(); // documentation key is stripped
    expect(typeof cfg.minSemanticScore).toBe('number');
    expect(typeof cfg.semanticRelMargin).toBe('number');
    expect(typeof cfg.lexicalWeight).toBe('number');
    expect(typeof cfg.semanticWeight).toBe('number');
    expect(typeof cfg.rerankAlpha).toBe('number');
  });

  it('points at a file that ships inside main/embed', () => {
    expect(TUNING_PATH.endsWith('main/embed/tuning.json')).toBe(true);
  });
});

describe('tuning: tuningNumber precedence', () => {
  it('falls back to the built-in default when neither env nor config applies', () => {
    // Use a key/config-name pair that is absent from the config.
    expect(tuningNumber('LIBREIDE_NOPE_XYZ', 'nopeKey', 0.42)).toBe(0.42);
  });

  it('prefers the config value over the default', () => {
    // lexicalWeight lives in the config as 0.7.
    expect(tuningNumber('LIBREIDE_LEXICAL_WEIGHT', 'lexicalWeight', 0.99)).toBe(
      loadConfig().lexicalWeight
    );
  });

  it('lets an env var override the config', () => {
    process.env.LIBREIDE_LEXICAL_WEIGHT = '0.55';
    expect(tuningNumber('LIBREIDE_LEXICAL_WEIGHT', 'lexicalWeight', 0.99)).toBe(0.55);
  });

  it('ignores an invalid env value and uses the config', () => {
    process.env.LIBREIDE_SEMANTIC_MIN = 'not-a-number';
    expect(tuningNumber('LIBREIDE_SEMANTIC_MIN', 'minSemanticScore', 0.1)).toBe(
      loadConfig().minSemanticScore
    );
  });

  it('rejects out-of-range env and config values against the range', () => {
    process.env.LIBREIDE_SEMANTIC_MIN = '5'; // > max 1
    // minSemanticScore is in [0,1] by default; 5 is rejected -> config value.
    expect(tuningNumber('LIBREIDE_SEMANTIC_MIN', 'minSemanticScore', 0.1)).toBe(
      loadConfig().minSemanticScore
    );
    // With no config key, the default wins.
    expect(tuningNumber('LIBREIDE_NOPE_2', 'nopeKey', 0.3)).toBe(0.3);
  });

  it('honours a custom range (e.g. the semantic boost > 1)', () => {
    process.env.LIBREIDE_SEMANTIC_BOOST = '2.5';
    expect(tuningNumber('LIBREIDE_SEMANTIC_BOOST', 'maxSemanticBoost', 1.35, { min: 1, max: 5 })).toBe(2.5);
    process.env.LIBREIDE_SEMANTIC_BOOST = '0.5'; // below min: rejected
    expect(tuningNumber('LIBREIDE_SEMANTIC_BOOST', 'maxSemanticBoost', 1.35, { min: 1, max: 5 })).toBe(1.35);
  });

  it('treats an empty-string env var as unset', () => {
    process.env.LIBREIDE_LEXICAL_WEIGHT = '';
    expect(tuningNumber('LIBREIDE_LEXICAL_WEIGHT', 'lexicalWeight', 0.99)).toBe(
      loadConfig().lexicalWeight
    );
  });
});
