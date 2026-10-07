'use strict';

// Per-service "send the message" key chord. Most chat composers submit on a
// plain Enter, so `submitShortcut` returns null for them and the caller uses
// Return. A service whose composer differs (e.g. Cmd/Ctrl+Enter) declares its
// chord here. Mirrors NEW_CHAT_SHORTCUT in recents.js so the two per-service
// keyboard behaviours live side by side.
const SUBMIT_SHORTCUT = {
  // e.g. claude: { keyCode: 'Return', modifiers: ['meta'] },
};

function submitShortcut(service) {
  return SUBMIT_SHORTCUT[service] || null;
}

module.exports = { SUBMIT_SHORTCUT, submitShortcut };
