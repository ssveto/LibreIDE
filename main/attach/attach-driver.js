'use strict';

const fs = require('fs');

const { getAdapter } = require('./index');
const {
  createFileChooserAwaiter,
  confirmAndDispatchInputEvents,
} = require('./verify');
const { probeComposer, probePostAttach } = require('./probe');

const DEBUG = process.env.ATTACH_DEBUG === '1';

function log(...args) {
  if (DEBUG) console.debug('[attach]', ...args);
}

// Poll until `selector` appears anywhere in the page (shadow DOM included).
async function waitForSuccessSelector(wc, selector, timeoutMs) {
  if (!selector) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
      expression: `(() => {
        function existsDeep(root, sel) {
          if (root.querySelector(sel)) return true;
          const all = root.querySelectorAll('*');
          for (const el of all) {
            if (el.shadowRoot && existsDeep(el.shadowRoot, sel)) return true;
          }
          return false;
        }
        return existsDeep(document, ${JSON.stringify(selector)});
      })()`,
      returnByValue: true,
    });
    if (result && result.value) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

// ---------------------------------------------------------------------------
// Tier 1: trusted drag via CDP. Passes real file paths so the browser
// populates dataTransfer.files itself — no synthetic DataTransfer, so it
// survives isTrusted checks, and it never opens a site menu.
// ---------------------------------------------------------------------------

async function getDropCenter(wc, selectors) {
  const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
    expression: `(() => {
      const sels = ${JSON.stringify(selectors)};
      for (const s of sels) {
        const el = document.querySelector(s);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), sel: s };
        }
      }
      return null;
    })()`,
    returnByValue: true,
  });
  return (result && result.value) || null;
}

async function tryTrustedDragDrop(wc, adapter, filePath) {
  if (!adapter.dropSelectors || adapter.dropSelectors.length === 0) {
    return { success: false, reason: 'adapter has no dropSelectors' };
  }
  const center = await getDropCenter(wc, adapter.dropSelectors);
  if (!center) return { success: false, reason: 'trusted drag: no visible drop target' };

  const data = { items: [], files: [filePath], dragOperationsMask: 1 };
  try {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await wc.debugger.sendCommand('Input.dispatchDragEvent', {
        type, x: center.x, y: center.y, data,
      });
    }
  } catch (err) {
    return { success: false, dispatched: false, reason: `trusted drag failed: ${err.message}` };
  }

  // A trusted drop with real file paths is reliable, so we normally trust the
  // dispatch (verification is debug-only) and never stack another tier on top.
  // Adapters marked `verifyDrop` are unproven: there we require the chip before
  // claiming success, and report failure rather than risk a duplicate.
  let verified;
  if (DEBUG || adapter.verifyDrop) {
    verified = await waitForSuccessSelector(
      wc,
      adapter.successSelector,
      adapter.verifyDrop ? 2000 : 1500,
    );
  }
  if (adapter.verifyDrop && !verified) {
    return {
      success: false,
      dispatched: true,
      reason: `dispatched on ${center.sel} but successSelector never appeared`,
    };
  }
  return {
    success: true,
    method: `${adapter.id}-trusted-drag`,
    verified,
    target: center.sel,
  };
}

// ---------------------------------------------------------------------------
// Tier 2: legacy site-specific CDP ladder. Unchanged from the working baseline.
// ---------------------------------------------------------------------------

async function legacyCdpAttach(wc, adapter, filePath, tier1MissReason) {
  let chooserArmed = false;
  let prepareRan = false;
  let chooserHandle = null;
  let findResult = null;
  let targetObjectId = null;
  let targetBackendNodeId = null;
  let usedChooser = false;

  try {
    if (adapter.requiresFileChooser) {
      await wc.debugger.sendCommand(
        'Page.setInterceptFileChooserDialog',
        { enabled: true }
      );
      chooserArmed = true;

      // Listen before prepare() or prepareFileChooser() can trigger the chooser.
      chooserHandle = createFileChooserAwaiter(wc, 8000);
      chooserHandle.promise.catch(() => {});
    }

    if (typeof adapter.prepare === 'function') {
      await adapter.prepare(wc);
      prepareRan = true;
    }

    if (adapter.requiresFileChooser) {
      findResult = await adapter.findFileInput(wc, filePath);

      if (findResult && (findResult.objectId || findResult.backendNodeId)) {
        // Direct path: assign the file without opening the site's chooser.
        targetObjectId = findResult.objectId || null;
        targetBackendNodeId = findResult.backendNodeId || null;
        log('using direct file input', findResult);
      } else {
        // If direct discovery failed, use the adapter's chooser path.
        if (typeof adapter.prepareFileChooser === 'function') {
          log('direct file input unavailable; falling back to chooser');
          await adapter.prepareFileChooser(wc);
        } else if (!findResult) {
          return {
            success: false,
            error: `${adapter.id}: file input not found (tier 1: ${tier1MissReason})`,
            probe: { findResult },
          };
        }

        let chooserParams;
        try {
          chooserParams = await chooserHandle.promise;
        } catch (err) {
          return {
            success: false,
            error: `${adapter.id}: ${err.message} (tier 1: ${tier1MissReason})`,
            probe: { findResult, chooserError: err.message },
          };
        }

        if (!chooserParams || !chooserParams.backendNodeId) {
          return {
            success: false,
            error: `${adapter.id}: chooser opened but no backendNodeId was provided (tier 1: ${tier1MissReason})`,
            probe: { findResult, chooserParams },
          };
        }

        targetBackendNodeId = chooserParams.backendNodeId;
        usedChooser = true;
      }
    } else {
      findResult = await adapter.findFileInput(wc, filePath);
      if (!findResult || (!findResult.objectId && !findResult.backendNodeId)) {
        return {
          success: false,
          error: `${adapter.id}: file input not found (tier 1: ${tier1MissReason})`,
          probe: { findResult },
        };
      }

      targetObjectId = findResult.objectId || null;
      targetBackendNodeId = findResult.backendNodeId || null;
    }

    // Prefer objectId: it avoids the requestNode → describeNode round-trip
    // that can throw "Could not find node with given id" on fast SPAs.
    await wc.debugger.sendCommand('DOM.setFileInputFiles', targetObjectId
      ? { files: [filePath], objectId: targetObjectId }
      : { files: [filePath], backendNodeId: targetBackendNodeId });
    await new Promise((resolve) => setTimeout(resolve, 120));

    const confirm = await confirmAndDispatchInputEvents(
      wc,
      targetObjectId ? { objectId: targetObjectId } : { backendNodeId: targetBackendNodeId },
      ` ${adapter.id}`
    );

    if (confirm.resolved && confirm.filesAttached) {
      return {
        success: true,
        method: `${adapter.id}-${usedChooser ? 'chooser' : 'direct'}`,
        files: confirm.names,
      };
    }

    return {
      success: false,
      error: `${adapter.id}: file was set on the input but verification failed (tier 1: ${tier1MissReason})`,
      probe: { findResult, confirm },
    };
  } catch (err) {
    return { success: false, error: err.message || String(err) };
  } finally {
    if (targetObjectId) {
      await wc.debugger
        .sendCommand('Runtime.releaseObject', { objectId: targetObjectId })
        .catch(() => {});
    }

    if (chooserHandle) chooserHandle.cancel();

    if (chooserArmed) {
      await wc.debugger
        .sendCommand('Page.setInterceptFileChooserDialog', { enabled: false })
        .catch(() => {});
    }

    if (prepareRan && typeof adapter.cleanup === 'function') {
      await adapter.cleanup(wc).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

async function logPostAttachProbe(wc) {
  if (!DEBUG) return;
  try {
    log('post-attach probe', JSON.stringify(await probePostAttach(wc)));
  } catch (err) {
    log('post-attach probe failed:', err.message);
  }
}

async function attachFileToService(wc, service, filePath) {
  const adapter = getAdapter(service);
  if (!adapter) {
    return { success: false, error: `No adapter for service: ${service}` };
  }

  try {
    await fs.promises.access(filePath, fs.constants.R_OK);
  } catch (err) {
    return { success: false, error: `File is not readable: ${filePath} (${err.message})` };
  }

  // Only close a debugger session we opened ourselves: another operation may
  // already be using CDP, and tearing it down would break that operation.
  let attachedHere = false;
  try {
    if (!wc.debugger.isAttached()) {
      wc.debugger.attach('1.3');
      attachedHere = true;
    }
  } catch (err) {
    return { success: false, error: `Debugger attach failed: ${err.message}` };
  }

  try {
    try {
      await wc.debugger.sendCommand('DOM.enable');
      await wc.debugger.sendCommand('Runtime.enable');
      await wc.debugger.sendCommand('Page.enable');
    } catch (err) {
      return { success: false, error: `CDP domain enable failed: ${err.message}` };
    }

    const forceLegacy = process.env.ATTACH_FORCE_LEGACY === '1';

    if (DEBUG) {
      try {
        log('composer probe', JSON.stringify(await probeComposer(wc)));
      } catch (err) {
        log('composer probe failed:', err.message);
      }
    }

    // Tier 1: trusted drag via CDP — real file paths, trusted events, no site
    // menu. Preferred path: most reliable, and Gemini's drop target is known.
    let tier1MissReason = 'ATTACH_FORCE_LEGACY';
    if (!forceLegacy) {
      const trusted = await tryTrustedDragDrop(wc, adapter, filePath);
      if (trusted.success) {
        log(
          `attached via ${trusted.method} ` +
          `(verified=${trusted.verified}, target=${trusted.target})`
        );
        await logPostAttachProbe(wc);
        return trusted;
      }
      if (trusted.dispatched) {
        // The drop landed but couldn't be verified. Do NOT run Tier 2 on top —
        // that risks attaching the file twice. Surface the failure instead, and
        // log the post-attach DOM so the successSelector can be fixed.
        log(`tier 1 (trusted drag) unverified: ${trusted.reason}`);
        await logPostAttachProbe(wc);
        return { success: false, error: `${adapter.id}: ${trusted.reason}` };
      }
      tier1MissReason = trusted.reason;
      log(`tier 1 (trusted drag) missed: ${tier1MissReason}`);
    }

    // Tier 2: legacy CDP ladder (opens site menus).
    const legacyResult = await legacyCdpAttach(wc, adapter, filePath, tier1MissReason);
    log(`tier 2 result: ${legacyResult.success ? legacyResult.method : legacyResult.error}`);
    return legacyResult;
  } finally {
    // A persistently attached debugger (Runtime.enable and friends) is itself a
    // detectable "DevTools is open" signal. Drop it as soon as we're done.
    if (attachedHere) {
      try { wc.debugger.detach(); } catch (err) {}
    }
  }
}



module.exports = { attachFileToService };