import { describe, it, expect } from 'vitest';

import { reciprocalRankFusion, DEFAULT_K } from '../../../main/embed/rrf.js';

const ids = (list) => list.map((x) => x.id);

describe('reciprocalRankFusion', () => {
  it('returns [] when there is nothing to fuse', () => {
    expect(reciprocalRankFusion()).toEqual([]);
    expect(reciprocalRankFusion([])).toEqual([]);
    expect(reciprocalRankFusion([[], []])).toEqual([]);
    expect(reciprocalRankFusion('not-a-list')).toEqual([]);
  });

  it('preserves a single list order and uses k=60', () => {
    const out = reciprocalRankFusion([[{ id: 'a' }, { id: 'b' }, { id: 'c' }]]);
    expect(ids(out)).toEqual(['a', 'b', 'c']);
    expect(out[0].score).toBeCloseTo(1 / (DEFAULT_K + 1), 10);
    expect(out[1].score).toBeCloseTo(1 / (DEFAULT_K + 2), 10);
    expect(out[2].score).toBeCloseTo(1 / (DEFAULT_K + 3), 10);
  });

  it('ranks items high in both lists above items in only one', () => {
    const out = reciprocalRankFusion([
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [{ id: 'b' }, { id: 'a' }, { id: 'd' }],
    ]);
    expect(new Set(ids(out).slice(0, 2))).toEqual(new Set(['a', 'b']));
    expect(out[0].score).toBeGreaterThan(out[2].score);
  });

  it('counts a duplicate id once per list, keeping the best rank', () => {
    const out = reciprocalRankFusion([[{ id: 'a' }, { id: 'a' }]]);
    expect(out).toHaveLength(1);
    expect(out[0].score).toBeCloseTo(1 / (DEFAULT_K + 1), 10);
  });

  it('scores items present in only one list without an infinity term', () => {
    const out = reciprocalRankFusion([[{ id: 'a' }], [{ id: 'b' }]]);
    expect(ids(out).sort()).toEqual(['a', 'b']);
    expect(out.every((x) => Number.isFinite(x.score))).toBe(true);
    expect(out[0].score).toBeCloseTo(1 / (DEFAULT_K + 1), 10);
  });

  it('honours limit and ignores malformed entries', () => {
    const out = reciprocalRankFusion(
      [[{ id: 'a' }, null, { nope: 1 }, { id: 'b' }], 'not-a-list'],
      { limit: 1 }
    );
    expect(ids(out)).toEqual(['a']);
  });

  it('supports per-list weights', () => {
    const out = reciprocalRankFusion(
      [[{ id: 'a' }], [{ id: 'b' }]],
      { weights: [3, 1] }
    );
    expect(out[0].id).toBe('a');
    expect(out[0].score).toBeCloseTo(3 / (DEFAULT_K + 1), 10);
  });

  it('carries through original item fields', () => {
    const out = reciprocalRankFusion([[{ id: 'a', relPath: 'x.js', rankInfo: 7 }]]);
    expect(out[0].relPath).toBe('x.js');
    expect(out[0].rankInfo).toBe(7);
  });
});
