'use strict';

const { findFileInputByClick } = require('./findInput');

// ChatGPT (chatgpt.com / chat.openai.com).
//
// Tier 1 (trusted drag) is the primary path so the attach menu never opens.
// The selectors below are best-effort until verified on a logged-in session
// with `ATTACH_DEBUG=1`; `verifyDrop` makes the driver require the success
// chip before trusting a drop, so a stale selector fails loudly instead of
// silently attaching nothing or (worse) double-attaching via Tier 2.
module.exports = {
  id: 'chatgpt',
  host: /chatgpt\.com|chat\.openai\.com/i,
  requiresFileChooser: true,
  verifyDrop: true,

  dropSelectors: [
    '#prompt-textarea',
    'div.ProseMirror',
    'form div[contenteditable="true"]',
    'div[contenteditable="true"]',
  ],

  successSelector: [
    '[data-testid^="file"]',
    '[data-testid*="attachment" i]',
    'img[src^="blob:"]',
    'button[aria-label*="Remove file" i]',
  ].join(', '),

  // Tier 2 fallback: click a hidden file input if one is already in the DOM.
  async findFileInput(wc) {
    const clicked = await findFileInputByClick(wc);
    return clicked ? { clicked: true } : null;
  },
};
