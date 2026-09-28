'use strict';

/**
 * Locate a file <input> on the page and .click() it.
 *
 * Two passes so we don't pay for a full shadow-DOM sweep on services
 * (DeepSeek) where the input lives in the light DOM:
 *   1. document.querySelectorAll('input[type=file]')
 *   2. recursive shadow-Root walk
 *
 * Returns true if a click was dispatched. The caller (an adapter with
 * requiresFileChooser:true) is expected to have already armed
 * Page.setInterceptFileChooserDialog; the backendNodeId of the input
 * will arrive via Page.fileChooserOpened.
 */
async function findFileInputByClick(wc) {
  const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
    expression: `(() => {
      const direct = document.querySelectorAll('input[type="file"]');
      if (direct.length > 0) {
        const input = Array.from(direct).find(i => !i.disabled) || direct[0];
        input.click();
        return true;
      }
      const walk = (root) => {
        for (const el of root.querySelectorAll('*')) {
          if (el.tagName === 'INPUT' && el.type === 'file' && !el.disabled) return el;
          if (el.shadowRoot) {
            const found = walk(el.shadowRoot);
            if (found) return found;
          }
        }
        return null;
      };
      const input = walk(document);
      if (!input) return false;
      input.click();
      return true;
    })()`,
    returnByValue: true,
    // userGesture helps the chooser actually open on pages that
    // gate file-input activation behind transient activation.
    userGesture: true,
  });
  return Boolean(result && result.value);
}

module.exports = { findFileInputByClick };