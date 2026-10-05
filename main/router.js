'use strict';

// Deterministic, fully-offline task router for the Home composer. Given a
// free-text prompt it picks a first-choice chat service from an ordered rule
// table. There is deliberately no network or model call here: the result is
// predictable, instant and easy to unit-test. Home always shows the pick and
// its reason so the user can override it.

const SERVICE_ORDER = [
  'deepseek', 'gemini', 'glm', 'kimi', 'claude',
  'chatgpt', 'qwen', 'mistral', 'minimax',
];

const DEFAULT_SERVICE = 'deepseek';

// Ordered: the first matching rule wins. Within a rule services are listed
// best-first; the first one currently available is chosen.
const RULES = [
  {
    id: 'code',
    label: 'a coding task',
    services: ['deepseek', 'claude', 'chatgpt'],
    re: /\b(code|coding|program|function|refactor|bug|debug|compile|stack\s*trace|exception|regex|api|endpoint|snippet|unit\s*test|typescript|javascript|python|rust|golang|sql|css|html|bash|shell)\b/i,
  },
  {
    id: 'long-context',
    label: 'a long-document task',
    services: ['gemini', 'claude', 'chatgpt'],
    re: /\b(summar(?:y|ise|ize)|tl;?dr|document|pdf|paper|article|transcript|long\s+(?:text|document|file)|contract)\b/i,
  },
  {
    id: 'reasoning',
    label: 'a reasoning or math task',
    services: ['deepseek', 'claude', 'chatgpt'],
    re: /\b(prove|derive|derivation|equation|math|calculate|algorithm|complexity|logic|reason|analy[sz]e|step\s*by\s*step)\b/i,
  },
  {
    id: 'writing',
    label: 'a writing task',
    services: ['chatgpt', 'claude', 'gemini'],
    re: /\b(write|rewrite|draft|email|blog|story|essay|copy|translate|poem|caption|post)\b/i,
  },
];

// Keep only ids we actually know, preserving the caller's order.
function normalizeAvailable(available) {
  const list = Array.isArray(available) && available.length ? available : SERVICE_ORDER;
  return list.filter((s) => SERVICE_ORDER.includes(s));
}

/**
 * Pick a service for `prompt`.
 *
 * @param {string} prompt
 * @param {{ available?: string[], fallback?: string|null }} [options]
 * @returns {{ service: string, reason: string, rule: string }}
 */
function routePrompt(prompt, options = {}) {
  const available = normalizeAvailable(options.available);
  const fallback = SERVICE_ORDER.includes(options.fallback) ? options.fallback : null;
  const pool = available.length ? available : [DEFAULT_SERVICE];
  const text = typeof prompt === 'string' ? prompt : '';

  if (text.trim()) {
    for (const rule of RULES) {
      if (!rule.re.test(text)) continue;
      const match = rule.services.find((s) => pool.includes(s));
      if (match) {
        return { service: match, reason: `looks like ${rule.label}`, rule: rule.id };
      }
    }
  }

  if (fallback && pool.includes(fallback)) {
    return { service: fallback, reason: 'your last used service', rule: 'fallback' };
  }
  return { service: pool[0], reason: 'the first available service', rule: 'default' };
}

module.exports = { SERVICE_ORDER, DEFAULT_SERVICE, RULES, routePrompt };
