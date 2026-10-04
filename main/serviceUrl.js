'use strict';

// Maps a chat URL to its service id. Kept separate from main.js so the
// hostname matching (including the `file://` renderer case, which yields an
// empty hostname) can be unit-tested without launching Electron.

function getActiveService(url) {
  try {
    const host = new URL(url).hostname;
    if (host.includes('gemini.google.com')) return 'gemini';
    if (host.includes('deepseek.com')) return 'deepseek';
    if (host.endsWith('z.ai')) return 'glm';
    if (host.includes('kimi.com') || host.includes('moonshot.cn')) return 'kimi';
    if (host.endsWith('chatgpt.com') || host.endsWith('chat.openai.com')) return 'chatgpt';
    if (host.endsWith('claude.ai')) return 'claude';
    if (host.endsWith('qwen.ai')) return 'qwen';
    if (host.endsWith('mistral.ai')) return 'mistral';
    if (host.endsWith('minimax.io')) return 'minimax';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

module.exports = { getActiveService };
