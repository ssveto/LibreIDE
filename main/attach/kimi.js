'use strict';

const { findFileInputByClick } = require('./findInput');

// Kimi (kimi.com / kimi.moonshot.cn).
//
// Same strategy as the GLM adapter: no unproven Tier 1 drop selectors, so the
// driver uses the legacy chooser ladder. Tune from an `ATTACH_DEBUG=1` run
// before adding Tier 1.
module.exports = {
  id: 'kimi',
  host: /kimi\.com|moonshot\.cn/i,
  requiresFileChooser: true,

  // Tier 2: click the hidden file input; backendNodeId arrives via
  // Page.fileChooserOpened.
  async findFileInput(wc) {
    const clicked = await findFileInputByClick(wc);
    return clicked ? { clicked: true } : null;
  },
};
