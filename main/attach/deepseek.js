'use strict';

// DeepSeek keeps its file input in the light DOM. Resolve it via
// Runtime.evaluate and hand the objectId straight to the driver, which owns
// releasing it. Avoids the requestNode → describeNode round-trip that can
// throw "Could not find node with given id" on fast-rendering SPAs.
async function findFileInput(wc) {
  const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
    expression: `(() => {
      const inputs = document.querySelectorAll('input[type="file"]');
      return Array.from(inputs).find(i => !i.disabled) || inputs[0] || null;
    })()`,
    returnByValue: false,
  });
  if (!result || !result.objectId) return null;
  return { objectId: result.objectId };
}

module.exports = {
  id: 'deepseek',
  host: /deepseek\.com/i,
  requiresFileChooser: false,
  findFileInput,

  // NOTE: no `dropSelectors` / `successSelector` on purpose.
  // The direct CDP path here is already minimal (one Runtime.evaluate +
  // setFileInputFiles + change dispatch). Layering a synthetic drop in
  // front of it would only add latency and an isTrusted gamble with no
  // coverage gain.
};