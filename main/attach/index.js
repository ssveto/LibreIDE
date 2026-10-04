'use strict';

const deepseek = require('./deepseek');
const gemini   = require('./gemini');
const glm      = require('./glm');
const kimi     = require('./kimi');
const claude   = require('./claude');
const chatgpt  = require('./chatgpt');
const qwen     = require('./qwen');
const mistral  = require('./mistral');
const minimax  = require('./minimax');

const ADAPTERS = [deepseek, gemini, glm, kimi, claude, chatgpt, qwen, mistral, minimax];
const BY_ID = new Map(ADAPTERS.map((a) => [a.id, a]));

/**
 * Resolve an adapter by service id ('deepseek', 'gemini', ...) or by URL.
 *
 * Adapter interface:
 *   {
 *     id: string,                    // matches chatViews key / partition suffix
 *     host?: RegExp,                 // matched against wc.getURL()
 *     matchService?(url): boolean,   // optional override
 *     requiresFileChooser: boolean,
 *     async prepare?(wc),            // optional: arm intercept / open menus
 *     async findFileInput(wc),       // see return shape below
 *     async cleanup?(wc),            // optional
 *   }
 *
 * findFileInput return shape:
 *   { objectId }        — preferred; a Runtime RemoteObject id. The driver
 *                         owns releasing it (no requestNode round-trip).
 *   { backendNodeId }   — legacy fallback.
 *   { clicked:true }    — requiresFileChooser adapters only: a click was
 *     dispatched and the backendNodeId arrives via Page.fileChooserOpened.
 *   null                — no input found.
 *
 * TODO: string payload staging — if a caller ever needs to attach in-memory
 * content as a real file, stage it under os.tmpdir() here (and only here).
 * Do not stage files that already exist on disk.
 */
function getAdapter(serviceOrUrl) {
  if (!serviceOrUrl) return null;
  const byId = BY_ID.get(serviceOrUrl);
  if (byId) return byId;
  for (const a of ADAPTERS) {
    if (typeof a.matchService === 'function' && a.matchService(serviceOrUrl)) return a;
    if (a.host && a.host.test(serviceOrUrl)) return a;
  }
  return null;
}

module.exports = { getAdapter, ADAPTERS };