'use strict';

// Recent-conversation tracking for the quick bar. Kept free of Electron so the
// URL matching, de-duplication and labelling can be unit-tested with plain Node.

const SERVICE_LABELS = {
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  glm: 'GLM',
  kimi: 'Kimi',
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  qwen: 'Qwen',
  mistral: 'Mistral',
  minimax: 'MiniMax',
};

// Each entry identifies a *conversation* URL (not the new-chat landing page).
// `path` must contain exactly one capture group: the conversation id.
const CONVERSATION_MATCHERS = {
  deepseek: { host: /(^|\.)chat\.deepseek\.com$/, path: /^\/a\/chat\/s\/([^/?#]+)/ },
  gemini: { host: /(^|\.)gemini\.google\.com$/, path: /^\/app\/([^/?#]+)/ },
  glm: { host: /(^|\.)chat\.z\.ai$/, path: /^\/c\/([^/?#]+)/ },
  kimi: { host: /(^|\.)(kimi\.com|moonshot\.cn)$/, path: /^\/chat\/([^/?#]+)/ },
  claude: { host: /(^|\.)claude\.ai$/, path: /^\/chat\/([^/?#]+)/ },
  chatgpt: {
    host: /(^|\.)(chatgpt\.com|chat\.openai\.com)$/,
    path: /^\/c\/([^/?#]+)/,
  },
  qwen: {
    host: /(^|\.)qwen\.ai$/,
    // `/c/<id>`; the transient `/c/new-chat` composer is not a conversation.
    path: /^\/c\/(?!new-chat$)([^/?#]+)/,
  },
  mistral: { host: /(^|\.)mistral\.ai$/, path: /^\/chat\/([^/?#]+)/ },
  minimax: {
    host: /(^|\.)minimax\.io$/,
    path: /^\/(?:chat|conversation|task|c)\/([^/?#]+)/,
  },
};

const NEW_CHAT_URLS = {
  deepseek: 'https://chat.deepseek.com/',
  gemini: 'https://gemini.google.com/app',
  glm: 'https://chat.z.ai/',
  kimi: 'https://www.kimi.com/',
  claude: 'https://claude.ai/new',
  chatgpt: 'https://chatgpt.com/',
  qwen: 'https://chat.qwen.ai/',
  mistral: 'https://chat.mistral.ai/',
  minimax: 'https://agent.minimax.io/',
};

// Services whose "new chat" only works through an in-page keyboard shortcut
// (URL navigation would just reopen the last conversation).
const NEW_CHAT_SHORTCUT = {
  gemini: { keyCode: 'O', modifiers: ['control', 'shift'] },
};

function matchConversation(service, url) {
  const matcher = CONVERSATION_MATCHERS[service];
  if (!matcher || typeof url !== 'string') return null;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (!matcher.host.test(parsed.hostname)) return null;

  const hit = matcher.path.exec(parsed.pathname);
  if (!hit) return null;

  // Conversation ids are arbitrary site strings and may contain malformed
  // percent-escapes; decoding must never throw into the navigation listener.
  let id = hit[1];
  try {
    id = decodeURIComponent(id);
  } catch {
    id = hit[1];
  }
  return { id, url };
}

// Prepend `entry` (newest first), de-duplicated by URL, capped at `cap`.
function upsertRecent(list, entry, cap = 10) {
  const arr = Array.isArray(list) ? list : [];
  const rest = arr.filter((e) => e && e.url !== entry.url);
  return [entry, ...rest].slice(0, cap);
}

// Merge a refreshed title into the existing entry for the same conversation id.
function updateTitle(list, id, title) {
  if (!Array.isArray(list)) return [];
  let changed = false;
  const next = list.map((e) => {
    if (e && e.id === id && e.title !== title) {
      changed = true;
      return { ...e, title };
    }
    return e;
  });
  return changed ? next : list;
}

function labelFor(service, entry) {
  const fallback = SERVICE_LABELS[service] || service;
  const title = entry && typeof entry.title === 'string' ? entry.title.trim() : '';
  if (title) return title;
  const id = entry && entry.id ? String(entry.id) : '';
  return id ? `${fallback} · ${id.slice(0, 6)}` : fallback;
}

function newChatUrl(service) {
  return NEW_CHAT_URLS[service] || null;
}

function newChatShortcut(service) {
  return NEW_CHAT_SHORTCUT[service] || null;
}

module.exports = {
  SERVICE_LABELS,
  CONVERSATION_MATCHERS,
  NEW_CHAT_URLS,
  NEW_CHAT_SHORTCUT,
  matchConversation,
  upsertRecent,
  updateTitle,
  labelFor,
  newChatUrl,
  newChatShortcut,
};
