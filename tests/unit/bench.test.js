import { describe, it, expect } from 'vitest';

import { runSuite, scoreOne, filesOf } from '../../bench/lib.js';
import { parseArgs, probeReal, requiresReal } from '../../bench/run.js';

// A fake pack: `included` items map to files. buildPack returns files drawn
// from a per-variant list so we can assert scoring without touching rg/models.
function fakePack(files) {
  return { items: files.map((f, i) => ({ relPath: f, included: true, id: `${f}:${i}` })) };
}

describe('bench scoreOne', () => {
  it('computes recall, precision, and MRR', () => {
    const pack = fakePack(['a.js', 'b.js', 'c.js']);
    const s = scoreOne(pack, new Set(['a.js', 'b.js']), 10);
    expect(s.recall).toBe(1);
    expect(s.precision).toBeCloseTo(2 / 3, 5);
    expect(s.mrr).toBe(1); // first item is relevant
  });

  it('rewards an early first hit', () => {
    const late = scoreOne(fakePack(['x.js', 'y.js', 'a.js']), new Set(['a.js']), 10);
    expect(late.mrr).toBeCloseTo(1 / 3, 5);
  });

  it('handles no matches and empty expectations', () => {
    expect(scoreOne(fakePack(['x.js']), new Set(['a.js']), 10).recall).toBe(0);
    expect(scoreOne(fakePack([]), new Set(['a.js']), 10).precision).toBe(0);
    expect(scoreOne(fakePack(['a.js']), new Set(), 10).recall).toBe(0);
  });

  it('respects the K window', () => {
    expect(filesOf(fakePack(['a.js', 'b.js', 'c.js']), 2)).toEqual(['a.js', 'b.js']);
  });
});

describe('bench runSuite', () => {
  const cases = [
    { query: 'literal', files: ['a.js'] },
    { query: 'paraphrase', files: ['b.js'] },
  ];

  it('aggregates lexical vs hybrid totals', () => {
    const buildPack = (c, semantic) => {
      if (c.query === 'literal') return fakePack(['a.js', 'z.js']);
      // lexical misses, hybrid hits
      return semantic ? fakePack(['b.js', 'z.js']) : fakePack(['z.js']);
    };
    const report = runSuite({ cases, buildPack, k: 10 });
    expect(report.totals.lexical.recall).toBeCloseTo(0.5, 5);
    expect(report.totals.hybrid.recall).toBe(1);
    expect(report.perCase).toHaveLength(2);
  });

  it('rejects an async buildPack to keep scoring synchronous', () => {
    expect(() => runSuite({ cases: [cases[0]], buildPack: async () => fakePack(['a.js']) }))
      .toThrow(/synchronous/);
  });
});

describe('bench CLI args', () => {
  it('defaults to stub and K=10', () => {
    const a = parseArgs([]);
    expect(a.embedder).toBe('stub');
    expect(a.k).toBe(10);
    expect(a.json).toBe(false);
  });

  it('parses embedder, k, model and json', () => {
    const a = parseArgs(['--embedder', 'both', '--k', '5', '--model', '/m.onnx', '--json']);
    expect(a.embedder).toBe('both');
    expect(a.k).toBe(5);
    expect(a.model).toBe('/m.onnx');
    expect(a.json).toBe(true);
  });

  it('coerces an unknown embedder back to stub', () => {
    expect(parseArgs(['--embedder', 'nonsense']).embedder).toBe('stub');
  });

  it('knows which modes need the real model', () => {
    expect(requiresReal('stub')).toBe(false);
    expect(requiresReal('real')).toBe(true);
    expect(requiresReal('both')).toBe(true);
  });

  it('probeReal fails cleanly without a model', () => {
    const res = probeReal('/definitely/not/here.onnx', '/tmp/none');
    expect(res.ok).toBe(false);
    expect(typeof res.reason).toBe('string');
  });
});
