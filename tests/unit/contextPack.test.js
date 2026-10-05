import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  assemblePack,
  buildContextPack,
  mergeRanges,
  rankAndSelect,
  formatPack,
  classifyHit,
  looksLikeDefinition,
  declaredName,
  findStaleItems,
  normalizeBudget,
  estimateTokens,
  DEFAULT_BUDGET_BYTES,
  MIN_BUDGET_BYTES,
  MAX_BUDGET_BYTES,
} from '../../main/contextPack.js';

let root;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-'));
  fs.writeFileSync(
    path.join(root, 'alpha.js'),
    ['export function needle(x) {', '  return x + 1;', '}', '', 'function other() {', '  return needle(1);', '}'].join('\n')
  );
  fs.writeFileSync(path.join(root, 'beta.txt'), 'NEEDLE appears here\n');
});

afterAll(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

function indexOf(dir) {
  return fs.readdirSync(dir).map((name) => {
    const p = path.join(dir, name);
    const stat = fs.statSync(p);
    return {
      path: p,
      relPath: name,
      root: dir,
      size: stat.size,
      isText: name.endsWith('.txt') || name.endsWith('.js'),
    };
  });
}

function snippetHit(filePath, relPath, line, startLine, endLine, text) {
  return {
    path: filePath,
    relPath,
    line,
    column: 1,
    text,
    snippet: { startLine, endLine, imports: '', body: text, language: 'js', heuristic: 'brace' },
  };
}

describe('normalizeBudget', () => {
  it('falls back to the default for missing/invalid values', () => {
    expect(normalizeBudget(undefined)).toBe(DEFAULT_BUDGET_BYTES);
    expect(normalizeBudget(0)).toBe(DEFAULT_BUDGET_BYTES);
    expect(normalizeBudget(-5)).toBe(DEFAULT_BUDGET_BYTES);
    expect(normalizeBudget('nope')).toBe(DEFAULT_BUDGET_BYTES);
  });

  it('clamps to the allowed range', () => {
    expect(normalizeBudget(1)).toBe(MIN_BUDGET_BYTES);
    expect(normalizeBudget(10 * 1024 * 1024)).toBe(MAX_BUDGET_BYTES);
    expect(normalizeBudget(32768)).toBe(32768);
  });
});

describe('estimateTokens', () => {
  it('uses ~3.5 bytes per token', () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(350)).toBe(100);
    expect(estimateTokens(351)).toBe(101);
  });
});

describe('declaration heuristics', () => {
  it('detects definitions across languages', () => {
    expect(looksLikeDefinition('export function needle(x) {', 'needle')).toBe(true);
    expect(looksLikeDefinition('const needle = () => {}', 'needle')).toBe(true);
    expect(looksLikeDefinition('def needle(x):', 'needle')).toBe(true);
    expect(looksLikeDefinition('func needle() error {', 'needle')).toBe(true);
    expect(looksLikeDefinition('func (r *T) needle() {}', 'needle')).toBe(true);
    expect(looksLikeDefinition('class needle(Base):', 'needle')).toBe(true);
    expect(looksLikeDefinition('  needle(a, b) {', 'needle')).toBe(true);
  });

  it('does not confuse call sites or control flow with definitions', () => {
    expect(looksLikeDefinition('  return needle(1);', 'needle')).toBe(false);
    expect(looksLikeDefinition('  if (needle) {', 'needle')).toBe(false);
    expect(looksLikeDefinition('  for (const x of needle) {', 'needle')).toBe(false);
    expect(looksLikeDefinition('const other = needle;', 'needle')).toBe(false);
  });

  it('declaredName ignores control keywords', () => {
    expect(declaredName('  if (x) {')).toBeNull();
    expect(declaredName('  while (x) {')).toBeNull();
  });

  it('classifies a definition hit over the enclosing declaration', () => {
    expect(classifyHit({ text: 'function needle() {', snippet: { heuristic: 'brace' } }, 'needle')).toBe('definition');
    expect(classifyHit({ text: '  return needle(1);', snippet: { heuristic: 'brace' } }, 'needle')).toBe('declaration');
    expect(classifyHit({ text: 'x = 1', snippet: { heuristic: 'fallback' } }, 'needle')).toBe('window');
  });
});

describe('mergeRanges', () => {
  it('merges overlapping ranges', () => {
    const merged = mergeRanges([
      snippetHit('/x/a.js', 'a.js', 15, 10, 30, 'x'),
      snippetHit('/x/a.js', 'a.js', 25, 20, 45, 'x'),
      snippetHit('/x/a.js', 'a.js', 100, 90, 110, 'x'),
    ]);
    expect(merged.map((c) => [c.startLine, c.endLine])).toEqual([
      [10, 45],
      [90, 110],
    ]);
  });

  it('absorbs an enclosed range into its container', () => {
    const merged = mergeRanges([
      snippetHit('/x/a.js', 'a.js', 50, 10, 100, 'x'),
      snippetHit('/x/a.js', 'a.js', 25, 20, 35, 'x'),
    ]);
    expect(merged).toHaveLength(1);
    expect([merged[0].startLine, merged[0].endLine]).toEqual([10, 100]);
    expect(merged[0].entries).toHaveLength(2);
  });

  it('keeps disjoint ranges in the same file separate', () => {
    const merged = mergeRanges([
      snippetHit('/x/a.js', 'a.js', 5, 1, 10, 'x'),
      snippetHit('/x/a.js', 'a.js', 50, 40, 60, 'x'),
    ]);
    expect(merged).toHaveLength(2);
  });

  it('groups by file', () => {
    const merged = mergeRanges([
      snippetHit('/x/a.js', 'a.js', 5, 1, 10, 'x'),
      snippetHit('/x/b.js', 'b.js', 5, 1, 10, 'x'),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.map((c) => c.relPath).sort()).toEqual(['a.js', 'b.js']);
  });
});

describe('rankAndSelect', () => {
  const items = [
    { id: 'd1', kind: 'definition', bytes: 1000, relPath: 'a', startLine: 1, endLine: 5, wordMatch: false },
    { id: 'd2', kind: 'definition', bytes: 3500, relPath: 'b', startLine: 1, endLine: 5, wordMatch: false },
    { id: 'o1', kind: 'declaration', bytes: 500, relPath: 'c', startLine: 1, endLine: 2, wordMatch: false },
    { id: 'o2', kind: 'declaration', bytes: 500, relPath: 'd', startLine: 1, endLine: 2, wordMatch: false },
  ];

  it('includes the definition first and fills the rest by density', () => {
    const sel = rankAndSelect(items, 4096);
    const ids = sel.items.map((i) => i.id);
    expect(ids).toContain('d1');
    expect(ids).toContain('o1');
    expect(ids).toContain('o2');
    // A large second definition is squeezed out by denser call-site items.
    expect(ids).not.toContain('d2');
    expect(sel.bytes).toBe(2000);
    expect(sel.truncated).toBe(true);
  });

  it('never exceeds the budget', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `i${i}`,
      kind: i % 7 === 0 ? 'definition' : 'declaration',
      bytes: 900,
      relPath: `f${i}`,
      startLine: 1,
      endLine: 3,
      wordMatch: false,
    }));
    const sel = rankAndSelect(many, 32768);
    expect(sel.bytes).toBeLessThanOrEqual(sel.budget);
    expect(sel.truncated).toBe(true);
  });

  it('drops an oversized item larger than the budget', () => {
    const sel = rankAndSelect(
      [{ id: 'big', kind: 'definition', bytes: 999999, relPath: 'a', startLine: 1, endLine: 2, wordMatch: false }],
      4096
    );
    expect(sel.items).toHaveLength(0);
    expect(sel.bytes).toBe(0);
  });
});

describe('formatPack', () => {
  it('renders a grouped, labelled markdown pack', () => {
    const text = formatPack(
      [
        {
          relPath: 'src/a.js', kind: 'definition', startLine: 1, endLine: 3,
          lang: 'js', imports: "import x from 'x';", body: 'function foo() {\n}',
        },
        {
          relPath: 'src/a.js', kind: 'declaration', startLine: 10, endLine: 12,
          lang: 'js', imports: '', body: '  foo();',
        },
      ],
      'foo'
    );
    expect(text).toContain('## Context for: foo');
    expect(text).toContain('**Files (1):** `src/a.js`');
    expect(text).toContain('### `src/a.js`');
    expect(text).toContain('**Imports**');
    expect(text).toContain('**L1–L3 · definition**');
    expect(text).toContain('```js');
    // imports emitted once per file
    expect(text.match(/\*\*Imports\*\*/g)).toHaveLength(1);
  });

  it('returns an empty string for no items', () => {
    expect(formatPack([], 'x')).toBe('');
  });
});

describe('assemblePack', () => {
  it('folds synthetic hits into a budgeted pack', async () => {
    const a = path.join(root, 'alpha.js');
    const res = await assemblePack(
      {
        engine: 'rg',
        results: [
          snippetHit(a, 'alpha.js', 1, 1, 3, 'export function needle(x) {'),
          snippetHit(a, 'alpha.js', 6, 5, 7, '  return needle(1);'),
        ],
      },
      { budgetBytes: 32768, query: 'needle' }
    );

    expect(res.ok).toBe(true);
    expect(res.items.length).toBe(2);
    const kinds = res.items.map((i) => i.kind);
    expect(kinds).toContain('definition');
    expect(res.items.every((i) => typeof i.included === 'boolean')).toBe(true);
    expect(res.includedCount).toBe(res.items.filter((i) => i.included).length);
    expect(res.candidateCount).toBe(res.items.length);
    expect(res.text).toContain('export function needle(x)');
    expect(res.bytes).toBeGreaterThan(0);
    expect(res.bytes).toBeLessThanOrEqual(res.budget);
    expect(res.tokens).toBeGreaterThan(0);
  });

  it('respects a small budget', async () => {
    const a = path.join(root, 'alpha.js');
    const res = await assemblePack(
      {
        engine: 'rg',
        results: [snippetHit(a, 'alpha.js', 1, 1, 3, 'export function needle(x) {')],
      },
      { budgetBytes: 4096, query: 'needle' }
    );
    expect(res.bytes).toBeLessThanOrEqual(4096);
  });
});

describe('buildContextPack', () => {
  it('returns an empty pack for a blank query without scanning', async () => {
    const res = await buildContextPack({
      opts: { query: '   ' },
      roots: [root],
      files: indexOf(root),
    });
    expect(res).toMatchObject({ ok: true, items: [], bytes: 0, tokens: 0, text: '' });
  });

  it('builds a pack from a real search', async () => {
    const res = await buildContextPack({
      opts: { query: 'needle' },
      roots: [root],
      files: indexOf(root),
    });
    expect(res.ok).toBe(true);
    expect(['rg', 'js']).toContain(res.engine);
    expect(res.items.length).toBeGreaterThanOrEqual(1);
    expect(res.items.some((i) => i.kind === 'definition')).toBe(true);
    expect(res.bytes).toBeLessThanOrEqual(res.budget);
    expect(res.text).toContain('needle');
  });

  it('honours a caller-supplied budget', async () => {
    const res = await buildContextPack({
      opts: { query: 'needle' },
      roots: [root],
      files: indexOf(root),
      budgetBytes: 8192,
    });
    expect(res.budget).toBe(8192);
    expect(res.bytes).toBeLessThanOrEqual(8192);
  });

  it('only packs files left checked in Sources & files', async () => {
    const beta = path.join(root, 'beta.txt');
    const checked = indexOf(root).filter((f) => f.path !== beta);
    const res = await buildContextPack({
      opts: { query: 'needle' },
      roots: [root],
      files: checked,
      disabledPaths: [beta],
      expand: { references: false, imports: false },
    });
    expect(res.items.length).toBeGreaterThanOrEqual(1);
    expect(res.items.some((i) => i.relPath === 'beta.txt')).toBe(false);
    expect(res.items.every((i) => i.relPath === 'alpha.js')).toBe(true);
    expect(res.text).not.toContain('beta.txt');
  });
});

describe('expansion (references + imports)', () => {
  let dir;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreide-pack-expand-'));
    fs.writeFileSync(
      path.join(dir, 'main.js'),
      ["import { helper } from './lib';", '', 'export function run() {', '  return helper();', '}'].join('\n')
    );
    fs.writeFileSync(
      path.join(dir, 'lib.js'),
      ['export function helper() {', '  return 1;', '}'].join('\n')
    );
    fs.writeFileSync(
      path.join(dir, 'callers.js'),
      ["import { run } from './main';", '', 'export function caller() {', '  return run();', '}'].join('\n')
    );
  });

  afterAll(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  });

  it('closes over relative imports', async () => {
    const res = await buildContextPack({
      opts: { query: 'run' },
      roots: [dir],
      files: indexOf(dir),
      expand: { references: false, imports: true },
    });
    const imp = res.items.find((i) => i.relPath === 'lib.js');
    expect(imp).toBeTruthy();
    expect(imp.kind).toBe('import');
    expect(imp.symbol).toBe('helper');
  });

  it('records centrality from reference expansion', async () => {
    const res = await buildContextPack({
      opts: { query: 'run' },
      roots: [dir],
      files: indexOf(dir),
      expand: { references: true, imports: false },
    });
    const runItem = res.items.find((i) => i.symbol === 'run');
    expect(runItem).toBeTruthy();
    expect(runItem.refCount).toBeGreaterThanOrEqual(1);
    expect(runItem.centrality).toBeGreaterThan(1);
  });

  it('does not expand when both are disabled', async () => {
    const res = await buildContextPack({
      opts: { query: 'run' },
      roots: [dir],
      files: indexOf(dir),
      expand: { references: false, imports: false },
    });
    expect(res.items.some((i) => i.relPath === 'lib.js')).toBe(false);
  });
});

describe('findStaleItems', () => {
  it('flags changed and missing files', async () => {
    const p = path.join(root, 'alpha.js');
    const items = [{ id: 'a', path: p, mtimeMs: fs.statSync(p).mtimeMs }];

    let res = await findStaleItems(items);
    expect(res.stale).toEqual([]);
    expect(res.missing).toEqual([]);

    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(p, future, future);
    res = await findStaleItems(items);
    expect(res.stale).toContain('a');

    res = await findStaleItems([{ id: 'g', path: path.join(root, 'nope.js'), mtimeMs: 1 }]);
    expect(res.missing).toContain('g');
  });
});
