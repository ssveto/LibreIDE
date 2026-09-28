'use strict';

const path = require('path');

const { dispatchTrustedClick } = require('./verify');

async function inspectGeminiUploadDom(wc) {
  const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
    expression: `(() => {
      const roots = [document];
      const seen = new Set();
      const fileInputs = [];
      const controls = [];

      while (roots.length) {
        const root = roots.pop();
        if (!root || seen.has(root)) continue;
        seen.add(root);

        const elements = root.querySelectorAll(
          'input[type="file"], button, [role="button"], [role="menuitem"]'
        );

        for (const el of elements) {
          const rect = el.getBoundingClientRect();
          const visible =
            rect.width > 0 &&
            rect.height > 0 &&
            getComputedStyle(el).visibility !== 'hidden';

          const html = (el.outerHTML || '').slice(0, 300);

          if (el.matches('input[type="file"]')) {
            fileInputs.push({
              accept: el.accept,
              disabled: el.disabled,
              multiple: el.multiple,
              visible,
              scopeAttributes: Array.from(el.attributes)
                .map((attribute) => attribute.name)
                .filter((name) => name.startsWith('_ngcontent-')),
              html,
            });
            continue;
          }

          const label = [
            el.getAttribute('aria-label'),
            el.getAttribute('title'),
            el.innerText,
            el.textContent,
          ]
            .filter(Boolean)
            .join(' ')
            .replace(/\\s+/g, ' ')
            .trim();

          if (controls.length < 100) {
            controls.push({
              label,
              visible,
              scopeAttributes: Array.from(el.attributes)
                .map((attribute) => attribute.name)
                .filter((name) => name.startsWith('_ngcontent-')),
              html,
            });
          }
        }

        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) roots.push(el.shadowRoot);
        }
      }

      return { url: location.href, fileInputs, controls };
    })()`,
    returnByValue: true,
  });

  return (result && result.value) || {};
}

async function isGeminiFilesMenuOpen(wc) {
  const snapshot = await inspectGeminiUploadDom(wc);

  return snapshot.controls.some(({ label, html, visible }) =>
    visible &&
    (
      /^Files(?:\s+Files)*$/i.test(label.trim()) ||
      /^Upload files\b/i.test(label.trim()) ||
      html.includes('data-test-id="local-images-files-uploader-button"')
    )
  );
}

// Deep search across Light DOM & Shadow Roots for Gemini's hidden uploader button
async function clickGeminiControl(wc, pattern, description, timeoutMs = 3000) {
  const expression = `(() => {
    const matcher = new RegExp(${JSON.stringify(pattern)}, 'i');
    const roots = [document];
    const seen = new Set();

    while (roots.length) {
      const root = roots.pop();
      if (!root || seen.has(root)) continue;
      seen.add(root);

      for (const el of root.querySelectorAll(
        'button, [role="button"], [role="menuitem"]'
      )) {
        const label = [
          el.getAttribute('aria-label'),
          el.getAttribute('title'),
          el.innerText,
          el.textContent,
        ]
          .filter(Boolean)
          .join(' ')
          .replace(/\\s+/g, ' ')
          .trim();

        const rect = el.getBoundingClientRect();
        const visible =
          rect.width > 0 &&
          rect.height > 0 &&
          getComputedStyle(el).visibility !== 'hidden';

        if (
          matcher.test(label) &&
          visible &&
          !el.disabled &&
          el.getAttribute('aria-disabled') !== 'true'
        ) {
          return el;
        }
      }

      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) roots.push(el.shadowRoot);
      }
    }

    return null;
  })()`;

  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
      expression,
      returnByValue: false,
    });

    if (result && result.objectId) {
      try {
        await dispatchTrustedClick(wc, { objectId: result.objectId });
        return;
      } finally {
        await wc.debugger
          .sendCommand('Runtime.releaseObject', { objectId: result.objectId })
          .catch(() => {});
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const snapshot = await inspectGeminiUploadDom(wc);
  throw new Error(
    `Gemini ${description} not found. Current controls: ${JSON.stringify(snapshot.controls)}`
  );
}

async function findGeminiFileInput(wc, filePath) {
  const extension = path.extname(filePath).toLowerCase();

  const expression = `(() => {
    const extension = ${JSON.stringify(extension)};
    const triggerSelector =
      'button[data-test-id="hidden-local-file-upload-button"]';

    const roots = [document];
    const seen = new Set();
    const inputs = [];
    let trigger = null;

    while (roots.length) {
      const root = roots.pop();
      if (!root || seen.has(root)) continue;
      seen.add(root);

      for (const el of root.querySelectorAll(
        'button[data-test-id="hidden-local-file-upload-button"], input[type="file"]'
      )) {
        if (el.matches(triggerSelector) && !trigger) {
          trigger = el;
        }

        if (el.matches('input[type="file"]')) {
          inputs.push(el);
        }
      }

      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) roots.push(el.shadowRoot);
      }
    }

    if (!trigger) return null;

    const scopeAttribute = Array.from(trigger.attributes)
      .map((attribute) => attribute.name)
      .find((name) => name.startsWith('_ngcontent-'));

    let candidates = inputs
      .filter((input) => !input.disabled)
      .filter((input) => {
        const acceptedTypes = (input.accept || '')
          .toLowerCase()
          .split(',')
          .map((type) => type.trim());

        return (
          acceptedTypes[0] === '' ||
          acceptedTypes.includes(extension) ||
          acceptedTypes.includes('*/*')
        );
      });

    if (scopeAttribute) {
      const scoped = candidates.filter((input) =>
        input.hasAttribute(scopeAttribute)
      );
      if (scoped.length > 0) candidates = scoped;
    }

    return candidates.length === 1 ? candidates[0] : null;
  })()`;

  const deadline = Date.now() + 3000;

  while (Date.now() < deadline) {
    const { result } = await wc.debugger.sendCommand('Runtime.evaluate', {
      expression,
      returnByValue: false,
    });

    if (result && result.objectId) {
      // Hand the objectId to the driver (it owns releasing it). Avoids the
      // requestNode → describeNode round-trip that can throw
      // "Could not find node with given id" on fast-rendering SPAs.
      return { objectId: result.objectId };
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const snapshot = await inspectGeminiUploadDom(wc);
  const trigger = snapshot.controls.find(({ html }) =>
    html.includes('hidden-local-file-upload-button')
  );

  console.debug(
    '[attach] Gemini direct-input probe',
    JSON.stringify({ extension, trigger, fileInputs: snapshot.fileInputs })
  );

  return null;
}

module.exports = {
  id: 'gemini',
  host: /gemini\.google\.com/i,
  requiresFileChooser: true,

  dropSelectors: [
    'rich-textarea',
    '.text-input-field',
    '.ql-editor',
    '.input-area-container',
    'div[contenteditable="true"]',
    '[role="textbox"]',
  ],

  successSelector: [
    'uploader-file-preview',
    '.file-preview-chip',
    '.gem-attachment',
    '.gem-attachment-close-button',
  ].join(', '),

  async prepare(wc) {
    // Open Upload & tools so Gemini renders its hidden file input.
    if (!(await isGeminiFilesMenuOpen(wc))) {
      await clickGeminiControl(
        wc,
        '^Upload\\s*&\\s*tools$',
        'Upload & tools button'
      );
    }
  },

  async findFileInput(wc, filePath) {
    return findGeminiFileInput(wc, filePath);
  },

  async prepareFileChooser(wc) {
    // Fallback: use Gemini's visible Files menu item.
    await clickGeminiControl(
  wc,
  '^(Files(?:\\s+Files)*|Upload files\\.)',
  'Files / Upload files menu item'
);
  },

  async cleanup(wc) {
    // Close the Upload & tools menu if it is still open.
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
  },

  
};

