'use strict';

// Benchmark corpus: a small, synthetic repo plus query→expected-file cases.
//
// Cases deliberately mix:
//   - literal keyword queries rg already nails
//   - paraphrase / natural-language queries where only semantics can help
// so the report shows where hybrid retrieval adds value (and where it doesn't).

const FILES = {
  'src/auth.js': [
    "import { hash } from './crypto';",
    '',
    'export function renewAuth(user) {',
    '  // refresh the session token when it is close to expiry',
    '  return hash(user.token);',
    '}',
    '',
    'export function isExpired(session) {',
    '  return Date.now() > session.expiresAt;',
    '}',
  ].join('\n'),

  'src/session.js': [
    "import { isExpired } from './auth';",
    '',
    'export function guardRequest(session) {',
    '  if (isExpired(session)) throw new Error("session gone");',
    '  return session;',
    '}',
  ].join('\n'),

  'src/crypto.js': [
    'export function hash(value) {',
    '  // one-way digest used for tokens',
    '  return String(value).split("").reverse().join("");',
    '}',
  ].join('\n'),

  'src/render.js': [
    'export function draw(canvas, color) {',
    '  // imagine painting pixels here',
    '  canvas.fill(color);',
    '}',
  ].join('\n'),

  'src/cart.js': [
    'export function addItem(cart, item) {',
    '  cart.items.push(item);',
    '  return cart.total + item.price;',
    '}',
    '',
    'export function removeItem(cart, item) {',
    '  cart.items = cart.items.filter((x) => x.id !== item.id);',
    '  return cart;',
    '}',
  ].join('\n'),

  // --- filler files: unrelated to every query. They exist so precision@K is a
  // meaningful signal (a single stray neighbour no longer dominates it). ---
  'src/logging.js': [
    'export function log(level, message) {',
    '  process.stdout.write(`[${level}] ${message}\\n`);',
    '}',
  ].join('\n'),
  'src/config.js': [
    'export const DEFAULT_PORT = 8080;',
    'export function readConfig(env) {',
    '  return { port: Number(env.PORT) || DEFAULT_PORT };',
    '}',
  ].join('\n'),
  'src/http.js': [
    'export function get(url, options) {',
    '  return fetch(url, { ...options, method: "GET" });',
    '}',
  ].join('\n'),
  'src/queue.js': [
    'export function enqueue(list, job) {',
    '  list.push(job);',
    '  return list.length;',
    '}',
  ].join('\n'),
  'src/format.js': [
    'export function titleCase(value) {',
    '  return String(value).replace(/\\b\\w/g, (c) => c.toUpperCase());',
    '}',
  ].join('\n'),
  'src/math.js': [
    'export function clamp(n, lo, hi) {',
    '  return Math.min(hi, Math.max(lo, n));',
    '}',
  ].join('\n'),
};

const CASES = [
  // Literal: rg should already succeed.
  { query: 'renewAuth', files: ['src/auth.js'] },
  { query: 'addItem', files: ['src/cart.js'] },
  { query: 'hash', files: ['src/crypto.js'] },

  // Paraphrase: only meaning-based retrieval can reach these reliably.
  { query: 'refresh the session token when it expires', files: ['src/auth.js', 'src/session.js'] },
  { query: 'stop a request when the login is stale', files: ['src/session.js', 'src/auth.js'] },
  { query: 'compute a digest for credentials', files: ['src/crypto.js'] },
  { query: 'put something in the shopping basket', files: ['src/cart.js'] },
  { query: 'draw pixels on a canvas', files: ['src/render.js'] },
];

module.exports = { FILES, CASES };
