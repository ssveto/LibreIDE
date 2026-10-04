'use strict';

// Resolve a semantic-retrieval tunable.
//
// Precedence: environment variable > tuning.json > built-in default. This lets
// the bench sweep values via env without editing files, while the app ships the
// values that were measured to work well.

const fs = require('fs');
const path = require('path');

const TUNING_PATH = path.join(__dirname, 'tuning.json');

let cachedConfig = null;
function loadConfig() {
  if (cachedConfig) return cachedConfig;
  try {
    cachedConfig = JSON.parse(fs.readFileSync(TUNING_PATH, 'utf8'));
  } catch {
    cachedConfig = {};
  }
  // Drop the documentation key so it can never be mistaken for a value.
  if (cachedConfig && typeof cachedConfig === 'object') delete cachedConfig._comment;
  return cachedConfig;
}

// Number in [min, max]; returns fallback when invalid.
function tuningNumber(envName, configKey, fallback, { min = 0, max = 1 } = {}) {
  const envRaw = process.env[envName];
  if (envRaw != null && envRaw !== '') {
    const v = Number(envRaw);
    if (Number.isFinite(v) && v >= min && v <= max) return v;
  }
  const cfg = loadConfig();
  const v = Number(cfg[configKey]);
  if (Number.isFinite(v) && v >= min && v <= max) return v;
  return fallback;
}

module.exports = { tuningNumber, loadConfig, TUNING_PATH };
