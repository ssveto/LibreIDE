'use strict';

// Maps a chat URL to its service id. Kept separate from main.js so the
// hostname matching (including the `file://` renderer case, which yields an
// empty hostname) can be unit-tested without launching Electron.

// Host matching is anchored at a label boundary so look-alike hosts
// (`notgemini.google.com.evil.io`) or suffix collisions (`enjoyz.ai`) can
// never be recognized as a service. This result decides service identity
// (credentials, partitions), so it must not be fuzzy.
const SERVICE_HOSTS = {
  gemini: /(^|\.)gemini\.google\.com$/,
  deepseek: /(^|\.)deepseek\.com$/,
  glm: /(^|\.)z\.ai$/,
  kimi: /(^|\.)kimi\.com$|(^|\.)moonshot\.cn$/,
  chatgpt: /(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$/,
  claude: /(^|\.)claude\.ai$/,
  qwen: /(^|\.)qwen\.ai$/,
  mistral: /(^|\.)mistral\.ai$/,
  minimax: /(^|\.)minimax\.io$/,
};

function getActiveService(url) {
  try {
    const host = new URL(url).hostname;
    for (const service of Object.keys(SERVICE_HOSTS)) {
      if (SERVICE_HOSTS[service].test(host)) return service;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

module.exports = { getActiveService, SERVICE_HOSTS };
