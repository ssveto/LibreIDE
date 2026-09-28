'use strict';

const { findFileInputByClick } = require('./findInput');

// GLM (chat.z.ai).
//
// Tier 1 (trusted drag) is deliberately omitted: the drop selectors are
// unproven, and guessing them risks a double-attach. Without `dropSelectors`
// the driver goes straight to the legacy chooser ladder below. Tune from an
// `ATTACH_DEBUG=1` run before adding Tier 1.
module.exports = {
  id: 'glm',
  host: /z\.ai/i,
  requiresFileChooser: true,

  // Tier 2: click the hidden file input; backendNodeId arrives via
  // Page.fileChooserOpened.
  async findFileInput(wc) {
    const clicked = await findFileInputByClick(wc);
    return clicked ? { clicked: true } : null;
  },
};
