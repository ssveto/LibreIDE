'use strict';

// Deterministic instruction enrichment (Stage 1).
//
// Given a raw user instruction this cleans up filler, classifies the task, and
// produces terse guardrails + target anchors that make the generated edit prompt
// more reliable. This is intentionally pure and synchronous: no model, no
// network, no filesystem. `buildEditPrompt` owns the output-format text; this
// module only supplies the instruction body and `notes` for the closing
// reminder.

// Escape hatches: an instruction starting with one of these is passed through
// untouched so power users can opt out per-message.
const BYPASS_PREFIXES = ['raw:', '!'];

// Ordered by priority; the first match wins. Word boundaries matter: without
// them "address" would classify as `add` and "prefix" as `fix`.
const TASK_RULES = [
  { task: 'delete', re: /\b(delete|remove|drop|unlink|purge|erase)\b/i },
  { task: 'rename', re: /\b(rename|move|alias)\b/i },
  { task: 'refactor', re: /\b(refactor|simplify|clean\s?up|reorganize|restructure|extract|inline|tidy)\b/i },
  { task: 'fix', re: /\b(fix|bug|buggy|broken|error|errors|crash|crashes|fail|fails|failing|regression|incorrect|wrong)\b/i },
  { task: 'test', re: /\b(test|tests|testing|spec|specs|coverage|assert|assertion|assertions)\b/i },
  { task: 'docs', re: /\b(doc|docs|document|documentation|readme|comment|comments|jsdoc)\b/i },
  { task: 'add', re: /\b(add|create|implement|introduce|support|build|new)\b/i },
];

// One terse guard clause per task. Kept to a single sentence so it does not
// bloat the prompt.
const TASK_GUARDRAILS = {
  delete: 'Remove only the specified code and any references that become unused; do not delete unrelated code.',
  rename: 'Update every reference consistently and leave no stale identifiers behind.',
  refactor: 'Preserve observable behavior exactly; keep unrelated changes out of the refactor.',
  fix: 'Identify the root cause first; preserve existing public APIs and external behavior beyond the bug.',
  test: 'Match the existing test framework, structure, and naming; cover the described behavior.',
  docs: 'Keep the documentation accurate to the current code; do not invent APIs or behavior.',
  add: 'Add only the requested functionality and follow the existing patterns and naming in the target files.',
  general: 'Make the smallest change that satisfies the instruction; do not touch unrelated code.',
};

// Leading filler that adds no information. Applied repeatedly to the first line
// only, so "Please, can you fix the bug" collapses to "fix the bug".
const GREETING_RE =
  /^(?:hi|hello|hey|please|pls|kindly|can you|could you|would you|will you|i want you to|i need you to|i'?d like you to|i would like you to)[,:.!\s]+/i;

function stripGreeting(line) {
  let out = line;
  for (let i = 0; i < 6; i++) {
    const next = out.replace(GREETING_RE, '');
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Normalize an instruction for prompt embedding:
 * - collapse runs of blank lines down to one
 * - trim trailing whitespace and filler greetings
 * - collapse repeated interior spaces on prose lines
 *
 * Fenced code blocks (``` ... ```) and lines containing inline code are
 * preserved byte-for-byte, because instructions frequently paste real code and
 * whitespace there is significant.
 */
function normalizeInstruction(input) {
  const lines = String(input == null ? '' : input).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inFence = false;
  let seenContent = false;
  let pendingBlank = false;

  for (const original of lines) {
    if (/^\s*```/.test(original)) {
      if (pendingBlank && out.length) out.push('');
      pendingBlank = false;
      out.push(original.replace(/\s+$/, ''));
      inFence = !inFence;
      seenContent = true;
      continue;
    }

    if (inFence) {
      out.push(original);
      seenContent = true;
      continue;
    }

    let line = original.replace(/\s+$/, '');
    if (!seenContent) line = stripGreeting(line);
    // Only collapse interior runs on lines with no inline code so backtick
    // spans keep their exact contents.
    if (!line.includes('`')) line = line.replace(/[ \t]{2,}/g, ' ');
    line = line.trim();

    if (line === '') {
      if (seenContent) pendingBlank = true;
      continue;
    }
    if (pendingBlank && out.length) out.push('');
    pendingBlank = false;
    out.push(line);
    seenContent = true;
  }

  return out.join('\n').trim();
}

function classifyTask(text) {
  const s = String(text == null ? '' : text);
  for (const rule of TASK_RULES) {
    if (rule.re.test(s)) return rule.task;
  }
  return 'general';
}

function targetLabel(target) {
  if (typeof target === 'string') return target;
  if (target && typeof target === 'object') {
    return String(target.relPath || target.path || target.label || '');
  }
  return '';
}

function buildNotes(targets, mode) {
  const notes = [];
  const labels = [];
  for (const t of Array.isArray(targets) ? targets : []) {
    const label = targetLabel(t).trim();
    if (label && !labels.includes(label)) labels.push(label);
  }
  if (labels.length) {
    const shown = labels.slice(0, 8);
    const extra = labels.length - shown.length;
    notes.push(`Focus only on: ${shown.join(', ')}${extra > 0 ? ` (+${extra} more)` : ''}.`);
  }
  if (mode === 'snippets') {
    notes.push('Use only the provided declarations; ask for more context instead of guessing.');
  }
  notes.push('If the request is ambiguous, state your assumptions before editing.');
  return notes;
}

/**
 * Refine an instruction for embedding into an edit prompt.
 *
 * @param {string} instruction raw user text
 * @param {{ targets?: Array<string|object>, mode?: 'files'|'snippets'|'pack' }} [options]
 * @returns {{ instruction: string, task: string, notes: string[], directive: string, bypassed: boolean }}
 */
function refineInstruction(instruction, options = {}) {
  const { targets = [], mode = 'files' } = options || {};
  const input = typeof instruction === 'string' ? instruction : '';
  const trimmed = input.trim();

  if (!trimmed || BYPASS_PREFIXES.some((p) => trimmed.startsWith(p))) {
    return { instruction: input, task: 'raw', notes: [], directive: '', bypassed: true };
  }

  const normalized = normalizeInstruction(trimmed);
  if (!normalized) {
    return { instruction: input, task: 'raw', notes: [], directive: '', bypassed: true };
  }

  const task = classifyTask(normalized);
  const directive = TASK_GUARDRAILS[task] || TASK_GUARDRAILS.general;
  const notes = buildNotes(targets, mode);

  return {
    instruction: `${normalized}\n\nConstraints: ${directive}`,
    task,
    notes,
    directive,
    bypassed: false,
  };
}

module.exports = {
  BYPASS_PREFIXES,
  TASK_RULES,
  TASK_GUARDRAILS,
  GREETING_RE,
  stripGreeting,
  normalizeInstruction,
  classifyTask,
  buildNotes,
  refineInstruction,
};
