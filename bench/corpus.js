'use strict';

// Load a real-corpus benchmark suite from disk.
//
// Two inputs:
//   --corpus DIR    a source tree to search (files are indexed by FileIndexer)
//   --queries FILE  a JSON file describing query → expected-file cases
//
// Query file format (JSON array):
//   [
//     { "query": "refresh the session token", "files": ["src/auth.js"] },
//     { "query": "renewAuth",                 "files": ["src/auth.js"] }
//   ]
// Paths in `files` are matched against FileIndexer relPaths (relative to the
// corpus root). A leading "./" or backslashes are normalized.

const fs = require('fs');
const path = require('path');

function normalizeRel(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

/**
 * @param {{ corpusDir: string, queriesFile: string }} opts
 * @returns {{ cases: Array<{query:string, files:string[]}>, corpusDir: string }}
 */
function loadSuite({ corpusDir, queriesFile }) {
  if (!corpusDir || !fs.existsSync(corpusDir) || !fs.statSync(corpusDir).isDirectory()) {
    throw new Error(`corpus directory not found: ${corpusDir}`);
  }
  if (!queriesFile || !fs.existsSync(queriesFile)) {
    throw new Error(`queries file not found: ${queriesFile}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(queriesFile, 'utf8'));
  } catch (err) {
    throw new Error(`queries file is not valid JSON: ${err.message}`);
  }
  // Accept either a bare array or { cases: [...] }.
  const raw = Array.isArray(parsed) ? parsed : (parsed && parsed.cases);
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('queries file must contain a non-empty array (or { cases: [...] })');
  }

  const cases = raw
    // Skip documentation / metadata entries (a `_comment` with no `query`).
    .filter((c) => !(c && c._comment && !c.query))
    .map((c, i) => {
      if (!c || typeof c.query !== 'string' || !c.query.trim()) {
        throw new Error(`case ${i} is missing a non-empty "query"`);
      }
      const files = (Array.isArray(c.files) ? c.files : []).map(normalizeRel).filter(Boolean);
      if (files.length === 0) {
        throw new Error(`case ${i} ("${c.query}") has no "files"`);
      }
      return { query: c.query, files };
    });

  if (cases.length === 0) {
    throw new Error('queries file has no usable cases');
  }

  return { cases, corpusDir: path.resolve(corpusDir) };
}

/**
 * Reconcile query-file expected paths against the files actually indexed.
 * Query files are usually written relative to the *repo* root, but the corpus
 * may be a subdirectory (e.g. `--corpus main`). For each expected path we look
 * for an indexed relPath that matches exactly, then by suffix, then by basename.
 * Returns a new case list plus a report of any expectations that matched
 * nothing (a likely typo or an unindexed file).
 */
function reconcileCases(cases, records) {
  const rels = (records || []).map((r) => normalizeRel(r.relPath)).filter(Boolean);
  const exact = new Set(rels);
  const byBase = new Map();
  for (const r of rels) {
    const base = r.split('/').pop();
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(r);
  }

  const unresolved = [];
  const reconciled = cases.map((c) => {
    const files = [];
    for (const want of c.files) {
      if (exact.has(want)) { files.push(want); continue; }
      // Suffix match: want "main/x.js", indexed "x.js" (or vice versa).
      const suffixHit = rels.find((r) => r.endsWith(`/${want}`) || want.endsWith(`/${r}`));
      if (suffixHit) { files.push(suffixHit); continue; }
      // Basename match, only when unambiguous.
      const base = want.split('/').pop();
      const candidates = byBase.get(base) || [];
      if (candidates.length === 1) { files.push(candidates[0]); continue; }
      unresolved.push({ query: c.query, file: want, candidates });
    }
    return { query: c.query, files: [...new Set(files)] };
  });

  return { cases: reconciled, unresolved };
}

module.exports = { loadSuite, normalizeRel, reconcileCases };
