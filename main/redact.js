'use strict';

// Deterministic secret redaction + output summarization for text the app hands
// back to a chat. Pure Node (no Electron) so it stays unit-testable and has no
// renderer dependency.
//
// Redaction order matters. The generic `key = value` rule runs LAST: if it ran
// first it could chop a structured token (e.g. `sk-…`) into a fragment before
// the specific prefix rule sees it. Similarly the multi-line PEM rule runs
// first because its body contains newlines the other rules must not split.
//
// Every rule is a global, non-backtracking-friendly pattern anchored on a
// bounded prefix. `summarizeOutput` avoids regex over the whole payload: logs
// can be megabytes and a greedy/loose pattern would block the main thread.

const DEFAULT_OUTPUT_LINES = 100;
const DEFAULT_OUTPUT_BYTES = 50 * 1024;

const PEM_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;

// Specific credential shapes, most-specific first. Each replaces its whole
// match with a placeholder; the generic rule below keeps the key name visible.
const TOKEN_RULES = [
  // GitHub
  { kind: 'github-token', re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g },
  { kind: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
  // Anthropic before generic OpenAI `sk-` so `sk-ant-…` is not split.
  { kind: 'api-key', re: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g },
  { kind: 'api-key', re: /\bsk-[A-Za-z0-9_-]{16,}\b/g },
  // AWS access key id
  { kind: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  // Slack
  { kind: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  // Google API key
  { kind: 'google-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  // Authorization headers
  { kind: 'bearer', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
];

// JWT: three base64url segments. Kept separate so Bearer-wrapped tokens are
// caught by the bearer rule first.
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

// Generic assignments. Keeps the key + separator and masks only the value so
// the reader still knows which secret was removed.
// `\b` fails inside identifiers like DATABASE_PASSWORD (the char before is `_`,
// a word char), so use explicit non-alphanumeric boundaries instead.
const ASSIGNMENT_RE =
  /(?<![A-Za-z0-9])(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret|authorization)(?![A-Za-z0-9])(\s*[:=]\s*)(["']?)([^\s"'#]{6,})\3/gi;

function placeholder(kind) {
  return `[REDACTED:${kind}]`;
}

// Redact known secret shapes from `text`. Idempotent: placeholders contain no
// characters the rules match.
function redactSecrets(text) {
  let out = String(text == null ? '' : text);
  out = out.replace(PEM_RE, placeholder('private-key'));
  for (const rule of TOKEN_RULES) {
    out = out.replace(rule.re, () => placeholder(rule.kind));
  }
  out = out.replace(JWT_RE, placeholder('jwt'));
  out = out.replace(
    ASSIGNMENT_RE,
    (match, key, sep, _quote, value) => (
      // A structured rule already handled this value; keep its specific label.
      value.startsWith('[REDACTED:') ? match : `${key}${sep}${placeholder('secret')}`
    )
  );
  return out;
}

// Lines worth surfacing when a payload is too large to paste whole.
const IMPORTANT_RE =
  /(error|fail|failed|failure|exception|traceback|warning|\bwarn\b|cannot|denied|refused|timeout|not found|unable)/i;

const MAX_IMPORTANT_LINES = 20;

// Compress `text` to at most `maxLines` lines and `maxBytes` bytes. Keeps the
// head and tail, inserts an omission marker, and pulls a bounded sample of
// error/warning lines from the omitted middle. Never uses a regex over the
// whole string, so a multi-megabyte log cannot wedge the caller.
function summarizeOutput(text, opts = {}) {
  const maxLines = Number.isFinite(opts.maxLines) && opts.maxLines > 0
    ? Math.floor(opts.maxLines)
    : DEFAULT_OUTPUT_LINES;
  const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
    ? Math.floor(opts.maxBytes)
    : DEFAULT_OUTPUT_BYTES;

  const raw = String(text == null ? '' : text);
  if (!raw) return { text: '', truncated: false, omittedLines: 0 };

  const all = raw.split('\n');
  const overLines = all.length > maxLines;
  const overBytes = Buffer.byteLength(raw, 'utf8') > maxBytes;
  if (!overLines && !overBytes) {
    return { text: raw, truncated: false, omittedLines: 0 };
  }

  const headCount = Math.max(1, Math.floor(maxLines / 2));
  const tailCount = Math.max(0, maxLines - headCount);
  const headLines = all.slice(0, headCount);
  const tailLines = tailCount > 0 ? all.slice(all.length - tailCount) : [];
  const omitted = all.slice(headCount, all.length - tailCount);

  const parts = [...headLines];
  if (omitted.length > 0) {
    parts.push(`… ${omitted.length} line${omitted.length === 1 ? '' : 's'} omitted …`);
    const important = [];
    for (const line of omitted) {
      if (IMPORTANT_RE.test(line)) {
        important.push(line);
        if (important.length >= MAX_IMPORTANT_LINES) break;
      }
    }
    if (important.length > 0) {
      parts.push('[error/warning lines]', ...important, '[/error/warning lines]');
    }
  }
  parts.push(...tailLines);

  let out = parts.join('\n');
  const buf = Buffer.from(out, 'utf8');
  if (buf.length > maxBytes) {
    // Slice on the byte budget without splitting a UTF-8 continuation byte.
    let end = maxBytes;
    while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
    out = buf.subarray(0, end).toString('utf8');
  }
  return { text: out, truncated: true, omittedLines: omitted.length };
}

// Compose the payload to send back to a chat: redact first (so truncation can
// never leave half a secret at a slice boundary), then summarize.
function formatForChat(text, opts = {}) {
  const secrets = opts.redact === false ? String(text == null ? '' : text) : redactSecrets(text);
  return summarizeOutput(secrets, opts);
}

module.exports = {
  DEFAULT_OUTPUT_LINES,
  DEFAULT_OUTPUT_BYTES,
  redactSecrets,
  summarizeOutput,
  formatForChat,
};
