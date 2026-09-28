'use strict';

/**
 * Dispatch a real (trusted) mouse click on the given DOM node. Only used
 * by requiresFileChooser:true adapters whose click target is a *visible
 * button* rather than a raw <input> — the input.click() path in
 * findInput.js does not need this helper.
 */
// verify.js
async function dispatchTrustedClick(wc, target) {
  // Support raw numeric nodeId, { nodeId: ... }, or { objectId: ... }
  const params = typeof target === 'object' && target !== null && (target.objectId || target.nodeId)
    ? target
    : { nodeId: target };

  const { model } = await wc.debugger.sendCommand('DOM.getBoxModel', params);
  if (!model || !model.content || model.content.length < 8) {
    throw new Error(`Could not get clickable box model for target`);
  }
  const [x1, y1, , , x3, y3] = model.content;
  const cx = (x1 + x3) / 2;
  const cy = (y1 + y3) / 2;

  await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: cx, y: cy,
  });
  await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1,
  });
  await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1,
  });
}

/**
 * Resolve a promise when Page.fileChooserOpened fires. Caller is
 * responsible for having enabled Page.setInterceptFileChooserDialog.
 */
function createFileChooserAwaiter(wc, timeoutMs = 8000) {
  let settled = false;
  let resolveFn, rejectFn;
  const promise = new Promise((res, rej) => { resolveFn = res; rejectFn = rej; });

  const onMessage = (_event, method, params) => {
    if (method !== 'Page.fileChooserOpened' || settled) return;
    settled = true;
    clearTimeout(timer);
    try { wc.debugger.removeListener('message', onMessage); } catch {}
    resolveFn(params);
  };

  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    try { wc.debugger.removeListener('message', onMessage); } catch {}
    rejectFn(new Error(`File chooser did not open within ${timeoutMs} ms`));
  }, timeoutMs);

  wc.debugger.on('message', onMessage);

  return {
    promise,
    cancel(reason = 'cancelled') {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { wc.debugger.removeListener('message', onMessage); } catch {}
      rejectFn(new Error(reason));
    },
  };
}

/**
 * After DOM.setFileInputFiles, resolve the input and (a) confirm the
 * browser-side FileList is populated, (b) dispatch input/change so the
 * page's own handlers run.
 */
async function confirmAndDispatchInputEvents(wc, target, label = '') {
  const { objectId: givenObjectId, backendNodeId, nodeId } = target || {};

  // An objectId supplied by the caller is owned by the caller (it releases
  // it); only resolve here when we were handed a node/backendNode id.
  let objectId = givenObjectId || null;
  if (!objectId) {
    const resolveArgs = backendNodeId != null ? { backendNodeId } : { nodeId };
    try {
      const { object } = await wc.debugger.sendCommand('DOM.resolveNode', resolveArgs);
      objectId = object && object.objectId;
    } catch (err) {
      return { resolved: false };
    }
  }
  if (!objectId) return { resolved: false };

  try {
    const { result } = await wc.debugger.sendCommand('Runtime.callFunctionOn', {
      objectId,
      returnByValue: true,
      functionDeclaration: `
        function() {
          const count = this.files ? this.files.length : 0;
          const names = this.files ? Array.from(this.files).map(f => f.name) : [];
          const tag = this.tagName;
          const type = this.type || '';
          const disabled = !!this.disabled;

          let dispatched = false;
          if (count > 0 && !disabled) {
            try {
              this.dispatchEvent(new Event('input', { bubbles: true }));
              this.dispatchEvent(new Event('change', { bubbles: true }));
              dispatched = true;
            } catch (e) {
              return { error: e.message, count, names, tag, type, disabled };
            }
          }
          return { count, names, tag, type, disabled, dispatched };
        }
      `,
    });
        const info = (result && result.value) || {};
    if (info.disabled) return { resolved: true, filesAttached: false, ...info };
    if (!info.count) return { resolved: true, filesAttached: false, ...info };
    return { resolved: true, filesAttached: true, ...info };
  } catch (err) {
    return { resolved: true, error: err.message };
  }
}

module.exports = { dispatchTrustedClick, createFileChooserAwaiter, confirmAndDispatchInputEvents };