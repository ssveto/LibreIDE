'use strict';

const { findFileInputByClick } = require('./findInput');

// MiniMax (agent.minimax.io).
//
// Same strategy as the GLM/Kimi adapters: Tier 1 (trusted drag) is omitted
// because the drop selectors are unproven and guessing them risks a
// double-attach. Without `dropSelectors` the driver uses the legacy chooser
// ladder. Tune from an `ATTACH_DEBUG=1` run before adding Tier 1.
module.exports = {
  id: 'minimax',
  host: /minimax\.io/i,
  requiresFileChooser: true,

  // Tier 2: click the hidden file input; backendNodeId arrives via
  // Page.fileChooserOpened.
  async findFileInput(wc) {
    const clicked = await findFileInputByClick(wc);
    return clicked ? { clicked: true } : null;
  },
};
