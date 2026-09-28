'use strict';

const { findFileInputByClick } = require('./findInput');

// Claude (claude.ai).
//
// Same strategy as the ChatGPT adapter: trusted drag first (no menu), with
// `verifyDrop` guarding the unproven selectors. Tune the selectors from an
// `ATTACH_DEBUG=1` `[attach] post-attach probe` on a logged-in session.
module.exports = {
  id: 'claude',
  host: /claude\.ai/i,
  requiresFileChooser: true,
  verifyDrop: true,

  dropSelectors: [
    'div.ProseMirror',
    'div[contenteditable="true"]',
    '[contenteditable="true"]',
  ],

  successSelector: [
    '[data-testid*="file" i]',
    '[data-testid*="attachment" i]',
    'img[src^="blob:"]',
    'button[aria-label*="Remove" i]',
  ].join(', '),

  // Tier 2 fallback: click a hidden file input if one is already in the DOM.
  async findFileInput(wc) {
    const clicked = await findFileInputByClick(wc);
    return clicked ? { clicked: true } : null;
  },
};
