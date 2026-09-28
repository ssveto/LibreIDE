'use strict';

// Read-only DOM snapshot used to locate the composer drop target without
// opening Gemini's "Upload & tools" menu. Never mutates the page.
const CANDIDATE_SELECTORS = [
  'rich-textarea',
  '.text-input-field',
  '.input-area-container',
  'div[contenteditable="true"]',
  '.ql-editor',
  '[role="textbox"]',
  'input[type="file"]',
  'button[data-test-id="hidden-local-file-upload-button"]',
];

async function probeComposer(wc) {
  const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
    expression: `(() => {
      const sel = ${JSON.stringify(CANDIDATE_SELECTORS)};
      const roots = [document];
      const seen = new Set();
      const candidates = [];
      while (roots.length) {
        const root = roots.pop();
        if (!root || seen.has(root)) continue;
        seen.add(root);
        for (const s of sel) {
          for (const el of root.querySelectorAll(s)) {
            const r = el.getBoundingClientRect();
            candidates.push({
              sel: s,
              tag: el.tagName,
              testid: el.getAttribute('data-test-id') || null,
              aria: el.getAttribute('aria-label') || null,
              cls: String(el.className || '').slice(0, 80),
              visible: r.width > 0 && r.height > 0,
              center: [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)],
            });
          }
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) roots.push(el.shadowRoot);
        }
      }
      return { url: location.href, candidates };
    })()`,
    returnByValue: true,
  });
  return (result && result.value) || { url: '?', candidates: [] };
}

// Dump the composer neighbourhood and any chip-like elements after an
// upload, so we can pin down the site's real attachment element. Read-only.
async function probePostAttach(wc) {
  const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
    expression: `(() => {
      function info(el) {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          testid: el.getAttribute('data-test-id') || null,
          aria: el.getAttribute('aria-label') || null,
          cls: String(el.className || '').slice(0, 110),
          text: (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 60) || null,
          visible: r.width > 0 && r.height > 0,
          rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
        };
      }
      function walk(root, out) {
        for (const el of root.querySelectorAll('*')) {
          out.push(info(el));
          if (el.shadowRoot) walk(el.shadowRoot, out);
        }
      }

      const anchor =
        document.querySelector('.input-area-container') ||
        document.querySelector('rich-textarea') ||
        document.querySelector('.text-input-field');
      const scoped = [];
      if (anchor) walk(anchor, scoped);

      const chipLike = [];
      const rx = /remove|delete|close|cancel|chip|file|attach|upload|preview/i;
      for (const el of document.querySelectorAll('*')) {
        const aria = el.getAttribute('aria-label') || '';
        const cls = String(el.className || '');
        const tag = el.tagName || '';
        if (tag.includes('-') || rx.test(aria) || rx.test(cls)) {
          chipLike.push(info(el));
          if (chipLike.length > 150) break;
        }
      }
      return { url: location.href, scoped: scoped.slice(0, 220), chipLike };
    })()`,
    returnByValue: true,
  });
  return (result && result.value) || { url: '?', scoped: [], chipLike: [] };
}

module.exports = { probeComposer, probePostAttach, CANDIDATE_SELECTORS };
